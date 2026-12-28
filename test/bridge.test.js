import test from 'node:test';
import assert from 'node:assert/strict';
import { KimiBridge } from '../lib/bridge.js';

class MockWebSocket {
  static instances = [];
  static onCreate = null;

  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.readyState = 0;
    this.sent = [];
    this.listeners = {};
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this._emit('open', {});
    });
    MockWebSocket.onCreate?.(this);
  }

  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }

  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn);
  }

  _emit(type, ev) {
    for (const fn of [...(this.listeners[type] || [])]) fn(ev);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this._emit('close', {});
  }

  // Test helpers
  replyTo(method, result, filter) {
    for (const msg of this.sent.filter((m) => m.method === method)) {
      if (filter && !filter(msg.params, msg)) continue;
      this._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) });
    }
  }

  push(method, params) {
    this._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', method, params }) });
  }

  lastRequest(method) {
    return [...this.sent].reverse().find((m) => m.method === method);
  }
}

function setupBridge(overrides = {}) {
  MockWebSocket.instances = [];
  MockWebSocket.onCreate = null;
  const settings = {
    sessionKey: 'agent:main:main',
    turnTimeoutMs: 600000,
    thinkingLevel: '',
    model: '',
    ...overrides.settings
  };
  const bridge = new KimiBridge({
    settingsStore: { get: () => settings },
    WebSocketImpl: MockWebSocket,
    logger: { log() {}, warn() {}, error() {} },
    openTimeoutMs: 500,
    pollIntervalMs: 60,
    keepaliveIntervalMs: 60000,
    discover: overrides.discover || (async () => ({ url: 'ws://127.0.0.1:50518/control', token: 'test-secret-token-abcdef', pid: 123, agentId: 'main', source: 'state-root.lock' }))
  });
  return bridge;
}

async function autoServer(ws, state) {
  // Poll ws.sent for unhandled RPCs and auto-reply.
  const seen = new Set();
  const timer = setInterval(() => {
    for (const msg of ws.sent) {
      if (seen.has(msg.id)) continue;
      seen.add(msg.id);
      if (msg.method === 'conversations.create') {
        ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { conversation: { conversationKey: 'agent:main:main:conversation:new-1' } } }) });
      } else if (msg.method === 'conversations.send') {
        state.onSend?.(ws, msg);
        ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { accepted: true, turnId: state.turnId || 'turn-uuid-1' } }) });
      } else if (msg.method === 'conversations.getBusy') {
        ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { conversationKey: msg.params.conversationKey, busy: state.busy } }) });
      } else if (msg.method === 'conversations.getMessages') {
        ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { messages: state.messages || [] } }) });
      } else if (msg.method === 'conversations.cancel') {
        state.cancelCount = (state.cancelCount || 0) + 1;
        state.busy = false;
        ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { wasInFlight: true } }) });
      } else {
        ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) });
      }
    }
  }, 5);
  return () => clearInterval(timer);
}

test('bridge rpc correlates responses and rejects RPC errors with code', async () => {
  const bridge = setupBridge();
  const p1 = bridge.rpc('capabilities.get', {});
  const p2 = bridge.rpc('conversations.getKimiModelList', {});
  await new Promise((r) => setTimeout(r, 20));
  const ws = MockWebSocket.instances[0];
  assert.equal(ws.options.headers.Authorization, 'Bearer test-secret-token-abcdef');

  const [m1, m2] = ws.sent.filter((m) => m.method.startsWith('cap') || m.method.startsWith('conv'));
  ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: m2.id, result: { models: [{ model: 'k3-agent' }] } }) });
  ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: m1.id, error: { code: -32601, message: 'method not found' } }) });
  assert.deepEqual((await p2).models[0].model, 'k3-agent');
  await assert.rejects(p1, (err) => err.code === -32601 && err.message === 'method not found');
  bridge.dispose();
});

