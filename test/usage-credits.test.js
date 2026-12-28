import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { estimateTokens, computeTurnUsage, UsageTracker } from '../lib/usage.js';
import { CreditMonitor } from '../lib/credits.js';
import { createUsageTool, USAGE_TOOL_NAME } from '../lib/usage-tools.js';
import { SwarmManager, normalizeSwarmOptions, mergeUsageList } from '../lib/swarm.js';
import { createSwarmTools } from '../lib/swarm-tools.js';
import { KimiBridge } from '../lib/bridge.js';

const tmpDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('computeTurnUsage computes exact deltas, fallbacks, and context gauge', () => {
  const before = {
    contextTokens: 40000,
    usage: { total: { inputOther: 38000, output: 3575, inputCacheRead: 351382, inputCacheCreation: 0 } }
  };
  const after = {
    contextTokens: 55901,
    maxContextTokens: 262144,
    contextUsage: 0.213,
    remainingContextTokens: 206243,
    model: 'k3d2-flash',
    usage: {
      total: { inputOther: 38071, output: 6465, inputCacheRead: 509215, inputCacheCreation: 120 },
      currentTurn: { inputOther: 71, output: 2890, inputCacheRead: 157833, inputCacheCreation: 120 }
    }
  };
  const u = computeTurnUsage(before, after, {});
  assert.equal(u.inputOther, 71);
  assert.equal(u.inputCacheRead, 157833);
  assert.equal(u.inputCacheCreation, 120);
  assert.equal(u.output, 2890);
  assert.equal(u.inputTotal, 71 + 157833 + 120);
  assert.equal(u.totalTokens, u.inputTotal + 2890);
  assert.equal(u.estimated, false);
  assert.equal(u.model, 'k3d2-flash');
  assert.equal(u.context.contextTokens, 55901);
  assert.equal(u.context.remainingContextTokens, 206243);

  // Fresh ephemeral conversation without baseline: cumulative total is the turn's usage.
  const fresh = computeTurnUsage(null, after, {});
  assert.equal(fresh.output, 6465);
  assert.equal(fresh.inputTotal, 38071 + 509215 + 120);

  // currentTurn fallback when cumulative delta baseline is missing (e.g. beforeCtx present but no total).
  const partial = computeTurnUsage({ contextTokens: 1 }, after, {});
  assert.equal(partial.output, 2890);
  assert.equal(partial.inputCacheRead, 157833);

  // Estimated fallback when context status RPC unavailable.
  const est = computeTurnUsage(null, null, { prompt: '你好世界hello', text: '这是回复内容abc' });
  assert.equal(est.estimated, true);
  assert.ok(est.output > 0 && est.inputOther > 0);
  assert.ok(estimateTokens('你好世界') > estimateTokens('你好'));

  assert.equal(mergeUsageList([]), null);
  const merged = mergeUsageList([u, fresh, null]);
  assert.equal(merged.turns, 2);
  assert.equal(merged.totalTokens, u.totalTokens + fresh.totalTokens);
});

