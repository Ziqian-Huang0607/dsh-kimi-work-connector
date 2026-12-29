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


import {
  extractWorkspaceCwd,
  extractToolResultsSinceHuman,
  toolParametersToJsonSchema,
  buildDshToolCatalog,
  parseDshToolCalls
} from '../lib/llm.js';

const RUN_CODE_TOOL = {
  name: 'run_code',
  description: 'Execute a TypeScript program. Bindings: bash(cmd), read(path). Return values are logged.',
  parameters: {
    code: { type: 'string', required: true, description: 'Program body' },
    description: { type: 'string', required: true, description: 'Short label' }
  }
};
const BASH_TOOL = {
  name: 'bash',
  description: 'Run a shell command',
  parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] }
};

test('tool schema conversion, catalog ordering, and tool-call parsing', () => {
  const schema = toolParametersToJsonSchema(RUN_CODE_TOOL.parameters);
  assert.equal(schema.type, 'object');
  assert.deepEqual(schema.required, ['code', 'description']);
  assert.equal(schema.properties.code.type, 'string');
  assert.equal(toolParametersToJsonSchema(BASH_TOOL.parameters).properties.command.type, 'string');

  const cat = buildDshToolCatalog([BASH_TOOL, RUN_CODE_TOOL]);
  assert.equal(cat.names[0], 'run_code', 'run_code listed first');
  assert.ok(cat.names.includes('bash'));
  assert.ok(cat.signature.length > 0);
  assert.ok(cat.text.length < 11000);

  const valid = cat.names;
  const fenced = parseDshToolCalls('Here we go:\n```dsh-tool\n{"calls":[{"name":"run_code","arguments":{"code":"console.log(6*7)","description":"mul"}}]}\n```', valid);
  assert.equal(fenced.length, 1);
  assert.equal(fenced[0].name, 'run_code');
  assert.deepEqual(JSON.parse(fenced[0].arguments), { code: 'console.log(6*7)', description: 'mul' });
  assert.ok(fenced[0].id.length > 0);

  const single = parseDshToolCalls('{"name":"bash","arguments":{"command":"pwd"}}', valid);
  assert.equal(single[0].name, 'bash');
  const strArgs = parseDshToolCalls('```dsh-tool\n[{"tool":"bash","args":"{\\"command\\":\\"ls\\"}"}]```', valid);
  assert.deepEqual(JSON.parse(strArgs[0].arguments), { command: 'ls' });

  assert.equal(parseDshToolCalls('Normal markdown answer with `code`.', valid), null);
  assert.equal(parseDshToolCalls('```dsh-tool\n{"calls":[{"name":"unknown_tool","arguments":{}}]}\n```', valid), null);
  assert.equal(parseDshToolCalls('```dsh-tool\nnot json\n```', valid), null);
});

