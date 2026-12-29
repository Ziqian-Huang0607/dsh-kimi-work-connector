import path from 'node:path';
import { isNotFoundError } from './bridge.js';
import { createSwarmTools } from './swarm-tools.js';
import { createUsageTool } from './usage-tools.js';
import { createMemorySyncTool } from './memory-tools.js';

export const ASK_TOOL_NAME = 'kimi_work_ask';
export const STATUS_TOOL_NAME = 'kimi_work_status';
export const CONVERSATIONS_TOOL_NAME = 'kimi_work_conversations';
export const CANCEL_TOOL_NAME = 'kimi_work_cancel';

const MAX_TOOL_TIMEOUT_MS = 1860000; // exceeds the 30-minute max turn timeout

function invalidArgs(message) {
  const err = new Error(`${message}`);
  err.code = 'INVALID_ARGS';
  return err;
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function optionalString(record, key, maxLen = 4096) {
  const v = record[key];
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw invalidArgs(`Argument "${key}" must be a string.`);
  if (v.length > maxLen) throw invalidArgs(`Argument "${key}" exceeds ${maxLen} characters.`);
  return v;
}

function optionalBoolean(record, key, fallback) {
  const v = record[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'boolean') throw invalidArgs(`Argument "${key}" must be a boolean.`);
  return v;
}

function compactObject(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function sessionKeyOf(exec) {
  const candidate =
    exec?.agent?.session?.id ||
    exec?.agent?.sessionId ||
    exec?.sessionId ||
    exec?.agent?.id ||
    'default';
  return `dsh:${String(candidate)}`;
}

function textBlock(text) {
  return [{ type: 'text', text: String(text) }];
}

function truncate(text, max) {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

const ASK_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['completed', 'cancelled', 'timeout', 'aborted', 'error'] },
    text: { type: 'string', description: "Kimi Work's reply text (or partial text on timeout/cancel)." },
    conversationKey: { type: 'string', description: 'Kimi conversation key, usable as conversation_key on follow-up calls.' },
    durationMs: { type: 'number' },
    turnId: { type: 'string' },
    model: { type: 'string' },
    reasoning: { type: 'string' },
    usage: { type: 'object', additionalProperties: true },
    context: { type: 'object', additionalProperties: true },
    error: { type: 'string' }
  },
  required: ['status', 'text', 'conversationKey', 'durationMs'],
  additionalProperties: false
};

