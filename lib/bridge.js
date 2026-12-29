import { computeTurnUsage } from './usage.js';
import path from 'node:path';
import { discoverEndpoint } from './discovery.js';

const OPEN_READY_STATE = 1;
const DEFAULT_TIMEOUT_MS = 600000;
const KEEPALIVE_INTERVAL_MS = 60000;
const BUSY_POLL_INTERVAL_MS = 2000;

export function extractTextFromMessage(message) {
  if (!message || typeof message !== 'object') return '';
  if (Array.isArray(message.parts)) {
    const texts = [];
    for (const part of message.parts) {
      if (part && part.kind === 'text' && typeof part.text === 'string') texts.push(part.text);
    }
    if (texts.length > 0) return texts.join('\n');
  }
  return typeof message.text === 'string' ? message.text : '';
}

export function extractReasoningFromMessage(message) {
  if (!message || !Array.isArray(message.parts)) return '';
  const parts = [];
  for (const part of message.parts) {
    if (part && part.kind === 'reasoning' && typeof part.text === 'string') parts.push(part.text);
  }
  return parts.join('\n');
}

const TOOL_PART_KINDS = new Set(['tool', 'tool_call', 'tool-call', 'tool_use', 'toolCall']);

export function toolCallsInMessage(message) {
  if (!message || !Array.isArray(message.parts)) return [];
  const out = [];
  for (const part of message.parts) {
    if (!part || typeof part !== 'object' || !TOOL_PART_KINDS.has(part.kind)) continue;
    const name = part.toolName || part.name || part.tool?.name || part.call?.name;
    if (typeof name === 'string' && name) {
      out.push({ id: String(part.toolCallId || part.id || part.callId || `${name}:${out.length}`), name });
    }
  }
  return out;
}

export function summarizeToolParts(message) {
  return toolCallsInMessage(message).map((t) => t.name);
}

export function extractSubagentRecords(message) {
  if (!message || !Array.isArray(message.parts)) return [];
  const out = [];
  for (const part of message.parts) {
    if (!part || part.kind !== 'subagents' || !Array.isArray(part.subagents)) continue;
    for (const item of part.subagents) {
      if (!item || typeof item !== 'object') continue;
      const id = item.id || item.subagentId;
      if (!id) continue;
      const rec = { id: String(id) };
      if (item.phase !== undefined) rec.phase = item.phase;
      if (item.description !== undefined) rec.description = item.description;
      if (item.summary !== undefined) rec.summary = item.summary;
      if (item.swarmIndex !== undefined) rec.swarmIndex = item.swarmIndex;
      if (item.errorSummary !== undefined) rec.errorSummary = item.errorSummary;
      const ptc = part.parentToolCallId || item.parentToolCallId;
      if (ptc !== undefined) rec.parentToolCallId = ptc;
      out.push(rec);
    }
  }
  return out;
}

function mergeSubagentRecords(map, records) {
  for (const rec of records || []) {
    if (rec && rec.id) map.set(rec.id, { ...(map.get(rec.id) || {}), ...rec });
  }
}

