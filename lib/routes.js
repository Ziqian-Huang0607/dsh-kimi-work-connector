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
