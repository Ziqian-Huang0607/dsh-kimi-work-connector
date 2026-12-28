import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export class KimiDiscoveryError extends Error {
  constructor(message, code = 'KIMI_NOT_FOUND', details = {}) {
    super(message);
    this.name = 'KimiDiscoveryError';
    this.code = code;
    this.details = details;
  }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * Validate that a WebSocket control URL points only at this machine.
 * Never allow a configured endpoint to exfiltrate the control token to a remote host.
 */
export function assertLoopbackWsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throw new KimiDiscoveryError('Kimi control URL is empty.', 'KIMI_BAD_ENDPOINT');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new KimiDiscoveryError('Kimi control URL is not a valid URL.', 'KIMI_BAD_ENDPOINT');
  }
  if (parsed.protocol !== 'ws:') {
    throw new KimiDiscoveryError(`Kimi control URL must use ws:// (got ${parsed.protocol})`, 'KIMI_BAD_ENDPOINT');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new KimiDiscoveryError(`Refusing non-loopback Kimi control URL host "${parsed.hostname}". Only 127.0.0.1 / localhost are allowed.`, 'KIMI_NON_LOOPBACK');
  }
  if (parsed.username || parsed.password) {
    throw new KimiDiscoveryError('Kimi control URL must not embed credentials.', 'KIMI_BAD_ENDPOINT');
  }
  return parsed.toString();
}

export function defaultKimiShareDir(platform = process.platform, env = process.env, home = os.homedir()) {
  if (env.KIMI_SHARE_DIR && env.KIMI_SHARE_DIR.trim() !== '') return path.resolve(env.KIMI_SHARE_DIR);
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'kimi-desktop', 'daimon-share', 'daimon');
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'kimi-desktop', 'daimon-share', 'daimon');
  }
  return path.join(home, '.config', 'kimi-desktop', 'daimon-share', 'daimon');
}

/**
 * Accept either the `daimon` dir itself, `daimon-share`, or `kimi-desktop`, and normalize to `daimon`.
 */
export async function normalizeShareDir(candidate) {
  const direct = path.resolve(candidate);
  const candidates = [
    direct,
    path.join(direct, 'daimon-share', 'daimon'),
    path.join(direct, 'daimon')
  ];
  for (const dir of candidates) {
    try {
      const st = await fs.stat(path.join(dir, 'agents'));
      if (st.isDirectory()) return dir;
    } catch {
      // try next layout
    }
  }
  // Even if agents dir is absent yet, return the canonical path so the error message is precise.
  return candidates[0];
}

function endpointFromCandidate(ce, source) {
  if (!ce || typeof ce !== 'object') return null;
  const url = ce.url;
  const token = ce.auth?.token ?? ce.token;
  if (typeof url !== 'string' || typeof token !== 'string' || token === '') return null;
  const cleanUrl = assertLoopbackWsUrl(url);
  return {
    url: cleanUrl,
    token,
    pid: typeof ce.pid === 'number' ? ce.pid : null,
    agentId: typeof ce.agentId === 'string' ? ce.agentId : undefined,
    source
  };
}

export function isProcessAlive(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function readJsonSafe(filePath) {
  try {
    const text = await fs.readFile(filePath, 'utf8');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Discover the live Kimi Work (daimon) loopback control endpoint.
 * Reads fresh on every reconnect because Kimi.app rotates port and token on restart.
 * Tokens are never included in thrown error messages.
 */
export async function discoverEndpoint(options = {}) {
  const {
    shareDir: shareDirOpt,
    agentId: agentIdOpt,
    wsUrl,
    token,
    env = process.env,
    platform = process.platform,
    home = os.homedir(),
    checkPid = true
  } = options;

  // Manual override (token stored locally on host only).
  if (typeof wsUrl === 'string' && wsUrl.trim() !== '' && typeof token === 'string' && token !== '') {
    return {
      url: assertLoopbackWsUrl(wsUrl),
      token,
      pid: null,
      agentId: agentIdOpt || 'manual',
      source: 'manual',
      shareDir: null
    };
  }

  const rawDir = (typeof shareDirOpt === 'string' && shareDirOpt.trim() !== '') ? shareDirOpt : defaultKimiShareDir(platform, env, home);
  const shareDir = await normalizeShareDir(rawDir);

  const configJson = await readJsonSafe(path.join(shareDir, 'config.json'));
  const defaultAgentId =
    (typeof agentIdOpt === 'string' && agentIdOpt.trim() !== '' ? agentIdOpt.trim() : null) ||
    configJson?.agents?.default ||
    'main';

  const agentIds = [];
  const pushId = (id) => {
    if (typeof id === 'string' && id.trim() !== '' && !id.includes('/') && !id.includes('\\') && !id.includes('..') && !agentIds.includes(id)) {
      agentIds.push(id);
    }
  };
  pushId(defaultAgentId);
  pushId('main');
  try {
    const entries = await fs.readdir(path.join(shareDir, 'agents'), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) pushId(entry.name);
    }
  } catch {
    // handled below with a descriptive error
  }

  const stale = [];
  for (const id of agentIds) {
    const agentDir = path.join(shareDir, 'agents', id);
    const sources = [
      { file: path.join(agentDir, 'state-root.lock'), tag: 'state-root.lock' },
      { file: path.join(agentDir, 'runner.state.json'), tag: 'runner.state.json' }
    ];
    for (const { file, tag } of sources) {
      const json = await readJsonSafe(file);
      if (!json) continue;
      const found = endpointFromCandidate(json.controlEndpoint, tag);
      if (!found) continue;
      if (found.pid && checkPid && !isProcessAlive(found.pid)) {
        stale.push({ agentId: id, pid: found.pid });
        continue;
      }
      return { ...found, agentId: id, shareDir };
    }
  }

  if (stale.length > 0) {
    throw new KimiDiscoveryError(
      `Found stale Kimi Work lock files (PID ${stale.map((s) => s.pid).join(', ')} is not running). Open Kimi.app (Kimi Work) first, then retry.`,
      'KIMI_NOT_RUNNING',
      { shareDir, stale }
    );
  }
  throw new KimiDiscoveryError(
    `Kimi Work control endpoint was not found under ${shareDir}/agents. Make sure Kimi.app is installed and running with its local daemon enabled.`,
    'KIMI_NOT_FOUND',
    { shareDir, checkedAgents: agentIds }
  );
}
