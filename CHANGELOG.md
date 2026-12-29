# Changelog

## 0.7.2

- **Fixed `remember_in_kimi` / "Save to Kimi" facts never syncing to DeepSeek**: direct facts saved for Kimi were previously written into the loop-excluded `deepseek_sync` section (titled `DeepSeek Memory`), which `readKimiMemory` deliberately omits from `sourceItems` — so a subsequent `sync_both` read 0 Kimi source items and left the fact behind in the DeepSeek-sync section. Facts now go to a dedicated native Kimi **source** section `sections/kimi_saved_notes.md` (`## Saved Memory Notes`, registered before `deepseek_sync` in `sections.yaml`), which is injected into `about_user.md` for Kimi Work AND flows into DeepSeek's `kimi-memory-sync` block on `sync_both` — with zero echo back into `deepseek_sync`. `remember_in_kimi` results also report an accurate top-level `added` count and section file path.

## 0.7.1

- **Fixed `kimi_memory_sync` tool result failing in DSH's pipeline**: `output.render` now returns DSH text content blocks (`[{ type: 'text', text }]` — matching `lib/tools.js`, `lib/usage-tools.js`, and `lib/swarm-tools.js`) instead of a bare string. Previously DSH wrote the memory to disk correctly and then failed building the tool result with `Error: content.some is not a function`, causing the model to see an error instead of success.
- **Better multi-step tool-bridge context**: tool-result follow-up prompts (`buildToolResultsPrompt`) now include a bounded summary of the original user request so Kimi keeps task context across multi-step DSH tool calls instead of losing track of the goal after a tool result.

## 0.7.0

- **Bidirectional Kimi ↔ DeepSeek memory sync** (new module `lib/memory-sync.js`, tool `kimi_memory_sync`, HTTP routes, and UI in both Settings → Kimi Work and the right-sidebar Kimi Usage tab):
  - **Kimi Work → DeepSeek**: reads Kimi Work's real local memory vault (`memory/vault/sections/*.md`, stripping Obsidian `%%` template hints and placeholder lines) and merges items into a managed `<!-- kimi-memory-sync:start -->` … `<!-- kimi-memory-sync:end -->` block in DeepSeek's user-global `~/.dsh/AGENTS.md`, which DSH's native `agent-instructions` plugin loads into every session. Everything outside the markers in `AGENTS.md` is preserved byte-for-byte.
  - **DeepSeek → Kimi Work**: reads DeepSeek's global `~/.dsh/AGENTS.md` (excluding the synced-from-Kimi block) and merges items into Kimi's vault as a native managed section `sections/deepseek_sync.md` (`## DeepSeek Memory`), registers `deepseek_sync` in `sections.yaml` (preserving all comments/config), and **reassembles `about_user.md`** (`profileInjectionSource: memory/vault/about_user.md`) using Kimi Work's exact native assembly rules, frontmatter `chars`/`sections` fields, and `inject_char_cap` budget (default 6000 chars). Native section files are never edited.
  - **Loop-safe by construction**: Kimi→DSH excludes its own `kimi-memory-sync` block from DSH source reads, and DSH→Kimi excludes `deepseek_sync` from Kimi source reads — repeated one-way or bidirectional syncs converge to a fixed point with zero echo growth.
  - **Safety & observability**: timestamped backups of every overwritten file (`AGENTS.md`, `sections.yaml`, `deepseek_sync.md`, `about_user.md`) saved under `$DSH_HOME/kimi-work-connector/memory-backups/` before writing; atomic file writes; dry-run preview; last-sync status/history persisted locally.
  - **Model tool `kimi_memory_sync`**: actions `sync_kimi_to_deepseek`, `sync_deepseek_to_kimi`, `sync_both`, `preview_*`, `status`, and direct fact writes `remember_in_kimi` / `remember_in_deepseek` (pass `facts: string[]`) so DeepSeek can save a fact straight into Kimi memory or vice versa on command.
  - **UI**: Memory sync card in **Settings → Kimi Work** and a compact **Memory sync section in the right-sidebar Kimi Usage tab** (English & Chinese): live source/profile stats, direction selector, Preview & Sync now buttons, collapsible preview JSON, optional scheduled auto-sync (`memoryAutoSync`, `memoryAutoSyncMinutes`, `memoryAutoSyncDirection`), custom vault path (`kimiVaultDir`), and a quick fact box with Save to Kimi / Save to DeepSeek buttons.
