import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const THINKING_LEVELS = ['', 'low', 'high', 'max'];

export const DEFAULT_SETTINGS = Object.freeze({
  shareDir: '',
  agentId: '',
  wsUrl: '',
  token: '',
  defaultWorkspace: '',
  model: '',
  thinkingLevel: '',
  sessionKey: 'agent:main:main',
  turnTimeoutMs: 600000,
  continueConversations: true,
  permissionMode: '',
  llmToolMode: 'auto',
  swarmConcurrency: 4,
  dailyTokenBudget: 0,
  swarmTokenBudget: 0,
  creditRefreshSeconds: 60,
  keepSubagentConversations: false,
  kimiVaultDir: '',
  memoryAutoSync: false,
  memoryAutoSyncMinutes: 30,
  memoryAutoSyncDirection: 'kimi-to-dsh'
});

const STRING_LIMITS = {
  shareDir: 4096,
  agentId: 256,
  wsUrl: 2048,
  token: 512,
  defaultWorkspace: 4096,
  model: 128,
  sessionKey: 256,
  kimiVaultDir: 4096
};

export function dshHomeDir(env = process.env, home = os.homedir()) {
  const raw = env.DSH_HOME && env.DSH_HOME.trim() !== '' ? env.DSH_HOME : path.join(home, '.dsh');
  return path.resolve(raw.replace(/^~(?=$|[\\/])/, home));
}

export function settingsDataDir(env = process.env, home = os.homedir()) {
  return path.join(dshHomeDir(env, home), 'kimi-work-connector');
}

export function publicSettings(settings) {
  const out = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (key === 'token') continue;
    out[key] = settings[key];
  }
  out.tokenConfigured = Boolean(settings.token);
  return out;
}

function cleanString(key, value, current) {
  if (typeof value !== 'string') return current[key];
  const trimmed = key === 'token' || key === 'shareDir' || key === 'defaultWorkspace' || key === 'wsUrl' ? value.trim() : value.trim();
  if (trimmed.length > STRING_LIMITS[key]) return current[key];
  if (key === 'token' && trimmed === '') return current[key]; // empty keeps saved token; null clears it
  return trimmed;
}

export function sanitizeSettingsPatch(patch, current = { ...DEFAULT_SETTINGS }) {
  const next = { ...current };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return next;

  for (const key of Object.keys(STRING_LIMITS)) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      next[key] = cleanString(key, patch[key], current);
    }
  }
  // Explicit clear for optional string fields (except token, which clears via null or clearToken: true).
  for (const key of ['shareDir', 'agentId', 'wsUrl', 'defaultWorkspace', 'model', 'sessionKey', 'kimiVaultDir']) {
    if (patch[key] === '') next[key] = '';
  }
  if (patch.token === null || patch.clearToken === true) next.token = '';

  if (Object.prototype.hasOwnProperty.call(patch, 'thinkingLevel') && THINKING_LEVELS.includes(patch.thinkingLevel)) {
    next.thinkingLevel = patch.thinkingLevel;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'turnTimeoutMs') && Number.isFinite(Number(patch.turnTimeoutMs))) {
    next.turnTimeoutMs = Math.min(1800000, Math.max(30000, Math.round(Number(patch.turnTimeoutMs))));
  }
  if (typeof patch.continueConversations === 'boolean') {
    next.continueConversations = patch.continueConversations;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'permissionMode') && ['', 'auto', 'yolo', 'manual'].includes(patch.permissionMode)) {
    next.permissionMode = patch.permissionMode;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'llmToolMode') && ['auto', 'native'].includes(patch.llmToolMode)) {
    next.llmToolMode = patch.llmToolMode;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'swarmConcurrency') && Number.isFinite(Number(patch.swarmConcurrency))) {
    next.swarmConcurrency = Math.min(16, Math.max(1, Math.round(Number(patch.swarmConcurrency))));
  }
  for (const [key, min, max] of [['dailyTokenBudget', 0, 1000000000], ['swarmTokenBudget', 0, 1000000000], ['creditRefreshSeconds', 15, 3600]]) {
    if (Object.prototype.hasOwnProperty.call(patch, key) && Number.isFinite(Number(patch[key]))) {
      next[key] = Math.min(max, Math.max(min, Math.round(Number(patch[key]))));
    }
  }
  if (typeof patch.keepSubagentConversations === 'boolean') {
    next.keepSubagentConversations = patch.keepSubagentConversations;
  }
  if (typeof patch.memoryAutoSync === 'boolean') {
    next.memoryAutoSync = patch.memoryAutoSync;
  }
  if (patch.memoryAutoSyncMinutes !== undefined && Number.isFinite(Number(patch.memoryAutoSyncMinutes))) {
    next.memoryAutoSyncMinutes = Math.min(1440, Math.max(5, Math.round(Number(patch.memoryAutoSyncMinutes))));
  }
  if (typeof patch.memoryAutoSyncDirection === 'string' && ['kimi-to-dsh', 'dsh-to-kimi', 'both'].includes(patch.memoryAutoSyncDirection)) {
    next.memoryAutoSyncDirection = patch.memoryAutoSyncDirection;
  }
  return next;
}