function sortedSubagentRecords(map) {
  return [...map.values()].sort((a, b) => {
    if (a.swarmIndex !== undefined && b.swarmIndex !== undefined && a.swarmIndex !== b.swarmIndex) return a.swarmIndex - b.swarmIndex;
    if (a.swarmIndex !== undefined) return -1;
    if (b.swarmIndex !== undefined) return 1;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function redactSecret(text, secret) {
  let s = String(text ?? '');
  if (typeof secret === 'string' && secret.length >= 8) s = s.split(secret).join('[redacted]');
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g, 'Bearer [redacted]');
  return s.slice(0, 2000);
}

function unrefTimer(timer) {
  if (timer && typeof timer.unref === 'function') timer.unref();
  return timer;
}

function compactObject(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function mapConversationSummary(item) {
  if (!item || typeof item !== 'object') return null;
  return compactObject({
    conversationKey: item.conversationKey,
    title: typeof item.title === 'string' ? item.title : undefined,
    sessionKey: typeof item.sessionKey === 'string' ? item.sessionKey : undefined,
    workspacePath: item.effectiveWorkspacePath || item.workspacePath || undefined,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    origin: item.origin
  });
}

export function mapToolStatusToStopReason(status) {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'aborted':
    case 'cancelled':
      return 'aborted';
    case 'timeout':
    case 'error':
    default:
      return 'error';
  }
}

/**
 * Loopback WebSocket JSON-RPC client for Kimi Work's `control.v1` daemon protocol.
 * - Reads lock/runner state on every (re)connect so daemon restarts (new port/token) are handled.
 * - Matches turn completion by outer `params.turnId` (UUID), never inner `message.turnId` ("0").
 * - Uses push events + `conversations.getBusy` / `getMessages` safety-net polling.
 */
export class KimiBridge {
  constructor(options = {}) {
    this.settingsStore = options.settingsStore;
    this.WebSocketImpl = options.WebSocketImpl || globalThis.WebSocket;
    this.logger = options.logger || console;
    this.discover = options.discover || ((opts) => discoverEndpoint(opts));
    this.openTimeoutMs = options.openTimeoutMs || 12000;
    this.keepaliveIntervalMs = options.keepaliveIntervalMs || KEEPALIVE_INTERVAL_MS;
    this.pollIntervalMs = options.pollIntervalMs || BUSY_POLL_INTERVAL_MS;

    this.ws = null;
    this.connected = false;
    this.connectingPromise = null;
    this.endpoint = null; // public endpoint info (no token)
    this.token = '';
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
    this.activeTurns = new Map();
    this.keepaliveTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.closed = false;
    this.lastError = null;
    this.capabilities = null;
    this.models = null;
    this.modelsFetchedAt = 0;
    this.ownedConversations = new Set();
    this.autoApproveCounts = new Map();
    this.onUsage = typeof options.onUsage === 'function' ? options.onUsage : null;
  }

  markOwned(conversationKey) {
    if (typeof conversationKey === 'string' && conversationKey) this.ownedConversations.add(conversationKey);
  }

  unmarkOwned(conversationKey) {
    this.ownedConversations.delete(conversationKey);
    this.autoApproveCounts.delete(conversationKey);
  }

  isOwnedConversation(conversationKey) {
    return this.ownedConversations.has(conversationKey);
  }

  /**
   * Scoped auto-approval lease for connector-created conversations only.
   * Returns a release function; leases are reference-counted per conversationKey.
   */
  acquireAutoApprove(conversationKey) {
    if (typeof conversationKey !== 'string' || !conversationKey) return () => {};
    this.markOwned(conversationKey);
    this.autoApproveCounts.set(conversationKey, (this.autoApproveCounts.get(conversationKey) || 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.autoApproveCounts.get(conversationKey) || 0) - 1;
      if (next <= 0) this.autoApproveCounts.delete(conversationKey);
      else this.autoApproveCounts.set(conversationKey, next);
    };
  }

  _handleInteractionPending(params) {
    const it = params && typeof params === 'object' ? (params.interaction || params) : null;
    if (!it || typeof it !== 'object') return;
    const interactionId = it.id || it.interactionId;
    if (!interactionId) return;
    const kind = String(it.kind || '');
    const conversationKey =
      it.conversationKey ||
      it.context?.conversationKey ||
      it.payload?.conversationKey ||
      it.turn?.conversationKey ||
      it.context?.turn?.conversationKey;
    // Never touch user-driven Kimi.app windows: only owned conversations with an active auto-approve lease.
    if (!conversationKey || !this.ownedConversations.has(conversationKey)) return;
    if (!((this.autoApproveCounts.get(conversationKey) || 0) > 0)) return;
    if (kind === 'question' || kind === 'plan-review') return;

    let respondParams = null;
    if (kind === 'confirmation' || kind === '') {
      respondParams = { interactionId, optionId: 'confirm' };
    } else if (kind.includes('approval')) {
      respondParams = { interactionId, response: { decision: 'approved' } };
    }
    if (!respondParams) return;
    this.rpc('interaction.respond', respondParams, { timeoutMs: 15000 })
      .catch((err) => {
        // Fallback to optionId confirm for approval kinds that accept confirm option ids.
        if (respondParams.response && kind.includes('approval')) {
          return this.rpc('interaction.respond', { interactionId, optionId: 'confirm' }, { timeoutMs: 15000 }).catch((e2) => {
            this._log('warn', `interaction auto-approve failed: ${this._redact(e2?.message || err)}`);
          });
        }
        this._log('warn', `interaction auto-approve failed: ${this._redact(err?.message || err)}`);
      });
  }

  _settings() {
    return this.settingsStore ? this.settingsStore.get() : {};
  }

  _redact(text) {
    return redactSecret(text, this.token);
  }

  _log(level, message) {
    const fn = this.logger && typeof this.logger[level] === 'function' ? this.logger[level].bind(this.logger) : null;
    if (fn) fn.call(this.logger, `[kimi-work-connector] ${message}`);
  }

  async ensureConnected() {
    if (this.closed) throw new Error('Kimi bridge is disposed.');
    if (this.ws && this.ws.readyState === OPEN_READY_STATE && this.connected) return this.endpoint;
    if (this.connectingPromise) return this.connectingPromise;

    this.connectingPromise = this._connectOnce().finally(() => {
      this.connectingPromise = null;
    });
    return this.connectingPromise;
  }

  async _connectOnce() {
    const s = this._settings();
    const discovered = await this.discover({
      shareDir: s.shareDir,
      agentId: s.agentId,
      wsUrl: s.wsUrl,
      token: s.token
    });
    if (this.closed) throw new Error('Kimi bridge is disposed.');

    // Close any previous socket before replacing.
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const WebSocketImpl = this.WebSocketImpl;
    if (typeof WebSocketImpl !== 'function') {
      throw new Error('Global WebSocket is unavailable in this Node runtime (requires Node >=22).');
    }

    this.token = discovered.token || '';
    this.endpoint = {
      url: discovered.url,
      pid: discovered.pid ?? null,
      agentId: discovered.agentId || 'main',
      source: discovered.source || 'lockfile',
      shareDir: discovered.shareDir || null
    };

    await new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocketImpl(discovered.url, {
        headers: { Authorization: `Bearer ${discovered.token}` }
      });
      this.ws = ws;

      const openTimer = unrefTimer(setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error(`Timed out opening WebSocket to Kimi Work at ${discovered.url}`));
      }, this.openTimeoutMs));

      const settleFail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(openTimer);
        reject(err);
      };

      const onOpen = () => {
        if (settled || this.closed) return;
        settled = true;
        clearTimeout(openTimer);
        this.connected = true;
        this.lastError = null;
        this.reconnectAttempts = 0;
        this._startKeepalive();
        resolve();
      };

      const onMessage = (ev) => this._handleMessage(ev);
      const onClose = () => {
        const wasOpen = this.connected;
        this.connected = false;
        if (this.keepaliveTimer) {
          clearInterval(this.keepaliveTimer);
          this.keepaliveTimer = null;
        }
        this._rejectAllPending(new Error('Kimi Work control WebSocket closed.'));
        if (!settled) {
          settleFail(new Error(`WebSocket closed before connecting to Kimi Work (${discovered.url}). Is Kimi.app running?`));
          return;
        }
        if (!this.closed) {
          this._scheduleReconnect();
          if (wasOpen) this._log('warn', 'Kimi Work control socket closed; will reconnect.');
        }
      };
      const onError = (ev) => {
        const err = ev?.error instanceof Error ? ev.error : new Error(ev?.message || 'Kimi WebSocket error');
        if (!settled) {
          settleFail(new Error(this._redact(err.message)));
        }
        this.lastError = this._redact(err.message);
      };

      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', onOpen);
        ws.addEventListener('message', onMessage);
        ws.addEventListener('close', onClose);
        ws.addEventListener('error', onError);
      } else {
        ws.onopen = onOpen;
        ws.onmessage = onMessage;
        ws.onclose = onClose;
        ws.onerror = onError;
      }
    });
  }

  _scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    const delay = Math.min(15000, 1000 * Math.pow(2, Math.min(this.reconnectAttempts, 4)));
    this.reconnectAttempts += 1;
    this.reconnectTimer = unrefTimer(setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed) return;
      // Only auto-reconnect eagerly while turns are active; idle bridges reconnect lazily on demand.
      if (this.activeTurns.size === 0) return;
      this.ensureConnected().catch((err) => {
        this.lastError = this._redact(err.message);
        this._scheduleReconnect();
      });
    }, delay));
  }

  _startKeepalive() {
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = unrefTimer(setInterval(() => {
      if (!this.connected || this.closed) return;
      this.rpc('capabilities.get', {}, { timeoutMs: 15000, skipConnect: true }).catch(() => {
        // getBusy polls or next reconnect handle dead sockets.
      });
    }, this.keepaliveIntervalMs));
  }

  _handleMessage(ev) {
    let raw = ev && typeof ev === 'object' && 'data' in ev ? ev.data : ev;
    if (typeof raw !== 'string') {
      if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
      else if (raw instanceof ArrayBuffer) raw = Buffer.from(raw).toString('utf8');
      else if (ArrayBuffer.isView(raw)) raw = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('utf8');
      else raw = String(raw);
    }
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.id !== undefined && msg.id !== null && this.pending.has(String(msg.id))) {
      const entry = this.pending.get(String(msg.id));
      this.pending.delete(String(msg.id));
      clearTimeout(entry.timer);
      if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
      if (msg.error) {
        const err = new Error(msg.error.message || `Kimi RPC error (${msg.error.code ?? 'unknown'})`);
        err.code = msg.error.code;
        err.data = msg.error.data;
        entry.reject(err);
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (typeof msg.method === 'string' && msg.id !== undefined && msg.id !== null) {
      // Server-initiated JSON-RPC request: never leave the daemon waiting on a response.
      if (this.ws && this.ws.readyState === OPEN_READY_STATE) {
        try {
          this.ws.send(JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32601, message: `Client does not handle server request: ${msg.method}` }
          }));
        } catch {
          // ignore send failures on closing sockets
        }
      }
      return;
    }

    if (typeof msg.method === 'string') {
      const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
      if (msg.method === 'interaction.pending') this._handleInteractionPending(params);
      for (const listener of [...this.listeners]) {
        try {
          listener(msg.method, params);
        } catch (err) {
          this._log('warn', `notification listener failed: ${this._redact(err?.message || err)}`);
        }
      }
    }
  }

  onNotification(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  _rejectAllPending(err) {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
      entry.reject(err);
    }
    this.pending.clear();
  }

  async rpc(method, params = {}, options = {}) {
    const timeoutMs = options.timeoutMs || 30000;
    if (!options.skipConnect) await this.ensureConnected();
    const ws = this.ws;
    if (!ws || ws.readyState !== OPEN_READY_STATE) {
      throw new Error(`Not connected to Kimi Work while calling ${method}.`);
    }
    const id = `kwc-${Date.now().toString(36)}-${++this.nextId}`;
    return new Promise((resolve, reject) => {
      const entry = { method, resolve, reject, timer: null, signal: options.signal, onAbort: null };
      entry.timer = unrefTimer(setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
        reject(new Error(`Kimi RPC timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs));
      if (options.signal) {
        if (options.signal.aborted) {
          clearTimeout(entry.timer);
          reject(abortError());
          return;
        }
        entry.onAbort = () => {
          if (!this.pending.has(id)) return;
          this.pending.delete(id);
          clearTimeout(entry.timer);
          reject(abortError());
        };
        options.signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      this.pending.set(id, entry);
      try {
        ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(entry.timer);
        reject(err);
      }
    });
  }

  async getCapabilities() {
    const caps = await this.rpc('capabilities.get', {}, { timeoutMs: 15000 });
    this.capabilities = caps;
    return caps;
  }

  async getModels(force = false) {
    if (!force && this.models && Date.now() - this.modelsFetchedAt < 60000) return this.models;
    const res = await this.rpc('conversations.getKimiModelList', {}, { timeoutMs: 20000 });
    const models = Array.isArray(res) ? res : Array.isArray(res?.models) ? res.models : [];
    this.models = { provider: res?.provider, models };
    this.modelsFetchedAt = Date.now();
    return this.models;
  }

  async listConversations(options = {}) {
    const limit = Math.min(100, Math.max(1, Math.round(options.limit || 20)));
    const res = await this.rpc('conversations.list', { limit }, { timeoutMs: 20000 });
    const arr = Array.isArray(res) ? res : Array.isArray(res?.conversations) ? res.conversations : Array.isArray(res?.items) ? res.items : [];
    return arr.map(mapConversationSummary).filter((x) => x && typeof x.conversationKey === 'string').slice(0, limit);
  }

  async getMessages(conversationKey, limit = 50) {
    const res = await this.rpc('conversations.getMessages', { conversationKey, limit }, { timeoutMs: 20000 });
    const arr = Array.isArray(res) ? res : Array.isArray(res?.messages) ? res.messages : [];
    return arr;
  }

  async getBusy(conversationKey) {
    return this.rpc('conversations.getBusy', { conversationKey }, { timeoutMs: 15000 });
  }

  async getContextStatus(conversationKey) {
    return this.rpc('conversations.getContextStatus', { conversationKey }, { timeoutMs: 15000 });
  }

  async cancelConversation(conversationKey) {
    return this.rpc('conversations.cancel', { conversationKey }, { timeoutMs: 15000 });
  }

  async deleteConversation(conversationKey) {
    try {
      return await this.rpc('conversations.delete', { conversationKey }, { timeoutMs: 15000 });
    } catch (err) {
      if (isNotFoundError(err)) this.unmarkOwned(conversationKey);
      throw err;
    } finally {
      this.unmarkOwned(conversationKey);
    }
  }

  async forkConversation(conversationKey, options = {}) {
    const params = { conversationKey };
    if (options.throughTurnId !== undefined && options.throughTurnId !== null && options.throughTurnId !== '') {
      params.throughTurnId = String(options.throughTurnId);
    }
    const res = await this.rpc('conversations.fork', params, { timeoutMs: 60000 });
    const forkKey = res?.conversation?.conversationKey || res?.conversationKey;
    if (!forkKey) throw new Error('Kimi conversations.fork response did not include a conversationKey.');
    this.markOwned(forkKey);
    return forkKey;
  }

  async steerConversation(conversationKey, text, options = {}) {
    const params = { conversationKey, text: String(text || '') };
    if (options.systemPrompt) params.systemPrompt = String(options.systemPrompt);
    if (options.modelAlias) params.modelAlias = String(options.modelAlias);
    if (options.clientSteerId) params.clientSteerId = String(options.clientSteerId).slice(0, 128);
    if (options.permissionMode && ['manual', 'auto', 'yolo'].includes(options.permissionMode)) params.permissionMode = options.permissionMode;
    return this.rpc('conversations.steer', params, { timeoutMs: options.timeoutMs || 30000, signal: options.signal });
  }

  async createConversation(options = {}) {
    const s = this._settings();
    const wsPath = options.workspacePath || s.defaultWorkspace || process.cwd();
    const resolvedWs = path.resolve(wsPath);
    const params = {
      sessionKey: options.sessionKey || s.sessionKey || 'agent:main:main',
      activate: false,
      origin: 'client',
      workspacePath: resolvedWs
    };
    if (typeof options.clientInstructions === 'string' && options.clientInstructions.trim()) {
      params.clientInstructions = options.clientInstructions.trim().slice(0, 16000);
    }
    const res = await this.rpc('conversations.create', params, { timeoutMs: 60000 });
    const conversationKey = res?.conversation?.conversationKey || res?.conversationKey;
    if (!conversationKey) {
      throw new Error('Kimi conversations.create response did not include a conversationKey.');
    }
    this.markOwned(conversationKey);
    return conversationKey;
  }

  /**
   * Send one user turn and wait for terminal completion, with reconnect-safe busy polling.
   * Always resolves to a canonical result object (never rejects for turn-level errors).
   */
  async sendAndWait(options) {
    const s = this._settings();
    const conversationKey = options.conversationKey;
    const text = options.text;
    const timeoutMs = options.timeoutMs || s.turnTimeoutMs || DEFAULT_TIMEOUT_MS;
    const modelAlias = options.modelAlias || s.model || undefined;
    const thinkingLevel = options.thinkingLevel || s.thinkingLevel || undefined;
    const systemPrompt = options.systemPrompt || undefined;
    const permissionMode = options.permissionMode || s.permissionMode || undefined;
    const agentSwarm = options.agentSwarm === true ? true : undefined;
    const signal = options.signal;
    const startedAt = Date.now();

    const nativeSubsMap = new Map();
    const finishBase = (status, extra = {}) => {
      const subs = sortedSubagentRecords(nativeSubsMap);
      return compactObject({
        status,
        text: extra.text !== undefined ? extra.text : lastPolledText || latestText || '',
        conversationKey,
        turnId,
        model: extra.model || modelAlias,
        durationMs: Date.now() - startedAt,
        ...(extra.reasoning || latestReasoning ? { reasoning: extra.reasoning || latestReasoning } : {}),
        ...(extra.error ? { error: this._redact(extra.error) } : {}),
        ...((extra.toolCalls && extra.toolCalls.length > 0) || seenToolNames.length > 0
          ? { toolCalls: extra.toolCalls && extra.toolCalls.length > 0 ? extra.toolCalls : seenToolNames.slice() }
          : {}),
        ...(subs.length > 0 ? { subagents: subs } : {}),
        ...(extra.usage ? { usage: extra.usage } : {}),
        ...(extra.context ? { context: extra.context } : {})
      });
    };

    let turnId = null;
    let latestText = '';
    let lastPolledText = '';
    let latestReasoning = '';
    let lastPolledReasoning = '';
    const seenToolIds = new Set();
    const seenToolNames = [];
    const pendingNewTools = [];

    const trackToolProgress = (message) => {
      for (const t of toolCallsInMessage(message)) {
        if (!seenToolIds.has(t.id)) {
          seenToolIds.add(t.id);
          seenToolNames.push(t.name);
          pendingNewTools.push(t.name);
        }
      }
    };

    const notifyProgress = () => {
      if (typeof options.onProgress !== 'function') return;
      const newTools = pendingNewTools.splice(0, pendingNewTools.length);
      try {
        options.onProgress({
          text: latestText || lastPolledText || '',
          reasoning: latestReasoning || lastPolledReasoning || '',
          subagents: sortedSubagentRecords(nativeSubsMap),
          newTools
        });
      } catch {
        // Progress listeners must never break turn completion.
      }
    };

    if (signal?.aborted) {
      return { status: 'aborted', text: '', conversationKey, durationMs: Date.now() - startedAt };
    }

    // Capture baseline so multi-turn continuation picks only this turn's new assistant messages.
    let baselineIds = new Set();
    let baselineAssistantCount = 0;
    try {
      const before = await this.getMessages(conversationKey, 50);
      baselineIds = new Set(before.map((m) => (m && m.id != null ? String(m.id) : '')).filter(Boolean));
      baselineAssistantCount = before.filter((m) => m?.role === 'assistant').length;
    } catch (err) {
      if (isNotFoundError(err)) throw err;
    }
    const beforeCtx = await this.getContextStatus(conversationKey).catch(() => null);

    let receipt;
    try {
      const sendParams = { conversationKey, text };
      if (modelAlias) sendParams.modelAlias = modelAlias;
      if (thinkingLevel) sendParams.thinkingLevel = thinkingLevel;
      if (systemPrompt) sendParams.systemPrompt = systemPrompt;
      if (permissionMode && ['manual', 'auto', 'yolo'].includes(permissionMode)) sendParams.permissionMode = permissionMode;
      if (agentSwarm) sendParams.agentSwarm = true;
      receipt = await this.rpc('conversations.send', sendParams, {
        timeoutMs: Math.min(timeoutMs, 120000),
        signal
      });
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') {
        await this.cancelConversation(conversationKey).catch(() => undefined);
        return { status: 'aborted', text: '', conversationKey, durationMs: Date.now() - startedAt };
      }
      return {
        status: 'error',
        text: '',
        conversationKey,
        durationMs: Date.now() - startedAt,
        error: this._redact(err?.message || err)
      };
    }

    turnId = receipt?.turnId != null ? String(receipt.turnId) : null;
    const turnState = { turnId, startedAt, conversationKey };
    this.activeTurns.set(`${conversationKey}:${turnId || startedAt}`, turnState);

    return new Promise((resolve) => {
      let settled = false;
      let sawBusy = false;
      let timingOut = false;
      let checkInFlight = false;
      let pollTimer = null;
      let timeoutTimer = null;
      let initialTimer = null;
      let completeDebounce = null;

      const cleanup = () => {
        clearInterval(pollTimer);
        clearTimeout(timeoutTimer);
        clearTimeout(initialTimer);
        clearTimeout(completeDebounce);
        unsubscribe();
        signal?.removeEventListener('abort', onAbort);
        for (const [k, v] of this.activeTurns) {
          if (v === turnState) this.activeTurns.delete(k);
        }
      };

      const finish = (status, extra = {}) => {
        if (settled) return;
        settled = true;
        cleanup();
        void (async () => {
          let afterCtx = null;
          try {
            afterCtx = await this.getContextStatus(conversationKey).catch(() => null);
          } catch {
            afterCtx = null;
          }
          let usageInfo;
          let contextInfo = null;
          if (afterCtx || beforeCtx || extra.text || latestText || lastPolledText) {
            const u = computeTurnUsage(beforeCtx, afterCtx, { prompt: text, text: extra.text !== undefined ? extra.text : latestText || lastPolledText });
            contextInfo = u.context || null;
            delete u.context;
            // Include usage even if all zeros (e.g. instant cached reply); omit only when no context status and nothing generated.
            if (!u.estimated || u.output > 0) usageInfo = u;
          }
          const modelUsed = afterCtx?.model || modelAlias;
          if (usageInfo) {
            try {
              this.onUsage?.({
                at: Date.now(),
                conversationKey,
                model: modelUsed || 'unknown',
                tag: options.usageTag || 'other',
                ...(options.runId ? { runId: options.runId } : {}),
                status,
                durationMs: Date.now() - startedAt,
                usage: usageInfo
              });
            } catch {
              // Usage listeners must never break turn resolution.
            }
          }
          resolve(finishBase(status, { ...extra, model: modelUsed, ...(usageInfo ? { usage: usageInfo } : {}), ...(contextInfo ? { context: contextInfo } : {}) }));
        })();
      };

      const collectNewAssistant = (messages) => {
        const assistants = messages.filter((m) => m && m.role === 'assistant');
        const unseen = assistants.filter((m) => m.id != null && !baselineIds.has(String(m.id)));
        if (unseen.length > 0 || baselineIds.size > 0) return unseen;
        return assistants.slice(baselineAssistantCount);
      };

      const checkTurnDone = async (source) => {
        if (settled || checkInFlight) return;
        checkInFlight = true;
        try {
          // Reconnect if dropped; rpc() ensures connection.
          const busyRes = await this.getBusy(conversationKey);
          if (settled) return;
          if (busyRes?.busy === true) sawBusy = true;

          const elapsed = Date.now() - startedAt;
          // While busy, refresh partial text occasionally (or when a complete event nudged us).
          if (busyRes?.busy === true) {
            if (source === 'complete' || elapsed % 10000 < this.pollIntervalMs) {
              const msgs = await this.getMessages(conversationKey, 50).catch(() => []);
              const fresh = collectNewAssistant(msgs);
              if (fresh.length > 0) {
                const textMsg = [...fresh].reverse().find((m) => extractTextFromMessage(m));
                if (textMsg) lastPolledText = extractTextFromMessage(textMsg);
                const r = fresh.map(extractReasoningFromMessage).filter(Boolean).join('\n');
                if (r) lastPolledReasoning = r;
                for (const m of fresh) {
                  mergeSubagentRecords(nativeSubsMap, extractSubagentRecords(m));
                  trackToolProgress(m);
                }
                notifyProgress();
              }
            }
            return;
          }

          // busy === false: require either observed busy, a complete-event confirmation, or grace elapsed with new output.
          if (elapsed < 1500 && !sawBusy && source !== 'complete') return;
          const msgs = await this.getMessages(conversationKey, 50);
          if (settled) return;
          const fresh = collectNewAssistant(msgs);
          if (fresh.length > 0) {
            const textMsg = [...fresh].reverse().find((m) => extractTextFromMessage(m));
            if (textMsg) lastPolledText = extractTextFromMessage(textMsg);
            const reasoning = fresh.map(extractReasoningFromMessage).filter(Boolean).join('\n');
            const tools = fresh.flatMap(summarizeToolParts);
            for (const m of fresh) mergeSubagentRecords(nativeSubsMap, extractSubagentRecords(m));
            finish('completed', { reasoning: reasoning || undefined, toolCalls: tools });
          } else if (sawBusy && elapsed > 4000) {
            // Kernel went idle without new assistant text (e.g. empty reply or refusal).
            finish('completed', { text: lastPolledText || latestText });
          }
        } catch (err) {
          if (isNotFoundError(err) && !settled) {
            finish('error', { error: `Kimi conversation not found or deleted: ${err.message}` });
          }
          // Transient disconnects: rpc() reconnects on next poll.
        } finally {
          checkInFlight = false;
        }
      };

      const onNotification = (method, params) => {
        if (settled) return;
        if (params?.conversationKey !== conversationKey) return;
        if (turnId && params.turnId != null && String(params.turnId) !== turnId) return;

        if (method === 'conversations.message.snapshot' || method === 'conversations.message.complete') {
          if (params.message && (params.message.role === 'assistant' || !params.message.role)) {
            mergeSubagentRecords(nativeSubsMap, extractSubagentRecords(params.message));
            trackToolProgress(params.message);
            const t = extractTextFromMessage(params.message);
            if (t) latestText = t;
            const r = extractReasoningFromMessage(params.message);
            if (r) latestReasoning = r;
            notifyProgress();
          }
          if (method === 'conversations.message.complete') {
            clearTimeout(completeDebounce);
            completeDebounce = unrefTimer(setTimeout(() => void checkTurnDone('complete'), 250));
          }
          return;
        }
        if (method === 'conversations.message.cancelled') {
          if (timingOut) {
            finish('timeout', {
              text: latestText || lastPolledText,
              error: `Kimi turn timed out after ${Math.round(timeoutMs / 1000)}s and was cancelled.`
            });
          } else {
            finish('cancelled');
          }
          return;
        }
        if (method === 'conversations.message.error') {
          const errMsg = params.error?.message || params.errorMessage || params.message?.error || 'Kimi turn reported an error.';
          finish('error', { error: typeof errMsg === 'string' ? errMsg : JSON.stringify(errMsg) });
        }
      };

      const onAbort = () => {
        void (async () => {
          await this.cancelConversation(conversationKey).catch(() => undefined);
          finish('aborted', { text: latestText || lastPolledText });
        })();
      };

      const unsubscribe = this.onNotification(onNotification);
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      pollTimer = unrefTimer(setInterval(() => void checkTurnDone('poll'), this.pollIntervalMs));
      initialTimer = unrefTimer(setTimeout(() => void checkTurnDone('initial'), 800));
      timeoutTimer = unrefTimer(setTimeout(() => {
        void (async () => {
          timingOut = true;
          await this.cancelConversation(conversationKey).catch(() => undefined);
          // Best-effort final fetch of partial output.
          const msgs = await this.getMessages(conversationKey, 50).catch(() => []);
          const fresh = collectNewAssistant(msgs);
          if (fresh.length > 0) {
            const t = [...fresh].reverse().map(extractTextFromMessage).find(Boolean);
            if (t) lastPolledText = t;
          } else {
            const anyAssistant = msgs.filter((m) => m?.role === 'assistant').map(extractTextFromMessage).filter(Boolean);
            if (anyAssistant.length > 0 && !latestText && !lastPolledText) lastPolledText = anyAssistant[anyAssistant.length - 1];
          }
          finish('timeout', {
            text: latestText || lastPolledText,
            error: `Kimi turn timed out after ${Math.round(timeoutMs / 1000)}s and was cancelled.`
          });
        })();
      }, timeoutMs));
    });
  }

  async getStatus(options = {}) {
    const probe = Boolean(options.probe);
    let probeError = null;
    if (probe) {
      try {
        await this.ensureConnected();
        await Promise.all([this.getCapabilities(), this.getModels(true)]);
      } catch (err) {
        probeError = this._redact(err?.message || err);
      }
    }
    return compactObject({
      ok: probe ? probeError === null : undefined,
      connected: this.connected,
      connecting: Boolean(this.connectingPromise),
      endpoint: this.endpoint
        ? {
            url: this.endpoint.url,
            pid: this.endpoint.pid,
            agentId: this.endpoint.agentId,
            source: this.endpoint.source,
            shareDir: this.endpoint.shareDir
          }
        : null,
      protocolVersion: this.capabilities?.protocolVersion || null,
      endpointId: this.capabilities?.endpointId || null,
      models: Array.isArray(this.models?.models)
        ? this.models.models.map((m) => ({
            model: m.model,
            maxContextSize: m.maxContextSize,
            supportEfforts: m.supportEfforts || [],
            defaultEffort: m.defaultEffort
          }))
        : [],
      modelsFetchedAt: this.modelsFetchedAt || null,
      activeTurns: [...this.activeTurns.values()].map((t) => ({ conversationKey: t.conversationKey, turnId: t.turnId, startedAt: t.startedAt })),
      lastError: probeError || this.lastError || null
    });
  }

  dispose() {
    this.closed = true;
    this.connected = false;
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.keepaliveTimer = null;
    this.reconnectTimer = null;
    this._rejectAllPending(new Error('Kimi bridge disposed.'));
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.listeners.clear();
    this.ownedConversations.clear();
    this.autoApproveCounts.clear();
  }
}

function abortError() {
  const err = new Error('Operation aborted.');
  err.name = 'AbortError';
  return err;
}

export function isNotFoundError(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  return code === 'NOT_FOUND' || /not.?found|不存在|unknown conversation|no such conversation/i.test(msg);
}
