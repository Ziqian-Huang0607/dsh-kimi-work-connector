import crypto from 'node:crypto';
import path from 'node:path';

export const KIMI_LLM_PROVIDER = 'kimi-work';
export const KIMI_LLM_PROVIDER_NAME = 'Kimi Work';

const DEFAULT_MODELS = [
  { model: 'k3-agent', maxContextSize: 262144, capabilities: ['thinking'], supportEfforts: ['low', 'high', 'max'], defaultEffort: 'max' },
  { model: 'k3d2-flash', maxContextSize: 262144, capabilities: ['thinking'], supportEfforts: ['low', 'high', 'max'], defaultEffort: 'high' },
  { model: 'k3d1-agent', maxContextSize: 262144, capabilities: ['thinking'], supportEfforts: ['low', 'high', 'max'], defaultEffort: 'max' },
  { model: 'k2d8-preview', maxContextSize: 262144, capabilities: ['thinking'], supportEfforts: ['low', 'high', 'max'], defaultEffort: 'max' }
];

const EFFORT_NAMES = { low: 'Low', high: 'High', max: 'Max', medium: 'Medium', off: 'Off' };
const SYNTHETIC_USER_KINDS = new Set(['model-selection', 'runtime-context', 'tool-registry', 'system-prompt']);
const MAX_BRIDGE_TOOL_STEPS = 40;

function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const b of content) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
    else if (b.type === 'image') parts.push('[Image omitted: bridged Kimi text turn]');
  }
  return parts.join('\n');
}

function safeJsonStringify(value, fallback = '{}') {
  try {
    return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? Number(v) : v));
  } catch {
    return fallback;
  }
}

function isModelChangeNotice(m, text) {
  const kind = m?.source?.kind;
  if (kind && SYNTHETIC_USER_KINDS.has(kind)) return true;
  const t = text.trim();
  return /^\[model changed:/i.test(t) || t.startsWith('<system-reminder>');
}

/**
 * Extract DSH's session working directory from runtime-context messages
 * (`Current working directory: "/path/to/ws"` injected by dsh-working-directory-context).
 */
export function extractWorkspaceCwd(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const text = textFromContent(list[i]?.content);
    const m = text.match(/Current working directory:\s*"([^"\n]+)"/);
    if (m && m[1] && !m[1].includes('\0')) return m[1];
  }
  return '';
}

/**
 * Latest genuine human message from DSH's message list, ignoring synthetic
 * model-switch notices and runtime-context system reminders that DSH inserts
 * as user-role messages.
 */
export function extractLatestUserText(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i];
    if (!m || m.role !== 'user') continue;
    const text = textFromContent(m.content).trim();
    if (!text || isModelChangeNotice(m, text)) continue;
    return text;
  }
  return '';
}

/**
 * Compact handoff context for the FIRST turn of a new Kimi conversation.
 * Later turns in the same Kimi conversation only send the new user message,
 * because Kimi retains its own native multi-turn history and tool results.
 */
export function buildHandoffPrompt(messages = [], latestText = '') {
  const list = Array.isArray(messages) ? messages : [];
  const prior = [];
  for (const m of list) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const text = textFromContent(m.content).trim();
    if (!text || isModelChangeNotice(m, text)) continue;
    prior.push({ role: m.role === 'user' ? 'User' : 'Assistant', text });
  }
  // Drop the trailing user turn if it matches latestText (it is sent below in full).
  if (prior.length > 0 && prior[prior.length - 1].role === 'User' && prior[prior.length - 1].text === latestText) {
    prior.pop();
  }
  const recent = prior.slice(-12);
  const maxTotal = 20000;
  const lines = [];
  let total = 0;
  for (const t of recent) {
    const clipped = t.text.length > 3000 ? `${t.text.slice(0, 3000)}\n…[truncated]` : t.text;
    const line = `${t.role}:\n${clipped}`;
    if (total + line.length > maxTotal && lines.length > 0) continue;
    lines.push(line);
    total += line.length;
  }
  const ask = latestText || 'Continue with the current task.';
  if (lines.length === 0) return ask;
  return `Here is the recent conversation from DeepSeek Harness for context (you now run as the agent for subsequent messages too):\n\n${lines.join('\n\n')}\n\n---\nLatest user message:\n${ask}`;
}