test('workspace cwd and tool results extraction ignore runtime-context reminders', () => {
  const msgs = [
    { role: 'user', content: [{ type: 'text', text: 'Original ask' }] },
    { role: 'assistant', content: [{ type: 'tool-call', id: 'kwc-1', name: 'run_code', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'kwc-1', content: [{ type: 'text', text: 'stdout: 42' }] },
    {
      role: 'user',
      source: { kind: 'runtime-context' },
      content: [{ type: 'text', text: '<system-reminder>\nCurrent working directory: "/work/next-step-ai"\n</system-reminder>' }]
    }
  ];
  assert.equal(extractWorkspaceCwd(msgs), '/work/next-step-ai');
  assert.equal(extractLatestUserText(msgs), 'Original ask');
  const results = extractToolResultsSinceHuman(msgs);
  assert.match(results, /stdout: 42/);
  assert.ok(!results.includes('Current working directory'));

  // After a new human turn, older tool results are NOT re-sent as tool results.
  const withNewHuman = [...msgs, { role: 'user', content: [{ type: 'text', text: 'next human question' }] }];
  assert.equal(extractToolResultsSinceHuman(withNewHuman), '');
  assert.equal(extractLatestUserText(withNewHuman), 'next human question');
});

test('bridged stream emits DSH tool-calls, feeds tool results back, and replays retries idempotently', async () => {
  let turn = 0;
  const { deps, state } = makeDeps({
    bridge: {
      async sendAndWait(opts) {
        turn += 1;
        opts.onProgress?.({ reasoning: 'planning', text: '```dsh-tool partial json' });
        if (turn === 1) {
          return {
            status: 'completed',
            text: '```dsh-tool\n{"calls":[{"name":"run_code","arguments":{"code":"console.log(42)","description":"Print 42"}}]}\n```',
            reasoning: 'planning',
            usage: { inputTotal: 200, output: 40, totalTokens: 240 }
          };
        }
        return { status: 'completed', text: 'The script printed 42.', reasoning: '' };
      }
    }
  });
  const adapter = createKimiLlmAdapter(deps);

  const baseMsgs = [
    { role: 'user', content: [{ type: 'text', text: 'Compute with run_code' }] },
    {
      role: 'user',
      source: { kind: 'runtime-context' },
      content: [{ type: 'text', text: '<system-reminder>Current working directory: "/work/next-step-ai"</system-reminder>' }]
    }
  ];
  const collect = async (messages) => {
    const out = [];
    for await (const c of adapter.stream({ model: 'k3d2-flash', tools: [RUN_CODE_TOOL], messages })) out.push(c);
    return out;
  };

  const step1 = await collect(baseMsgs);
  assert.equal(turn, 1);
  assert.equal(step1.at(-1).type, 'finish');
  assert.deepEqual(step1.at(-1).reason, { kind: 'tool-calls' });
  assert.ok(!step1.some((c) => c.type === 'text-delta' && c.text.includes('dsh-tool')), 'raw tool JSON never leaks as text');
  const tcEnd = step1.find((c) => c.type === 'block-end' && c.block.type === 'tool-call');
  assert.ok(tcEnd, 'tool-call block-end emitted');
  assert.equal(tcEnd.block.name, 'run_code');
  assert.equal(JSON.parse(tcEnd.block.arguments).code, 'console.log(42)');
  const tcDelta = step1.find((c) => c.type === 'tool-call-delta');
  assert.equal(tcDelta.id, tcEnd.block.id);
  assert.equal(tcDelta.name, 'run_code');
  assert.equal(tcDelta.argumentsDelta, tcEnd.block.arguments);

  // Retry of exact same request replays cached tool call without re-calling Kimi.
  const retry1 = await collect(baseMsgs);
  assert.equal(turn, 1, 'duplicate request replayed from cache');
  assert.deepEqual(retry1.at(-1).reason, { kind: 'tool-calls' });
  const tcEnd2 = retry1.find((c) => c.type === 'block-end' && c.block.type === 'tool-call');
  assert.equal(tcEnd2.block.id, tcEnd.block.id);

  // Step 2: DSH executed run_code and appended tool result + runtime reminder.
  const step2Msgs = [
    ...baseMsgs,
    { role: 'assistant', content: [{ type: 'tool-call', id: tcEnd.block.id, name: 'run_code', arguments: tcEnd.block.arguments }] },
    { role: 'tool', toolCallId: tcEnd.block.id, name: 'run_code', content: [{ type: 'text', text: 'stdout: 42' }] },
    baseMsgs[1]
  ];
  const step2 = await collect(step2Msgs);
  assert.equal(turn, 2);
  assert.equal(step2.at(-1).reason.kind, 'stop');
  assert.ok(step2.some((c) => c.type === 'text-delta' && c.text === 'The script printed 42.'));
  assert.equal(state.created.length, 1, 'tool loop reuses one Kimi conversation');
  assert.match(state.sent[1].text, /stdout: 42/, 'tool result text forwarded to Kimi');
  assert.ok(!state.sent[1].text.includes('<system-reminder>'), 'runtime reminders excluded from tool prompt');
  assert.match(state.created[0].clientInstructions, /\/work\/next-step-ai/, 'DSH workspace cwd used for Kimi workspace');
  assert.match(state.created[0].clientInstructions, /DSH NATIVE TOOL BRIDGE/);
  assert.match(state.created[0].clientInstructions, /run_code/);

  // Hallucinated / unknown tool names fall back to plain text completion.
  const unknownDeps = makeDeps({
    bridge: { async sendAndWait() { return { status: 'completed', text: '```dsh-tool\n{"calls":[{"name":"not_real","arguments":{}}]}\n```' }; } }
  });
  const adapter2 = createKimiLlmAdapter(unknownDeps.deps);
  const out2 = [];
  for await (const c of adapter2.stream({ model: 'k3d2-flash', tools: [BASH_TOOL], messages: [{ role: 'user', content: 'hi' }] })) out2.push(c);
  assert.equal(out2.at(-1).reason.kind, 'stop');
  assert.ok(!out2.some((c) => c.type === 'tool-call-delta'));
});

test('llmToolMode native ignores offered DSH tools and runs Kimi native tools', async () => {
  const store = {
    get: () => ({ defaultWorkspace: '/tmp', llmToolMode: 'native' }),
    getSessionConversation: () => undefined,
    setSessionConversation: () => {},
    clearSessionConversation: () => {}
  };
  const { deps, state } = makeDeps({
    store,
    bridge: { async sendAndWait(opts) { return { status: 'completed', text: 'native answer' }; } }
  });
  const adapter = createKimiLlmAdapter(deps);
  const out = [];
  for await (const c of adapter.stream({ model: 'k3d2-flash', tools: [RUN_CODE_TOOL], messages: [{ role: 'user', content: 'hi' }] })) out.push(c);
  assert.equal(out.at(-1).reason.kind, 'stop');
  assert.equal(state.sent[0].text, 'hi');
  assert.ok(!state.created[0].clientInstructions.includes('DSH NATIVE TOOL BRIDGE'));
});


test('persisted pre-bridge conversations are replaced with bridge-enabled ones when tools appear', async () => {
  const { deps, state } = makeDeps({
    store: {
      get: () => ({ defaultWorkspace: '/work/ws', llmToolMode: 'auto' }),
      getSessionConversation: (k) => state.sessionMap[k],
      setSessionConversation: (k, v) => { state.sessionMap[k] = v; },
      clearSessionConversation: (k) => { delete state.sessionMap[k]; },
      sessionMap: { 'llm:/work/ws': 'agent:main:main:conversation:legacy-native' }
    }
  });
  const adapter = createKimiLlmAdapter(deps);
  const msgs = [
    { role: 'user', content: 'run ls' },
    { role: 'user', source: { kind: 'runtime-context' }, content: 'Current working directory: "/work/ws"' }
  ];
  const out = [];
  for await (const c of adapter.stream({ model: 'k3d2-flash', tools: [RUN_CODE_TOOL], messages: msgs })) out.push(c);
  assert.equal(state.created.length, 1, 'legacy native-instruction conversation replaced');
  assert.match(state.created[0].clientInstructions, /DSH NATIVE TOOL BRIDGE/);
  assert.notEqual(state.sent[0].conversationKey, 'agent:main:main:conversation:legacy-native');
  assert.equal(state.sessionMap['llm:/work/ws'], state.created[0].key);
  void out;

  // Switching tool mode back to native also replaces the bridge conversation.
  deps.store.get = () => ({ defaultWorkspace: '/work/ws', llmToolMode: 'native' });
  for await (const c of adapter.stream({ model: 'k3d2-flash', tools: [RUN_CODE_TOOL], messages: [...msgs, { role: 'user', content: 'now native' }] })) void c;
  assert.equal(state.created.length, 2, 'mode switch native creates fresh native conversation');
  assert.ok(!state.created[1].clientInstructions.includes('DSH NATIVE TOOL BRIDGE'));
});

test('parseDshToolCalls accepts known tool calls inside plain json fences but not examples', async () => {
  const { parseDshToolCalls } = await import('../lib/llm.js');
  const valid = ['run_code'];
  assert.deepEqual(
    parseDshToolCalls('```json\n{"name":"run_code","arguments":{"code":"1+1"}}\n```', valid)?.[0]?.name,
    'run_code'
  );
  assert.equal(parseDshToolCalls('Example:\n```json\n{"name":"run_code"}\n```', valid), null);
  assert.equal(parseDshToolCalls('Example:\n```json\n{"name":"other","arguments":{}}\n```', valid), null);
});
