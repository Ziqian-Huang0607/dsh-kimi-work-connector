import test from 'node:test';
import assert from 'node:assert/strict';
import { KimiBridge } from '../lib/bridge.js';

class MockWebSocket {
  static instances = [];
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
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  _emit(type, ev) { for (const fn of [...(this.listeners[type] || [])]) fn(ev); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this._emit('close', {}); }
  push(method, params) { this._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', method, params }) }); }
  respond(id, result) { this._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id, result }) }); }
  replyTo(method, result, filter) {
    for (const msg of this.sent.filter((m) => m.method === method)) {
      if (filter && !filter(msg.params, msg)) continue;
      this.respond(msg.id, result);
    }
  }
}

function setupBridge() {
  MockWebSocket.instances = [];
  return new KimiBridge({
    settingsStore: { get: () => ({ sessionKey: 'agent:main:main', turnTimeoutMs: 600000, thinkingLevel: '', model: '' }) },
    WebSocketImpl: MockWebSocket,
    logger: { log() {}, warn() {}, error() {} },
    openTimeoutMs: 500,
    pollIntervalMs: 40,
    keepaliveIntervalMs: 60000,
    discover: async () => ({ url: 'ws://127.0.0.1:50518/control', token: 'test-secret-token-abcdef', pid: 123, agentId: 'main', source: 'state-root.lock' })
  });
}

function startAutoServer(state) {
  const seen = new Set();
  const timer = setInterval(() => {
    const ws = MockWebSocket.instances[0];
    if (!ws) return;
    for (const msg of ws.sent) {
      if (!msg.method || seen.has(msg.id)) continue;
      seen.add(msg.id);
      if (msg.method === 'conversations.create') {
        ws.respond(msg.id, { conversation: { conversationKey: `agent:main:main:conversation:${state.createdCount = (state.createdCount || 0) + 1}` } });
      } else if (msg.method === 'conversations.fork') {
        ws.respond(msg.id, { conversation: { conversationKey: 'agent:main:main:conversation:forked-9' } });
      } else if (msg.method === 'conversations.steer') {
        ws.respond(msg.id, { steered: true });
      } else if (msg.method === 'conversations.send') {
        state.onSend?.(ws, msg);
        ws.respond(msg.id, { accepted: true, turnId: state.turnId || 'turn-swarm-1' });
      } else if (msg.method === 'conversations.getBusy') {
        ws.respond(msg.id, { busy: state.busy ?? false });
      } else if (msg.method === 'conversations.getMessages') {
        ws.respond(msg.id, { messages: state.messages || [] });
      } else if (msg.method === 'conversations.delete') {
        ws.respond(msg.id, { deleted: true });
      } else {
        ws.respond(msg.id, {});
      }
    }
  }, 5);
  return () => clearInterval(timer);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('sendAndWait sends permissionMode and agentSwarm and returns merged native subagent records', async () => {
  const bridge = setupBridge();
  const key = 'agent:main:main:conversation:swarm-leader';
  const state = {
    busy: true,
    messages: [{ id: 'u1', role: 'assistant', parts: [{ kind: 'text', text: 'old' }] }],
    onSend(ws) {
      setTimeout(() => {
        ws.push('conversations.message.snapshot', {
          conversationKey: key,
          turnId: 'turn-swarm-1',
          message: {
            role: 'assistant',
            parts: [
              { kind: 'text', text: 'Delegating...' },
              { kind: 'subagents', parentToolCallId: 'ptc-1', subagents: [
                { id: 'sa-2', phase: 'running', description: 'B', swarmIndex: 1 },
                { id: 'sa-1', phase: 'running', description: 'A', swarmIndex: 0 }
              ] }
            ]
          }
        });
        setTimeout(() => {
          state.busy = false;
          state.messages = [
            { id: 'u1', role: 'assistant', parts: [{ kind: 'text', text: 'old' }] },
            {
              id: 'a-final',
              role: 'assistant',
              parts: [
                { kind: 'text', text: 'Swarm complete ALPHA-7' },
                { kind: 'subagents', parentToolCallId: 'ptc-1', subagents: [
                  { id: 'sa-1', phase: 'completed', description: 'A', summary: 'done A', swarmIndex: 0 },
                  { id: 'sa-2', phase: 'completed', description: 'B', summary: 'done B', swarmIndex: 1 }
                ] }
              ]
            }
          ];
          ws.push('conversations.message.complete', {
            conversationKey: key,
            turnId: 'turn-swarm-1',
            message: state.messages[1]
          });
        }, 40);
      }, 20);
    }
  };
  const stop = startAutoServer(state);
  try {
    const res = await bridge.sendAndWait({
      conversationKey: key,
      text: 'Go native swarm',
      permissionMode: 'auto',
      agentSwarm: true,
      thinkingLevel: 'high'
    });
    assert.equal(res.status, 'completed');
    assert.ok(res.text.includes('ALPHA-7'));
    const sendMsg = MockWebSocket.instances[0].sent.find((m) => m.method === 'conversations.send');
    assert.equal(sendMsg.params.permissionMode, 'auto');
    assert.equal(sendMsg.params.agentSwarm, true);
    assert.equal(sendMsg.params.thinkingLevel, 'high');
    assert.equal(res.subagents.length, 2);
    assert.equal(res.subagents[0].id, 'sa-1');
    assert.equal(res.subagents[0].phase, 'completed');
    assert.equal(res.subagents[0].summary, 'done A');
    assert.equal(res.subagents[1].id, 'sa-2');
  } finally {
    stop();
    bridge.dispose();
  }
});

test('interaction.pending auto-approves only owned+leased confirmations, never questions or unleased', async () => {
  const bridge = setupBridge();
  const key = 'agent:main:main:conversation:owned-1';
  bridge.markOwned(key);
  const stop = startAutoServer({});
  try {
    // Establish socket.
    const capP = bridge.rpc('capabilities.get', {});
    await wait(30);
    const ws = MockWebSocket.instances[0];
    ws.replyTo('capabilities.get', { ok: true });
    await capP;

    const responses = () => ws.sent.filter((m) => m.method === 'interaction.respond');

    // 1. Owned but NOT leased -> ignored.
    ws.push('interaction.pending', { interaction: { id: 'ix-unleased', kind: 'confirmation', conversationKey: key } });
    await wait(25);
    assert.equal(responses().length, 0);

    // 2. Leased confirmation -> auto-confirm once per lease refcount.
    const release1 = bridge.acquireAutoApprove(key);
    const release2 = bridge.acquireAutoApprove(key);
    ws.push('interaction.pending', { interaction: { id: 'ix-1', kind: 'confirmation', context: { conversationKey: key } } });
    await wait(25);
    assert.equal(responses().length, 1);
    assert.deepEqual(responses()[0].params, { interactionId: 'ix-1', optionId: 'confirm' });

    // 3. Questions and plan-review never auto-answered even when leased.
    ws.push('interaction.pending', { interaction: { id: 'ix-q', kind: 'question', conversationKey: key } });
    ws.push('interaction.pending', { interaction: { id: 'ix-p', kind: 'plan-review', conversationKey: key } });
    await wait(25);
    assert.equal(responses().length, 1);

    // 4. Not owned (user's own Kimi window) -> ignored even if key matches lease map format.
    bridge.unmarkOwned(key);
    ws.push('interaction.pending', { interaction: { id: 'ix-notowned', kind: 'confirmation', conversationKey: key } });
    await wait(25);
    assert.equal(responses().length, 1);

    // 5. After both leases released -> ignored.
    bridge.markOwned(key);
    release1();
    release2();
    ws.push('interaction.pending', { interaction: { id: 'ix-after', kind: 'confirmation', conversationKey: key } });
    await wait(25);
    assert.equal(responses().length, 1);
  } finally {
    stop();
    bridge.dispose();
  }
});

test('server-initiated RPC requests get -32601 error reply so daemon never hangs', async () => {
  const bridge = setupBridge();
  const p = bridge.rpc('capabilities.get', {});
  await wait(30);
  const ws = MockWebSocket.instances[0];
  ws._emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: 'srv-req-1', method: 'client.customTool', params: {} }) });
  await wait(10);
  const reply = ws.sent.find((m) => m.id === 'srv-req-1' && m.error);
  assert.ok(reply, 'expected JSON-RPC error reply for server request');
  assert.equal(reply.error.code, -32601);
  ws.replyTo('capabilities.get', { ok: true });
  await p;
  bridge.dispose();
});