/**
 * Convert DSH parameter schemas to clean JSON Schema objects. Handles both
 * standard JSON Schema (`{type:'object', properties:...}`) and DSH's internal
 * property-map spec (`{ param: { type:'string', required:true, ... } }`).
 */
export function toolParametersToJsonSchema(params) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    return { type: 'object', properties: {} };
  }
  if (params.type === 'object' || params.properties) {
    return params;
  }
  const properties = {};
  const required = [];
  for (const [key, spec] of Object.entries(params)) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) continue;
    const { required: isReq, ...rest } = spec;
    properties[key] = rest;
    if (isReq === true) required.push(key);
  }
  return { type: 'object', properties, ...(required.length > 0 ? { required } : {}) };
}

function simplifySchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { type: 'object', properties: {} };
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === '$schema' || k === '$id' || k === 'additionalProperties') continue;
    out[k] = v;
  }
  return out;
}

/**
 * Build a bounded tool catalog from DSH's `options.tools` for Kimi. `run_code`
 * is placed first so PTC presets prioritize it. Returns text, valid names, and
 * a stable signature used to detect toolset changes across turns.
 */
export function buildDshToolCatalog(tools, maxChars = 11000) {
  const list = Array.isArray(tools) ? tools.filter((t) => t && typeof t.name === 'string' && t.name.length > 0) : [];
  const seen = new Set();
  const ordered = [];
  for (const t of [...list.filter((t) => t.name === 'run_code'), ...list.filter((t) => t.name !== 'run_code')]) {
    if (seen.has(t.name)) continue;
    seen.add(t.name);
    ordered.push(t);
  }
  const items = [];
  for (const t of ordered.slice(0, 40)) {
    const desc = String(t.description || '').replace(/\s+/g, ' ').trim();
    items.push({
      name: t.name,
      description: desc.length > 4500 ? `${desc.slice(0, 4500)}…` : desc,
      parameters: simplifySchema(toolParametersToJsonSchema(t.parameters))
    });
  }
  const signature = crypto.createHash('sha1').update(safeJsonStringify(items, '')).digest('hex').slice(0, 12);
  // Drop trailing items until within maxChars (never drop run_code if present).
  while (items.length > 1 && safeJsonStringify(items, '').length > maxChars) {
    items.pop();
  }
  let text = safeJsonStringify(items, '[]');
  if (text.length > maxChars) text = text.slice(0, maxChars);
  return { text, names: ordered.map((t) => t.name), signature };
}

function normalizeCallItem(raw, validSet, out, maxCalls, seenIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || out.length >= maxCalls) return;
  const name = typeof raw.name === 'string' ? raw.name : (typeof raw.tool === 'string' ? raw.tool : '');
  if (!name || !validSet.has(name)) return;
  let args = raw.arguments ?? raw.args ?? raw.input ?? raw.parameters ?? {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      return;
    }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return;
  const argumentsJson = safeJsonStringify(args, null);
  if (typeof argumentsJson !== 'string') return;
  let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  if (!id || seenIds.has(id)) {
    do {
      id = `kwc-${crypto.randomBytes(6).toString('hex')}`;
    } while (seenIds.has(id));
  }
  seenIds.add(id);
  out.push({ id, name, arguments: argumentsJson });
}

/**
 * Parse DSH tool-call requests from a Kimi response.
 * Accepted forms (fenced with ```dsh-tool or returned as a bare JSON envelope):
 *   {"calls": [{"name": "run_code", "arguments": {...}}]}
 *   {"name": "run_code", "arguments": {...}}
 *   [{"name": "bash", "arguments": {...}}]
 * Returns null when no valid known tool call is present.
 */
