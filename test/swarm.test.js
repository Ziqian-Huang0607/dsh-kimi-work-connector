import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SwarmManager, normalizeSwarmOptions, ROLE_PRESETS } from '../lib/swarm.js';
import { createSwarmTools, SWARM_TOOL_NAME, SWARM_STATUS_TOOL_NAME, SWARM_CONTROL_TOOL_NAME } from '../lib/swarm-tools.js';

class FakeBridge {
  constructor(handler) {
    this.handler = handler;
    this.token = 'fake-token';
    this.seq = 0;
    this.created = [];
    this.deleted = [];
    this.forks = [];
    this.sends = [];
    this.cancels = [];
    this.steers = [];
    this.active = 0;
    this.maxActive = 0;
    this.activeLeases = new Set();
  }

  async createConversation({ workspacePath } = {}) {
    const k = `conv-${++this.seq}`;
    this.created.push({ key: k, workspacePath });
    return k;
  }

  async forkConversation(src) {
    const k = `fork-${++this.seq}`;
    this.created.push({ key: k, forkFrom: src });
    this.forks.push(src);
    return k;
  }

  async deleteConversation(k) {
    this.deleted.push(k);
    return { deleted: true };
  }

  async cancelConversation(k) {
    this.cancels.push(k);
    return { wasInFlight: true };
  }

  acquireAutoApprove(k) {
    this.activeLeases.add(k);
    return () => this.activeLeases.delete(k);
  }

  async steerConversation(k, text) {
    this.steers.push({ key: k, text });
    return { accepted: true };
  }

  async sendAndWait(opts) {
    this.sends.push({
      conversationKey: opts.conversationKey,
      text: opts.text,
      modelAlias: opts.modelAlias,
      thinkingLevel: opts.thinkingLevel,
      systemPrompt: opts.systemPrompt,
      permissionMode: opts.permissionMode,
      agentSwarm: opts.agentSwarm
    });
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      const out = await this.handler(opts, this);
      return { status: 'completed', text: 'ok', durationMs: 15, ...out, conversationKey: opts.conversationKey };
    } finally {
      this.active -= 1;
    }
  }
}

const settingsStore = (overrides = {}) => ({
  get: () => ({ turnTimeoutMs: 600000, swarmConcurrency: 4, permissionMode: '', model: '', thinkingLevel: '', defaultWorkspace: '/tmp/ws', ...overrides })
});

test('normalizeSwarmOptions validates DAG cycles, unknown deps, sizes, and shorthand expansion', () => {
  assert.throws(() => normalizeSwarmOptions({ mode: 'bogus', prompt: 'x' }), /mode must be one of/);
  assert.throws(() => normalizeSwarmOptions({}), /Provide non-empty/);
  assert.throws(
    () =>
      normalizeSwarmOptions({
        mode: 'dag',
        tasks: [
          { id: 'a', prompt: 'A', depends_on: ['b'] },
          { id: 'b', prompt: 'B', depends_on: ['a'] }
        ]
      }),
    /Dependency cycle/
  );
  assert.throws(
    () => normalizeSwarmOptions({ mode: 'dag', tasks: [{ id: 'a', prompt: 'A', depends_on: ['ghost'] }] }),
    /unknown task id "ghost"/
  );

  const sh = normalizeSwarmOptions({ prompt: 'Audit auth', roles: ['researcher', 'security', 'skeptic'] }, {});
  assert.equal(sh.tasks.length, 3);
  assert.equal(sh.tasks[1].role, 'security');
  assert.ok(ROLE_PRESETS[sh.tasks[0].role]);

  const nat = normalizeSwarmOptions({ mode: 'native', prompt: 'Build feature', leaders: 3 }, {});
  assert.equal(nat.tasks.length, 3);
  assert.equal(nat.synthesisMode, true);

  const singleNat = normalizeSwarmOptions({ mode: 'native', prompt: 'Build feature' }, {});
  assert.equal(singleNat.tasks.length, 1);
  assert.equal(singleNat.synthesisMode, false);

  assert.throws(() => normalizeSwarmOptions({ prompt: 'x', permission_mode: 'nope' }, {}), /permission_mode/);
});

