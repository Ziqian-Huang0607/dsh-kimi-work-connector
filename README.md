# DSH Kimi Work Connector

English | [中文](./README.zh.md)

Connect **DeepSeek Harness** (`dsh`, DeepSeek app / desktop host) to your local **Kimi Work** app (`Kimi.app` / daimon). It is a native DSH bundle plugin with **Kimi models directly in the chat model selector**, a prebuilt Settings page, model-facing tools, and a native `kimi-work` subagent provider.

## What you get

- **Kimi models in the chat model selector** (`ctx.llm` native LLM adapter, v0.2.0+):
  - Registers provider **Kimi Work** (`kimi-work`) via `ctx.llm.registerAdapter`, so your real Kimi models (`k3-agent`, `k3d2-flash`, `k3d1-agent`, `k2d8-preview`, etc.) appear as a **Kimi Work** group in DeepSeek's model picker — no API key needed (uses your running local Kimi Work app and account).
  - Selecting a Kimi model runs the turn on **Kimi Work's own agent loop and tools inside Kimi.app**, streaming reasoning and answer text back into the DeepSeek chat.
  - Reasoning effort (`Low` / `High` / `Max`) is supported per model based on what Kimi reports.
  - Each model call runs in a fresh temporary Kimi conversation that is **automatically deleted afterwards** (prior turns are replayed into the prompt), so your Kimi Work sidebar stays clean.
  - Note: when chatting with a Kimi model selected, Kimi Work uses **its own tools inside Kimi.app**, not DeepSeek-side custom tools. If you want DeepSeek's own tool loop to call Kimi (or combine DSH tools with Kimi), keep a DeepSeek model selected and use the `kimi_work_*` tools or `subagent_kimi_work` below.
- **Settings → Kimi Work page inside DeepSeek** (English & Chinese):
  - Live connection status, endpoint URL, and detected Kimi models
  - Default model alias, thinking effort (`low` / `high` / `max`), turn timeout, per-session continuation toggle, default workspace
  - Advanced loopback overrides (data directory, agent ID, manual `ws://` URL + token) and a **Test connection** button
- **Four model-facing tools**:
  | Tool | Purpose |
  |---|---|
  | `kimi_work_ask` | Send a prompt/task to Kimi Work and wait for its reply. Supports continuing the current DeepSeek session's Kimi conversation (default), explicit `conversation_key`, `workspace`, `model`, `thinking`, `timeout_ms`, and `ephemeral` (delete conversation after reply). |
  | `kimi_work_status` | Check connection health, Kimi daemon endpoint, available models, and active turns. |
  | `kimi_work_conversations` | List recent Kimi conversations (`action: "list"`) or read messages from one (`action: "messages"`, `conversation_key`). |
  | `kimi_work_cancel` | Cancel an in-flight Kimi turn (by `conversation_key` or current session mapping). |
- **Native `kimi-work` subagent provider + `subagent_kimi_work` tool**:
  - Registered on `ctx.subagents` as `kimi-work`.
  - Wired into DSH's official `@deepseek-ai/dsh-tool-subagent` bundle as delegation tool `subagent_kimi_work`, so DeepSeek can delegate self-contained tasks to Kimi Work and receive a structured `SubagentResult`.
  - Uses DSH's standard subagent schema: pass the task instructions in the `prompt` field (plus a short `description`).

## Prerequisites

- **DeepSeek Harness** (`dsh`) `>=0.1.7-rc.1 <0.5.0-0` (verified on DeepSeek Harness Desktop `0.4.0-rc.1`), Node `^22.19.0 || >=24.0.0`.
- **Kimi.app / Kimi Work** installed and **running**, with its local daemon enabled (default in Kimi Work). The connector talks to Kimi's loopback `control.v1` WebSocket endpoint.

## Install

No compilation is required — the package ships plain ESM Host code and a prebuilt lazy-CJS browser bundle, so there are **no `prepare`/`prepack` build scripts** and **no pnpm build approval prompts**.

### Option A — Inside the DeepSeek app (recommended)