export function parseDshToolCalls(text, validToolNames, maxCalls = 8) {
  const validSet = validToolNames instanceof Set ? validToolNames : new Set(Array.isArray(validToolNames) ? validToolNames : []);
  if (validSet.size === 0 || typeof text !== 'string' || !text.trim()) return null;

  const candidates = [];
  const fenceRe = /```[ \t]*(?:dsh[-_]tool(?:[-_]call)?s?|json)[ \t]*\r?\n?([\s\S]*?)```/gi;
  let m;
  while ((m = fenceRe.exec(text)) !== null) {
    const tag = m[0].slice(0, m[0].indexOf('\n') >= 0 ? m[0].indexOf('\n') : m[0].length).trim();
    if (/^```json$/i.test(tag)) {
      // For plain ```json fences accept explicit envelopes or known tool calls with arguments.
      try {
        const j = JSON.parse(m[1].trim());
        if (j && typeof j === 'object' && (Array.isArray(j.calls) || j.dsh_tool_call || j.dsh_tool)) {
          candidates.push(j);
        } else if (j && typeof j === 'object' && !Array.isArray(j)) {
          const jName = typeof j.name === 'string' ? j.name : (typeof j.tool === 'string' ? j.tool : '');
          const hasArgs = 'arguments' in j || 'args' in j || 'input' in j || 'parameters' in j;
          if (jName && validSet.has(jName) && hasArgs) candidates.push(j);
        }
      } catch { /* not JSON */ }
      continue;
    }
    candidates.push(m[1].trim());
  }

  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    candidates.push(trimmed);
  }

  for (const cand of candidates) {
    let parsed;
    if (typeof cand === 'string') {
      try {
        parsed = JSON.parse(cand);
      } catch {
        continue;
      }
    } else {
      parsed = cand;
    }
    const items = [];
    if (Array.isArray(parsed)) {
      items.push(...parsed);
    } else if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.calls)) items.push(...parsed.calls);
      else if (Array.isArray(parsed.dsh_tool_call)) items.push(...parsed.dsh_tool_call);
      else if (parsed.dsh_tool_call && typeof parsed.dsh_tool_call === 'object') items.push(parsed.dsh_tool_call);
      else if (parsed.dsh_tool && typeof parsed.dsh_tool === 'object') items.push(parsed.dsh_tool);
      else items.push(parsed);
    }
    const out = [];
    const seenIds = new Set();
    for (const item of items) normalizeCallItem(item, validSet, out, maxCalls, seenIds);
    if (out.length > 0) return out;
  }
  return null;
}

function toolContentToText(content, maxChars) {
  let text = '';
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    const parts = [];
    for (const b of content) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
      else if (b.type === 'image') parts.push('[image result omitted]');
      else if (typeof b.text === 'string') parts.push(b.text);
      else parts.push(safeJsonStringify(b, '[non-text tool output]') || '[non-text tool output]');
    }
    text = parts.join('\n');
  } else if (content && typeof content === 'object') {
    text = safeJsonStringify(content, String(content)) || '';
  }
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n…[tool output truncated]` : text;
}

/**
 * Collect tool-role results that DSH appended after the latest genuine human
 * message (ignoring trailing runtime-context `<system-reminder>` user messages).
 * Returns '' when the latest input is a fresh human message instead.
 */
export function extractToolResultsSinceHuman(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  let lastHumanIdx = -1;
  for (let i = 0; i < list.length; i += 1) {
    const m = list[i];
    if (m?.role !== 'user') continue;
    const t = textFromContent(m.content).trim();
    if (t && !isModelChangeNotice(m, t)) lastHumanIdx = i;
  }
  const results = [];
  for (let i = lastHumanIdx + 1; i < list.length; i += 1) {
    const m = list[i];
    if (!m || m.role !== 'tool') continue;
    const label = m.name || m.toolName || m.toolCallId || 'tool';
    const body = toolContentToText(m.content, 12000);
    results.push(`[${label}${m.isError ? ' (error)' : ''}]\n${body || '(empty result)'}`);
  }
  if (results.length === 0) return '';
  let out = results.join('\n\n');
  if (out.length > 36000) out = `${out.slice(0, 36000)}\n…[older tool results truncated]`;
  return out;
}

export function buildClientInstructions(cwd, dshToolCatalogText = '') {
  if (dshToolCatalogText) {
    return [
      'You are Kimi Work running behind a model selector entry in DeepSeek Harness (DSH).',
      `Working directory: ${cwd}. DSH runs tools in this directory.`,
      'DSH NATIVE TOOL BRIDGE (strict):',
      '- DSH executes tools for you and renders them natively to the user. Do NOT use your own native Bash/Read/Write/Edit/Grep/Glob tools to do the user task when you are requesting a DSH tool — request it from DSH instead.',
      '- To call one or more DSH tools, output ONLY a single fenced code block tagged `dsh-tool` containing JSON, and then STOP and wait for DSH tool results:',
      '```dsh-tool',
      '{"calls":[{"name":"run_code","arguments":{"code":"console.log(2+2)","description":"Compute sum"}}]}',
      '```',
      '- Use exact tool names and argument fields from the catalog below. For `run_code`, write a valid async TypeScript function body using the bindings documented in its description and call `console.log` for values you need back.',
      '- Never print text pretending you already ran a tool; never invent tool results. DSH will send real results back as the next user message.',
      '- When the task is finished (no more DSH tool calls needed), reply with a concise plain-Markdown summary and NO dsh-tool code block.',
      'Available DSH tools (JSON array of {name, description, parameters}):',
      dshToolCatalogText
    ].join('\n').slice(0, 15800);
  }
  return [
    'You are Kimi Work running as the agent behind a model in DeepSeek Harness (DSH).',
    `Your working directory is ${cwd}. Treat this as the project workspace for every command and file operation unless the user explicitly specifies another absolute path.`,
    'Behavior:',
    '- Do the work autonomously with your native tools (Bash, Read, Write, Edit, Grep, Glob, etc.). Run commands and edit files when asked; never just print instructions or code blocks pretending you ran them.',
    '- Never output DeepSeek Harness tool-call syntax or call run_code. Use your own native tools directly.',
    '- Do not use the Agent tool (subagents) unless the user explicitly asks for subagents or a swarm.',
    '- Finish the task before replying, then give a concise plain-Markdown summary of actions taken and results.'
  ].join('\n');
}