test('UsageTracker buckets by day/model/source/run, persists atomically with 0600, enforces budget and resets', () => {
  const dir = tmpDir('kwc-usage-');
  let settings = { dailyTokenBudget: 1000, swarmTokenBudget: 5000 };
  const settingsStore = { get: () => settings };
  const tracker = new UsageTracker({ dir, settingsStore });
  const now = Date.now();
  const mk = (over = {}) => ({
    usage: { inputOther: 100, inputCacheRead: 300, inputCacheCreation: 0, inputTotal: 400, output: 100, totalTokens: 500, estimated: false },
    model: 'k3-agent',
    tag: 'ask',
    status: 'completed',
    durationMs: 1200,
    ...over
  });

  tracker.record(mk({ at: now - 40 * 86400000 })); // 40 days ago (only in allTime)
  tracker.record(mk({ at: now - 10 * 86400000 })); // 10 days ago
  tracker.record(mk({ at: now }));
  tracker.record(mk({ at: now, tag: 'swarm-worker', model: 'k3d2-flash', runId: 'run-a', usage: { inputOther: 50, inputCacheRead: 0, inputCacheCreation: 0, inputTotal: 50, output: 50, totalTokens: 100, estimated: true } }));
  tracker.record({ usage: { totalTokens: 0 } }); // ignored

  const s = tracker.summary();
  assert.equal(s.today.totalTokens, 600);
  assert.equal(s.today.turns, 2);
  assert.equal(s.today.estimatedTurns, 1);
  assert.equal(s.last7d.totalTokens, 600);
  assert.equal(s.last30d.totalTokens, 1100);
  assert.equal(s.allTime.totalTokens, 1600);
  assert.equal(s.allTime.turns, 4);
  assert.equal(s.byModel['k3d2-flash'].totalTokens, 100);
  assert.equal(s.bySource['swarm-worker'].turns, 1);
  assert.equal(s.runs['run-a'].totalTokens, 100);
  assert.equal(s.recentTurns.length, 4);
  assert.equal(s.recentTurns[0].model, 'k3d2-flash'); // newest first
  assert.equal(s.budgets.dailyBudgetUsedRatio, 0.6);
  assert.equal(tracker.isDailyBudgetExceeded(), false);

  settings = { ...settings, dailyTokenBudget: 500 };
  assert.equal(tracker.isDailyBudgetExceeded(), true);
  settings = { ...settings, dailyTokenBudget: 0 };
  assert.equal(tracker.isDailyBudgetExceeded(), false);

  tracker.flush();
  const file = path.join(dir, 'usage-ledger.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes('你好'), false);

  const reloaded = new UsageTracker({ dir, settingsStore });
  assert.equal(reloaded.summary().allTime.totalTokens, 1600);
  assert.equal(reloaded.summary().runs['run-a'].totalTokens, 100);
  reloaded.reset();
  assert.equal(reloaded.summary().allTime.totalTokens, 0);
  tracker.dispose();
  reloaded.dispose();
});

function makeCreditFetch({ failStats = false, failSub = false, dsOk = true } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const mkRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url.includes('GetSubscriptionStats')) {
      if (failStats) return mkRes(401, { message: 'unauthorized' });
      return mkRes(200, {
        subscriptionBalance: { amountUsedRatio: 0.8059, unit: 'UNIT_CREDIT', feature: 'FEATURE_OMNI', expireTime: '2026-12-31T16:00:00Z', kimiCodeUsedRatio: 0 },
        ratelimitCode5h: { enabled: true, resetTime: '2026-12-28T18:00:00Z' },
        boosterWallets: [
          {
            id: 'wallet-id-should-not-leak',
            userId: 'user-id-should-not-leak',
            status: 'ACTIVE',
            moneyLeft: { currency: 'CNY', priceInCents: '1250' },
            moneyTotal: { currency: 'CNY', priceInCents: '5000' },
            combinedMoneyLeft: { currency: 'CNY', priceInCents: '1250' },
            monthlyUsed: { currency: 'CNY', priceInCents: '3750' },
            monthlyChargeLimit: { currency: 'CNY', priceInCents: '10000' },
            allowTopup: true
          }
        ]
      });
    }
    if (url.includes('GetSubscription')) {
      if (failSub) return mkRes(401, { message: 'unauthorized' });
      return mkRes(200, {
        subscribed: true,
        subscription: {
          status: 'SUBSCRIPTION_STATUS_ACTIVE',
          active: true,
          currentEndTime: '2027-01-15T00:00:00Z',
          nextBillingTime: '2027-01-15T00:00:00Z',
          goods: { title: 'Allegretto', membershipLevel: 'LEVEL_INTERMEDIATE', amounts: [{ priceInCents: '4900', currency: 'CNY' }] }
        }
      });
    }
    if (url.startsWith('https://api.deepseek.com/')) {
      if (!dsOk) return mkRes(401, {});
      return mkRes(200, { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '42.50', granted_balance: '2.50', topped_up_balance: '40.00' }] });
    }
    return mkRes(404, {});
  };
  return { fetchImpl, calls };
}

