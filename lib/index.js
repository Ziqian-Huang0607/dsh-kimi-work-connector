import path from 'node:path';
import { KimiBridge } from './bridge.js';
import { SettingsStore } from './settings-store.js';
import { createConnectorTools } from './tools.js';
import { createKimiSubagentProvider, KIMI_SUBAGENT_PROVIDER } from './subagent.js';
import { registerConnectorRoutes } from './routes.js';
import { createKimiLlmAdapter, KIMI_LLM_PROVIDER } from './llm.js';
import { SwarmManager } from './swarm.js';
import { UsageTracker } from './usage.js';
import { CreditMonitor } from './credits.js';
import { MemorySyncManager } from './memory-sync.js';

export const name = 'kimi-work-connector';
export const inject = ['tools'];

/**
 * DSH bundle plugin entry: connects DeepSeek Harness to local Kimi Work (Kimi.app / daimon).
 * - Registers model-facing tools on ctx.tools.
 * - Registers `kimi-work` subagent provider on ctx.subagents (optional service).
 * - Registers `kimi-work` native LLM adapter on ctx.llm so Kimi models appear in the chat model selector.
 * - Registers Settings backend routes on ctx.webServer (optional service).
 * - Browser half is prebuilt at ./client and registered via package.json `dsh.client`.
 */
export function apply(ctx) {
  const store = new SettingsStore();
  const usage = new UsageTracker({ dir: store.dir, settingsStore: store, onSaveError: (err) => ctx.logger?.warn?.(`[kimi-work-connector] usage ledger save failed: ${err?.message || err}`) });
  const bridge = new KimiBridge({ settingsStore: store, logger: ctx.logger, onUsage: (rec) => usage.record(rec) });
  const credits = new CreditMonitor({ bridge });
  const memory = new MemorySyncManager({ store });
  const swarms = new SwarmManager({
    bridge,
    store,
    usage,
    logger: ctx.logger,
    persistDir: store.dir ? path.join(store.dir, 'swarms') : undefined
  });
  const deps = { bridge, store, swarms, usage, credits, memory };
  memory.startAutoSync((err) => ctx.logger?.warn?.(`[kimi-work-connector] memory auto-sync failed: ${err?.message || err}`));

  ctx.effect(() => {
    return () => {
      try {
        memory.dispose();
      } catch {
        // ignore memory timer teardown errors
      }
      try {
        swarms.dispose();
      } catch {
        // ignore swarm teardown errors
      }
      try {
        usage.dispose();
        credits.dispose();
      } catch {
        // ignore usage/credit teardown errors
      }
      bridge.dispose();
    };
  }, 'kimi-work-connector bridge and swarms');

  ctx.effect(() => {
    const disposers = [];
    for (const tool of createConnectorTools(deps)) {
      try {
        disposers.push(ctx.tools.register(tool));
      } catch (err) {
        ctx.logger?.error?.(`[kimi-work-connector] failed to register tool ${tool.name}: ${err?.message || err}`);
      }
    }
    return () => {
      for (const dispose of disposers) {
        try {
          if (typeof dispose === 'function') dispose();
        } catch {
          // ignore teardown errors
        }
      }
    };
  }, 'kimi-work-connector tools');

  ctx.inject(['subagents'], (subCtx) => {
    subCtx.effect(() => subCtx.subagents.registerProvider(createKimiSubagentProvider(deps)), `kimi-work subagent provider (${KIMI_SUBAGENT_PROVIDER})`);
  });

  ctx.inject(['llm'], (llmCtx) => {
    llmCtx.effect(() => {
      try {
        const llmAdapter = createKimiLlmAdapter(deps);
        const dispose = llmCtx.llm.registerAdapter([KIMI_LLM_PROVIDER], llmAdapter);
        return () => {
          try {
            if (typeof dispose === 'function') dispose();
          } catch {
            // ignore teardown errors
          }
          void llmAdapter.dispose?.().catch(() => undefined);
        };
      } catch (err) {
        ctx.logger?.error?.(`[kimi-work-connector] failed to register LLM adapter: ${err?.message || err}`);
        throw err;
      }
    }, 'kimi-work LLM adapter');
  });

  ctx.inject(['webServer'], (webCtx) => {
    registerConnectorRoutes(webCtx, deps);
  });

  // Non-blocking warm connect so Settings status and model catalog are populated when Kimi.app is running.
  setTimeout(() => {
    bridge.ensureConnected()
      .then(() => bridge.getCapabilities().catch(() => undefined))
      .then(() => bridge.getModels(false).catch(() => undefined))
      .catch(() => {
        // Kimi.app may simply not be running; tools, model list, and Settings retry on demand.
      });
  }, 500).unref?.();
}

export { KIMI_SUBAGENT_PROVIDER };
