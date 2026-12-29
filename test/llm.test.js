import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createKimiLlmAdapter,
  extractLatestUserText,
  buildHandoffPrompt,
  buildClientInstructions,
  KIMI_LLM_PROVIDER
} from '../lib/llm.js';

function makeDeps(overrides = {}) {
  const state = { deleted: [], created: [], sent: [], modelsCalls: 0, leases: 0, leaseReleases: 0, sessionMap: {} };
  const bridge = {
    models: null,
    async getModels() {
      state.modelsCalls += 1;
      return {
        models: [
          { model: 'k3-agent', maxContextSize: 262144, capabilities: ['thinking'], supportEfforts: ['low', 'high', 'max'], defaultEffort: 'max' },
          { model: 'k3d2-flash', maxContextSize: 262144, capabilities: ['thinking'], supportEfforts: ['low', 'high', 'max'], defaultEffort: 'high' }
        ]
      };
    },
    async createConversation(opts) {
      const key = `agent:main:main:conversation:fake-${state.created.length + 1}`;
      state.created.push({ ...opts, key });
      return key;
    },
    acquireAutoApprove() {
      state.leases += 1;
      return () => {
        state.leaseReleases += 1;
      };
    },
    async sendAndWait(opts) {
      state.sent.push(opts);
      return { status: 'completed', text: 'ok', reasoning: '', conversationKey: opts.conversationKey };
    },
    async deleteConversation(key) {
      state.deleted.push(key);
      return { deleted: true };
    },
    ...overrides.bridge
  };
  if (overrides.bridge?.sendAndWait) {
    const customSend = overrides.bridge.sendAndWait;
    bridge.sendAndWait = (opts) => {
      state.sent.push(opts);
      return customSend(opts);
    };
  }
  const store = overrides.store || {
    get: () => ({ defaultWorkspace: '/tmp', model: '', thinkingLevel: '', turnTimeoutMs: 600000, permissionMode: '' }),
    getSessionConversation: (k) => state.sessionMap[k],
    setSessionConversation: (k, v) => { state.sessionMap[k] = v; },
    clearSessionConversation: (k) => { delete state.sessionMap[k]; }
  };
  return { deps: { bridge, store }, state };
}

test('providerInfo and listModels return DSH-valid metadata and fallback when RPC fails', async () => {
  const adapter = createKimiLlmAdapter(makeDeps().deps);
  assert.deepEqual(adapter.providerInfo(KIMI_LLM_PROVIDER), { id: 'kimi-work', name: 'Kimi Work' });

  const models = await adapter.listModels('kimi-work');
  assert.deepEqual(models.map((m) => m.id), ['k3-agent', 'k3d2-flash']);
  for (const m of models) {
    assert.equal(m.provider, 'kimi-work');
    assert.equal(typeof m.name, 'string');
    assert.ok(m.name.length > 0);
  }

  const failing = createKimiLlmAdapter(makeDeps({
    bridge: {
      models: { models: [{ model: 'cached-only', maxContextSize: 128000 }] },
      async getModels() { throw new Error('kimi offline'); }
    }
  }).deps);
  const cached = await failing.listModels('kimi-work');
  assert.ok(cached.some((m) => m.id === 'cached-only'));

  const offline = createKimiLlmAdapter(makeDeps({
    bridge: { models: null, async getModels() { throw new Error('kimi offline'); } }
  }).deps);
  const fallback = await offline.listModels('kimi-work');
  assert.ok(fallback.length > 0);
  assert.ok(fallback.every((m) => m.provider === 'kimi-work' && m.name.length > 0));
});

test('resolveModel satisfies DSH normalizeModelInfo constraints', async () => {
  const adapter = createKimiLlmAdapter(makeDeps().deps);
  await adapter.listModels('kimi-work');
  for (const id of ['k3-agent', 'k3d2-flash', 'unknown-future-model']) {
    const info = await adapter.resolveModel('kimi-work', id);
    assert.equal(info.provider, 'kimi-work');
    assert.equal(info.id, id);
    assert.ok(Number.isInteger(info.context.contextWindow) && info.context.contextWindow > 0);
    if (info.reasoning !== undefined) {
      assert.ok(info.reasoning.efforts.length > 0);
      const ids = new Set();
      for (const e of info.reasoning.efforts) {
        assert.ok(e.id && typeof e.name === 'string' && e.name.length > 0);
        assert.ok(!ids.has(e.id));
        ids.add(e.id);
      }
      if (info.reasoning.defaultEffort !== undefined) assert.ok(ids.has(info.reasoning.defaultEffort));
    }
  }
});

