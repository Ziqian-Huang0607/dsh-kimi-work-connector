# Changelog

## 0.1.0

- Initial release: native DSH bundle plugin bridging DeepSeek Harness to local Kimi Work (`Kimi.app`) via the loopback `control.v1` WebSocket API.
- Four model-facing tools: `kimi_work_ask`, `kimi_work_status`, `kimi_work_conversations`, `kimi_work_cancel`.
- Native `kimi-work` subagent provider plus bundled `subagent_kimi_work` delegation tool.
- Prebuilt Settings page (`settings.section`) with live status, model picker, defaults, advanced loopback overrides, and token-safe host-only storage.
- Zero runtime npm dependencies and no install-time build scripts.