test('sendAndWait matches outer turnId, ignores other turns, and extracts text parts', async () => {
  const bridge = setupBridge();
  const convKey = 'agent:main:main:conversation:c1';
  const state = {
    busy: true,
    messages: [{ id: 'u1', role: 'user', parts: [{ kind: 'text', text: 'ping' }] }],
    onSend() {}
  };
  const stop = await autoServerFor(bridge, state);
  try {
    const key = await bridge.createConversation({ workspacePath: '/tmp' });
    assert.equal(key, 'agent:main:main:conversation:new-1');

    const done = bridge.sendAndWait({ conversationKey: key, text: 'ping', modelAlias: 'k3-agent', thinkingLevel: 'low' });
    await new Promise((r) => setTimeout(r, 60));
    const ws = MockWebSocket.instances[0];

    // Notification from a DIFFERENT turn on the same conversation must not finish our turn.
    ws.push('conversations.message.complete', {
      conversationKey: key,
      turnId: 'other-turn-uuid',
      message: { role: 'assistant', turnId: '0', parts: [{ kind: 'text', text: 'WRONG TURN' }] }
    });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(bridge.activeTurns.size, 1);

    // Correct turn completes via push; inner message.turnId is local "0" and must be ignored.
    state.busy = false;
    state.messages = [
      { id: 'u1', role: 'user', parts: [{ kind: 'text', text: 'ping' }] },
      { id: '0:assistant:0', role: 'assistant', turnId: '0', status: 'complete', parts: [{ kind: 'reasoning', text: 'thinking...' }, { kind: 'text', text: 'PONG' }] }
    ];
    ws.push('conversations.message.complete', {
      conversationKey: key,
      turnId: 'turn-uuid-1',
      message: state.messages[1]
    });

    const out = await done;
    assert.equal(out.status, 'completed');
    assert.equal(out.text, 'PONG');
    assert.equal(out.reasoning, 'thinking...');
    assert.equal(out.turnId, 'turn-uuid-1');
    assert.equal(out.model, 'k3-agent');

    // Check send params included modelAlias and thinkingLevel.
    const sendMsg = ws.lastRequest('conversations.send');
    assert.equal(sendMsg.params.modelAlias, 'k3-agent');
    assert.equal(sendMsg.params.thinkingLevel, 'low');
    assert.equal(bridge.activeTurns.size, 0);
  } finally {
    stop();
    bridge.dispose();
  }
});

async function autoServerFor(bridge, state) {
  // Ensure connected first so MockWebSocket instance exists.
  await bridge.ensureConnected();
  return autoServer(MockWebSocket.instances[0], state);
}

test('sendAndWait busy-poll fallback completes without terminal push and keeps only new assistant text', async () => {
  const bridge = setupBridge();
  const key = 'agent:main:main:conversation:multi';
  const state = {
    busy: false,
    messages: [
      { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'old question' }] },
      { id: 'a0', role: 'assistant', status: 'complete', parts: [{ kind: 'text', text: 'OLD ANSWER' }] }
    ],
    onSend() {
      // Simulate work starting slightly after send acceptance.
      state.busy = true;
      setTimeout(() => {
        state.busy = false;
        state.messages.push({ id: 'a1', role: 'assistant', status: 'complete', parts: [{ kind: 'text', text: 'NEW ANSWER' }] });
      }, 90);
    }
  };
  const stop = await autoServerFor(bridge, state);
  try {
    const out = await bridge.sendAndWait({ conversationKey: key, text: 'new question' });
    assert.equal(out.status, 'completed');
    assert.equal(out.text, 'NEW ANSWER');
  } finally {
    stop();
    bridge.dispose();
  }
});

test('sendAndWait timeout and abort both call conversations.cancel and return partial text', async () => {
  const bridge = setupBridge();
  const key = 'agent:main:main:conversation:slow';
  const state = { busy: true, messages: [{ id: 'a1', role: 'assistant', status: 'streaming', parts: [{ kind: 'text', text: 'partial...' }] }] };
  const stop = await autoServerFor(bridge, state);
  try {
    const timeoutOut = await bridge.sendAndWait({ conversationKey: key, text: 'slow task', timeoutMs: 250 });
    assert.equal(timeoutOut.status, 'timeout');
    assert.equal(timeoutOut.text, 'partial...');
    assert.ok((state.cancelCount || 0) >= 1);

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80).unref();
    state.cancelCount = 0;
    const abortOut = await bridge.sendAndWait({ conversationKey: key, text: 'slow task 2', signal: ac.signal });
    assert.equal(abortOut.status, 'aborted');
    assert.equal(state.cancelCount, 1);
  } finally {
    stop();
    bridge.dispose();
  }
});

test('bridge reconnects on unexpected socket close and re-reads discovery endpoint', async () => {
  let calls = 0;
  const bridge = setupBridge({
    discover: async () => {
      calls += 1;
      return { url: `ws://127.0.0.1:${50518 + calls}/control`, token: `token-${calls}-abcdefgh`, agentId: 'main' };
    }
  });
  await bridge.ensureConnected();
  assert.equal(MockWebSocket.instances[0].url, 'ws://127.0.0.1:50519/control');

  MockWebSocket.instances[0].close(); // unexpected server-side drop
  const caps = bridge.getCapabilities();
  await new Promise((r) => setTimeout(r, 20));
  const second = MockWebSocket.instances[1];
  assert.ok(second, 'second socket created');
  assert.equal(second.url, 'ws://127.0.0.1:50520/control');
  const req = second.lastRequest('capabilities.get');
  second._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: 'control.v1' } }) });
  assert.deepEqual(await caps, { protocolVersion: 'control.v1' });
  bridge.dispose();
});