export function createAskTool(deps) {
  const { bridge, store } = deps;
  const properties = {
    prompt: { type: 'string', minLength: 1, description: 'The message or task to send to Kimi Work. Write a complete, self-contained prompt.' },
    conversation_key: { type: 'string', description: 'Optional explicit Kimi conversationKey to continue. Takes precedence over session mapping.' },
    continue_conversation: { type: 'boolean', description: 'Continue the Kimi conversation mapped to this DeepSeek session (default: plugin setting, on by default). Set false to start a brand-new conversation.' },
    workspace: { type: 'string', description: 'Absolute working directory path for a newly created Kimi conversation. Omit to use plugin default or current workspace.' },
    model: { type: 'string', description: 'Kimi model alias (modelAlias), e.g. k2d8-preview, k3-agent. Omit to use Kimi default or plugin setting.' },
    thinking: { type: 'string', enum: ['low', 'high', 'max'], description: 'Kimi thinking/effort level. Omit to use plugin setting or model default.' },
    timeout_ms: { type: 'integer', minimum: 30000, maximum: 1800000, description: 'Max milliseconds to wait for Kimi reply (default 600000 = 10 min, capped at 1800000).' },
    ephemeral: { type: 'boolean', description: 'If true, delete the Kimi conversation after receiving the reply. Default false.' },
    include_reasoning: { type: 'boolean', description: 'If true, include Kimi reasoning text in the structured output. Default false.' }
  };
  return {
    name: ASK_TOOL_NAME,
    description:
      'Ask Kimi Work (the local Kimi.app agent, with its own models, skills, tools and workspace) a question or give it a task. ' +
      'By default follow-up calls in the same DeepSeek session continue the same Kimi conversation; pass continue_conversation=false or a fresh prompt flow for a new thread, or pass conversation_key explicitly. ' +
      'Kimi Work runs the turn asynchronously on the local daemon; this tool waits for completion. Requires Kimi.app to be running.',
    parameters: {
      type: 'object',
      properties,
      required: ['prompt'],
      additionalProperties: false
    },
    output: {
      schema: ASK_OUTPUT_SCHEMA,
      render(_args, value) {
        const v = asRecord(value);
        const status = v.status || 'unknown';
        const parts = [];
        if (v.text) parts.push(v.text);
        if (status !== 'completed') {
          parts.unshift(`[Kimi Work status: ${status}${v.error ? ` — ${v.error}` : ''}]`);
          if (v.text) parts.push('\n(Above is partial output returned before the turn ended.)');
        } else if (v.error) {
          parts.push(`Note: ${v.error}`);
        }
        if (parts.length === 0) parts.push(`[Kimi Work finished with status ${status} and empty text.]`);
        parts.push(`\n---\nKimi Work conversationKey: \`${v.conversationKey || ''}\` · duration: ${Math.round((v.durationMs || 0) / 100) / 10}s${v.model ? ` · model: ${v.model}` : ''}${v.usage && v.usage.totalTokens ? ` · tokens: ${Number(v.usage.totalTokens).toLocaleString('en-US')}${v.usage.output ? ` (out ${Number(v.usage.output).toLocaleString('en-US')})` : ''}${v.usage.estimated ? ' est' : ''}` : ''}`);
        return textBlock(parts.join('\n'));
      }
    },
    timeoutMs: MAX_TOOL_TIMEOUT_MS,
    async execute(rawArgs, exec) {
      const args = asRecord(rawArgs);
      const allowed = new Set(Object.keys(properties));
      for (const key of Object.keys(args)) {
        if (!allowed.has(key)) throw invalidArgs(`Unknown argument "${key}" for ${ASK_TOOL_NAME}.`);
      }
      const prompt = optionalString(args, 'prompt', 200000);
      if (!prompt || prompt.trim() === '') throw invalidArgs('Argument "prompt" is required and must be a non-empty string.');

      const settings = store.get();
      const explicitKey = optionalString(args, 'conversation_key', 512);
      const continueConv = optionalBoolean(args, 'continue_conversation', settings.continueConversations);
      const ephemeral = optionalBoolean(args, 'ephemeral', false);
      const includeReasoning = optionalBoolean(args, 'include_reasoning', false);
      const model = optionalString(args, 'model', 128);
      const thinking = optionalString(args, 'thinking', 32);
      if (thinking && !['low', 'high', 'max'].includes(thinking)) throw invalidArgs('thinking must be low, high, or max.');
      let timeoutMs = args.timeout_ms === undefined ? undefined : Number(args.timeout_ms);
      if (timeoutMs !== undefined) {
        if (!Number.isInteger(timeoutMs) || timeoutMs < 30000 || timeoutMs > 1800000) {
          throw invalidArgs('timeout_ms must be an integer between 30000 and 1800000.');
        }
      }

      const workspaceArg = optionalString(args, 'workspace', 4096);
      if (workspaceArg && !path.isAbsolute(workspaceArg)) throw invalidArgs('Argument "workspace" must be an absolute path.');

      const sessionKey = sessionKeyOf(exec);
      const mappedKey = continueConv && !explicitKey ? store.getSessionConversation(sessionKey) : undefined;
      let conversationKey = explicitKey || mappedKey || undefined;
      let createdHere = false;
      const workspacePath = workspaceArg || settings.defaultWorkspace || process.cwd();

      const runTurn = async (key) =>
        bridge.sendAndWait({
          conversationKey: key,
          text: prompt,
          modelAlias: model,
          thinkingLevel: thinking,
          timeoutMs,
          usageTag: 'ask',
          signal: exec?.signal
        });

      try {
        if (!conversationKey) {
          conversationKey = await bridge.createConversation({ workspacePath });
          createdHere = true;
        }
        let result = await runTurn(conversationKey);
        // A mapped conversation may have been deleted in Kimi.app; transparently recreate once.
        if (!explicitKey && result.status === 'error' && result.error && isNotFoundError({ message: result.error })) {
          if (mappedKey === conversationKey) store.clearSessionConversation(sessionKey);
          conversationKey = await bridge.createConversation({ workspacePath });
          createdHere = true;
          result = await runTurn(conversationKey);
        }

        if (continueConv && !ephemeral && result.status !== 'error') {
          store.setSessionConversation(sessionKey, conversationKey, workspacePath);
        }
        void createdHere;
        return compactObject({
          status: result.status,
          text: result.text || '',
          conversationKey,
          durationMs: result.durationMs,
          ...(result.turnId ? { turnId: result.turnId } : {}),
          ...(result.model ? { model: result.model } : {}),
          ...(result.usage ? { usage: result.usage } : {}),
          ...(result.context ? { context: result.context } : {}),
          ...(includeReasoning && result.reasoning ? { reasoning: result.reasoning } : {}),
          ...(result.error ? { error: result.error } : {})
        });
      } catch (err) {
        return compactObject({
          status: 'error',
          text: '',
          conversationKey: conversationKey || '',
          durationMs: 0,
          error: err?.message || String(err)
        });
      } finally {
        if (ephemeral && conversationKey) {
          await bridge.deleteConversation(conversationKey).catch(() => undefined);
        }
      }
    }
  };
}