test('CreditMonitor parses credit/wallet/plan accurately, caches with TTL, and never leaks tokens or wallet IDs', async () => {
  const SECRET = 'super-secret-jwt-token-value-eyJhbGciOiJIUzI1NiJ9';
  const bridge = {
    async rpc(method) {
      if (method === 'auth.kimiWeb.get') return { configured: true, accessToken: SECRET };
      if (method === 'product.commercialInfo.get') return { limits: { automation: { other: 15 }, canvas: 6 } };
      throw new Error('unexpected rpc ' + method);
    }
  };
  const { fetchImpl, calls } = makeCreditFetch();
  const monitor = new CreditMonitor({ bridge, fetchImpl, deepseekApiKey: 'ds-api-secret-key-123' });

  const r = await monitor.getCredits({ creditRefreshSeconds: 60 });
  assert.equal(r.ok, true);
  assert.equal(r.plan.title, 'Allegretto');
  assert.equal(r.plan.priceCents, 4900);
  assert.equal(r.credit.remainingPercent, 19.4);
  assert.equal(r.credit.usedPercent, 80.6);
  assert.equal(r.credit.expireTime, '2026-12-31T16:00:00Z');
  assert.equal(r.rateLimit5h.enabled, true);
  assert.equal(r.walletSummary.moneyLeftYuan, '12.50');
  assert.equal(r.walletSummary.monthlyUsedYuan, '37.50');
  assert.equal(r.walletSummary.monthlyChargeLimitYuan, '100.00');
  assert.equal(r.commercialLimits.automation.other, 15);
  assert.equal(r.deepseek.ok, true);
  assert.equal(r.deepseek.balances[0].totalBalance, '42.50');

  const serialized = JSON.stringify(r);
  assert.equal(serialized.includes(SECRET), false);
  assert.equal(serialized.includes('ds-api-secret-key-123'), false);
  assert.equal(serialized.includes('wallet-id-should-not-leak'), false);
  assert.equal(serialized.includes('user-id-should-not-leak'), false);

  // Every HTTPS request refuses redirects (so bearer token never follows redirect).
  for (const c of calls) assert.equal(c.init.redirect, 'error');
  // Request bodies never contain credentials.
  for (const c of calls) assert.equal(String(c.init.body || '').includes(SECRET), false);

  // TTL cache hit -> no new fetch calls.
  const countAfterFirst = calls.length;
  const cached = await monitor.getCredits({ creditRefreshSeconds: 60 });
  assert.equal(cached.fromCache, true);
  assert.equal(calls.length, countAfterFirst);

  // In-flight dedupe with force=true: 2 parallel callers -> one refresh batch.
  await Promise.all([monitor.getCredits({}, { force: true }), monitor.getCredits({}, { force: true })]);
  const postRefreshed = makeCreditFetch().calls.length || 0;
  void postRefreshed;
  assert.equal(calls.filter((c) => c.url.includes('GetSubscriptionStats')).length, 2);

  // Partial failure (subscription 401) still returns credit data plus warnings.
  const partialFetch = makeCreditFetch({ failSub: true });
  const m2 = new CreditMonitor({ bridge, fetchImpl: partialFetch.fetchImpl });
  const p = await m2.getCredits({}, { force: true });
  assert.equal(p.ok, true);
  assert.ok(p.credit);
  assert.ok(!p.plan);
  assert.ok(p.warnings.some((w) => w.includes('401')));

  // Total failure with previous cache returns stale:true snapshot.
  m2.bridge = bridge;
  const okFetch = makeCreditFetch();
  m2.fetchImpl = okFetch.fetchImpl;
  await m2.getCredits({}, { force: true });
  m2.fetchImpl = makeCreditFetch({ failStats: true, failSub: true }).fetchImpl;
  const stale = await m2.getCredits({}, { force: true });
  assert.equal(stale.stale, true);
  assert.equal(stale.credit.remainingPercent, 19.4);
  assert.ok(stale.warnings.some((w) => w.includes('last known credit snapshot')));
  monitor.dispose();
});