test('parallel swarm respects concurrency limit, streams subagent records, and cleans up every conversation', async () => {
  const bridge = new FakeBridge(async (opts, b) => {
    opts.onProgress?.({ text: 'partial…', reasoning: 'thinking', subagents: [{ id: `s-${opts.conversationKey}`, phase: 'running' }] });
    await new Promise((r) => setTimeout(r, 35));
    return { text: `RESULT:${opts.text.slice(-40)}`, subagents: [{ id: `s-${opts.conversationKey}`, phase: 'completed', summary: 'done' }] };
  });
  const swarms = new SwarmManager({ bridge, store: settingsStore({ swarmConcurrency: 2 }) });
  const snap = await swarms.startAndWait({
    mode: 'parallel',
    tasks: Array.from({ length: 6 }, (_, i) => ({ id: `w${i + 1}`, prompt: `task-${i + 1}` })),
    concurrency: 2,
    model: 'k3-agent'
  });

  assert.equal(snap.status, 'completed');
  assert.equal(snap.counts.completed, 6);
  assert.equal(snap.counts.total, 6);
  assert.ok(bridge.maxActive <= 2, `max concurrency exceeded: ${bridge.maxActive}`);
  assert.ok(bridge.maxActive >= 2, 'expected parallel overlap');
  assert.equal(snap.agents.length, 6);
  assert.ok(snap.synthesis && snap.synthesis.text && snap.synthesis.text.includes('RESULT:'), 'synthesis must merge worker outputs');
  // Synthesis is the 7th conversation; all 7 created conversations are deleted (zero leaks).
  assert.equal(bridge.created.length, 7);
  assert.equal(new Set(bridge.deleted).size, 7);
  for (const a of snap.agents) {
    assert.equal(a.conversationKey, undefined, 'ephemeral run must not expose cleaned-up conversationKey');
    assert.equal(a.subagents[0].phase, 'completed');
  }
  assert.equal(bridge.activeLeases.size, 0, 'all auto-approve leases released');
  // Native subagent flag must NOT be set in parallel mode
  assert.ok(bridge.sends.filter((s) => !s.text.includes('Original objective:')).every((s) => s.agentSwarm === undefined));
});

test('DAG swarm runs dependencies before dependents, injects upstream output, and skips failed downstream', async () => {
  const order = [];
  const bridge = new FakeBridge(async (opts) => {
    await new Promise((r) => setTimeout(r, 15));
    if (opts.text.includes('Assignment:\nFAIL-TASK')) return { status: 'error', text: '', error: 'boom' };
    const assignment = opts.text.split('Assignment:\n')[1] || '';
    order.push(assignment.trim());
    return { text: `OUT[${assignment.trim()}]` };
  });
  const swarms = new SwarmManager({ bridge, store: settingsStore() });
  const snap = await swarms.startAndWait({
    mode: 'dag',
    synthesis: false,
    tasks: [
      { id: 'root1', prompt: 'ROOT-ONE' },
      { id: 'root2', prompt: 'FAIL-TASK' },
      { id: 'mid', prompt: 'MID-TASK', depends_on: ['root1'] },
      { id: 'blocked', prompt: 'BLOCKED-TASK', depends_on: ['root2'] },
      { id: 'leaf', prompt: 'LEAF-TASK', depends_on: ['mid'] }
    ]
  });

  assert.equal(snap.status, 'partial');
  const byId = Object.fromEntries(snap.agents.map((a) => [a.id, a]));
  assert.equal(byId.root1.status, 'completed');
  assert.equal(byId.root2.status, 'error');
  assert.equal(byId.mid.status, 'completed');
  assert.equal(byId.blocked.status, 'skipped');
  assert.equal(byId.leaf.status, 'completed');

  const midPrompt = bridge.sends.find((s) => s.text.endsWith('Assignment:\nMID-TASK')).text;
  assert.ok(midPrompt.includes('OUT[ROOT-ONE]'), 'upstream output injected into dependent prompt');
  assert.ok(order.indexOf('MID-TASK') > order.indexOf('ROOT-ONE'));
  assert.ok(order.indexOf('LEAF-TASK') > order.indexOf('MID-TASK'));
});

test('retry on error uses a fresh conversation and keeps failed attempt cleanup', async () => {
  let calls = 0;
  const bridge = new FakeBridge(async () => {
    calls += 1;
    if (calls === 1) return { status: 'error', text: '', error: 'transient glitch' };
    return { status: 'completed', text: 'RECOVERED' };
  });
  const swarms = new SwarmManager({ bridge, store: settingsStore() });
  const snap = await swarms.startAndWait({ prompt: 'Do work', tasks: [{ id: 'flaky', prompt: 'Do work' }], synthesis: false, retries: 1 });
  assert.equal(snap.status, 'completed');
  assert.equal(snap.agents[0].attempt, 2);
  assert.equal(snap.agents[0].text, 'RECOVERED');
  assert.equal(bridge.created.length, 2);
  assert.equal(bridge.deleted.length, 2);
});