function bridgeProtocolReminder(catalogText) {
  return [
    'DSH native tools are active for this turn. To call a DSH tool, reply with ONLY a fenced block:',
    '```dsh-tool\n{"calls":[{"name":"<tool>","arguments":{...}}]}\n```',
    'Otherwise reply normally in plain Markdown with no dsh-tool block. Available DSH tools:',
    catalogText
  ].join('\n');
}

function buildToolResultsPrompt(toolResultsText, catalogText, includeCatalog, allowTools, originalGoal = '') {
  const parts = [];
  if (originalGoal) {
    const goal = originalGoal.length > 1500 ? `${originalGoal.slice(0, 1500)}…` : originalGoal;
    parts.push(`Original user request you are fulfilling: "${goal}"`);
    parts.push('');
  }
  parts.push(
    'DeepSeek Harness executed your requested DSH tool call(s). Below are the real results from DSH (do not repeat calls that already succeeded unless a retry is needed):',
    '',
    toolResultsText
  );
  if (!allowTools) {
    parts.push('\nTool-call budget or loop limit reached for this turn: do NOT emit a dsh-tool block now. Give your final answer to the user in plain Markdown based on these results.');
  } else if (includeCatalog) {
    parts.push(`\n${bridgeProtocolReminder(catalogText)}`);
  }
  return parts.join('\n');
}

function getCachedEntries(bridge, store) {
  const list = Array.isArray(bridge.models?.models) ? bridge.models.models.slice() : [];
  const configured = store.get?.().model;
  const ids = new Set(list.map((m) => m?.model).filter(Boolean));
  if (configured && !ids.has(configured)) list.unshift({ model: configured, maxContextSize: 262144 });
  return list.length > 0 ? list : DEFAULT_MODELS;
}

async function getModelEntries(bridge, store) {
  try {
    const res = await Promise.race([
      bridge.getModels(false),
      new Promise((_, reject) => {
        const t = setTimeout(() => reject(new Error('model list timeout')), 4000);
        t.unref?.();
      })
    ]);
    const list = Array.isArray(res?.models) ? res.models.filter((m) => m && typeof m.model === 'string') : [];
    if (list.length > 0) {
      const configured = store.get?.().model;
      const ids = new Set(list.map((m) => m.model));
      if (configured && !ids.has(configured)) list.unshift({ model: configured, maxContextSize: 262144 });
      return list;
    }
  } catch {
    // Fall back to cached or built-in list below.
  }
  return getCachedEntries(bridge, store);
}

function findModelMeta(bridge, store, modelId) {
  const cached = getCachedEntries(bridge, store);
  return cached.find((m) => m?.model === modelId) || null;
}