test('CreditMonitor surfaces DeepSeek unconfigured state honestly', async () => {
  const bridge = { async rpc(method) { if (method === 'auth.kimiWeb.get') return { configured: false }; return {}; } };
  const { fetchImpl } = makeCreditFetch();
  const prevEnv = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  try {
    const m = new CreditMonitor({ bridge, fetchImpl });
    const r = await m.getCredits({}, { force: true });
    assert.equal(r.ok, false);
    assert.equal(r.deepseek.configured, false);
  } finally {
    if (prevEnv !== undefined) process.env.DEEPSEEK_API_KEY = prevEnv;
  }
});

// --- Bridge sendAndWait usage delta integration ---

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
}

test('KimiBridge sendAndWait computes exact per-turn token delta, returns context gauge, and emits onUsage', async () => {
  MockWebSocket.instances = [];
  const records = [];
  const bridge = new KimiBridge({
    settingsStore: { get: () => ({ sessionKey: 'agent:main:main', turnTimeoutMs: 600000, thinkingLevel: '', model: '' }) },
    WebSocketImpl: MockWebSocket,
    logger: { log() {}, warn() {}, error() {} },
    openTimeoutMs: 500,
    pollIntervalMs: 25,
    keepaliveIntervalMs: 60000,
    onUsage: (rec) => records.push(rec),
    discover: async () => ({ url: 'ws://127.0.0.1:50518/control', token: 'test-secret-token-abcdef', pid: 123, agentId: 'main', source: 'state-root.lock' })
  });
  const key = 'agent:main:main:conversation:usage-test';
  const beforeTotal = { inputOther: 1000, output: 200, inputCacheRead: 5000, inputCacheCreation: 0 };
  const afterTotal = { inputOther: 1150, output: 260, inputCacheRead: 18500, inputCacheCreation: 0 };
  let ctxCalls = 0;
  const state = { busy: false, messages: [] };

  const seen = new Set();
  const timer = setInterval(() => {
    const ws = MockWebSocket.instances[0];
    if (!ws) return;
    for (const msg of ws.sent) {
      if (!msg.method || seen.has(msg.id)) continue;
      seen.add(msg.id);
      if (msg.method === 'conversations.getContextStatus') {
        ctxCalls += 1;
        const total = ctxCalls === 1 ? beforeTotal : afterTotal;
        ws.respond(msg.id, {
          contextTokens: ctxCalls === 1 ? 6000 : 20000,
          maxContextTokens: 262144,
          contextUsage: ctxCalls === 1 ? 0.023 : 0.076,
          remainingContextTokens: 262144 - (ctxCalls === 1 ? 6000 : 20000),
          model: 'k3d2-flash',
          usage: { total, currentTurn: { inputOther: 150, output: 60, inputCacheRead: 13500, inputCacheCreation: 0 } }
        });
      } else if (msg.method === 'conversations.getMessages') {
        ws.respond(msg.id, { messages: state.messages });
      } else if (msg.method === 'conversations.getBusy') {
        ws.respond(msg.id, { busy: state.busy });
      } else if (msg.method === 'conversations.send') {
        state.busy = true;
        ws.respond(msg.id, { accepted: true, turnId: 'turn-usage-1' });
        setTimeout(() => {
          state.busy = false;
          const m = { id: 'a1', role: 'assistant', status: 'complete', parts: [{ kind: 'text', text: 'PONG exact' }] };
          state.messages = [m];
          ws.push('conversations.message.complete', { conversationKey: key, turnId: 'turn-usage-1', message: m });
        }, 30);
      } else {
        ws.respond(msg.id, {});
      }
    }
  }, 5);

  try {
    const res = await bridge.sendAndWait({
      conversationKey: key,
      text: 'ping',
      modelAlias: 'k3d2-flash',
      usageTag: 'swarm-worker',
      runId: 'swarm-usage-xyz'
    });
    assert.equal(res.status, 'completed');
    assert.equal(res.text, 'PONG exact');
    assert.equal(res.model, 'k3d2-flash');
    assert.equal(res.usage.inputOther, 150);
    assert.equal(res.usage.inputCacheRead, 13500);
    assert.equal(res.usage.output, 60);
    assert.equal(res.usage.totalTokens, 13710);
    assert.equal(res.usage.estimated, false);
    assert.equal(res.usage.context, undefined); // context split out of usage
    assert.equal(res.context.contextTokens, 20000);

    assert.equal(records.length, 1);
    assert.equal(records[0].tag, 'swarm-worker');
    assert.equal(records[0].runId, 'swarm-usage-xyz');
    assert.equal(records[0].model, 'k3d2-flash');
    assert.equal(records[0].usage.totalTokens, 13710);
    assert.equal(bridge.activeTurns.size, 0);
  } finally {
    clearInterval(timer);
    bridge.dispose();
  }
});