1. Open **DeepSeek Harness → Plugins → Add plugin** (or **Plugins** page's install input).
2. Paste one of the following and confirm:
   - Release tarball (fastest, pinned version, no git clone needed):
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.2.0/dsh-kimi-work-connector-0.2.0.tgz`
   - GitHub repository:
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector`
     or `github:Ziqian-Huang0607/dsh-kimi-work-connector`
3. Restart DeepSeek Harness when prompted (or restart the app) to load the bundle.

### Option B — With the DSH CLI

`dsh` is shipped inside DeepSeek Harness (Desktop: `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` on macOS):

```bash
dsh plugin --profile desktop add https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.2.0/dsh-kimi-work-connector-0.2.0.tgz
# or install directly from GitHub source:
dsh plugin --profile desktop add github:Ziqian-Huang0607/dsh-kimi-work-connector
```

Verify the composed profile config includes the plugin:

```bash
dsh --profile desktop --dump-config
```

You should see entries `kimi-work-connector` and `kimi-work-subagent-tool` (`@deepseek-ai/dsh-tool-subagent` with `provider: kimi-work`).

## Use

Make sure **Kimi.app is running** first.

**To chat directly on a Kimi model:** open a chat in DeepSeek, click the model selector in the composer, and pick a model under the **Kimi Work** group (for example `k3d2-flash` for fast turns, or `k3-agent` for deeper agentic work).

**To have DeepSeek call Kimi from a DeepSeek model**, ask in natural language, for example:

- *"Use `kimi_work_ask` to have Kimi Work review `src/auth.ts` in `/Users/me/project` and summarize its findings."*
- *"Check `kimi_work_status` — which Kimi models are available?"*
- *"Delegate this research task to Kimi Work using `subagent_kimi_work`."*

Conversation continuity:
- By default (`continueConversations: true`), repeated `kimi_work_ask` calls within the same DeepSeek session reuse one Kimi conversation.
- Pass `conversation_key` to continue a specific Kimi thread, `continue_conversation: false` for a fresh thread, or `ephemeral: true` to auto-clean the temporary Kimi conversation afterward.

## Settings and security

- **Loopback-only enforcement**: Kimi control WebSocket URLs must be `ws://` on `127.0.0.1` / `localhost` / `::1`. Non-loopback URLs are rejected so the control token cannot be sent off-box.
- **Token handling**:
  - By default no token is stored by the plugin — it is read fresh from Kimi's `state-root.lock` (or `runner.state.json`) on connect/reconnect, so Kimi restarts with rotated port/token are handled automatically.
  - If you set a manual token override in Settings, it is stored on the Host only in `$DSH_HOME/kimi-work-connector/settings.json` with file mode `0600`.
  - The token is **never** returned by `/api/settings` or `/api/status`, never included in tool outputs, and redacted from error messages. The Settings UI only shows `tokenConfigured: true/false` and never pre-fills the password field.
- **HTTP routes**: mounted on DSH's `ctx.webServer` under `/plugins/dsh-kimi-work-connector/api/*` with default Host auth, method checks, body size cap (64 KB), and Origin checks (`http(s)` loopback / same-host / `dsh-app://` desktop scheme only).
- **Data flow**: prompts and tool arguments you send via the tools go from DeepSeek to your local Kimi daemon (`127.0.0.1`), and from there to Kimi's model provider under your Kimi account — the same as typing into Kimi Work directly.

## Uninstall

Inside the app, use **Plugins → My Plugins → Uninstall** (or **Remove**), or via CLI:

```bash
dsh plugin --profile desktop remove dsh-kimi-work-connector
```

Restart DeepSeek Harness afterwards. Optional local settings/cache live in `$DSH_HOME/kimi-work-connector/` (default `~/.dsh/kimi-work-connector/`) and can be deleted manually. Conversations created in Kimi.app remain in your Kimi history unless you asked for `ephemeral: true`; subagent runs are cancelled (not deleted) when disposed so you can inspect them in Kimi Work.

## Development

```bash
npm test   # pure Node node:test suite, zero external dependencies
```

Architecture:
- `lib/discovery.js` — Kimi lockfile/runner-state discovery and loopback validation
- `lib/bridge.js` — `control.v1` WebSocket JSON-RPC client: reconnect with backoff, keepalive, outer-`turnId` push matching, `getBusy`/`getMessages` safety-net polling, timeout/abort cancellation
- `lib/llm.js` — native DSH `ctx.llm` adapter (`kimi-work`) bridging model-selector turns to Kimi Work agent loops with auto-cleaned temporary conversations
- `lib/tools.js` — hand-written DSH `ToolDefinition` objects (raw JSON Schema, no runtime peer imports)
- `lib/subagent.js` — non-continuable external subagent provider `kimi-work`
- `lib/routes.js` — Host HTTP settings/status/test endpoints
- `lib/client.js` — prebuilt lazy-CJS Settings page (`settings.section` slot, `locale` service)

## License

MIT
