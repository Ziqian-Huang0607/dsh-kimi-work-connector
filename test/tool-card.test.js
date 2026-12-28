import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createSwarmTools } from '../lib/swarm-tools.js';
import { SwarmManager } from '../lib/swarm.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadCard(fetchImpl, timers) {
  let cardComponent = null;
  let hookState = [];
  let hookIndex = 0;
  let pendingEffects = [];
  const depsOf = [];
  const cleanups = [];

  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.flat() } }),
    useState(initial) {
      const idx = hookIndex++;
      if (!(idx in hookState)) hookState[idx] = typeof initial === 'function' ? initial() : initial;
      const setState = (next) => {
        hookState[idx] = typeof next === 'function' ? next(hookState[idx]) : next;
      };
      return [hookState[idx], setState];
    },
    useEffect(fn, deps) {
      pendingEffects.push({ fn, deps });
    },
    useCallback(fn) {
      return fn;
    }
  };

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          entry.factory(() => fakeReact);
        }
      }
    },
    console: { warn() {}, error() {}, log() {} },
    URL,
    Date,
    JSON,
    String,
    Number,
    Array,
    Object,
    Boolean,
    Promise,
    setTimeout: (fn, ms) => timers.setTimeout(fn, ms),
    clearTimeout: (id) => timers.clearTimeout(id),
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: fetchImpl
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8'), sandbox, { filename: 'client.js' });
  // entry.factory captured exports inside load; re-run with module capture via apply on fake ctx:
  let registeredToolCard = null;
  const ctx = {
    effect(fn) { fn(); },
    locale: { register() {}, bind() { return (k) => k; } },
    slots: {
      inject(name, fn) { fn(); },
      register(desc, comp) {
        if (desc && desc.name === 'tool.call.toolview' && desc.key === 'kimi_swarm') registeredToolCard = comp;
        return () => {};
      }
    }
  };
  // Extract exported apply from module loader capture
  let modExports = null;
  sandbox.window.__ModuleLoader__.load = (entry) => { modExports = entry.factory(() => fakeReact); };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8'), sandbox, { filename: 'client.js' });
  modExports.apply(ctx);
  cardComponent = registeredToolCard;
  assert.equal(typeof cardComponent, 'function');

  let lastTree = null;
  async function flush(turns = 12) {
    for (let i = 0; i < turns; i++) {
      hookIndex = 0;
      pendingEffects = [];
      lastTree = cardComponent(currentProps);
      const effects = pendingEffects;
      pendingEffects = [];
      for (let j = 0; j < effects.length; j++) {
        const ef = effects[j];
        // Only re-run effect if deps changed (track by runId/signature via simple key: run all on first few passes for test simplicity)
        const cleanup = ef.fn();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
        await new Promise((r) => setImmediate(r));
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    return lastTree;
  }

  let currentProps = {};
  return {
    setProps(p) { currentProps = p; },
    renderAndFlush: flush,
    stop() { for (const c of cleanups.splice(0)) { try { c(); } catch {} } for (const id of [...timers.timers]) timers.clearTimeout(id); }
  };
}

function makeTimers() {
  const timers = new Set();
  return {
    timers,
    setTimeout(fn, ms) {
      const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
      timers.add(t);
      return t;
    },
    clearTimeout(t) { clearTimeout(t); timers.delete(t); }
  };
}

function expandStrings(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const n of node) expandStrings(n, out); return out; }
  if (typeof node === 'object') {
    if (typeof node.type === 'function') {
      expandStrings(node.type(node.props), out);
      return out;
    }
    if (node.props) expandStrings(node.props.children, out);
  }
  return out;
}

const GOAL_PROMPT = 'Should an agent harness like DeepSeek Harness default to a single strong model loop with on-demand Kimi delegation, or an always-on multi-agent DAG swarm? Argue concrete tradeoffs on answer quality, latency, and token/credit cost. Keep each argument under 120 words.';

