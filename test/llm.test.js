import test from 'node:test';
import assert from 'node:assert/strict';
import { createKimiLlmAdapter, buildPromptFromMessages, KIMI_LLM_PROVIDER } from '../lib/llm.js';

function makeDeps(overrides = {}) {
  const state = { deleted: [], created: [], sent: [], modelsCalls: 0 };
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
    async createConversation({ workspacePath }) {
      const key = `agent:main:main:conversation:fake-${state.created.length + 1}`;
      state.created.push({ key, workspacePath });
      return key;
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
  const store = overrides.store || {
    get: () => ({ defaultWorkspace: '/tmp', model: '', thinkingLevel: '', turnTimeoutMs: 600000 })
  };
  if (overrides.bridge?.sendAndWait) {
    const customSend = overrides.bridge.sendAndWait;
    bridge.sendAndWait = (opts) => {
      state.sent.push(opts);
      return customSend(opts);
    };
  }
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
    assert.equal(typeof info.name, 'string');
    assert.ok(info.name.length > 0);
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

test('stream emits ordered reasoning/text deltas, block-end, and stop finish; cleans up conversation', async () => {
  let calls = 0;
  const { deps, state } = makeDeps({
    bridge: {
      async sendAndWait(opts) {
        calls += 1;
        opts.onProgress?.({ reasoning: 'think', text: '' });
        opts.onProgress?.({ reasoning: 'thinking!', text: 'Hel' });
        opts.onProgress?.({ reasoning: 'thinking!', text: 'Hello world' });
        return { status: 'completed', text: 'Hello world', reasoning: 'thinking!' };
      }
    }
  });
  const adapter = createKimiLlmAdapter(deps);
  const prepared = await adapter.prepareCall('kimi-work', 'k3d2-flash');
  const chunks = [];
  for await (const c of prepared.stream({
    provider: 'kimi-work',
    model: 'k3d2-flash',
    reasoningEffort: 'high',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Say hello' }] }]
  })) chunks.push(c);

  assert.equal(chunks.at(-1).type, 'finish');
  assert.deepEqual(chunks.at(-1).reason, { kind: 'stop' });
  assert.ok(!chunks.some((c) => c.type === '__settled'));

  // Verify monotonic block-open/delta/end structure and assemble with BlockAssembler-like fold.
  const open = new Set();
  const textByIndex = new Map();
  let text = '';
  let reasoning = '';
  for (const c of chunks) {
    if (c.type === 'block-start') {
      assert.ok(!open.has(c.index));
      open.add(c.index);
      textByIndex.set(c.index, '');
    } else if (c.type === 'reasoning-delta' || c.type === 'text-delta') {
      assert.ok(open.has(c.index));
      const prev = textByIndex.get(c.index);
      textByIndex.set(c.index, prev + c.text);
      if (c.type === 'reasoning-delta') reasoning += c.text;
      else text += c.text;
    } else if (c.type === 'block-end') {
      assert.ok(open.has(c.index));
      assert.equal(textByIndex.get(c.index), c.block.text);
      open.delete(c.index);
    }
  }
  assert.equal(open.size, 0);
  assert.equal(reasoning, 'thinking!');
  assert.equal(text, 'Hello world');

  assert.equal(calls, 1);
  assert.equal(state.sent[0].modelAlias, 'k3d2-flash');
  assert.equal(state.sent[0].thinkingLevel, 'high');
  assert.match(state.sent[0].text, /Say hello/);
  assert.deepEqual(state.deleted, ['agent:main:main:conversation:fake-1']);
});

test('stream throws on Kimi error/aborted status and always deletes temp conversation', async () => {
  for (const result of [
    { status: 'error', error: 'boom' },
    { status: 'aborted', text: '' },
    { status: 'cancelled', text: '' }
  ]) {
    const { deps, state } = makeDeps({ bridge: { async sendAndWait() { return result; } } });
    const adapter = createKimiLlmAdapter(deps);
    await assert.rejects(async () => {
      for await (const _ of adapter.stream({ model: 'k3-agent', messages: [{ role: 'user', content: 'hi' }] })) void _;
    });
    assert.equal(state.deleted.length, 1);
  }

  // Aborted signal before start does not create a Kimi conversation.
  const preAborted = makeDeps();
  const adapter = createKimiLlmAdapter(preAborted.deps);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(async () => {
    for await (const _ of adapter.stream({ model: 'k3-agent', signal: ac.signal, messages: [{ role: 'user', content: 'hi' }] })) void _;
  });
  assert.equal(preAborted.state.created.length, 0);
  assert.equal(preAborted.state.deleted.length, 0);
});

test('buildPromptFromMessages includes system instructions, history roles, and bounded latest user text', () => {
  const prompt = buildPromptFromMessages([
    { role: 'system', content: [{ type: 'text', text: 'SYS-RULES' }] },
    { role: 'user', content: [{ type: 'text', text: 'First question' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'First answer' }] },
    { role: 'user', content: [{ type: 'text', text: 'Second question' }] }
  ], 'EXTRA-SYS');
  assert.match(prompt, /SYS-RULES/);
  assert.match(prompt, /EXTRA-SYS/);
  assert.match(prompt, /User:\nFirst question/);
  assert.match(prompt, /Assistant:\nFirst answer/);
  assert.match(prompt, /Second question/);

  const single = buildPromptFromMessages([{ role: 'user', content: [{ type: 'text', text: 'Only message' }] }]);
  assert.match(single, /^Only message\n/);
});