function buildReasoningMeta(meta) {
  const efforts = Array.isArray(meta?.supportEfforts) && meta.supportEfforts.length > 0
    ? meta.supportEfforts.filter((e) => typeof e === 'string')
    : meta?.capabilities?.includes?.('thinking')
      ? ['low', 'high', 'max']
      : [];
  if (efforts.length === 0) return undefined;
  const defaultEffort = efforts.includes(meta?.defaultEffort) ? meta.defaultEffort : undefined;
  return {
    efforts: efforts.map((id) => ({ id, name: EFFORT_NAMES[id] || id })),
    ...(defaultEffort ? { defaultEffort } : {})
  };
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Kimi cleanup timed out after ${ms}ms`)), ms);
      timer.unref?.();
    })
  ]).finally(() => clearTimeout(timer));
}

function toDshUsage(u) {
  if (!u || typeof u !== 'object') return null;
  const inputTokens = Math.max(0, Math.round(Number(u.inputTotal ?? ((u.inputOther || 0) + (u.inputCacheRead || 0) + (u.inputCacheCreation || 0))) || 0));
  const outputTokens = Math.max(0, Math.round(Number(u.output) || 0));
  const totalTokens = Math.max(0, Math.round(Number(u.totalTokens) || (inputTokens + outputTokens)));
  if (inputTokens === 0 && outputTokens === 0) return null;
  const out = { inputTokens, outputTokens, totalTokens };
  const cacheRead = Math.max(0, Math.round(Number(u.inputCacheRead) || 0));
  if (cacheRead > 0) out.cacheReadTokens = cacheRead;
  return out;
}

function isConversationMissing(resultOrError) {
  const msg = String(resultOrError?.message || resultOrError?.error || '');
  return /conversation.*(?:not found|deleted)|not\s*found.*conversation/i.test(msg);
}

function isTransientUpstreamFetchFailure(result) {
  if (result?.status !== 'error') return false;
  const errText = String(result.error || '');
  const producedNothing = !String(result.text || '').trim() && (!Array.isArray(result.toolCalls) || result.toolCalls.length === 0);
  return producedNothing && /fetch failed|network.*error|socket hang up|ECONNRESET|ETIMEDOUT/i.test(errText);
}

/**
 * Native DSH LLM adapter (`ctx.llm.registerAdapter`) exposing Kimi Work models in
 * DeepSeek's chat model selector. Uses ONE persistent, isolated Kimi Work agent
 * conversation per workspace. When DSH offers tools (PTC `run_code` or Standard
 * mode tools), bridges them natively so DSH executes tools with its own cards and
 * sandbox; otherwise Kimi runs its own native tools.
 */
export function createKimiLlmAdapter(deps) {
  const { bridge, store } = deps;
  const liveConversations = new Map(); // workspace cwd -> state record
  let disposed = false;

  const sessionKeyForWorkspace = (cwd) => `llm:${cwd}`;

  const forgetConversation = (cwd) => {
    liveConversations.delete(cwd);
    try {
      store.clearSessionConversation?.(sessionKeyForWorkspace(cwd));
    } catch {
      // ignore persistence errors
    }
  };

  const createFreshConversation = async (cwd, catalog = null) => {
    const rand = crypto.randomBytes(4).toString('hex');
    const sessionKey = `agent:main:dsh-kwc-${Date.now().toString(36)}-${rand}`;
    const conversationKey = await bridge.createConversation({
      workspacePath: cwd,
      sessionKey,
      clientInstructions: buildClientInstructions(cwd, catalog?.text || '')
    });
    const rec = {
      conversationKey,
      sessionKey,
      bridgeInstructions: Boolean(catalog?.text),
      toolSignature: catalog?.signature || null,
      lastCacheKey: null,
      lastOutcome: null,
      consecutiveToolSteps: 0,
      lastCallSig: '',
      sameCallRepeats: 0
    };
    liveConversations.set(cwd, rec);
    try {
      store.setSessionConversation?.(sessionKeyForWorkspace(cwd), conversationKey, cwd);
    } catch {
      // best-effort persistence
    }
    // Friendly label in Kimi.app conversation list (never blocks turn).
    if (typeof bridge.rpc === 'function') {
      void Promise.resolve(
        bridge.rpc('conversations.rename', { conversationKey, title: `DSH · ${path.basename(cwd) || cwd}` })
      ).catch(() => undefined);
    }
    return { rec, isNew: true };
  };

  const getOrCreateConversation = async (cwd, forceNew = false, catalog = null) => {
    if (forceNew || disposed) {
      if (forceNew) forgetConversation(cwd);
      return createFreshConversation(cwd, catalog);
    }
    const wantBridge = Boolean(catalog?.text);
    const inMem = liveConversations.get(cwd);
    if (inMem?.conversationKey) {
      if (Boolean(inMem.bridgeInstructions) !== wantBridge) {
        forgetConversation(cwd);
        return createFreshConversation(cwd, catalog);
      }
      return { rec: inMem, isNew: false };
    }
    const persisted = store.getSessionConversation?.(sessionKeyForWorkspace(cwd));
    if (persisted) {
      // Conversations persisted before bridgeInstructions tracking (or from another
      // tool mode) carry contradictory clientInstructions; recreate cleanly instead.
      if (wantBridge) {
        forgetConversation(cwd);
        return createFreshConversation(cwd, catalog);
      }
      const rec = {
        conversationKey: persisted,
        sessionKey: null,
        bridgeInstructions: false,
        toolSignature: null, // persisted convo may not know current catalog; refresh once
        lastCacheKey: null,
        lastOutcome: null,
        consecutiveToolSteps: 0,
        lastCallSig: '',
        sameCallRepeats: 0
      };
      liveConversations.set(cwd, rec);
      return { rec, isNew: false };
    }
    return createFreshConversation(cwd, catalog);
  };

  return {
    providerInfo(provider) {
      return { id: provider, name: KIMI_LLM_PROVIDER_NAME };
    },

    providerRetryPolicy() {
      return undefined;
    },

    imageRequestPricing() {
      return undefined;
    },

    imageRequestTarget(_provider, _model, image) {
      return { width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes };
    },

    async listModels(provider) {
      const entries = await getModelEntries(bridge, store);
      const seen = new Set();
      const out = [];
      for (const e of entries) {
        if (!e?.model || seen.has(e.model)) continue;
        seen.add(e.model);
        out.push({
          provider,
          id: e.model,
          name: e.model,
          description: 'Kimi Work agent model (autonomous tools via local Kimi Work)',
          inputModalities: ['text']
        });
      }
      return out;
    },

    async resolveModel(provider, model) {
      const meta = findModelMeta(bridge, store, model);
      const contextWindow = Number.isInteger(meta?.maxContextSize) && meta.maxContextSize > 0 ? meta.maxContextSize : 262144;
      const reasoning = buildReasoningMeta(meta);
      return {
        provider,
        id: model,
        name: model,
        inputModalities: ['text'],
        context: { contextWindow },
        ...(reasoning ? { reasoning } : {})
      };
    },

    async prepareCall(provider, model) {
      const modelInfo = await this.resolveModel(provider, model);
      return { model: modelInfo, stream: (options) => this.stream({ ...options, model: options.model || model }) };
    },

    async dispose() {
      disposed = true;
      const keys = [...liveConversations.values()].map((v) => v.conversationKey);
      liveConversations.clear();
      await Promise.all(keys.map((k) => withTimeout(bridge.deleteConversation(k), 5000).catch(() => undefined)));
    },

    async *stream(options) {
      if (options.signal?.aborted) {
        const err = new Error('Kimi Work request aborted before start.');
        err.code = 'ABORTED';
        throw err;
      }
      const s = store.get?.() || {};
      const cwd = extractWorkspaceCwd(options.messages) || s.defaultWorkspace || process.cwd();
      const latestUserText = extractLatestUserText(options.messages);
      const handoffPrompt = buildHandoffPrompt(options.messages, latestUserText);
      const effort = typeof options.reasoningEffort === 'string' ? options.reasoningEffort : '';
      const thinkingLevel = ['low', 'high', 'max'].includes(effort) ? effort : (s.thinkingLevel || undefined);
      const timeoutMs = s.turnTimeoutMs || 600000;
      const toolMode = s.llmToolMode || 'auto';
      const catalog = (toolMode !== 'native' && Array.isArray(options.tools) && options.tools.length > 0)
        ? buildDshToolCatalog(options.tools)
        : null;
      const bridgeEnabled = Boolean(catalog && catalog.names.length > 0);
      const validToolNames = new Set(bridgeEnabled ? catalog.names : []);

      const queue = [];
      let wake = null;
      const push = (item) => {
        queue.push(item);
        if (wake) {
          const w = wake;
          wake = null;
          w();
        }
      };

      const blocks = {
        reasoning: { index: -1, open: false, text: '' },
        text: { index: -1, open: false, text: '' }
      };
      let nextIndex = 0;

      const emitDelta = (kind, fullText) => {
        const st = blocks[kind];
        if (!fullText || fullText.length <= st.text.length || !fullText.startsWith(st.text)) return;
        const delta = fullText.slice(st.text.length);
        if (!st.open) {
          st.open = true;
          st.index = nextIndex++;
          push({ type: 'block-start', index: st.index, blockType: kind });
        }
        st.text = fullText;
        push({ type: kind === 'reasoning' ? 'reasoning-delta' : 'text-delta', index: st.index, text: delta });
      };

      const closeBlocks = () => {
        for (const kind of ['reasoning', 'text']) {
          const st = blocks[kind];
          if (st.open) {
            push({ type: 'block-end', index: st.index, block: { type: kind, text: st.text } });
            st.open = false;
          }
        }
      };

      const emitToolCalls = (calls) => {
        for (const call of calls) {
          const idx = nextIndex++;
          push({ type: 'block-start', index: idx, blockType: 'tool-call' });
          push({ type: 'tool-call-delta', index: idx, id: call.id, name: call.name, argumentsDelta: call.arguments });
          push({
            type: 'block-end',
            index: idx,
            block: { type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments }
          });
        }
      };

      let settled = false;
      (async () => {
        try {
          let forceNew = false;
          let fetchFailRetries = 0;
          let missingRetries = 0;
          const maxAttempts = 4;

          for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const { rec, isNew } = await getOrCreateConversation(cwd, forceNew, bridgeEnabled ? catalog : null);
            forceNew = false;

            const toolResultsText = bridgeEnabled ? extractToolResultsSinceHuman(options.messages) : '';
            const isHumanTurn = !toolResultsText;
            const catalogChanged = bridgeEnabled && rec.toolSignature !== catalog.signature;
            let allowTools = bridgeEnabled;
            let loopGuardTriggered = false;

            // Loop guard bookkeeping is per conversation and reset on fresh human input.
            if (bridgeEnabled) {
              if (isHumanTurn) {
                // Recompute whether this is the same request as the cached one before resetting.
                const prelimKey = `${options.messages?.length || 0}:human`;
                if (rec.lastHumanCachePrefix !== prelimKey) {
                  rec.consecutiveToolSteps = 0;
                  rec.lastCallSig = '';
                  rec.sameCallRepeats = 0;
                  rec.lastHumanCachePrefix = prelimKey;
                }
              }
              if (rec.sameCallRepeats >= 2 || rec.consecutiveToolSteps >= MAX_BRIDGE_TOOL_STEPS) {
                allowTools = false;
                loopGuardTriggered = true;
              }
            }

            let promptText;
            if (!bridgeEnabled) {
              promptText = isNew ? handoffPrompt : (latestUserText || 'Continue with the current task.');
            } else if (toolResultsText) {
              promptText = buildToolResultsPrompt(toolResultsText, catalog.text, catalogChanged && !isNew, allowTools, latestUserText);
            } else {
              const base = isNew ? handoffPrompt : (latestUserText || 'Continue with the current task.');
              promptText = catalogChanged && !isNew
                ? `${base}\n\n---\n${bridgeProtocolReminder(catalog.text)}`
                : base;
              if (loopGuardTriggered) {
                promptText += '\n\nTool-call budget or loop limit reached for this turn: do NOT emit a dsh-tool block now. Summarize progress and give your final answer in plain Markdown.';
              }
            }

            const cacheKey = `${options.messages?.length || 0}:${crypto.createHash('sha1').update(`${catalog?.signature || 'none'}|${toolResultsText || latestUserText}|${allowTools}`).digest('hex')}`;
            if (attempt === 1 && rec.lastCacheKey === cacheKey && rec.lastOutcome) {
              // Idempotent replay for DSH retries of the exact same request.
              const cached = rec.lastOutcome;
              if (cached.reasoning) {
                push({ type: 'block-start', index: nextIndex, blockType: 'reasoning' });
                push({ type: 'reasoning-delta', index: nextIndex, text: cached.reasoning });
                push({ type: 'block-end', index: nextIndex, block: { type: 'reasoning', text: cached.reasoning } });
                nextIndex += 1;
              }
              if (cached.toolCalls?.length) emitToolCalls(cached.toolCalls);
              else if (cached.text) {
                push({ type: 'block-start', index: nextIndex, blockType: 'text' });
                push({ type: 'text-delta', index: nextIndex, text: cached.text });
                push({ type: 'block-end', index: nextIndex, block: { type: 'text', text: cached.text } });
                nextIndex += 1;
              }
              if (cached.usage) push({ type: 'usage', usage: cached.usage });
              push({ type: 'finish', reason: cached.finishReason });
              settled = true;
              return;
            }

            const releaseLease = typeof bridge.acquireAutoApprove === 'function'
              ? bridge.acquireAutoApprove(rec.conversationKey)
              : () => {};

            let result;
            try {
              result = await bridge.sendAndWait({
                conversationKey: rec.conversationKey,
                usageTag: 'llm',
                text: promptText,
                modelAlias: options.model || undefined,
                thinkingLevel,
                permissionMode: s.permissionMode || 'auto',
                timeoutMs,
                signal: options.signal,
                onProgress: (p) => {
                  emitDelta('reasoning', p.reasoning || '');
                  // In DSH tool-bridge mode buffer text so raw tool-call JSON never leaks into transcript blocks.
                  if (!bridgeEnabled) emitDelta('text', p.text || '');
                }
              });
            } finally {
              releaseLease();
            }

            if (result?.status === 'completed') {
              emitDelta('reasoning', result.reasoning || '');
              closeBlocks();
              const usageChunk = toDshUsage(result.usage);

              let calls = null;
              if (bridgeEnabled && allowTools) {
                calls = parseDshToolCalls(result.text || '', validToolNames);
              }

              if (calls && calls.length > 0) {
                const callSig = JSON.stringify(calls.map((c) => [c.name, c.arguments]));
                if (callSig === rec.lastCallSig) rec.sameCallRepeats += 1;
                else rec.sameCallRepeats = 0;
                rec.lastCallSig = callSig;
                rec.consecutiveToolSteps += 1;
                emitToolCalls(calls);
                if (usageChunk) push({ type: 'usage', usage: usageChunk });
                push({ type: 'finish', reason: { kind: 'tool-calls' } });
                rec.toolSignature = catalog.signature;
                rec.lastCacheKey = cacheKey;
                rec.lastOutcome = {
                  reasoning: result.reasoning || '',
                  text: '',
                  toolCalls: calls,
                  usage: usageChunk,
                  finishReason: { kind: 'tool-calls' }
                };
                settled = true;
                return;
              }

              const finalText = result.text || 'Done.';
              emitDelta('text', finalText);
              if (usageChunk) push({ type: 'usage', usage: usageChunk });
              push({ type: 'finish', reason: { kind: 'stop' } });
              if (bridgeEnabled) rec.toolSignature = catalog.signature;
              rec.lastCacheKey = cacheKey;
              rec.lastOutcome = {
                reasoning: result.reasoning || '',
                text: finalText,
                toolCalls: null,
                usage: usageChunk,
                finishReason: { kind: 'stop' }
              };
              settled = true;
              return;
            }

            const status = result?.status || 'error';
            if (status === 'aborted' || options.signal?.aborted) {
              const err = new Error('Kimi Work turn was aborted.');
              err.code = 'ABORTED';
              throw err;
            }

            if (isConversationMissing(result) && missingRetries < 1) {
              missingRetries += 1;
              forceNew = true;
              continue;
            }
            if (isTransientUpstreamFetchFailure(result) && fetchFailRetries < 1) {
              fetchFailRetries += 1;
              forceNew = true; // fresh kernel session so a broken upstream state is never reused
              continue;
            }

            const err = new Error(`Kimi Work turn ${status}: ${result?.error || 'no assistant response'}`);
            err.code = status === 'timeout' ? 'TIMEOUT' : 'KIMI_TURN_ERROR';
            throw err;
          }
        } catch (err) {
          push({ type: '__failed', error: err });
        }
      })();

      while (true) {
        while (queue.length > 0) {
          const item = queue.shift();
          if (item.type === '__failed') {
            closeBlocks();
            throw item.error;
          }
          yield item;
        }
        if (settled) return;
        await new Promise((r) => { wake = r; });
      }
    }
  };
}