test('stream keeps one persistent conversation per workspace, auto-approves tools, and emits usage', async () => {
  let calls = 0;
  const { deps, state } = makeDeps({
    bridge: {
      async sendAndWait(opts) {
        calls += 1;
        opts.onProgress?.({ reasoning: 'think', text: '' });
        opts.onProgress?.({ reasoning: 'thinking!', text: 'Hel' });
        opts.onProgress?.({ reasoning: 'thinking!', text: `Reply ${calls}` });
        return {
          status: 'completed',
          text: `Reply ${calls}`,
          reasoning: 'thinking!',
          conversationKey: opts.conversationKey,
          usage: { inputTotal: 120, output: 15, totalTokens: 135, inputCacheRead: 40 }
        };
      }
    }
  });
  const adapter = createKimiLlmAdapter(deps);

  const runOnce = async (userText, prevText) => {
    const prepared = await adapter.prepareCall('kimi-work', 'k3d2-flash');
    const chunks = [];
    const msgs = [];
    if (prevText) msgs.push({ role: 'user', content: prevText }, { role: 'assistant', content: prevText });
    msgs.push({ role: 'user', content: [{ type: 'text', text: userText }] });
    msgs.push({ role: 'user', source: { kind: 'model-selection' }, content: [{ type: 'text', text: '[model changed: notice]' }] });
    for await (const c of prepared.stream({ provider: 'kimi-work', model: 'k3d2-flash', reasoningEffort: 'high', messages: msgs })) {
      chunks.push(c);
    }
    return chunks;
  };

  const c1 = await runOnce('Do the task', null);
  const c2 = await runOnce('continue', 'Do the task');

  for (const chunks of [c1, c2]) {
    assert.equal(chunks.at(-1).type, 'finish');
    assert.deepEqual(chunks.at(-1).reason, { kind: 'stop' });
    assert.equal(chunks.at(-2).type, 'usage');
    assert.deepEqual(chunks.at(-2).usage, { inputTokens: 120, outputTokens: 15, totalTokens: 135, cacheReadTokens: 40 });
    const open = new Set();
    const textByIndex = new Map();
    for (const c of chunks) {
      if (c.type === 'block-start') { assert.ok(!open.has(c.index)); open.add(c.index); textByIndex.set(c.index, ''); }
      else if (c.type === 'reasoning-delta' || c.type === 'text-delta') {
        assert.ok(open.has(c.index));
        textByIndex.set(c.index, textByIndex.get(c.index) + c.text);
      } else if (c.type === 'block-end') { assert.ok(open.has(c.index)); assert.equal(textByIndex.get(c.index), c.block.text); open.delete(c.index); }
    }
    assert.equal(open.size, 0);
  }

  assert.equal(calls, 2);
  assert.equal(state.created.length, 1, 'reuses one Kimi conversation per workspace');
  assert.deepEqual(state.deleted, [], 'keeps conversation alive for multi-turn memory');
  assert.equal(state.sent[0].text, 'Do the task');
  assert.equal(state.sent[1].text, 'continue', 'follow-up sends only the plain user message');
  assert.equal(state.sent[0].permissionMode, 'auto');
  assert.equal(state.sent[0].thinkingLevel, 'high');
  assert.match(state.created[0].sessionKey, /^agent:main:dsh-kwc-/);
  assert.notEqual(state.created[0].sessionKey, 'agent:main:main');
  assert.match(state.created[0].clientInstructions, /\/tmp/);
  assert.equal(state.leases, 2);
  assert.equal(state.leaseReleases, 2);

  await adapter.dispose();
  assert.deepEqual(state.deleted, ['agent:main:main:conversation:fake-1']);
});

test('isolated sessionKeys are distinct per workspace and never use main session key', async () => {
  const { deps, state } = makeDeps();
  const adapter = createKimiLlmAdapter(deps);
  await (async () => { for await (const _ of adapter.stream({ model: 'k3d2-flash', messages: [{ role: 'user', content: 'a' }] })) void _; })();
  await adapter.dispose();
  assert.equal(state.created.length, 1);
  assert.ok(!state.created[0].sessionKey.endsWith(':main'));
});

test('stream retries once on transient fetch failed with fresh conversation and throws clear error otherwise', async () => {
  let calls = 0;
  const flaky = makeDeps({
    bridge: {
      async sendAndWait() {
        calls += 1;
        if (calls === 1) return { status: 'error', error: 'fetch failed' };
        return { status: 'completed', text: 'recovered' };
      }
    }
  });
  const adapter = createKimiLlmAdapter(flaky.deps);
  const out = [];
  for await (const c of adapter.stream({ model: 'k3d2-flash', messages: [{ role: 'user', content: 'hi' }] })) out.push(c);
  assert.equal(calls, 2);
  assert.equal(flaky.state.created.length, 2, 'transient fetch failure uses a fresh kernel session');
  assert.ok(out.some((c) => c.type === 'text-delta' && c.text === 'recovered'));

  const boom = makeDeps({ bridge: { async sendAndWait() { return { status: 'error', error: 'boom' }; } } });
  const adapter2 = createKimiLlmAdapter(boom.deps);
  await assert.rejects(async () => {
    for await (const _ of adapter2.stream({ model: 'k3-agent', messages: [{ role: 'user', content: 'hi' }] })) void _;
  }, /Kimi Work turn error: boom/);

  // Pre-aborted signal never creates a conversation.
  const preAborted = makeDeps();
  const adapter3 = createKimiLlmAdapter(preAborted.deps);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(async () => {
    for await (const _ of adapter3.stream({ model: 'k3-agent', signal: ac.signal, messages: [{ role: 'user', content: 'hi' }] })) void _;
  });
  assert.equal(preAborted.state.created.length, 0);
});

test('prompt helpers ignore model-change notices and bound handoff context', () => {
  const latest = extractLatestUserText([
    { role: 'user', content: [{ type: 'text', text: 'Real ask' }] },
    { role: 'user', source: { kind: 'model-selection' }, content: [{ type: 'text', text: '[model changed: a -> b]' }] }
  ]);
  assert.equal(latest, 'Real ask');

  const bigSys = 'S'.repeat(150000);
  const msgs = [
    { role: 'system', content: [{ type: 'text', text: bigSys }] },
    { role: 'user', content: [{ type: 'text', text: 'First question' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'First answer' }] },
    { role: 'user', content: [{ type: 'text', text: 'continue' }] }
  ];
  const handoff = buildHandoffPrompt(msgs, 'continue');
  assert.ok(handoff.length < 25000);
  assert.ok(!handoff.includes(bigSys.slice(0, 500)));
  assert.match(handoff, /First answer/);
  assert.match(handoff, /Latest user message:\ncontinue/);

  const single = buildHandoffPrompt([{ role: 'user', content: 'Only message' }], 'Only message');
  assert.equal(single, 'Only message');
  assert.match(buildClientInstructions('/work/dir'), /\/work\/dir/);
});