// --- Swarm budget cutoffs and tools ---

class BudgetFakeBridge {
  constructor(tokensPerTurn = 120) {
    this.tokensPerTurn = tokensPerTurn;
    this.seq = 0;
    this.sends = [];
    this.deleted = [];
  }
  async createConversation() { return `budget-conv-${++this.seq}`; }
  async deleteConversation(k) { this.deleted.push(k); return { deleted: true }; }
  async cancelConversation() { return { wasInFlight: false }; }
  acquireAutoApprove() { return () => {}; }
  async sendAndWait(opts) {
    this.sends.push(opts);
    const input = Math.round(this.tokensPerTurn * 2 / 3);
    const output = this.tokensPerTurn - input;
    return {
      status: 'completed',
      text: `reply-${this.sends.length}`,
      conversationKey: opts.conversationKey,
      durationMs: 50,
      model: opts.modelAlias || 'k3d2-flash',
      usage: { inputOther: input, inputCacheRead: 0, inputCacheCreation: 0, inputTotal: input, output, totalTokens: this.tokensPerTurn, estimated: false }
    };
  }
}

test('normalizeSwarmOptions validates token_budget and picks settings default', () => {
  assert.throws(() => normalizeSwarmOptions({ prompt: 'x', token_budget: -1 }), /token_budget/);
  assert.throws(() => normalizeSwarmOptions({ prompt: 'x', token_budget: 1.5 }), /token_budget/);
  assert.equal(normalizeSwarmOptions({ prompt: 'x' }, { swarmTokenBudget: 77777 }).tokenBudget, 77777);
  assert.equal(normalizeSwarmOptions({ prompt: 'x', token_budget: 0 }, { swarmTokenBudget: 77777 }).tokenBudget, 0);
});

test('SwarmManager enforces per-run token budget between sequential tasks without leaking conversations or running synthesis', async () => {
  const bridge = new BudgetFakeBridge(120);
  const store = { get: () => ({ swarmTokenBudget: 0, turnTimeoutMs: 60000 }) };
  const swarms = new SwarmManager({ bridge, store });
  const snap = await swarms.startAndWait({
    mode: 'parallel',
    tasks: [
      { id: 'w1', prompt: 't1' },
      { id: 'w2', prompt: 't2' },
      { id: 'w3', prompt: 't3' },
      { id: 'w4', prompt: 't4' }
    ],
    concurrency: 1,
    token_budget: 150,
    synthesis: true // should be skipped once budget exceeded
  });
  assert.equal(snap.budgetExceeded, true);
  assert.equal(snap.status, 'cancelled');
  assert.equal(bridge.sends.length, 2); // w1 (120) + w2 (120 -> cumulative 240 >= 150) -> stop
  assert.equal(snap.usage.totalTokens, 240);
  assert.equal(snap.counts.completed, 2);
  assert.equal(snap.counts.cancelled, 2);
  assert.match(snap.error, /Swarm token budget exceeded/);
  assert.equal(bridge.deleted.length, 2);
  swarms.dispose();
});