test('debate mode runs cross-critique with anonymized peer answers then judge synthesis', async () => {
  const bridge = new FakeBridge(async (opts) => {
    if (opts.text.includes('Original objective:')) return { text: 'FINAL-JUDGMENT' };
    const assignment = opts.text.split('Assignment:\n')[1] || '';
    if (assignment.startsWith('PEER-')) {
      // Cross-critique round
      return { text: `REVISED(${assignment.trim()})` };
    }
    return { text: `PROPOSAL(${assignment.trim()})` };
  });
  const swarms = new SwarmManager({ bridge, store: settingsStore() });
  const snap = await swarms.startAndWait({
    mode: 'debate',
    rounds: 2,
    tasks: [
      { id: 'p1', prompt: 'Plan Alpha' },
      { id: 'p2', prompt: 'Plan Beta' }
    ]
  });
  assert.equal(snap.status, 'completed');
  assert.equal(snap.synthesis.text, 'FINAL-JUDGMENT');
  const round2Prompts = bridge.sends.filter((s) => s.text.includes('Peer answers to critique'));
  assert.equal(round2Prompts.length, 2);
  assert.ok(round2Prompts.every((s) => s.text.includes('Candidate A') || s.text.includes('Candidate B')));
  // p1's round-2 prompt should quote Plan Beta proposal, not Plan Alpha's own proposal in peer block
  const p1Round2 = round2Prompts.find((s) => s.text.endsWith('Assignment:\nPlan Alpha'));
  assert.ok(p1Round2.text.includes('PROPOSAL(Plan Beta)'));
  assert.ok(!p1Round2.text.includes('Candidate A (role)\nPROPOSAL(Plan Alpha)'));
  assert.ok(bridge.sends.some((s) => s.systemPrompt && s.systemPrompt.includes('JUDGE')));
});

test('pipeline mode runs stages sequentially and passes prior stage outputs forward', async () => {
  const bridge = new FakeBridge(async (opts) => {
    const assignment = opts.text.split('Assignment:\n')[1] || '';
    return { text: `STAGE-OUT(${assignment.trim()})` };
  });
  const swarms = new SwarmManager({ bridge, store: settingsStore() });
  const snap = await swarms.startAndWait({
    mode: 'pipeline',
    synthesis: false,
    tasks: [
      { id: 's1', prompt: 'Research' },
      { id: 's2', prompt: 'Implement' },
      { id: 's3a', prompt: 'Review A', stage: 3 },
      { id: 's3b', prompt: 'Review B', stage: 3 }
    ]
  });
  assert.equal(snap.status, 'completed');
  const p2 = bridge.sends.find((s) => s.text.endsWith('Assignment:\nImplement')).text;
  assert.ok(p2.includes('STAGE-OUT(Research)'));
  const p3 = bridge.sends.find((s) => s.text.endsWith('Assignment:\nReview A')).text;
  assert.ok(p3.includes('STAGE-OUT(Implement)'));
});

test('native mode enables Kimi agentSwarm and permissionMode auto, tracks native subagents live', async () => {
  const bridge = new FakeBridge(async (opts) => {
    assert.equal(opts.agentSwarm, true);
    assert.equal(opts.permissionMode, 'auto');
    opts.onProgress?.({ text: 'delegating', reasoning: '', subagents: [{ id: 'sub1', phase: 'running', description: 'child task' }] });
    await new Promise((r) => setTimeout(r, 10));
    return { text: 'leader answer', subagents: [{ id: 'sub1', phase: 'completed', description: 'child task', summary: 'built it' }] };
  });
  const swarms = new SwarmManager({ bridge, store: settingsStore() });
  const run = swarms.start({ mode: 'native', prompt: 'Build a parser', synthesis: false }, {});
  await new Promise((r) => setTimeout(r, 5));
  const mid = swarms.snapshot(run);
  assert.ok(mid.agents[0].subagents.length === 1, 'live progress must populate native subagent list');
  await run.promise;
  const snap = swarms.snapshot(run);
  assert.equal(snap.status, 'completed');
  assert.equal(snap.nativeSubagentCount, 1);
  assert.equal(snap.agents[0].subagents[0].summary, 'built it');
});