- **Bridge-mode conversation migration (v0.6.1 → v0.7.0 fix)**: existing per-workspace conversations persisted from native-tool mode (or before bridge support) are now replaced with a fresh conversation carrying DSH tool-bridge `clientInstructions` whenever DSH offers tools, instead of mixing contradictory native-only instructions with per-turn bridge reminders. Switching `llmToolMode` between `auto` and `native` likewise recreates the workspace conversation cleanly.
- **Tool-call parser resilience**: known DSH tool calls with arguments wrapped in a plain ````json` fence are now also recognized (bare example objects without arguments or unknown names still fall back to plain text).

## 0.6.1

- Added a **native DSH tool bridge** for models selected from the `Kimi Work` group (`llmToolMode: "auto"` by default):
  - When DeepSeek Harness offers tools to the LLM adapter — `run_code` in **PTC mode**, or `bash` / `read_file` / edit tools in **Standard mode** — Kimi Work can request those exact DSH tools via a structured `dsh-tool` JSON protocol. **DSH executes the tools itself**, rendering native DSH tool cards, honoring DSH workspace/sandbox permission settings, and returning real tool results back into Kimi's persistent per-workspace conversation.
  - **Clean transcripts & sandbox alignment**: raw `dsh-tool` JSON never leaks into assistant text blocks (reasoning still streams live); requests are validated against DSH's offered tool catalog so unknown tool names never crash DSH's executor.
  - **DSH workspace awareness**: the Kimi conversation's workspace directory is now taken from DSH's own session context (`Current working directory`) rather than only process cwd, and cached per-workspace threads refresh their tool catalog automatically when the toolset changes.
  - **Idempotent retries & loop guards**: identical LLM retry requests replay the previous completed result (including tool calls) without re-executing tools; a consecutive-identical-call and tool-step budget guard prevents runaway loops.
  - New **Model selector tool mode** setting (`llmToolMode`: `auto` = bridge DSH tools when offered, `native` = always let Kimi run its own tools directly), exposed in Settings → Kimi Work (English & Chinese).
  - Synthetic DSH `runtime-context` / `<system-reminder>` user-role messages are now also excluded from prompt extraction and handoff history.

## 0.6.0

- Fixed **Kimi Work models selected in DSH's model picker failing to do autonomous work**:
  - **Persistent per-workspace agent conversation**: each DSH workspace now reuses one dedicated Kimi Work conversation (persisted in `sessions.json` under `llm:<cwd>`) instead of creating an empty conversation per turn and deleting it afterwards. Follow-ups like `continue` or `now run the tests` work naturally with Kimi's native tool history; first-turn switch-over sends a compact bounded handoff summary (no 100KB DSH `run_code` SDK prompt or giant transcript replay).
  - **Isolated kernel sessions**: connector LLM conversations now get their own unique `sessionKey` (`agent:main:dsh-kwc-*`) and explicit `clientInstructions` so they never attach to or share context with your main interactive `agent:main:main` Kimi kernel session.
  - **Autonomous tool permissions**: turns default to `permissionMode: "auto"` and hold a scoped auto-approval lease (`bridge.acquireAutoApprove`) for the duration of the turn so Kimi tool-confirmation prompts never stall silently in a background conversation.
  - **Model-switch notice filtering**: DSH's synthetic `[model changed: ...]` user-role notices are ignored when extracting the user's real message.
  - **Usage & tool reporting**: stream now emits DSH `usage` chunks (`inputTokens`/`outputTokens`/`totalTokens`/`cacheReadTokens`) before `finish`; `summarizeToolParts` recognizes `'tool-call'` parts (hyphenated Kimi part kind) so tool activity is counted accurately.
  - **Reliability**: timeout cancellations now resolve as `timeout` with a clear reason instead of racing into `cancelled`; transient `fetch failed` turns that produced no output or tool calls automatically retry once in a fresh conversation/kernel session; persistent conversations are cleaned up on adapter disposal (`adapter.dispose()` wired into plugin teardown).

## 0.5.2

- Fixed composer dock usage pill wrapping/squeezing into a multi-line oval beside DSH native token pills: `UsageComposerBar` now enforces `whiteSpace: nowrap` and `flexShrink: 0` on the pill and its segments, uses a compact `Kimi <pct>` + 28px bar layout (plus live-activity dot), and moves the Today token total into the hover tooltip.

## 0.5.1

- Prettified raw Kimi enum values (`SUBSCRIPTION_STATUS_ACTIVE` → `Active`, `LEVEL_INTERMEDIATE` → `Intermediate`) in the right-sidebar plan badge, subscription status, and membership tier rows; clarified the plan price label as `Plan price (cycle)` since Kimi returns the full billing-cycle amount.

## 0.5.0

- Added **global usage bars** (non-destructive list slots, no shipped UI shadowed):
  - `sidebar.footer.action` (`id: kimi-work-usage-bar`): compact usage bar next to the native Settings button in the left sidebar footer — shows `Kimi <remaining%>` with a color-coded credit bar (green > 40%, amber 15–40%, red < 15%), or a compact icon + mini bar when the left sidebar is collapsed (`wide: false`).
  - `conversation.composer.dock` (`id: kimi-work-usage-bar`): inline status pill below the chat composer beside DSH's native usage pill — shows `Kimi <remaining%>` credit bar plus today's connector token volume and a blue activity dot while turns/swarms are running.
  - Clicking either bar opens the new right-sidebar **Kimi Usage** tab.
- Added **right-sidebar Kimi Usage tab** (`sidebarRightTabs.register` + `sidebar.right.pane.tab` + `sidebar.right.pane.tab.title` with guide icon, locale-aware title, and graceful fallback when optional services are unavailable):
  - **Usage bars**: subscription credit remaining, Kimi Code allowance remaining (when reported), 5-hour rate-limit window/reset, daily token budget progress, and Today / 7d / 30d token volume bars.
  - **Billing & plan**: plan title, active subscription status, membership tier, price, period start/end, next billing time, booster wallet balance and monthly spend/limit bar, DeepSeek API balances (when configured), and sanitized scalar commercial-limit chips (sensitive keys filtered).
  - **Account & connection status**: Kimi account session signed-in state, local daemon connection status, endpoint URL, PID / agent ID, protocol version, exposed model count, active turns, linked session count, and active swarm runs — plus amber warnings/errors box.
  - **Token usage**: today / 7d / 30d / all-time stat cards and top-5 model bars.
- Extended `GET /plugins/dsh-kimi-work-connector/api/usage` to also return a compact, sanitized `status` object (connection, endpoint URL/PID/agentId/source, protocol, model count, active turns, mapped session count, last error — `shareDir` omitted) and up to 5 `activeSwarms` summaries; `?probe=1` requests a live daemon probe on manual refresh.
- Added 3 tests (slot registration, rendered billing/credit/status fields, ratio clamping, click-to-open, sensitive key filtering, offline/optional-service degradation, and `/api/usage` status/activeSwarms payload). 56/56 passing on Node 24.22 and Node 25.9.

## 0.4.3

- Formatted `kimi_swarm` card text bodies (`lib/client.js`): Judge synthesis, per-round outputs, and single-turn worker outputs now render lightweight Markdown (headings, `**bold**`, inline `` `code` ``, bullet lists, horizontal rules) as native React elements instead of showing raw `##` / `**` markers. Pure `createElement` rendering — no `dangerouslySetInnerHTML` or external dependencies.
- Reduced nested-scrollbar squeeze inside DSH's chat tool host (`toolview`): compact mode (`SwarmToolCard`) now caps Judge and worker text boxes at 140px and per-round boxes at 120px (full Swarm dashboard keeps 320px / 180px), making worker rows easier to reach and expand.
- Backfilled pre-0.4.2 under-counted run token totals from the exact `UsageTracker` ledger (`_effectiveRunUsage` in `lib/swarm.js`): persisted runs from before cumulative round accounting (e.g. showing ~165k/180k when 7 turns actually consumed 312,697 tokens) now report the true ledger `totalTokens`, `turns`, and input/output breakdown in `/swarms` snapshots, summaries, and budget checks whenever the ledger total is larger. Per-agent usage remains as recorded.
- Added regression tests for Markdown rendering / compact height bounds and ledger usage backfill (53/53 passing on Node 24.22 and Node 25.9).

