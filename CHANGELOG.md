# Changelog

## 0.3.0

- Added **Kimi Swarm** multi-agent orchestration engine (`lib/swarm.js`) with five modes: `parallel` (bounded concurrency + optional synthesis), `dag` (`depends_on` graph scheduling, upstream context injection, skip-on-failed-dependency), `debate` (multi-round anonymized cross-critique + judge verdict), `pipeline` (sequential stage handoff), and `native` (Kimi `agentSwarm: true` leaders with live native subagent tracking).
- Added 9 role presets (`researcher`, `architect`, `implementer`, `reviewer`, `security`, `tester`, `skeptic`, `synthesizer`, `judge`) plus per-worker and synthesis-specific `model` / `thinking` overrides, retries with fresh conversations, timeout and cancellation controls.
- Added mid-turn steering via `conversations.steer` and context forking via `conversations.fork` in the bridge and swarm manager; made `run.promise` resolve to the final run snapshot.
- Added three DSH model-facing tools (`lib/swarm-tools.js`): `kimi_swarm`, `kimi_swarm_status`, `kimi_swarm_control` (total 7 tools registered by the plugin).
- Added native subagent record extraction (`kind: "subagents"` message parts) into `sendAndWait` progress and final results, plus `permissionMode` and `agentSwarm` options on `conversations.send`.
- Added scoped auto-approval for `interaction.pending`: only connector-owned conversations with an active turn lease are auto-confirmed (`confirmation` / approval kinds); `question` and `plan-review` are never auto-answered. Server-initiated JSON-RPC requests now receive `-32601` error responses instead of being ignored.
- Updated `kimi-work` subagent provider: `capabilities.agentOptions: true` (maps `request.agentOptions.model`/`reasoningEffort` to Kimi model/thinking), `permissionMode` support, active auto-approve lease per turn, and **auto-deletes subagent Kimi conversations by default** (opt out via new `keepSubagentConversations` setting).
- Added Settings options `permissionMode` (`''` / `auto` / `yolo` / `manual`), `swarmConcurrency` (1–16), and `keepSubagentConversations` (default `false`).
- Added UI (`lib/client.js`): live `tool.call.toolview` card for `kimi_swarm` (progress bar, synthesis, collapsible worker outputs, native subagent states), Swarm dashboard in Settings → Kimi Work (live polling, run details, cancel button), and new settings controls. Declared `@deepseek-ai/dsh-client-ui-tool` in `dsh.client.inject`.
- Added Host HTTP routes `GET /plugins/dsh-kimi-work-connector/api/swarms` (`?id=`, `?active=1`) and `POST .../api/swarms/control` (`cancel` / `steer`).
- Added disk persistence of swarm snapshots under `$DSH_HOME/kimi-work-connector/swarms` (`0600` JSON files, `0700` directory) with restore on startup.
- Expanded test suite to 36 tests (swarm engine, tools, bridge v3 RPCs, interaction auto-approve scoping, routes, client bundle), verified on Node 25, DSH Node 24, and Kimi Node 25, plus live verification against running Kimi.app and DSH's Cordis tool registry.

## 0.2.0

- Added native DSH LLM adapter (`ctx.llm.registerAdapter`) under provider `kimi-work` (**Kimi Work**), exposing Kimi models (`k3-agent`, `k3d2-flash`, `k3d1-agent`, `k2d8-preview`, etc.) directly in DeepSeek's chat model selector — no API key or manual provider settings required.
- Each chat turn runs on Kimi Work's own agent loop and tools inside `Kimi.app`, streaming reasoning and text deltas back to DeepSeek with per-model reasoning-effort support.
- Each model-selector call uses a fresh temporary Kimi conversation that is automatically deleted afterwards (history replayed into the prompt), keeping the Kimi Work sidebar clean.
- Cached/warmed Kimi model list with built-in fallback so the model catalog still renders while Kimi Work is starting.

## 0.1.0

- Initial release: native DSH bundle plugin bridging DeepSeek Harness to local Kimi Work (`Kimi.app`) via the loopback `control.v1` WebSocket API.
- Four model-facing tools: `kimi_work_ask`, `kimi_work_status`, `kimi_work_conversations`, `kimi_work_cancel`.
- Native `kimi-work` subagent provider plus bundled `subagent_kimi_work` delegation tool.
- Prebuilt Settings page (`settings.section`) with live status, model picker, defaults, advanced loopback overrides, and token-safe host-only storage.
- Zero runtime npm dependencies and no install-time build scripts.
