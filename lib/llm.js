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

function isModelChangeNotice(m, text) {
  if (m?.source?.kind === 'model-selection') return true;
  return /^\[model changed:/i.test(text.trim());
}

/**
 * Latest genuine human message from DSH's message list, ignoring synthetic
 * model-switch notices that DSH inserts as user-role messages.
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

export function buildClientInstructions(cwd) {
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
 * conversation per workspace so plain-text follow-ups ("continue", "fix that")
 * run with native multi-turn memory, autonomous tool use, and permission handling.
 */
export function createKimiLlmAdapter(deps) {
  const { bridge, store } = deps;
  const liveConversations = new Map(); // workspace cwd -> { conversationKey, sessionKey }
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

  const createFreshConversation = async (cwd) => {
    const rand = crypto.randomBytes(4).toString('hex');
    const sessionKey = `agent:main:dsh-kwc-${Date.now().toString(36)}-${rand}`;
    const conversationKey = await bridge.createConversation({
      workspacePath: cwd,
      sessionKey,
      clientInstructions: buildClientInstructions(cwd)
    });
    liveConversations.set(cwd, { conversationKey, sessionKey });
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
    return { conversationKey, isNew: true };
  };

  const getOrCreateConversation = async (cwd, forceNew = false) => {
    if (forceNew || disposed) {
      if (forceNew) forgetConversation(cwd);
      return createFreshConversation(cwd);
    }
    const inMem = liveConversations.get(cwd)?.conversationKey;
    if (inMem) return { conversationKey: inMem, isNew: false };
    const persisted = store.getSessionConversation?.(sessionKeyForWorkspace(cwd));
    if (persisted) {
      liveConversations.set(cwd, { conversationKey: persisted, sessionKey: null });
      return { conversationKey: persisted, isNew: false };
    }
    return createFreshConversation(cwd);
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
      const cwd = s.defaultWorkspace || process.cwd();
      const latestUserText = extractLatestUserText(options.messages);
      const handoffPrompt = buildHandoffPrompt(options.messages, latestUserText);
      const effort = typeof options.reasoningEffort === 'string' ? options.reasoningEffort : '';
      const thinkingLevel = ['low', 'high', 'max'].includes(effort) ? effort : (s.thinkingLevel || undefined);
      const timeoutMs = s.turnTimeoutMs || 600000;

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

      let settled = false;
      (async () => {
        try {
          let forceNew = false;
          let fetchFailRetries = 0;
          let missingRetries = 0;
          const maxAttempts = 4;

          for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const { conversationKey, isNew } = await getOrCreateConversation(cwd, forceNew);
            forceNew = false;
            const promptText = isNew ? handoffPrompt : (latestUserText || 'Continue with the current task.');

            const releaseLease = typeof bridge.acquireAutoApprove === 'function'
              ? bridge.acquireAutoApprove(conversationKey)
              : () => {};

            let result;
            try {
              result = await bridge.sendAndWait({
                conversationKey,
                usageTag: 'llm',
                text: promptText,
                modelAlias: options.model || undefined,
                thinkingLevel,
                permissionMode: s.permissionMode || 'auto',
                timeoutMs,
                signal: options.signal,
                onProgress: (p) => {
                  emitDelta('reasoning', p.reasoning || '');
                  emitDelta('text', p.text || '');
                }
              });
            } finally {
              releaseLease();
            }

            if (result?.status === 'completed') {
              emitDelta('reasoning', result.reasoning || '');
              emitDelta('text', result.text || '');
              closeBlocks();
              const usageChunk = toDshUsage(result.usage);
              if (usageChunk) push({ type: 'usage', usage: usageChunk });
              push({ type: 'finish', reason: { kind: 'stop' } });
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