## 0.4.2

- Fixed cumulative token accounting for multi-round debates and retried workers (`lib/swarm.js`): previously `a.usage = out.usage` overwrote each worker's usage on every round, so the `kimi_swarm` card header, per-worker token badges, tool result Markdown summary, and **per-run `token_budget` enforcement** only counted each worker's final round (~180.9k reported vs 312,697 actual tokens observed in a live 2-round, 3-role debate). Added `addTurnUsage()` and turn-aware `mergeUsageList()` so worker `usage` sums all rounds/attempts and run `usage.turns` equals actual model turns.
- Per-round usage (`rounds[].usage`) is now recorded and shown in the expanded `Round N` header inside the `kimi_swarm` card (`Round 1 · completed · 25.4s · 41.5k tok`).
- Added 2 regression tests covering cumulative debate usage totals and cross-round `token_budget` cutoffs (51/51 passing on Node 24.22 and Node 25.9).

## 0.4.1

- Fixed `kimi_swarm` live tool card resilience in real DeepSeek chat sessions: `SwarmToolCard` now extracts `runId` from nested structured result / PTC sub-call fields and recovers the exact run from recent runs by goal/prompt match even when the outer `run_code` wrapper times out or returns an error block without a `runId`. It keeps the rich `SwarmRunDetail` view (real run status, judge synthesis, per-worker rounds and token badges) instead of falling back to a generic red `Kimi Swarm failed` box on parent tool error.
- Improved `SwarmRunDetail`: running workers now show live elapsed duration instead of `0s`; multi-round debate workers render per-round labeled sections (`Round 1`, `Round 2`, …) instead of only the last round; judge synthesis header shows model, duration and token count; `budgetExceeded` runs display a warning badge.
- Added explicit PTC timing guidance to `kimi_swarm` tool description and `timeout_ms` parameter description: DSH `run_code` defaults to a 120000ms (2 min) `timeoutMs` budget that aborts nested tools — models are instructed to pass `timeoutMs: 480000` to `run_code` itself (or use `background: true` + `kimi_swarm_status`) for 2–4 minute debates/pipelines.
- Added behavioral `SwarmToolCard` tests (`test/tool-card.test.js`, 49 tests total passing on Node 24 and Node 25) simulating a timed-out `run_code` block with no `runId` and verifying recovery to full debate card with synthesis, per-round outputs, and token totals.

