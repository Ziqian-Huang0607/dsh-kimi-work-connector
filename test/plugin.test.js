import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnectorTools, ASK_TOOL_NAME, STATUS_TOOL_NAME, CONVERSATIONS_TOOL_NAME, CANCEL_TOOL_NAME } from '../lib/tools.js';
import { USAGE_TOOL_NAME } from '../lib/usage-tools.js';
import { createKimiSubagentProvider, KIMI_SUBAGENT_PROVIDER } from '../lib/subagent.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('package.json and cordis.patch.yml declare a valid DSH bundle with no build scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-kimi-work-connector');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.main, 'lib/index.js');
  assert.equal(pkg.exports['./client'], './lib/client.js');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.engines.node, '^22.19.0 || >=24.0.0');
  for (const script of ['prepare', 'prepack', 'postinstall', 'install', 'preinstall']) {
    assert.equal(pkg.scripts[script], undefined, `must not declare lifecycle build script ${script}`);
  }
  assert.equal(pkg.dependencies, undefined);

  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8');
  assert.match(patch, /name: dsh-kimi-work-connector/);
  assert.match(patch, /provider: kimi-work/);
  assert.match(patch, /toolName: subagent_kimi_work/);
  assert.match(patch, /maxDepth: provider-managed/);

  for (const file of ['README.md', 'README.zh.md', 'LICENSE', 'CHANGELOG.md', ...pkg.files.filter((f) => f.endsWith('.js'))]) {
    // lib is a directory; check existence
    assert.ok(fs.existsSync(path.join(root, file)), `expected ${file} to exist`);
  }
});

test('tools and subagent provider have DSH-compatible definitions and canonical outputs', async () => {
  const calls = [];
  const fakeBridge = {
    async createConversation({ workspacePath }) { calls.push(['create', workspacePath]); return 'agent:main:main:conversation:test-1'; },
    async sendAndWait(opts) { calls.push(['send', opts]); return { status: 'completed', text: 'hello from kimi', conversationKey: opts.conversationKey, turnId: 't1', durationMs: 123 }; },
    async getStatus() { return { connected: true, endpoint: { url: 'ws://127.0.0.1:1234/control', pid: 42, agentId: 'main' }, protocolVersion: 'control.v1', models: [{ model: 'k3-agent' }], activeTurns: [] }; },
    async getModels() { return { models: [{ model: 'k3-agent' }] }; },
    async listConversations() { return [{ conversationKey: 'agent:main:main:conversation:test-1', title: 'Demo' }]; },
    async getMessages() { return [{ id: '1', role: 'assistant', status: 'complete', parts: [{ kind: 'text', text: 'hi' }] }]; },
    async cancelConversation(key) { return { wasInFlight: true }; },
    async deleteConversation(key) { return { deleted: true }; }
  };
  const fakeStore = {
    get: () => ({ continueConversations: true, turnTimeoutMs: 600000, model: '', thinkingLevel: '', defaultWorkspace: '' }),
    getSessionConversation: () => undefined,
    setSessionConversation: (k, v) => { fakeStore.lastMapping = [k, v]; },
    clearSessionConversation: () => {}
  };
  const tools = createConnectorTools({ bridge: fakeBridge, store: fakeStore });
  assert.deepEqual(tools.map((t) => t.name), [ASK_TOOL_NAME, STATUS_TOOL_NAME, CONVERSATIONS_TOOL_NAME, CANCEL_TOOL_NAME, 'kimi_swarm', 'kimi_swarm_status', 'kimi_swarm_control', USAGE_TOOL_NAME, 'kimi_memory_sync']);
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string');
    assert.equal(tool.parameters.type, 'object');
    assert.equal(typeof tool.output.render, 'function');
    // DSH's createSuccessResult expects output.render to return an array of content blocks.
    if (tool.name === 'kimi_work_usage' || tool.name === 'kimi_memory_sync' || tool.name === 'kimi_work_cancel') {
      const sample = tool.name === 'kimi_work_usage'
        ? { ok: true, usage: null, credits: null }
        : tool.name === 'kimi_memory_sync'
          ? { ok: true, target: 'kimi', facts: 1, stats: { addedItems: 1 } }
          : { cancelled: false, message: 'noop' };
      const out = tool.output.render({}, sample);
      assert.ok(Array.isArray(out) && out.length > 0 && out.every((b) => b && b.type === 'text' && typeof b.text === 'string'), `${tool.name} render returns text content blocks`);
    }
    assert.equal(typeof tool.execute, 'function');
    JSON.stringify(tool.parameters);
    JSON.stringify(tool.output.schema);
  }

  const ask = tools[0];
  const askOut = await ask.execute({ prompt: 'Say hi', ephemeral: true }, { signal: new AbortController().signal });
  assert.equal(askOut.status, 'completed');
  assert.equal(askOut.text, 'hello from kimi');
  assert.equal(askOut.conversationKey, 'agent:main:main:conversation:test-1');
  const rendered = ask.output.render({}, askOut);
  assert.ok(Array.isArray(rendered) && rendered[0].type === 'text' && rendered[0].text.includes('hello from kimi'));

  await assert.rejects(ask.execute({ prompt: '' }, {}), /prompt/);
  await assert.rejects(ask.execute({ prompt: 'x', bogus: 1 }, {}), /Unknown argument/);

  const statusOut = await tools[1].execute({ include_conversations: true }, {});
  assert.equal(statusOut.connected, true);
  assert.equal(tools[1].output.render({}, statusOut)[0].type, 'text');

  const listOut = await tools[2].execute({ action: 'list' }, {});
  assert.equal(listOut.count, 1);
  const msgOut = await tools[2].execute({ action: 'messages', conversation_key: 'k1' }, {});
  assert.equal(msgOut.messages[0].text, 'hi');
  await assert.rejects(tools[2].execute({ action: 'messages' }, {}), /conversation_key/);

  const cancelOut = await tools[3].execute({ conversation_key: 'k1' }, {});
  assert.equal(cancelOut.cancelled, true);

  // Subagent provider contract
  const provider = createKimiSubagentProvider({ bridge: fakeBridge, store: fakeStore });
  assert.equal(provider.name, KIMI_SUBAGENT_PROVIDER);
  assert.equal(provider.capabilities.agentPreset, false);
  assert.equal(provider.capabilities.agentOptions, true);
  assert.equal(provider.inheritsParentContext, false);
  assert.notEqual(provider.continuable, true);
  const run = await provider.start({ prompt: [{ type: 'text', text: 'delegate this' }], cwd: '/tmp', signal: new AbortController().signal });
  assert.equal(typeof run.id, 'string');
  const res = await run.result;
  assert.equal(res.stopReason, 'completed');
  assert.deepEqual(res.output, [{ type: 'text', text: 'hello from kimi' }]);
  await run.dispose();
});

