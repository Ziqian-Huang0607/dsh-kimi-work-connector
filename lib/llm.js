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
    else if (b.type === 'tool-call') parts.push(`[Tool call: ${b.name || 'tool'}(${b.arguments || ''})]`);
  }
  return parts.join('\n');
}

/**
 * Convert DSH GenerateOptions.messages into one self-contained Kimi Work prompt.
 * Prior turns are replayed as a transcript because each model call runs in a fresh,
 * auto-deleted Kimi conversation (zero leftover conversations in Kimi.app).
 */
export function buildPromptFromMessages(messages = [], extraSystem = '') {
  const systemParts = typeof extraSystem === 'string' && extraSystem.trim() ? [extraSystem.trim()] : [];
  const turns = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m) continue;
    const text = textFromContent(m.content).trim();
    if (!text) continue;
    if (m.role === 'system' || m.role === 'developer') systemParts.push(text);
    else if (m.role === 'user') turns.push({ role: 'User', text });
    else if (m.role === 'assistant') turns.push({ role: 'Assistant', text });
    else if (m.role === 'tool') turns.push({ role: 'Tool result', text });
  }

  // Bound replay size so long DSH sessions stay well inside Kimi's context window.
  const maxTurnChars = 180000;
  let kept = turns.slice(-40);
  let total = kept.reduce((n, t) => n + t.text.length, 0);
  while (kept.length > 1 && total > maxTurnChars) {
    total -= kept[0].text.length;
    kept = kept.slice(1);
  }

  const systemBlock = systemParts.length > 0
    ? `<context-instructions>\n${systemParts.join('\n\n')}\n</context-instructions>\n\n`
    : '';
  let body;
  if (kept.length <= 1 && kept[0]?.role === 'User') {
    body = kept[0].text;
  } else {
    const transcript = kept.map((t) => `${t.role}:\n${t.text}`).join('\n\n');
    body = `Conversation so far:\n\n${transcript}\n\nRespond to the latest user message above.`;
  }
  const tail = '\n\n(You are Kimi Work running this turn inside DeepSeek Harness. Use your own tools in Kimi Work if needed, and answer directly in plain text without DeepSeek tool-call syntax.)';
  return systemBlock + body + tail;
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

/**
 * Native DSH LLM adapter (`ctx.llm.registerAdapter`) exposing Kimi Work models in
 * DeepSeek's chat model selector. Each model call runs on Kimi Work's own agent loop
 * and streams reasoning + answer text back over DSH's stream protocol.
 */
export function createKimiLlmAdapter(deps) {
  const { bridge, store } = deps;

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
          description: 'Kimi Work agent model (runs inside local Kimi Work app)',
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

    async *stream(options) {
      if (options.signal?.aborted) {
        const err = new Error('Kimi Work request aborted before start.');
        err.code = 'ABORTED';
        throw err;
      }
      const s = store.get?.() || {};
      const cwd = s.defaultWorkspace || process.cwd();
      const promptText = buildPromptFromMessages(options.messages, options.system);
      const effort = typeof options.reasoningEffort === 'string' ? options.reasoningEffort : '';
      const thinkingLevel = ['low', 'high', 'max'].includes(effort) ? effort : undefined;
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

      let conversationKey = null;
      try {
        conversationKey = await bridge.createConversation({ workspacePath: cwd });
        void bridge.sendAndWait({
          conversationKey,
          usageTag: 'llm',
          text: promptText,
          modelAlias: options.model || undefined,
          thinkingLevel,
          timeoutMs,
          signal: options.signal,
          onProgress: (p) => {
            emitDelta('reasoning', p.reasoning || '');
            emitDelta('text', p.text || '');
          }
        }).then(
          (result) => push({ type: '__settled', result }),
          (err) => push({ type: '__settled', error: err })
        );

        while (true) {
          while (queue.length > 0) {
            const item = queue.shift();
            if (item.type !== '__settled') {
              yield item;
              continue;
            }
            const settledResult = item.result;
            if (item.error) throw item.error;
            // Flush any final text/reasoning that snapshots reported at completion.
            emitDelta('reasoning', settledResult?.reasoning || '');
            emitDelta('text', settledResult?.text || '');
            closeBlocks();
            while (queue.length > 0) yield queue.shift();
            if (settledResult?.status === 'completed') {
              yield { type: 'finish', reason: { kind: 'stop' } };
              return;
            }
            const err = new Error(settledResult?.error || `Kimi Work turn ended with status ${settledResult?.status || 'error'}.`);
            if (settledResult?.status === 'aborted' || settledResult?.status === 'cancelled') err.code = 'ABORTED';
            throw err;
          }
          await new Promise((r) => { wake = r; });
        }
      } finally {
        if (conversationKey) {
          await withTimeout(bridge.deleteConversation(conversationKey), 5000).catch(() => undefined);
        }
      }
    }
  };
}