## 0.4.0

- Added **exact per-turn token metering** in `KimiBridge.sendAndWait` via `conversations.getContextStatus` (`usage.total` before/after delta, cross-checked against `currentTurn`), returning `usage` and context-pressure `context` fields (`contextTokens`, `maxContextTokens`, `contextUsage`, `remainingContextTokens`) and emitting `onUsage` telemetry for every connector turn (`ask`, `swarm-worker`, `swarm-synthesis`, `native-leader`, `subagent`, `llm`).
- Added `UsageTracker` (`lib/usage.js`): durable, privacy-safe ledger at `$DSH_HOME/kimi-work-connector/usage-ledger.json` (`0600`, atomic writes, debounced flush). Buckets by all-time, local day (95-day retention), last 7d / 30d, model, source tag, run ID (up to 250 runs), and recent turns. Stores counts/metadata only — no text or credentials.
- Added `CreditMonitor` (`lib/credits.js`): queries official Kimi `GetSubscriptionStats` and `GetSubscription` membership endpoints using the loopback daemon's `auth.kimiWeb.get` token (`redirect: 'error'`, 15s timeout, 1 retry on network/5xx/429, in-flight dedupe, TTL cache via `creditRefreshSeconds` default 60s). Reports plan title/period, subscription credit remaining/used percentages and cycle expiry, 5h rate-limit window/reset, booster wallet ¥ balances (IDs stripped), commercial limits, optional DeepSeek API balance (via `DEEPSEEK_API_KEY`), and `stale: true` cached fallback on refresh failure. Tokens are never persisted, logged, or returned.
- Added token budgets: settings `dailyTokenBudget` and `swarmTokenBudget` (0 = unlimited) plus `token_budget` parameter on `kimi_swarm` and `normalizeSwarmOptions`. Enforced before launching new pool/DAG tasks and before synthesis — running turns finish cleanly, queued tasks are cancelled, synthesis skipped, run marked `budgetExceeded: true` / `cancelled` with explanatory error. Daily budget from `UsageTracker.isDailyBudgetExceeded()` also halts swarm launches.
- Added `kimi_work_usage` tool (`lib/usage-tools.js`, 8th connector tool) with `include_credits`, `refresh_credits`, and `run_id` parameters and rich Markdown rendering; `kimi_work_ask` and `kimi_swarm` results/renders now include token usage and context summaries.
- Added Settings UI (`lib/client.js`): live **Credits & Token Usage** card (plan badge, remaining-credit bar, 5h reset, booster wallet, DeepSeek balance status, 4-period token cards, budgets, top models, sources, refresh & reset buttons), daily/swarm budget inputs, per-run and per-worker token badges in the Swarm dashboard, and English/Chinese locale strings. Added `planPeriodLabel` vs `creditExpires` distinction so subscription period and credit cycle end are not conflated.
- Added Host HTTP routes `GET /plugins/dsh-kimi-work-connector/api/usage` (`?refresh=1`) and `POST .../api/usage/reset` (origin-guarded via existing middleware).
- Added `docs/ROADMAP.md` with prioritized OP multi-agent and credit-efficiency feature designs.
- Expanded test suite to 46 tests (usage delta math, ledger persistence/0600/reset/budgets, credit parsing/caching/retries/stale fallback/secret non-leakage, bridge `onUsage` emission, swarm budget cutoffs without conversation leaks, `kimi_work_usage` schema/render, `/api/usage` + `/api/usage/reset` origin checks). Passed on Node 25.9, DSH Node 24.22, plus live verification against real running Kimi.app (Allegretto plan credit lookup, exact non-estimated 2-worker parallel token deltas, live budget cutoff with synthesis skipped, and 0 leaked conversations).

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
