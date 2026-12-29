# DSH Kimi Work Connector

English | [中文](./README.zh.md)

Connect **DeepSeek Harness** (`dsh`, DeepSeek app / desktop host) to your local **Kimi Work** app (`Kimi.app` / daimon). It is a native DSH bundle plugin with **Kimi models directly in the chat model selector**, a prebuilt Settings page, model-facing tools, a native `kimi-work` subagent provider, and **Kimi Swarm** — cross-model multi-agent orchestration (parallel fan-out, dependency DAGs, multi-round debates, pipelines, and native Kimi `agentSwarm` leaders), **token & credit tracking with budgets**, live chat cards, and a run dashboard.

## What you get

- **Bidirectional memory sync — Kimi ↔ DeepSeek (v0.7.0+)**:
  - Sync Kimi Work's real user memory vault (`memory/vault/sections/*.md` → assembled `about_user.md` profile) **into DeepSeek** by writing a managed block in `~/.dsh/AGENTS.md` (DSH's native global instructions file, loaded into every chat), and sync DeepSeek's `AGENTS.md` memory **back into Kimi Work** via a native `sections/deepseek_sync.md` vault section + `about_user.md` reassembly (respecting Kimi's `inject_char_cap`).
  - Loop-safe managed markers, dry-run previews, timestamped backups before every write, scheduled auto-sync option, and one-click quick-fact writes (`Save to Kimi` / `Save to DeepSeek`) in **Settings → Kimi Work** and the **right-sidebar Kimi Usage tab**.
  - Model-facing tool `kimi_memory_sync`: DeepSeek can run `sync_kimi_to_deepseek`, `sync_deepseek_to_kimi`, `sync_both`, `preview_*`, `status`, `remember_in_kimi`, or `remember_in_deepseek` directly from chat.

![Kimi Usage panel, billing and usage bars in DeepSeek Harness](./assets/screenshots/usage-panel.png)

