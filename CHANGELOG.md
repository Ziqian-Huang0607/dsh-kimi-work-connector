# Changelog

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
