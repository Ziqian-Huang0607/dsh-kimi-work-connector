import { KimiBridge } from './bridge.js';
import { SettingsStore } from './settings-store.js';
import { createConnectorTools } from './tools.js';
import { createKimiSubagentProvider, KIMI_SUBAGENT_PROVIDER } from './subagent.js';
import { registerConnectorRoutes } from './routes.js';

export const name = 'kimi-work-connector';
export const inject = ['tools'];

/**
 * DSH bundle plugin entry: connects DeepSeek Harness to local Kimi Work (Kimi.app / daimon).
 * - Registers model-facing tools on ctx.tools.
 * - Registers `kimi-work` subagent provider on ctx.subagents (optional service).
 * - Registers Settings backend routes on ctx.webServer (optional service).
 * - Browser half is prebuilt at ./client and registered via package.json `dsh.client`.
 */
export function apply(ctx) {
  const store = new SettingsStore();
  const bridge = new KimiBridge({ settingsStore: store, logger: ctx.logger });
  const deps = { bridge, store };

  ctx.effect(() => {
    return () => {
      bridge.dispose();
    };
  }, 'kimi-work-connector bridge');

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

  ctx.inject(['webServer'], (webCtx) => {
    registerConnectorRoutes(webCtx, deps);
  });

  // Non-blocking warm connect so Settings status is populated immediately when Kimi.app is running.
  setTimeout(() => {
    bridge.ensureConnected().then(() => bridge.getCapabilities().catch(() => undefined)).catch(() => {
      // Kimi.app may simply not be running; tools and Settings retry on demand.
    });
  }, 500).unref?.();
}

export { KIMI_SUBAGENT_PROVIDER };
