export const ROUTE_PREFIX = '/plugins/dsh-kimi-work-connector/api';

const MAX_BODY_BYTES = 65536;

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(body);
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

/**
 * Allow non-browser clients (no Origin), Electron desktop custom scheme (`dsh-app://app`, `null`),
 * loopback web origins, or exact same-host origins. Reject cross-site browser origins.
 */
export function isOriginAllowed(origin, hostHeader) {
  if (origin === undefined || origin === null || origin === '' || origin === 'null') return true;
  if (origin.startsWith('dsh-app://')) return true;
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (isLoopbackHost(u.hostname)) return true;
    return Boolean(hostHeader) && u.host.toLowerCase() === String(hostHeader).toLowerCase();
  } catch {
    return false;
  }
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large (max 64KB).'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (raw.trim() === '') {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Request body must be a JSON object.'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Request body is not valid JSON.'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

/**
 * Mount settings/status/test endpoints on ctx.webServer.
 * DSH webServer keys routes by exact path (not method), so each path is registered ONCE
 * and dispatches on req.method inside its single handler.
 * Tokens are NEVER included in any response; POST /settings only updates local host config.
 */
export function registerConnectorRoutes(webCtx, deps) {
  const { bridge, store } = deps;

  const mount = (path, handlers) => {
    const entry = {
      kind: 'exact',
      path,
      handler: async (req, res) => {
        const run = handlers[req.method];
        if (!run) {
          sendJson(res, 405, { error: `Method not allowed; use ${Object.keys(handlers).join(' or ')}.` });
          return;
        }
        if (req.method !== 'GET' && !isOriginAllowed(req.headers.origin, req.headers.host)) {
          sendJson(res, 403, { error: 'Cross-origin request refused.' });
          return;
        }
        try {
          await run(req, res);
        } catch (err) {
          const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
          if (!res.writableEnded) sendJson(res, status, { error: err?.message || String(err) });
        }
      }
    };
    webCtx.effect(() => webCtx.webServer.register(entry));
  };

  mount(`${ROUTE_PREFIX}/settings`, {
    GET: async (_req, res) => {
      sendJson(res, 200, { settings: store.public() });
    },
    POST: async (req, res) => {
      const body = await readJsonBody(req);
      const patch = body.settings && typeof body.settings === 'object' ? body.settings : body;
      store.update(patch);
      if (deps.memory && ['memoryAutoSync', 'memoryAutoSyncMinutes', 'memoryAutoSyncDirection', 'kimiVaultDir'].some((k) => Object.prototype.hasOwnProperty.call(patch, k))) {
        deps.memory.startAutoSync();
      }
      const connectionChanged =
        ['shareDir', 'wsUrl', 'agentId'].some((k) => Object.prototype.hasOwnProperty.call(patch, k)) ||
        (typeof patch.token === 'string' && patch.token !== '') ||
        patch.clearToken === true;
      if (connectionChanged && bridge.ws) {
        bridge.connected = false;
        try {
          bridge.ws.close();
        } catch {
          // ignore
        }
      }
      sendJson(res, 200, { settings: store.public() });
    }
  });

  mount(`${ROUTE_PREFIX}/status`, {
    GET: async (req, res) => {
      const query = new URL(req.url || '/', 'http://127.0.0.1').searchParams;
      const probe = query.get('probe') === '1' || query.get('probe') === 'true';
      const status = await bridge.getStatus({ probe });
      sendJson(res, 200, {
        ...status,
        settings: store.public(),
        mappedSessions: store.sessionSummary().length
      });
    }
  });

  mount(`${ROUTE_PREFIX}/swarms`, {
    GET: async (req, res) => {
      const query = new URL(req.url || '/', 'http://127.0.0.1').searchParams;
      const id = query.get('id');
      if (!deps.swarms) {
        sendJson(res, 200, id ? { run: null } : { runs: [] });
        return;
      }
      if (id) {
        const run = deps.swarms.get(id);
        if (!run) {
          sendJson(res, 404, { error: `Swarm run not found: ${id}` });
          return;
        }
        sendJson(res, 200, { run: deps.swarms.snapshot(run, { forHttp: true }) });
        return;
      }
      const activeOnly = query.get('active') === '1' || query.get('active_only') === 'true';
      sendJson(res, 200, { runs: deps.swarms.list({ activeOnly }) });
    }
  });

  mount(`${ROUTE_PREFIX}/swarms/control`, {
    POST: async (req, res) => {
      const body = await readJsonBody(req);
      if (!deps.swarms) {
        sendJson(res, 503, { ok: false, error: 'Swarm manager is not available.' });
        return;
      }
      const runId = typeof body.runId === 'string' ? body.runId : typeof body.run_id === 'string' ? body.run_id : '';
      if (!runId) {
        sendJson(res, 400, { ok: false, error: 'runId is required.' });
        return;
      }
      const action = body.action || 'cancel';
      const agentId = typeof body.agentId === 'string' && body.agentId ? body.agentId : typeof body.agent_id === 'string' ? body.agent_id : undefined;
      try {
        if (action === 'cancel') {
          const result = deps.swarms.cancel(runId, agentId);
          sendJson(res, 200, { ok: true, ...result });
          return;
        }
        if (action === 'steer') {
          const text = typeof body.text === 'string' ? body.text : '';
          if (!text.trim()) {
            sendJson(res, 400, { ok: false, error: 'text is required for steer.' });
            return;
          }
          let target = agentId;
          const run = deps.swarms.get(runId);
          if (!target && run) {
            const running = run.agents.filter((a) => a.status === 'running' && a.conversationKey);
            if (running.length === 1) target = running[0].id;
          }
          if (!target) {
            sendJson(res, 400, { ok: false, error: 'agentId is required when more than one worker is running.' });
            return;
          }
          const result = await deps.swarms.steer(runId, target, text);
          sendJson(res, 200, { ok: true, steered: result.steered === true, runId: result.runId, agentId: result.agentId });
          return;
        }
        sendJson(res, 400, { ok: false, error: 'action must be cancel or steer.' });
      } catch (err) {
        const code = err?.code === 'NOT_FOUND' ? 404 : err?.code === 'INVALID_ARGS' ? 400 : 500;
        sendJson(res, code, { ok: false, error: err?.message || String(err) });
      }
    }
  });

  mount(`${ROUTE_PREFIX}/usage`, {
    GET: async (req, res) => {
      const query = new URL(req.url || '/', 'http://127.0.0.1').searchParams;
      const force = query.get('refresh') === '1' || query.get('refresh') === 'true';
      const settings = store.get ? store.get() : {};
      const creditsData = deps.credits
        ? await deps.credits.getCredits(settings, { force }).catch((err) => ({ ok: false, warnings: [String(err?.message || err)] }))
        : null;
      const rawStatus = bridge && typeof bridge.getStatus === 'function'
        ? await bridge.getStatus({ probe: query.get('probe') === '1' }).catch((err) => ({ connected: false, lastError: String(err?.message || err) }))
        : null;
      const status = rawStatus
        ? {
            connected: Boolean(rawStatus.connected),
            connecting: Boolean(rawStatus.connecting),
            endpoint: rawStatus.endpoint
              ? {
                  url: rawStatus.endpoint.url || null,
                  pid: rawStatus.endpoint.pid ?? null,
                  agentId: rawStatus.endpoint.agentId || null,
                  source: rawStatus.endpoint.source || null
                }
              : null,
            protocolVersion: rawStatus.protocolVersion || null,
            models: Array.isArray(rawStatus.models) ? rawStatus.models.map((m) => m.model).filter(Boolean).slice(0, 20) : [],
            modelCount: Array.isArray(rawStatus.models) ? rawStatus.models.length : 0,
            activeTurns: Array.isArray(rawStatus.activeTurns) ? rawStatus.activeTurns.length : 0,
            mappedSessions: store && typeof store.sessionSummary === 'function' ? store.sessionSummary().length : 0,
            lastError: rawStatus.lastError || null
          }
        : null;
      const activeSwarms = deps.swarms && typeof deps.swarms.list === 'function'
        ? deps.swarms.list({ activeOnly: true }).slice(0, 5)
        : [];
      sendJson(res, 200, {
        ok: true,
        usage: deps.usage ? deps.usage.summary() : null,
        credits: creditsData,
        status,
        activeSwarms
      });
    }
  });

  mount(`${ROUTE_PREFIX}/usage/reset`, {
    POST: async (_req, res) => {
      await readJsonBody(_req);
      if (deps.usage) deps.usage.reset();
      sendJson(res, 200, { ok: true });
    }
  });

  mount(`${ROUTE_PREFIX}/memory/status`, {
    GET: async (_req, res) => {
      if (!deps.memory) {
        sendJson(res, 503, { ok: false, error: 'Memory sync manager is not initialized.' });
        return;
      }
      sendJson(res, 200, deps.memory.getStatus());
    }
  });

  mount(`${ROUTE_PREFIX}/memory/sync`, {
    POST: async (req, res) => {
      if (!deps.memory) {
        sendJson(res, 503, { ok: false, error: 'Memory sync manager is not initialized.' });
        return;
      }
      const body = await readJsonBody(req);
      try {
        if (body.target === 'kimi' || body.target === 'deepseek') {
          sendJson(res, 200, deps.memory.remember(body.target, body.facts));
          return;
        }
        const direction = typeof body.direction === 'string' && body.direction ? body.direction : 'kimi-to-dsh';
        if (body.dryRun === true) {
          sendJson(res, 200, deps.memory.preview(direction));
          return;
        }
        const result = deps.memory.sync(direction);
        sendJson(res, 200, result);
      } catch (err) {
        const code = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, code, { ok: false, error: String(err?.message || err) });
      }
    }
  });

  mount(`${ROUTE_PREFIX}/test`, {
    POST: async (req, res) => {
      await readJsonBody(req);
      const status = await bridge.getStatus({ probe: true });
      sendJson(res, status.connected ? 200 : 503, {
        ok: status.connected,
        connected: status.connected,
        endpoint: status.endpoint,
        protocolVersion: status.protocolVersion,
        models: status.models,
        ...(status.connected ? {} : { error: status.lastError || 'Kimi Work is unreachable. Is Kimi.app running?' })
      });
    }
  });
}