test('cancel aborts running workers, and steer injects mid-turn text via conversations.steer', async () => {
  let workerConvKey = '';
  const bridge = new FakeBridge(async (opts) => {
    if (opts.text.includes('Original objective:')) return { text: 'synth' };
    workerConvKey = opts.conversationKey;
    return new Promise((resolve) => {
      opts.signal.addEventListener('abort', () => resolve({ status: 'aborted', text: 'partial before cancel' }), { once: true });
    });
  });
  const swarms = new SwarmManager({ bridge, store: settingsStore() });
  const run = swarms.start({ prompt: 'Long task', tasks: [{ id: 'only', prompt: 'Long task' }], synthesis: false }, {});
  // Wait for worker conversation to exist and start turn
  for (let i = 0; i < 50 && !workerConvKey; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.ok(workerConvKey);

  const steerRes = await swarms.steer(run.runId, 'only', 'Also handle edge case X');
  assert.equal(steerRes.steered, true);
  assert.deepEqual(bridge.steers[0], { key: workerConvKey, text: 'Also handle edge case X' });

  swarms.cancel(run.runId);
  await run.promise;
  assert.equal(run.status, 'cancelled');
  assert.ok(bridge.cancels.includes(workerConvKey));
  assert.deepEqual(bridge.deleted, bridge.created.map((c) => c.key), 'all conversations cleaned on cancel');
});

test('swarm tools register 3 tools, validate args, support background runs, and render rich markdown', async () => {
  const bridge = new FakeBridge(async () => {
    await new Promise((r) => setTimeout(r, 20));
    return { text: 'tool-worker-answer' };
  });
  const store = settingsStore();
  const swarms = new SwarmManager({ bridge, store });
  const tools = createSwarmTools({ bridge, store, swarms });
  assert.deepEqual(tools.map((t) => t.name), [SWARM_TOOL_NAME, SWARM_STATUS_TOOL_NAME, SWARM_CONTROL_TOOL_NAME]);
  for (const t of tools) {
    assert.equal(typeof t.output.render, 'function');
    JSON.stringify(t.parameters);
    JSON.stringify(t.output.schema);
  }

  await assert.rejects(tools[0].execute({}, {}), /Provide non-empty/);
  await assert.rejects(tools[0].execute({ prompt: 'x', workspace: 'relative/path' }, {}), /absolute path/);

  const syncOut = await tools[0].execute(
    { tasks: [{ id: 'a', prompt: 'say hi' }, { id: 'b', prompt: 'say ho' }], synthesis: false },
    {}
  );
  assert.equal(syncOut.status, 'completed');
  const rendered = tools[0].output.render({}, syncOut)[0].text;
  assert.ok(rendered.includes(`Run ID: \`${syncOut.runId}\``));
  assert.ok(rendered.includes('tool-worker-answer'));

  const bg = await tools[0].execute({ prompt: 'background task', background: true }, {});
  assert.equal(bg.status, 'running');
  assert.equal(bg.background, true);
  const run = swarms.get(bg.runId);
  await run.promise;

  const st = await tools[1].execute({ run_id: bg.runId }, {});
  assert.equal(st.found, true);
  assert.equal(st.run.status, 'completed');
  assert.ok(tools[1].output.render({}, st)[0].text.includes('tool-worker-answer'));

  const missing = await tools[1].execute({ run_id: 'swarm-missing-1' }, {});
  assert.equal(missing.found, false);

  // Control cancel on running run via tool
  const slowBridge = new FakeBridge((opts) => new Promise((resolve) => {
    if (opts.signal?.aborted) { resolve({ status: 'aborted', text: '' }); return; }
    opts.signal.addEventListener('abort', () => resolve({ status: 'aborted', text: '' }), { once: true });
  }));
  const slowSwarms = new SwarmManager({ bridge: slowBridge, store });
  const slowTools = createSwarmTools({ bridge: slowBridge, store, swarms: slowSwarms });
  const bg2 = await slowTools[0].execute({ prompt: 'slow', background: true }, {});
  const ctrl = await slowTools[2].execute({ run_id: bg2.runId, action: 'cancel' }, {});
  assert.equal(ctrl.ok, true);
  await slowSwarms.get(bg2.runId).promise;

  // Persisted runs restore cleanly and mark interrupted runs cancelled
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwc-swarms-'));
  try {
    const mgr1 = new SwarmManager({ bridge, store, persistDir: dir });
    const r1 = await mgr1.startAndWait({ prompt: 'persist me', tasks: [{ id: 'p', prompt: 'persist me' }], synthesis: false });
    const mgr2 = new SwarmManager({ bridge, store, persistDir: dir });
    const restored = mgr2.get(r1.runId);
    assert.ok(restored, 'persisted run must be restored');
    assert.equal(mgr2.snapshot(restored).status, 'completed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
