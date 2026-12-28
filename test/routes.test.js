import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { isOriginAllowed, registerConnectorRoutes, ROUTE_PREFIX } from '../lib/routes.js';

function makeWebCtx() {
  const routes = new Map();
  return {
    routes,
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
    webServer: {
      register(entry) {
        routes.set(`${entry.path}`, entry);
        return () => routes.delete(entry.path);
      }
    }
  };
}

function makeRes() {
  return {
    status: null,
    headers: null,
    body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(data) { this.body = data || ''; }
  };
}

function invoke(route, { method = 'GET', url = '/', body = '', origin } = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = { host: '127.0.0.1:3080' };
    if (origin !== undefined) req.headers.origin = origin;
    const res = makeRes();
    const origEnd = res.end.bind(res);
    res.end = (data) => { origEnd(data); resolve(res); };
    const p = route.handler(req, res);
    if (body) req.emit('data', Buffer.from(body));
    if (p && typeof p.then === 'function') {
      req.emit('end');
    } else {
      req.emit('end');
    }
    return p;
  });
}

test('isOriginAllowed blocks cross-site origins and allows local/desktop origins', () => {
  assert.equal(isOriginAllowed(undefined, '127.0.0.1:3080'), true);
  assert.equal(isOriginAllowed('dsh-app://app', 'app'), true);
  assert.equal(isOriginAllowed('http://127.0.0.1:3080', '127.0.0.1:3080'), true);
  assert.equal(isOriginAllowed('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(isOriginAllowed('https://evil.example.com', '127.0.0.1:3080'), false);
  assert.equal(isOriginAllowed('http://192.168.1.99:3080', '127.0.0.1:3080'), false);
});

test('settings HTTP routes never expose token and support settings update + test + status', async () => {
  const settings = { model: '', thinkingLevel: '', sessionKey: 'agent:main:main', turnTimeoutMs: 600000, continueConversations: true, defaultWorkspace: '', shareDir: '', agentId: '', wsUrl: '', token: 'ultra-secret-token-value-123' };
  const publicSettings = () => ({ model: settings.model, tokenConfigured: Boolean(settings.token) });
  const store = {
    public: publicSettings,
    update(patch) {
      if (typeof patch.model === 'string') settings.model = patch.model;
      if (patch.token) settings.token = patch.token;
      return settings;
    },
    sessionSummary: () => []
  };
  const bridge = {
    ws: null,
    async getStatus() { return { connected: true, endpoint: { url: 'ws://127.0.0.1:50518/control' }, models: [], activeTurns: [] }; }
  };
  const webCtx = makeWebCtx();
  registerConnectorRoutes(webCtx, { bridge, store });

  const getRoute = webCtx.routes.get(`${ROUTE_PREFIX}/settings`);
  const getRes = await invoke(getRoute, { method: 'GET' });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.includes('ultra-secret-token-value-123'), false);
  assert.equal(JSON.parse(getRes.body).settings.tokenConfigured, true);

  const postRoute = webCtx.routes.get(`${ROUTE_PREFIX}/settings`);
  const postRes = await invoke(postRoute, {
    method: 'POST',
    body: JSON.stringify({ settings: { model: 'k3-agent' } }),
    origin: 'dsh-app://app'
  });
  assert.equal(postRes.status, 200);
  assert.equal(settings.model, 'k3-agent');
  assert.equal(postRes.body.includes('ultra-secret-token-value-123'), false);

  // Cross-origin POST is refused.
  const evil = await invoke(postRoute, { method: 'POST', body: '{}', origin: 'https://evil.example.com' });
  assert.equal(evil.status, 403);

  // Unsupported method on settings route -> 405
  const wrongMethod = await invoke(postRoute, { method: 'DELETE' });
  assert.equal(wrongMethod.status, 405);

  const testRoute = webCtx.routes.get(`${ROUTE_PREFIX}/test`);
  const testRes = await invoke(testRoute, { method: 'POST', body: '{}' });
  assert.equal(testRes.status, 200);
  assert.equal(JSON.parse(testRes.body).ok, true);
});

test('swarm HTTP routes expose list/detail snapshots and cancel/steer control with origin checks', async () => {
  const fakeRun = { runId: 'swarm-abc-1', status: 'running' };
  const fakeSnap = { runId: 'swarm-abc-1', status: 'running', agents: [{ id: 'w1', status: 'running', conversationKey: undefined }] };
  const calls = { cancel: [], steer: [] };
  const swarms = {
    get: (id) => (id === fakeRun.runId ? fakeRun : null),
    list: ({ activeOnly } = {}) => [{ runId: fakeRun.runId, status: 'running', activeOnly: Boolean(activeOnly) }],
    snapshot: () => fakeSnap,
    cancel: (runId, agentId) => { calls.cancel.push([runId, agentId]); return { cancelled: true, runId }; },
    steer: async (runId, agentId, text) => { calls.steer.push([runId, agentId, text]); return { steered: true, runId, agentId, conversationKey: 'secret-conv-key' }; }
  };
  const webCtx = makeWebCtx();
  registerConnectorRoutes(webCtx, {
    bridge: { async getStatus() { return { connected: true }; } },
    store: { public: () => ({}), sessionSummary: () => [] },
    swarms
  });

  const listRoute = webCtx.routes.get(`${ROUTE_PREFIX}/swarms`);
  const listRes = await invoke(listRoute, { url: `${ROUTE_PREFIX}/swarms?active=1` });
  assert.equal(listRes.status, 200);
  const listed = JSON.parse(listRes.body);
  assert.equal(listed.runs.length, 1);
  assert.equal(listed.runs[0].activeOnly, true);

  const detailRes = await invoke(listRoute, { url: `${ROUTE_PREFIX}/swarms?id=swarm-abc-1` });
  assert.equal(detailRes.status, 200);
  assert.equal(JSON.parse(detailRes.body).run.runId, 'swarm-abc-1');

  const missingRes = await invoke(listRoute, { url: `${ROUTE_PREFIX}/swarms?id=swarm-nope` });
  assert.equal(missingRes.status, 404);

  const ctrlRoute = webCtx.routes.get(`${ROUTE_PREFIX}/swarms/control`);
  const cancelRes = await invoke(ctrlRoute, { method: 'POST', body: JSON.stringify({ runId: 'swarm-abc-1', action: 'cancel', agentId: 'w1' }) });
  assert.equal(cancelRes.status, 200);
  assert.deepEqual(calls.cancel, [['swarm-abc-1', 'w1']]);

  const steerRes = await invoke(ctrlRoute, { method: 'POST', body: JSON.stringify({ run_id: 'swarm-abc-1', action: 'steer', agent_id: 'w1', text: 'Wrap up' }) });
  assert.equal(steerRes.status, 200);
  const steerJson = JSON.parse(steerRes.body);
  assert.equal(steerJson.ok, true);
  assert.equal(steerJson.agentId, 'w1');
  assert.equal(steerRes.body.includes('secret-conv-key'), false, 'steer route must not leak internal conversationKey');

  const noText = await invoke(ctrlRoute, { method: 'POST', body: JSON.stringify({ runId: 'swarm-abc-1', action: 'steer' }) });
  assert.equal(noText.status, 400);

  const evil = await invoke(ctrlRoute, { method: 'POST', body: JSON.stringify({ runId: 'swarm-abc-1', action: 'cancel' }), origin: 'https://evil.example.com' });
  assert.equal(evil.status, 403);
  assert.equal(calls.cancel.length, 1);
});

test('usage HTTP routes return credit and token summaries, support force refresh and origin-guarded reset', async () => {
  let forceCalls = 0;
  let resetCalls = 0;
  const deps = {
    bridge: { ws: null },
    store: { get: () => ({ creditRefreshSeconds: 60 }), public: () => ({}) },
    usage: {
      summary: () => ({ today: { totalTokens: 1234, turns: 2 }, budgets: { dailyTokenBudget: 5000 } }),
      reset() { resetCalls += 1; }
    },
    credits: {
      async getCredits(_s, opts) {
        if (opts.force) forceCalls += 1;
        return { ok: true, credit: { remainingPercent: 42.1 } };
      }
    }
  };
  const webCtx = makeWebCtx();
  registerConnectorRoutes(webCtx, deps);
  const getUsage = webCtx.routes.get(`${ROUTE_PREFIX}/usage`);
  const resetUsage = webCtx.routes.get(`${ROUTE_PREFIX}/usage/reset`);

  const r1 = await invoke(getUsage, { method: 'GET', url: `${ROUTE_PREFIX}/usage` });
  assert.equal(r1.status, 200);
  const j1 = JSON.parse(r1.body);
  assert.equal(j1.usage.today.totalTokens, 1234);
  assert.equal(j1.credits.credit.remainingPercent, 42.1);
  assert.equal(forceCalls, 0);

  const r2 = await invoke(getUsage, { method: 'GET', url: `${ROUTE_PREFIX}/usage?refresh=1` });
  assert.equal(r2.status, 200);
  assert.equal(forceCalls, 1);

  const badOrigin = await invoke(resetUsage, { method: 'POST', url: `${ROUTE_PREFIX}/usage/reset`, origin: 'https://evil.example.com' });
  assert.equal(badOrigin.status, 403);
  assert.equal(resetCalls, 0);

  const wrongMethod = await invoke(resetUsage, { method: 'GET', url: `${ROUTE_PREFIX}/usage/reset` });
  assert.equal(wrongMethod.status, 405);
  assert.equal(resetCalls, 0);

  const okReset = await invoke(resetUsage, { method: 'POST', url: `${ROUTE_PREFIX}/usage/reset`, origin: 'dsh-app://app' });
  assert.equal(okReset.status, 200);
  assert.equal(JSON.parse(okReset.body).ok, true);
  assert.equal(resetCalls, 1);
});

test('usage HTTP route returns summary, credits, sanitized bridge status and active swarms', async () => {
  const webCtx = makeWebCtx();
  const calls = { force: [], probe: [] };
  registerConnectorRoutes(webCtx, {
    bridge: {
      async getStatus(opts) {
        calls.probe.push(Boolean(opts && opts.probe));
        return {
          connected: true,
          connecting: false,
          endpoint: { url: 'ws://127.0.0.1:50518/control', pid: 4242, agentId: 'main', source: 'lock', shareDir: '/secret/path' },
          protocolVersion: 3,
          models: [{ model: 'k3-agent' }, { model: 'k2.5' }],
          activeTurns: [{ sessionId: 's1' }],
          lastError: null
        };
      }
    },
    store: { public: () => ({}), get: () => ({}), sessionSummary: () => [{ sessionKey: 'a' }, { sessionKey: 'b' }] },
    credits: { async getCredits(_s, opts) { calls.force.push(Boolean(opts && opts.force)); return { ok: true, credit: { remainingPercent: 68 } }; } },
    usage: { summary: () => ({ today: { totalTokens: 123 } }) },
    swarms: { list: ({ activeOnly }) => [{ runId: 'r1', activeOnly }] }
  });

  const route = webCtx.routes.get(`${ROUTE_PREFIX}/usage`);
  const res = await invoke(route, { url: `${ROUTE_PREFIX}/usage?refresh=1&probe=1` });
  assert.equal(res.status, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);
  assert.equal(body.usage.today.totalTokens, 123);
  assert.equal(body.credits.credit.remainingPercent, 68);
  assert.equal(body.status.connected, true);
  assert.equal(body.status.modelCount, 2);
  assert.deepEqual(body.status.models, ['k3-agent', 'k2.5']);
  assert.equal(body.status.activeTurns, 1);
  assert.equal(body.status.mappedSessions, 2);
  assert.equal(body.status.endpoint.pid, 4242);
  assert.equal(body.status.endpoint.shareDir, undefined, 'shareDir omitted from compact status');
  assert.equal(body.activeSwarms.length, 1);
  assert.equal(body.activeSwarms[0].activeOnly, true);
  assert.deepEqual(calls.force, [true]);
  assert.deepEqual(calls.probe, [true]);
});