function fullRunSnapshot() {
  return {
    runId: 'swarm-live9-abcdef12',
    mode: 'debate',
    status: 'completed',
    goal: GOAL_PROMPT,
    createdAt: Date.now() - 180000,
    durationMs: 168000,
    tokenBudget: 800000,
    counts: { total: 3, completed: 3, failed: 0, running: 0, queued: 0, cancelled: 0, skipped: 0 },
    usage: { totalTokens: 292000, inputTotal: 270000, output: 22000 },
    synthesis: { status: 'completed', text: 'JUDGE VERDICT: default to a hybrid single loop with budgeted delegation.', model: 'k3d1-agent', durationMs: 21000, usage: { totalTokens: 52000 } },
    agents: [
      {
        id: 'architect-1', role: 'architect', status: 'completed', durationMs: 36000, usage: { totalTokens: 46000 },
        text: 'critique final text',
        rounds: [
          { round: 1, status: 'completed', durationMs: 17000, text: 'ROUND ONE PROPOSAL' },
          { round: 2, status: 'completed', durationMs: 19000, text: 'ROUND TWO CRITIQUE' }
        ]
      },
      { id: 'skeptic-2', role: 'skeptic', status: 'completed', durationMs: 30000, usage: { totalTokens: 45000 }, text: 'skeptic text' },
      { id: 'implementer-3', role: 'implementer', status: 'completed', durationMs: 31000, usage: { totalTokens: 44000 }, text: 'impl text' }
    ]
  };
}

test('kimi_swarm description warns PTC callers about run_code default 120s timeout', () => {
  const fakeSwarms = new SwarmManager({ bridge: {}, store: { get: () => ({}) } });
  const tools = createSwarmTools({ bridge: {}, store: { get: () => ({}) }, swarms: fakeSwarms });
  const swarmTool = tools.find((t) => t.name === 'kimi_swarm');
  assert.ok(swarmTool.description.includes('run_code'));
  assert.ok(swarmTool.description.includes('timeoutMs: 480000'));
  assert.ok(swarmTool.parameters.properties.timeout_ms.description.includes('NOT a total-run budget'));
});

test('SwarmToolCard recovers run by goal after parent run_code timeout error and renders synthesis + rounds + tokens', async () => {
  const snap = fullRunSnapshot();
  const timers = makeTimers();
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    if (url.includes('/swarms?id=')) {
      return { ok: true, json: async () => ({ run: snap }) };
    }
    if (url.includes('active=1')) {
      return { ok: true, json: async () => ({ runs: [] }) };
    }
    return {
      ok: true,
      json: async () => ({
        runs: [{ runId: snap.runId, mode: 'debate', status: 'completed', goal: snap.goal.slice(0, 200), createdAt: snap.createdAt, durationMs: snap.durationMs, counts: snap.counts }]
      })
    };
  };
  const harness = loadCard(fetchImpl, timers);
  try {
    // Simulates settled PTC outer tool block that timed out: no runId anywhere in block content.
    harness.setProps({
      phase: 'done',
      block: {
        kind: 'result',
        isError: true,
        call: { argsRaw: JSON.stringify({ mode: 'debate', prompt: GOAL_PROMPT, rounds: 2, synthesis: true }) },
        content: [{ type: 'text', text: 'Error: tool call aborted' }]
      }
    });
    const tree = await harness.renderAndFlush();
    const text = expandStrings(tree).join(' | ');
    assert.ok(requested.some((u) => u.includes(`/swarms?id=${encodeURIComponent(snap.runId)}`)), `expected detail fetch, got ${requested.join(',')}`);
    assert.ok(text.includes('Kimi Swarm · debate'), text.slice(0, 300));
    assert.ok(text.includes(snap.runId));
    assert.ok(text.includes('JUDGE VERDICT: default to a hybrid single loop with budgeted delegation.'));
    assert.ok(text.includes('Round 1') && text.includes('Round 2'));
    assert.ok(text.includes('ROUND ONE PROPOSAL') && text.includes('ROUND TWO CRITIQUE'));
    assert.ok(text.includes('292k') || text.includes('292,000') || /292/.test(text), 'shows run token usage');
    assert.ok(!text.includes('Error: tool call aborted'), 'must render SwarmRunDetail instead of generic error fallback');
  } finally {
    harness.stop();
  }
});