test('SwarmManager enforces daily budget from UsageTracker before launching workers and kimi_swarm passes token_budget', async () => {
  const bridge = new BudgetFakeBridge(120);
  const fakeUsage = { isDailyBudgetExceeded: () => true, getBudgets: () => ({ dailyTokenBudget: 1000, swarmTokenBudget: 0 }) };
  const swarms = new SwarmManager({ bridge, store: { get: () => ({}) }, usage: fakeUsage });
  const tools = createSwarmTools({ bridge, store: { get: () => ({}) }, swarms });
  const out = await tools[0].execute({ prompt: 'budget test', workers: 3, token_budget: 25000, synthesis: false }, {});
  assert.equal(out.status, 'cancelled');
  assert.equal(bridge.sends.length, 0);
  assert.match(out.error || '', /Daily token budget exceeded/);
  assert.ok(swarms.runs.get(out.runId)._norm.tokenBudget === 25000);
  swarms.dispose();

  await assert.rejects(tools[0].execute({ prompt: 'x', token_budget: -5 }, {}), /token_budget/);
});

test('createUsageTool returns schema-valid fields, supports run_id lookup and renders markdown', async () => {
  const usageTracker = new UsageTracker({ dir: null });
  usageTracker.record({ usage: { inputOther: 100, inputCacheRead: 0, inputCacheCreation: 0, inputTotal: 100, output: 20, totalTokens: 120, estimated: false }, model: 'k3-agent', tag: 'ask', runId: 'swarm-r1' });
  let forceSeen = null;
  const fakeCredits = {
    async getCredits(_s, opts) {
      forceSeen = opts.force;
      return { ok: true, plan: { title: 'Allegretto', subscribed: true, currentEndTime: '2027-01-01T00:00:00Z' }, credit: { remainingPercent: 19.4, usedPercent: 80.6, remainingRatio: 0.194, expireTime: '2026-12-31T16:00:00Z' }, wallets: [], deepseek: { configured: false } };
    }
  };
  const store = { get: () => ({ creditRefreshSeconds: 60 }) };
  const tool = createUsageTool({ usage: usageTracker, credits: fakeCredits, store });
  assert.equal(tool.name, USAGE_TOOL_NAME);

  const out = await tool.execute({ run_id: 'swarm-r1', refresh_credits: true });
  assert.equal(forceSeen, true);
  for (const k of Object.keys(out)) assert.ok(tool.output.schema.properties[k], `missing schema property ${k}`);
  assert.equal(out.runUsage.totalTokens, 120);
  assert.equal(out.credits.credit.remainingPercent, 19.4);
  const text = tool.output.render({}, out)[0].text;
  assert.ok(text.includes('19.4%'));
  assert.ok(text.includes('Allegretto'));
  assert.ok(text.includes('120'));

  const localOnly = await tool.execute({ include_credits: false });
  assert.equal(localOnly.credits, undefined);
  assert.ok(localOnly.usage);
});

test('SwarmManager accumulates usage across debate rounds for workers, rounds, synthesis, and totals', async () => {
  const bridge = new BudgetFakeBridge(100);
  const store = { get: () => ({ swarmTokenBudget: 0, turnTimeoutMs: 60000 }) };
  const swarms = new SwarmManager({ bridge, store });
  const snap = await swarms.startAndWait({
    mode: 'debate',
    prompt: 'Debate cumulative token accounting',
    roles: ['architect', 'skeptic'],
    rounds: 2,
    concurrency: 2,
    synthesis: true,
    thinking: 'low'
  });
  assert.equal(snap.status, 'completed');
  assert.equal(bridge.sends.length, 5); // 2 debaters x 2 rounds + 1 judge
  assert.equal(snap.usage.totalTokens, 500);
  assert.equal(snap.usage.turns, 5);
  assert.equal(snap.usage.inputTotal + snap.usage.output, 500);
  for (const a of snap.agents) {
    assert.equal(a.usage.totalTokens, 200);
    assert.equal(a.usage.turns, 2);
    assert.equal(a.rounds.length, 2);
    assert.equal(a.rounds[0].usage.totalTokens, 100);
    assert.equal(a.rounds[1].usage.totalTokens, 100);
  }
  assert.equal(snap.synthesis.usage.totalTokens, 100);
  swarms.dispose();
});