export function createStatusTool(deps) {
  const { bridge, store } = deps;
  return {
    name: STATUS_TOOL_NAME,
    description: 'Check the local Kimi Work (Kimi.app) bridge connection, daemon endpoint, available Kimi models, and active turns.',
    parameters: {
      type: 'object',
      properties: {
        refresh_models: { type: 'boolean', description: 'Force refresh of the Kimi model list. Default false.' },
        include_conversations: { type: 'boolean', description: 'Also list up to 10 recent Kimi conversations. Default false.' }
      },
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          connected: { type: 'boolean' },
          endpointUrl: { type: 'string' },
          pid: { type: 'number' },
          agentId: { type: 'string' },
          protocolVersion: { type: 'string' },
          defaultModelSetting: { type: 'string' },
          models: { type: 'array', items: { type: 'object', additionalProperties: true } },
          activeTurnCount: { type: 'number' },
          lastError: { type: 'string' },
          recentConversations: { type: 'array', items: { type: 'object', additionalProperties: true } }
        },
        required: ['connected', 'models', 'activeTurnCount'],
        additionalProperties: false
      },
      render(_args, value) {
        const v = asRecord(value);
        if (!v.connected) {
          return textBlock(`Kimi Work bridge is NOT connected.${v.lastError ? ` Error: ${v.lastError}` : ''} Make sure Kimi.app is running.`);
        }
        const modelIds = (v.models || []).map((m) => m.model).filter(Boolean);
        return textBlock(
          `Kimi Work connected at ${v.endpointUrl} (agent: ${v.agentId || 'main'}, protocol: ${v.protocolVersion || 'control.v1'}). ` +
            `Models: ${modelIds.join(', ') || 'unknown'}. Active turns: ${v.activeTurnCount}.`
        );
      }
    },
    timeoutMs: 60000,
    async execute(rawArgs) {
      const args = asRecord(rawArgs);
      const status = await bridge.getStatus({ probe: true });
      const wantConvs = optionalBoolean(args, 'include_conversations', false);
      if (args.refresh_models) await bridge.getModels(true).catch(() => undefined);
      let recentConversations;
      if (wantConvs && status.connected) {
        recentConversations = await bridge.listConversations({ limit: 10 }).catch(() => []);
      }
      return compactObject({
        connected: Boolean(status.connected),
        ...(status.endpoint?.url ? { endpointUrl: status.endpoint.url } : {}),
        ...(status.endpoint?.pid ? { pid: status.endpoint.pid } : {}),
        ...(status.endpoint?.agentId ? { agentId: status.endpoint.agentId } : {}),
        ...(status.protocolVersion ? { protocolVersion: status.protocolVersion } : {}),
        ...(store.get().model ? { defaultModelSetting: store.get().model } : {}),
        models: bridge.models?.models
          ? bridge.models.models.map((m) => ({ model: m.model, maxContextSize: m.maxContextSize, supportEfforts: m.supportEfforts || [] }))
          : status.models || [],
        activeTurnCount: status.activeTurns?.length || 0,
        ...(status.lastError ? { lastError: status.lastError } : {}),
        ...(recentConversations ? { recentConversations } : {})
      });
    }
  };
}

