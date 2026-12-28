import { randomUUID } from 'node:crypto';
import { mapToolStatusToStopReason, redactSecret } from './bridge.js';

export const KIMI_SUBAGENT_PROVIDER = 'kimi-work';

export function promptTextFromBlocks(prompt) {
  if (Array.isArray(prompt)) {
    return prompt
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n');
  }
  return typeof prompt === 'string' ? prompt : String(prompt ?? '');
}

function truncateDiagnostic(text) {
  const s = String(text || '').slice(0, 4096);
  return s.length > 0 ? s : undefined;
}

/**
 * Native DSH subagent provider backed by fresh Kimi Work conversations.
 * Non-continuable external provider: each start() creates a fresh Kimi conversation
 * in request.cwd and returns a standard { id, result, dispose } SubagentRun.
 */
export function createKimiSubagentProvider(deps) {
  const { bridge, store } = deps;
  return {
    name: KIMI_SUBAGENT_PROVIDER,
    capabilities: {
      agentOptions: true,
      agentPreset: false,
      depthLimit: false
    },
    inheritsParentContext: false,
    async start(request) {
      const text = promptTextFromBlocks(request?.prompt);
      const signal = request?.signal;
      if (signal?.aborted) {
        return {
          id: randomUUID(),
          result: Promise.resolve({ output: [], stopReason: 'aborted' }),
          dispose: async () => {}
        };
      }

      const s = store.get();
      const cwd = typeof request?.cwd === 'string' && request.cwd !== '' ? request.cwd : s.defaultWorkspace || process.cwd();

      let conversationKey;
      try {
        conversationKey = await bridge.createConversation({ workspacePath: cwd });
      } catch (err) {
        const msg = redactSecret(err?.message || String(err), bridge.token || '');
        return {
          id: randomUUID(),
          result: Promise.resolve({
            output: [{ type: 'text', text: `Kimi Work subagent could not start a conversation: ${msg}` }],
            stopReason: 'error',
            diagnostic: truncateDiagnostic(msg)
          }),
          dispose: async () => {}
        };
      }

      const controller = new AbortController();
      const onParentAbort = () => controller.abort();
      signal?.addEventListener('abort', onParentAbort, { once: true });

      let disposed = false;
      const dispose = async () => {
        if (disposed) return;
        disposed = true;
        controller.abort();
        try {
          await bridge.cancelConversation(conversationKey);
        } catch {
          // Best-effort cancel during teardown.
        }
      };

      const result = (async () => {
        const releaseAutoApprove = bridge.acquireAutoApprove ? bridge.acquireAutoApprove(conversationKey) : () => {};
        try {
          const agentOpts = request?.agentOptions && typeof request.agentOptions === 'object' ? request.agentOptions : {};
          const agentModel = typeof agentOpts.model === 'string' && agentOpts.model ? agentOpts.model : undefined;
          const effort = agentOpts.reasoningEffort;
          const agentThinking = typeof effort === 'string' && ['low', 'high', 'max'].includes(effort) ? effort : undefined;
          const out = await bridge.sendAndWait({
            conversationKey,
            usageTag: 'subagent',
            text,
            modelAlias: agentModel || s.model || undefined,
            thinkingLevel: agentThinking || s.thinkingLevel || undefined,
            permissionMode: s.permissionMode || undefined,
            timeoutMs: s.turnTimeoutMs,
            signal: controller.signal
          });
          const stopReason = controller.signal.aborted && out.status === 'completed' ? 'aborted' : mapToolStatusToStopReason(out.status);
          const output = out.text ? [{ type: 'text', text: out.text }] : [];
          const runResult = { output, stopReason };
          if (out.error || (stopReason !== 'completed' && !out.text)) {
            const diag = out.error || `Kimi subagent ended with status ${out.status}.`;
            runResult.diagnostic = truncateDiagnostic(diag);
          }
          return runResult;
        } catch (err) {
          const msg = redactSecret(err?.message || String(err), bridge.token || '');
          return {
            output: [],
            stopReason: controller.signal.aborted ? 'aborted' : 'error',
            diagnostic: truncateDiagnostic(msg)
          };
        } finally {
          signal?.removeEventListener('abort', onParentAbort);
          releaseAutoApprove();
          if (!s.keepSubagentConversations) {
            await bridge.deleteConversation(conversationKey).catch(() => undefined);
          }
        }
      })();

      return {
        id: randomUUID(),
        result,
        dispose
      };
    }
  };
}