test('SwarmManager enforces token_budget on cumulative multi-round tokens, not just last round', async () => {
  const bridge = new BudgetFakeBridge(120);
  const store = { get: () => ({ swarmTokenBudget: 0, turnTimeoutMs: 60000 }) };
  const swarms = new SwarmManager({ bridge, store });
  const snap = await swarms.startAndWait({
    mode: 'debate',
    prompt: 'Debate budget across rounds',
    roles: ['architect', 'skeptic'],
    rounds: 2,
    concurrency: 1,
    token_budget: 250,
    synthesis: true
  });
  // Round 1: agent1 (120 < 250) + agent2 (240 < 250); Round 2 agent1 -> cumulative 360 >= 250 -> stop.
  assert.equal(bridge.sends.length, 3);
  assert.equal(snap.budgetExceeded, true);
  assert.equal(snap.usage.totalTokens, 360);
  const totals = snap.agents.map((a) => a.usage.totalTokens).sort((x, y) => x - y);
  assert.deepEqual(totals, [120, 240]);
  assert.ok(!snap.synthesis || snap.synthesis.status === 'skipped');
  swarms.dispose();
});

test('SwarmManager.snapshot backfills pre-v0.4.2 under-counted run usage from ledger run bucket only when larger', () => {
  const ledgerBucket = { turns: 7, inputOther: 8050, inputCacheRead: 298240, inputCacheCreation: 0, inputTotal: 306290, output: 6407, totalTokens: 312697 };
  const usage = { summary: () => ({ runs: { 'swarm-old-debate': ledgerBucket } }) };
  const swarms = new SwarmManager({ bridge: {}, store: { get: () => ({}) }, usage });
  const run = {
    runId: 'swarm-old-debate', mode: 'debate', status: 'completed', goal: 'debate', createdAt: 1, startedAt: 1, finishedAt: 2, durationMs: 1,
    ephemeral: true, tokenBudget: 0, synthesisRequested: true,
    synthesis: { status: 'completed', text: 'judge', usage: { turns: 1, totalTokens: 30000, inputTotal: 29000, output: 1000 } },
    agents: [
      { id: 'a1', status: 'completed', text: 'a', usage: { turns: 1, totalTokens: 45000, inputTotal: 44000, output: 1000 } },
      { id: 'a2', status: 'completed', text: 'b', usage: { turns: 1, totalTokens: 44000, inputTotal: 43000, output: 1000 } },
      { id: 'a3', status: 'completed', text: 'c', usage: { turns: 1, totalTokens: 46000, inputTotal: 45000, output: 1000 } }
    ]
  };
  swarms.runs.set(run.runId, run);
  // Computed sum of last-round snapshots is 165,000 (< ledger 312,697).
  const snap = swarms.snapshot(run.runId);
  assert.equal(snap.usage.totalTokens, 312697);
  assert.equal(snap.usage.turns, 7);
  assert.equal(snap.usage.inputTotal, 306290);
  assert.equal(snap.usage.source, 'ledger');
  // Per-agent usage left untouched (ledger has no per-agent split).
  assert.equal(snap.agents[0].usage.totalTokens, 45000);
  // summaryOf also reflects backfilled total.
  assert.equal(swarms.list().find((r) => r.runId === run.runId).usage.totalTokens, 312697);

  // When ledger bucket is smaller than freshly computed sum (post-v0.4.2 runs), keep computed sum.
  const snap2Run = { ...run, runId: 'swarm-fresh', agents: run.agents.map((a) => ({ ...a, usage: { ...a.usage, totalTokens: 90000, turns: 2 } })) };
  swarms.runs.set(snap2Run.runId, snap2Run);
  const snap2 = swarms.snapshot(snap2Run.runId);
  assert.equal(snap2.usage.totalTokens, 90000 * 3 + 30000);
  assert.notEqual(snap2.usage.source, 'ledger');
});