test('lib/client.js parses as script and registers settings.section via lazy-CJS loader', () => {
  const code = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');
  new vm.Script(code, { filename: 'client.js' });

  const registered = [];
  let loadedModule = null;
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    useState: (v) => [v, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn
  };
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          assert.equal(entry.id, 'dsh-kimi-work-connector');
          loadedModule = entry.factory((name) => {
            assert.equal(name, 'react');
            return fakeReact;
          });
        }
      }
    },
    console: { error(...args) { throw new Error('unexpected console.error: ' + args.join(' ')); }, warn() {} },
    URL,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    fetch: async () => ({ ok: true, json: async () => ({}) })
  };
  vm.runInNewContext(code, sandbox, { filename: 'client.js' });
  assert.ok(loadedModule);
  assert.deepEqual(Array.from(loadedModule.inject), ['slots', 'locale']);
  assert.equal(typeof loadedModule.apply, 'function');

  const fakeCtx = {
    effect(fn) { const d = fn(); return d; },
    locale: {
      register(ns, dict) { registered.push(['locale', ns, Object.keys(dict.zh).length > 0 && Object.keys(dict.en).length > 0]); return () => {}; },
      bind() { return (k) => k; }
    },
    slots: {
      inject(name, fn) { assert.ok(['settings.section', 'tool.call.toolview'].includes(name)); const d = fn(); return d; },
      register(descriptor, component) {
        registered.push(['slot', descriptor.name, descriptor.id || descriptor.key, typeof component === 'function', typeof descriptor.label === 'function' ? descriptor.label() : descriptor.key]);
        return () => {};
      }
    }
  };
  loadedModule.apply(fakeCtx);
  const slotRow = registered.find((r) => r[0] === 'slot');
  assert.deepEqual(slotRow.slice(0, 5), ['slot', 'settings.section', 'kimi-work-connector', true, 'nav']);
  const toolSlot = registered.find((r) => r[0] === 'slot' && r[1] === 'tool.call.toolview');
  assert.ok(toolSlot, 'kimi_swarm tool.call.toolview slot must be registered');
  assert.equal(toolSlot[2], 'kimi_swarm');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-tool'), true);
});