test('forkConversation marks fork owned, steerConversation sends expected params, deleteConversation unmarks', async () => {
  const bridge = setupBridge();
  const stop = startAutoServer({});
  try {
    const forkKey = await bridge.forkConversation('agent:main:main:conversation:src', { throughTurnId: 't-7' });
    assert.equal(forkKey, 'agent:main:main:conversation:forked-9');
    assert.equal(bridge.isOwnedConversation(forkKey), true);
    const ws = MockWebSocket.instances[0];
    const forkMsg = ws.sent.find((m) => m.method === 'conversations.fork');
    assert.deepEqual(forkMsg.params, { conversationKey: 'agent:main:main:conversation:src', throughTurnId: 't-7' });

    await bridge.steerConversation(forkKey, 'Finish now', { clientSteerId: 'steer-123', permissionMode: 'auto' });
    const steerMsg = ws.sent.find((m) => m.method === 'conversations.steer');
    assert.equal(steerMsg.params.conversationKey, forkKey);
    assert.equal(steerMsg.params.text, 'Finish now');
    assert.equal(steerMsg.params.clientSteerId, 'steer-123');
    assert.equal(steerMsg.params.permissionMode, 'auto');

    await bridge.deleteConversation(forkKey);
    assert.equal(bridge.isOwnedConversation(forkKey), false);
  } finally {
    stop();
    bridge.dispose();
  }
});