test('SwarmToolCard extracts runId from nested structured result fields directly', async () => {
  const snap = fullRunSnapshot();
  const timers = makeTimers();
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    return { ok: true, json: async () => ({ run: snap }) };
  };
  const harness = loadCard(fetchImpl, timers);
  try {
    harness.setProps({
      phase: 'done',
      block: {
        kind: 'result',
        isError: false,
        argsRaw: JSON.stringify({ mode: 'debate', prompt: GOAL_PROMPT }),
        content: [],
        result: { nested: { runId: snap.runId } }
      }
    });
    const tree = await harness.renderAndFlush(4);
    const text = expandStrings(tree).join(' | ');
    assert.ok(requested.some((u) => u.includes(`/swarms?id=${encodeURIComponent(snap.runId)}`)));
    assert.ok(text.includes('JUDGE VERDICT'));
  } finally {
    harness.stop();
  }
});

function collectNodes(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const n of node) collectNodes(n, out); return out; }
  if (typeof node.type === 'function') { collectNodes(node.type(node.props), out); return out; }
  out.push(node);
  if (node.props) collectNodes(node.props.children, out);
  return out;
}

test('SwarmRunDetail renders markdown headings/bold/code as React elements and bounds compact scroll heights', async () => {
  const snap = fullRunSnapshot();
  snap.synthesis.text = '## Recommendation\nUse a **hybrid loop** with `token_budget`.\n\n- First **point**\n- Second point';
  snap.agents[0].rounds[0].text = '### Round plan\n- Use **parallel** tools';
  const timers = makeTimers();
  const fetchImpl = async (url) => {
    if (url.includes('/swarms?id=')) return { ok: true, json: async () => ({ run: snap }) };
    return { ok: true, json: async () => ({ runs: [] }) };
  };
  const harness = loadCard(fetchImpl, timers);
  try {
    harness.setProps({
      phase: 'done',
      block: {
        kind: 'result',
        isError: false,
        call: { argsRaw: JSON.stringify({ mode: 'debate', prompt: GOAL_PROMPT, runId: snap.runId }) },
        result: { runId: snap.runId },
        content: [{ type: 'text', text: JSON.stringify({ runId: snap.runId }) }]
      }
    });
    const tree = await harness.renderAndFlush(6);
    const nodes = collectNodes(tree);
    const strongs = nodes.filter((n) => n.type === 'strong');
    const inlineCodes = nodes.filter((n) => n.type === 'code' && expandStrings(n).join('') === 'token_budget');
    const headings = nodes.filter((n) => n.type === 'div' && n.props.style && n.props.style.fontWeight === 700 && typeof n.props.style.fontSize === 'number');
    const bullets = nodes.filter((n) => n.type === 'li');
    assert.ok(strongs.length >= 3, `expected >=3 strong elements, got ${strongs.length}`);
    assert.ok(inlineCodes.length === 1, 'expected inline code element');
    assert.ok(headings.some((hd) => expandStrings(hd).join('') === 'Recommendation'), 'heading rendered without ## prefix');
    assert.ok(bullets.length >= 3, 'bullet items rendered as <li>');
    const leafText = expandStrings(tree).join(' | ');
    assert.ok(!leafText.includes('## Recommendation'), 'raw markdown heading marker must not appear');
    assert.ok(!leafText.includes('**hybrid'), 'raw bold marker must not appear');
    const scrollBoxes = nodes.filter((n) => n.props && n.props.style && n.props.style.overflow === 'auto' && n.props.style.maxHeight);
    assert.ok(scrollBoxes.length >= 2, 'judge and expanded round bodies have bounded heights');
    assert.ok(scrollBoxes.every((b) => b.props.style.maxHeight <= 140), `compact maxHeights must be <=140, got ${scrollBoxes.map((b) => b.props.style.maxHeight).join(',')}`);
  } finally {
    harness.stop();
  }
});