export function createConversationsTool(deps) {
  const { bridge } = deps;
  return {
    name: CONVERSATIONS_TOOL_NAME,
    description: 'List recent Kimi Work conversations or read messages from a specific Kimi conversationKey.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'messages'], description: "Either 'list' (default) or 'messages'." },
        conversation_key: { type: 'string', description: "Required when action is 'messages'." },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max items to return (default 20).' }
      },
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string' },
          count: { type: 'number' },
          conversationKey: { type: 'string' },
          conversations: { type: 'array', items: { type: 'object', additionalProperties: true } },
          messages: { type: 'array', items: { type: 'object', additionalProperties: true } }
        },
        required: ['action', 'count'],
        additionalProperties: false
      },
      render(_args, value) {
        const v = asRecord(value);
        if (v.action === 'messages') {
          const lines = (v.messages || []).map((m) => `${m.role || 'unknown'}${m.status ? ` (${m.status})` : ''}: ${m.text || ''}`);
          return textBlock(lines.length ? lines.join('\n\n') : 'No messages found.');
        }
        const lines = (v.conversations || []).map((c) => `- ${c.title || '(untitled)'} — ${c.conversationKey} (${c.updatedAt || ''})`);
        return textBlock(lines.length ? lines.join('\n') : 'No Kimi conversations found.');
      }
    },
    timeoutMs: 60000,
    async execute(rawArgs) {
      const args = asRecord(rawArgs);
      const action = args.action || 'list';
      if (action !== 'list' && action !== 'messages') throw invalidArgs('action must be list or messages.');
      const limit = args.limit === undefined ? 20 : Number(args.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalidArgs('limit must be an integer between 1 and 100.');

      if (action === 'list') {
        const conversations = await bridge.listConversations({ limit });
        return { action, count: conversations.length, conversations };
      }
      const key = optionalString(args, 'conversation_key', 512);
      if (!key) throw invalidArgs('conversation_key is required when action is "messages".');
      const raw = await bridge.getMessages(key, limit);
      const messages = raw.slice(-limit).map((m) => {
        const fullText = extractTextSafe(m);
        return compactObject({
          id: m?.id != null ? String(m.id) : undefined,
          role: m?.role,
          status: m?.status,
          text: truncate(fullText, 20000)
        });
      });
      return { action, conversationKey: key, count: messages.length, messages };
    }
  };
}

function extractTextSafe(m) {
  if (!m || typeof m !== 'object') return '';
  if (Array.isArray(m.parts)) {
    const texts = m.parts.filter((p) => p?.kind === 'text' && typeof p.text === 'string').map((p) => p.text);
    if (texts.length) return texts.join('\n');
  }
  return typeof m.text === 'string' ? m.text : '';
}

export function createCancelTool(deps) {
  const { bridge, store } = deps;
  return {
    name: CANCEL_TOOL_NAME,
    description: 'Cancel a currently running Kimi Work turn. Pass conversation_key, or omit it to cancel the conversation mapped to this DeepSeek session.',
    parameters: {
      type: 'object',
      properties: {
        conversation_key: { type: 'string', description: 'Kimi conversationKey to cancel. Defaults to the session-mapped conversation.' }
      },
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          cancelled: { type: 'boolean' },
          conversationKey: { type: 'string' },
          wasInFlight: { type: 'boolean' },
          message: { type: 'string' }
        },
        required: ['cancelled', 'message'],
        additionalProperties: false
      },
      render(_args, value) {
        const v = asRecord(value);
        return textBlock(v.message || (v.cancelled ? 'Cancellation requested.' : 'Nothing cancelled.'));
      }
    },
    timeoutMs: 30000,
    async execute(rawArgs, exec) {
      const args = asRecord(rawArgs);
      const key = optionalString(args, 'conversation_key', 512) || store.getSessionConversation(sessionKeyOf(exec));
      if (!key) {
        return { cancelled: false, message: 'No conversation_key given and no active Kimi conversation is mapped to this DeepSeek session.' };
      }
      const res = await bridge.cancelConversation(key);
      return compactObject({
        cancelled: Boolean(res?.wasInFlight ?? true),
        conversationKey: key,
        wasInFlight: Boolean(res?.wasInFlight),
        message: res?.wasInFlight ? `Cancelled running turn on ${key}.` : `No turn was running on ${key} (or cancellation signal sent).`
      });
    }
  };
}

export function createConnectorTools(deps) {
  return [
    createAskTool(deps),
    createStatusTool(deps),
    createConversationsTool(deps),
    createCancelTool(deps),
    ...createSwarmTools(deps),
    createUsageTool(deps),
    createMemorySyncTool(deps)
  ];
}