function readJsonFile(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, filePath);
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SESSION_ENTRIES = 500;

/**
 * Persists non-secret connector settings (token at 0600 on host disk only, never exposed via API)
 * and the DSH-session -> Kimi-conversationKey mapping for multi-turn continuity.
 */
export class SettingsStore {
  constructor(options = {}) {
    this.dir = options.dir || settingsDataDir(options.env, options.home);
    this.settingsFile = path.join(this.dir, 'settings.json');
    this.sessionsFile = path.join(this.dir, 'sessions.json');
    const raw = readJsonFile(this.settingsFile, {});
    this.settings = sanitizeSettingsPatch(raw, { ...DEFAULT_SETTINGS });
    this.sessions = readJsonFile(this.sessionsFile, {});
    this._pruneSessions();
  }

  get() {
    return { ...this.settings };
  }

  public() {
    return publicSettings(this.settings);
  }

  update(patch) {
    this.settings = sanitizeSettingsPatch(patch, this.settings);
    writeJsonAtomic(this.settingsFile, this.settings);
    return this.get();
  }

  _pruneSessions() {
    const now = Date.now();
    const entries = Object.entries(this.sessions)
      .filter(([, v]) => v && typeof v.conversationKey === 'string' && now - (v.updatedAt || 0) < SESSION_TTL_MS)
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, MAX_SESSION_ENTRIES);
    this.sessions = Object.fromEntries(entries);
  }

  _saveSessions() {
    try {
      this._pruneSessions();
      writeJsonAtomic(this.sessionsFile, this.sessions);
    } catch {
      // Session continuity is a convenience; never fail a turn over cache write errors.
    }
  }

  getSessionConversation(sessionKey) {
    const entry = this.sessions[sessionKey];
    if (!entry || Date.now() - (entry.updatedAt || 0) >= SESSION_TTL_MS) return undefined;
    return entry.conversationKey;
  }

  setSessionConversation(sessionKey, conversationKey, workspacePath) {
    if (!sessionKey || !conversationKey) return;
    this.sessions[sessionKey] = { conversationKey, workspacePath: workspacePath || '', updatedAt: Date.now() };
    this._saveSessions();
  }

  clearSessionConversation(sessionKey) {
    if (!Object.prototype.hasOwnProperty.call(this.sessions, sessionKey)) return false;
    delete this.sessions[sessionKey];
    this._saveSessions();
    return true;
  }

  sessionSummary() {
    return Object.entries(this.sessions).map(([sessionKey, v]) => ({
      sessionKey,
      conversationKey: v.conversationKey,
      updatedAt: v.updatedAt
    }));
  }
}