- **Global usage bars & right-sidebar Usage/Billing/Account panel (v0.5.0+)**:
  - **Left sidebar footer bar** (next to Settings) and **composer dock pill** (below the chat input next to native token usage): always-visible `Kimi <remaining%>` credit bar with Today token totals on hover/inline and a live activity indicator. Click either one to open the full panel. Collapses to a compact icon + mini bar on the narrow 56px rail.
  - **Right sidebar `Kimi Usage` tab** (registered via DSH's native right-tab registry, with a guide entry): dedicated Usage bars (plan credit, Kimi Code allowance, 5h rate-limit reset, daily token budget, Today/7d/30d volume), Billing & plan (plan price, next billing date, period start/end, booster wallet balance & monthly limit bar, DeepSeek API balance when configured), Account & connection status (Kimi login session, daemon connection/endpoint/PID/protocol, model count, active turns, active swarms, warnings), and token stats with top-5 model bars.
- **Token usage, credits & budgets (v0.4.0+)**:
  - **Exact per-turn token metering**: reads Kimi's official `conversations.getContextStatus` before and after every connector-routed turn and computes the exact delta of `usage.total` (`inputOther`, `inputCacheRead`, `inputCacheCreation`, `output`, `totalTokens`) — verified token-for-token against `usage.currentTurn` on real conversations. Also returns the live **context fill gauge** (`contextTokens`, `maxContextTokens`, `contextUsage`, `remainingContextTokens`). Only when the daemon counter is unreachable does it fall back to a character estimate, explicitly marked `estimated: true`.
  - **Tracks every entry point**: `kimi_work_ask`, `kimi_swarm` (workers, retries, and synthesis), `subagent_kimi_work` / `ctx.subagents`, and the `kimi-work` chat model adapter all feed a durable ledger at `$DSH_HOME/kimi-work-connector/usage-ledger.json` (`0600`). **Privacy:** stores only token counts, model names, source tags, run IDs, durations, and timestamps — never prompt text, reply text, or credentials.
  - **Official credit & plan lookup** (from Kimi's own membership service using the local daemon's session token over loopback):
    - Subscription credit **remaining %** and used % (ratio-based — Kimi's `GetSubscriptionStats` reports `amountUsedRatio`, not an absolute credit number), credit cycle expiry, plan name and subscription period, **5-hour rate-limit window + reset time**, and **booster wallet ¥ balance** (monthly used / monthly limit).
    - Optional **DeepSeek API balance** (`api.deepseek.com/user/balance`) when `DEEPSEEK_API_KEY` is set in the environment. If you log into DeepSeek via OAuth without an API key, the UI says so honestly instead of guessing a balance.
    - Cached for `creditRefreshSeconds` (default 60s, range 15–3600s); bearer tokens are held only in memory for the HTTPS call, never written to disk, never logged, never returned by tools or HTTP routes, and requests use `redirect: "error"` plus stripped wallet `id`/`userId` fields.
  - **Token budgets**: `dailyTokenBudget` (global per-day cap), `swarmTokenBudget` (default per-swarm cap), and per-call `token_budget` on `kimi_swarm` (0 = unlimited). Checked **between task launches/waves and before synthesis**: running turns finish cleanly (so files aren't half-written), queued work is cancelled, synthesis is skipped, and the run reports `budgetExceeded: true` with a clear message. Swarms can also auto-stop early if the daily budget is exhausted. Worker token usage is accumulated across all debate rounds and retry attempts (v0.4.2+), so `token_budget` and card token badges reflect total consumed tokens rather than only each worker's last round.
  - **New tool `kimi_work_usage`** (8th connector tool): DeepSeek can query plan/credit remaining, token totals (today / 7d / 30d / all-time / by model / by source), or a specific `run_id`'s token spend before deciding whether to launch a big swarm. Args: `include_credits` (default `true`), `refresh_credits` (default `false`), `run_id`.
  - **Settings → Kimi Work → Credits & Token Usage card**: live plan/credit bar, wallet balance, today/7d/30d/all-time token cards, top models, by-entry-point breakdown, budget progress, Refresh and Reset buttons, and per-run/per-worker token badges in the Swarm dashboard.
  - **Honest scope note**: exact counts cover turns run *through this connector* after v0.4.0 is loaded. It does not retroactively backfill your pre-existing Kimi.app sidebar chats, and native Kimi subagent tokens inside a leader are included only where Kimi's daemon aggregates them into that conversation's `usage.total`.

- **Kimi Swarm multi-agent orchestration (v0.3.0+)** — run teams of Kimi agents from a DeepSeek chat turn:
  - **Five modes**: `parallel` (bounded-concurrency fan-out + optional synthesis), `dag` (`depends_on` dependency graphs with upstream context injection and failed-dependency skip), `debate` (multiple rounds of anonymized cross-critique followed by a judge verdict), `pipeline` (stage-by-stage handoff where later stages receive earlier stage outputs), and `native` (leader workers run with Kimi Work's native `agentSwarm: true`, spawning real Kimi subagents whose live states are tracked and rendered).
  - **Role presets** per worker: `researcher`, `architect`, `implementer`, `reviewer`, `security`, `tester`, `skeptic`, `synthesizer`, `judge` — or any custom role name.
  - **Per-worker heterogeneity**: different `model` (`k3-agent`, `k3d2-flash`, etc.), `thinking` (`low`/`high`/`max`), role, instructions, and timeout/retries per worker — or mixed per-task. Judge/synthesis model can also be chosen independently (`synthesis_model`, `synthesis_thinking`).
  - **Mid-turn steering & cancellation**: `kimi_swarm_control` injects a `conversations.steer` instruction into a running worker *without restarting it*, or cancels the whole swarm or one specific worker. Per-agent cancel is supported too.
  - **Reliability**: automatic retries with fresh conversations on worker failure/timeout (`retries` 0–3), live `subagents` progress tracking, and run snapshots persisted on disk (`0600`) so finished runs survive a host restart (`kimi_swarm_status` can still read them).
  - **Zero sidebar pollution by default**: worker and synthesis conversations are temporary and **deleted automatically** when a swarm finishes or is cancelled (`ephemeral: true` default). Pass `keep_conversations: true` if you want to keep the Kimi conversations for inspection, or `fork_from: "<conversationKey>"` to branch every worker from a shared Kimi conversation context.
  - **Subagent hygiene & permission mode**: `subagent_kimi_work` / `ctx.subagents` runs now also **auto-delete their Kimi conversations by default** (opt out with Settings → `keepSubagentConversations`). Swarms default to `permissionMode: "auto"` (overridable via `permission_mode`: `auto` | `yolo` | `manual`) and use **scoped auto-approval**: only Kimi tool-confirmation prompts belonging to connector-owned conversations with an active turn lease are auto-confirmed — `question` and `plan-review` prompts are **never** auto-answered, and your own interactive Kimi windows are never touched.
- **Three new swarm tools + live chat card + dashboard**:
  | Tool | Purpose |
  |---|---|
  | `kimi_swarm` | Start a swarm and wait for its result (or `background: true` to return a `runId` immediately). Supports `mode`, `prompt`/`goal`, `tasks` (`id`, `prompt`, `role`, `model`, `thinking`, `depends_on`, `stage`, `instructions`), `workers`/`roles` shorthand, `rounds` (debate), `concurrency` (1–16), `retries` (0–3), `timeout_ms` (30s–1800s), `synthesis` / `synthesis_instructions` / `synthesis_model` / `synthesis_thinking`, `permission_mode`, `model`, `thinking`, `workspace`, `fork_from` (context forking), `token_budget` (0 = unlimited), `keep_conversations`, `background`. |
  | `kimi_swarm_status` | Fetch full live results for a `run_id` (per-worker status, streaming text, native subagent states, synthesis) or list recent/active runs (`active_only`, `limit`). |
  | `kimi_swarm_control` | `action: "steer"` sends mid-turn text to a running worker (`agent_id` required if multiple workers are running); `action: "cancel"` stops the whole swarm or one `agent_id`. |
  - **Live tool card in DeepSeek chat**: a dedicated `tool.call.toolview` card for `kimi_swarm` renders run status, a progress bar, the synthesis/judge answer (with judge model, duration and tokens), collapsible per-worker outputs with labeled per-round debate sections (including per-round token counts) and cumulative per-worker token totals, native Kimi subagent states, and budget warnings — polling every 2s while the run is active. The card recovers its run by goal/prompt match even if an outer `run_code` wrapper times out or errors. (If a client does not load custom tool views, the markdown result still renders normally.)
  - **PTC mode tip**: in DeepSeek Harness **PTC mode**, models invoke `kimi_swarm` via `run_code`, whose own `timeoutMs` defaults to **120000 ms (2 min)** and aborts nested calls on timeout. `timeout_ms` on `kimi_swarm` is only the *per-worker turn* timeout — for 2–4 minute debates/pipelines, have the model pass `timeoutMs: 480000` to `run_code` (max 600000), or use `background: true` and `kimi_swarm_status`. (The `kimi_swarm` description tells models this automatically.)
  - **Settings → Kimi Work → Credits & Token Usage + Swarm dashboard**: active and recent runs with live progress, per-worker details, synthesis output, and a **Cancel** button; settings also include `permissionMode` and `swarmConcurrency` defaults.
- **Kimi models in the chat model selector** (`ctx.llm` native LLM adapter, v0.2.0+):
  - Registers provider **Kimi Work** (`kimi-work`) via `ctx.llm.registerAdapter`, so your real Kimi models (`k3-agent`, `k3d2-flash`, `k3d1-agent`, `k2d8-preview`, etc.) appear as a **Kimi Work** group in DeepSeek's model picker — no API key needed (uses your running local Kimi Work app and account).
  - Selecting a Kimi model runs the turn on **Kimi Work inside Kimi.app**, streaming reasoning, answer text, and token `usage` back into the DeepSeek chat. Just type plain text (e.g. `continue` or `fix the failing tests`) — no special syntax needed.
  - **Native DSH tool bridge (default `llmToolMode: "auto"`, v0.6.1+)**: when DSH offers tools to the model — `run_code` in **PTC mode** or `bash`/file tools in **Standard mode** — Kimi requests them via a clean tool protocol and **DSH executes them natively**, rendering DSH tool cards and enforcing DSH's workspace/sandbox permission mode. Set `llmToolMode` to `"native"` (or use when DSH offers no tools) to let Kimi run its own built-in tools inside Kimi.app instead.
  - Reasoning effort (`Low` / `High` / `Max`) is supported per model based on what Kimi reports.
  - **Persistent per-workspace thread with isolated kernel session**: DSH conversations for the same workspace share one Kimi Work conversation (labeled `DSH · <workspace>` in Kimi.app) with its own `agent:main:dsh-kwc-*` kernel session and `clientInstructions`, so follow-ups have native context and never share kernel state with your interactive main Kimi chat. Workspace cwd follows DSH's session working directory. Permission prompts are auto-approved for connector-owned turns (`permissionMode: "auto"` + turn-scoped approval lease). Conversations are cleaned up when the adapter/plugin is disposed.
- **Settings → Kimi Work page inside DeepSeek** (English & Chinese):
  - Live connection status, endpoint URL, and detected Kimi models
  - Default model alias, thinking effort (`low` / `high` / `max`), turn timeout, per-session continuation toggle, default workspace, swarm `permissionMode` and `swarmConcurrency`, `dailyTokenBudget`, `swarmTokenBudget`
  - Advanced loopback overrides (data directory, agent ID, manual `ws://` URL + token) and a **Test connection** button
- **Single-agent / utility tools** (including `kimi_memory_sync`):
  | Tool | Purpose |
  |---|---|
  | `kimi_work_ask` | Send a prompt/task to Kimi Work and wait for its reply. Supports continuing the current DeepSeek session's Kimi conversation (default), explicit `conversation_key`, `workspace`, `model`, `thinking`, `timeout_ms`, and `ephemeral` (delete conversation after reply). |
  | `kimi_work_status` | Check connection health, Kimi daemon endpoint, available models, and active turns. |
  | `kimi_work_conversations` | List recent Kimi conversations (`action: "list"`) or read messages from one (`action: "messages"`, `conversation_key`). |
  | `kimi_work_cancel` | Cancel an in-flight Kimi turn (by `conversation_key` or current session mapping). |
  | `kimi_work_usage` | Report Kimi plan/credit remaining, wallet balance, and exact token usage (by period/model/source/run). |
  | `kimi_memory_sync` | Bidirectional memory sync between Kimi Work's memory vault and DeepSeek's `~/.dsh/AGENTS.md`, plus direct fact writes (`remember_in_kimi` / `remember_in_deepseek`). |
- **Native `kimi-work` subagent provider + `subagent_kimi_work` tool**:
  - Registered on `ctx.subagents` as `kimi-work` with `agentOptions` support: DSH `Agent` calls targeting `kimi-work` can pass `model` and `reasoningEffort`, which map to Kimi `modelAlias` and `thinkingLevel`.
  - Wired into DSH's official `@deepseek-ai/dsh-tool-subagent` bundle as delegation tool `subagent_kimi_work`. Pass the task instructions in `prompt` (plus a short `description`).
  - Conversation cleanup defaults to on (`keepSubagentConversations: false`); toggle in Settings to keep transcripts in Kimi.app.

### Why this goes beyond the vanilla Kimi Work app

- **Mix models & roles per worker**: e.g. `k3d2-flash` for fast parallel researchers and `k3-agent` with `thinking: max` for the skeptic/judge — vanilla Kimi Work does not let you compose arbitrary cross-provider fan-in graphs from a single prompt.
- **DAG fan-in, pipelines & judged debates with explicit topology**: vanilla Kimi's native `agentSwarm` delegates flat subtasks chosen by one model; `kimi_swarm` supports declarative `depends_on` DAGs, multi-round anonymized debate with a dedicated judge model, and multi-stage pipelines.
- **Mid-turn external steering from another model**: DeepSeek (or you in the dashboard) can steer a running Kimi worker via `conversations.steer` and cancel individual branches.
- **Native Kimi `agentSwarm` on top of orchestration**: `mode: "native"` supports multiple leaders running Kimi's *own* native subagent swarms simultaneously, with their `subagents` states streamed into DeepSeek.

## Prerequisites

- **DeepSeek Harness** (`dsh`) `>=0.1.7-rc.1 <0.5.0-0` (verified on DeepSeek Harness Desktop `0.4.0-rc.1`), Node `^22.19.0 || >=24.0.0`.
- **Kimi.app / Kimi Work** installed and **running**, with its local daemon enabled (default in Kimi Work). The connector talks to Kimi's loopback `control.v1` WebSocket endpoint.

> **See also**: [docs/ROADMAP.md](./docs/ROADMAP.md) — prioritized brainstorm of next multi-agent, credit-routing, and reliability features.

## Install

No compilation is required — the package ships plain ESM Host code and a prebuilt lazy-CJS browser bundle, so there are **no `prepare`/`prepack` build scripts** and **no pnpm build approval prompts**.

### Option A — Inside the DeepSeek app (recommended)

1. Open **DeepSeek Harness → Plugins → Add plugin** (or **Plugins** page's install input).
2. Paste one of the following and confirm:
   - Release tarball (fastest, pinned version, no git clone needed):
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.4.0/dsh-kimi-work-connector-0.4.0.tgz`
   - GitHub repository:
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector`
     or `github:Ziqian-Huang0607/dsh-kimi-work-connector`
3. Restart DeepSeek Harness when prompted (or restart the app) to load the bundle.

### Option B — With the DSH CLI

`dsh` is shipped inside DeepSeek Harness (Desktop: `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` on macOS):

```bash
dsh plugin --profile desktop add https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.4.0/dsh-kimi-work-connector-0.4.0.tgz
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

**To orchestrate a Kimi Swarm from a DeepSeek model**, keep a DeepSeek model selected and ask in natural language — DeepSeek has `kimi_swarm`, `kimi_swarm_status`, and `kimi_swarm_control` available:

- **Parallel research + synthesis**: *"Use `kimi_swarm` in parallel mode with 3 researchers (concurrency 3) to investigate caching, database indexing, and CDN strategies for a high-traffic API, then synthesize their findings into one recommendation."*
- **Role-based code review DAG**: *"Run a `kimi_swarm` DAG: two parallel workers — a `security` reviewer and a `tester` reviewer — examine our auth module plan, and a third `architect` worker with `depends_on` on both produces a hardened design."*
- **Cross-model debate with a judge**: *"Use `kimi_swarm` mode `debate` with `rounds: 2`: three debaters (a `skeptic`, an `architect`, and an `implementer`) argue microservices vs modular monolith for a 4-person team; use a `judge` synthesis pass to pick a winner."*
- **Sequential pipeline**: *"Use `kimi_swarm` mode `pipeline` with 3 stages: outline a feature spec, turn the outline into TypeScript implementation, then have a `tester` write tests for it."*
- **Native multi-leader Kimi swarms**: *"Run a `kimi_swarm` in `native` mode with 2 leader tasks so each leader spawns its own native Kimi subagent swarm."*
- **Steer / check / cancel**: *"Check `kimi_swarm_status` for active swarms and steer the still-running worker to wrap up concisely with `kimi_swarm_control`."* — or use **Settings → Kimi Work → Swarm dashboard**.
- **Single tasks**: *"Use `kimi_work_ask` to have Kimi Work review `src/auth.ts` in `/Users/me/project`"* or *"Delegate this research task to Kimi Work using `subagent_kimi_work`."*

Conversation continuity for `kimi_work_ask`:
- By default (`continueConversations: true`), repeated `kimi_work_ask` calls within the same DeepSeek session reuse one Kimi conversation.
- Pass `conversation_key` to continue a specific Kimi thread, `continue_conversation: false` for a fresh thread, or `ephemeral: true` to auto-clean the temporary Kimi conversation afterward.

## Settings and security

- **Loopback-only enforcement**: Kimi control WebSocket URLs must be `ws://` on `127.0.0.1` / `localhost` / `::1`. Non-loopback URLs are rejected so the control token cannot be sent off-box.
- **Token handling**:
  - By default no token is stored by the plugin — it is read fresh from Kimi's `state-root.lock` (or `runner.state.json`) on connect/reconnect, so Kimi restarts with rotated port/token are handled automatically.
  - If you set a manual token override in Settings, it is stored on the Host only in `$DSH_HOME/kimi-work-connector/settings.json` with file mode `0600`.
  - The token is **never** returned by `/api/settings` or `/api/status`, never included in tool outputs, and redacted from error messages. The Settings UI only shows `tokenConfigured: true/false` and never pre-fills the password field.
- **Auto-approval scope**: interactive `interaction.pending` prompts are only auto-confirmed for conversations created/forked by this connector *and* currently executing a turn with an active lease (`permissionMode` `auto` or `yolo`). `question` and `plan-review` prompts are ignored. Unknown server-initiated RPCs receive a `-32601` JSON-RPC error reply so Kimi's daemon never blocks on us.
- **HTTP routes**: mounted on DSH's `ctx.webServer` under `/plugins/dsh-kimi-work-connector/api/*` (settings, status, test, and `GET /swarms`, `POST /swarms/control`, `GET /usage`, `POST /usage/reset`) with default Host auth, method checks, body size cap, and Origin checks (`http(s)` loopback / same-host / `dsh-app://` desktop scheme only).
- **Data flow**: prompts and tool arguments you send via the tools go from DeepSeek to your local Kimi daemon (`127.0.0.1`), and from there to Kimi's model provider under your Kimi account — the same as typing into Kimi Work directly.

## Uninstall

Inside the app, use **Plugins → My Plugins → Uninstall** (or **Remove**), or via CLI:

```bash
dsh plugin --profile desktop remove dsh-kimi-work-connector
```

Restart DeepSeek Harness afterwards. Optional local settings/cache live in `$DSH_HOME/kimi-work-connector/` (default `~/.dsh/kimi-work-connector/`, including persisted swarm snapshots under `swarms/`) and can be deleted manually. Ephemeral swarm and subagent conversations are deleted automatically; non-ephemeral conversations remain in your Kimi history.

## Development

```bash
npm test   # pure Node node:test suite, zero external dependencies
```

Architecture:
- `lib/discovery.js` — Kimi lockfile/runner-state discovery and loopback validation
- `lib/bridge.js` — `control.v1` WebSocket JSON-RPC client: reconnect with backoff, keepalive, outer-`turnId` push matching, `getBusy`/`getMessages` safety-net polling, timeout/abort cancellation, `agentSwarm`/`permissionMode` support, native `subagents` record extraction, `conversations.fork` and `conversations.steer`, owned-conversation leases and scoped `interaction.pending` auto-approval
- `lib/swarm.js` — orchestration engine (parallel pool, DAG scheduler, multi-round debate, staged pipeline, native `agentSwarm` leaders), role presets, retries, cancel/steer, persistence
- `lib/swarm-tools.js` — DSH `ToolDefinition`s for `kimi_swarm`, `kimi_swarm_status`, `kimi_swarm_control`
- `lib/llm.js` — native DSH `ctx.llm` adapter (`kimi-work`) bridging model-selector turns to Kimi Work agent loops with auto-cleaned temporary conversations
- `lib/tools.js` — single-agent DSH `ToolDefinition` objects plus swarm tools aggregation
- `lib/usage.js` — exact `getContextStatus` delta math, durable `0600` `UsageTracker` ledger, and daily/swarm budget queries
- `lib/credits.js` — `CreditMonitor` for official Kimi plan/credit/wallet/rate-limit snapshots and optional DeepSeek API balance (in-memory bearer token, cached)
- `lib/usage-tools.js` — `kimi_work_usage` tool and Markdown usage/credit report rendering
- `lib/subagent.js` — external subagent provider `kimi-work` with `agentOptions` mapping and default conversation cleanup
- `lib/routes.js` — Host HTTP settings/status/test and swarm dashboard/control endpoints
- `lib/client.js` — prebuilt lazy-CJS Settings page, Swarm dashboard, and `kimi_swarm` `tool.call.toolview` card

## License

MIT
