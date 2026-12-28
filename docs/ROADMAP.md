# Roadmap & Feature Brainstorm

Ideas for making DeepSeek Harness + Kimi Work together stronger than either standalone app. Everything in **Shipped (v0.4.0)** is live and tested; the remaining sections are design candidates ranked by impact and feasibility against Kimi Work's verified local `control.v1` RPCs.

## Shipped (v0.4.0)

- **Exact per-turn token metering** via `conversations.getContextStatus` (`usage.total` deltas, verified to match `usage.currentTurn` token-for-token), with character-based fallback explicitly flagged `estimated: true`.
- **Token ledger** (`usage-ledger.json`, `0600`): all-time, today, 7d, 30d, by model, by entry point (`ask` / `swarm-worker` / `swarm-synthesis` / `native-leader` / `subagent` / `llm`), per-swarm-run buckets, and recent turns.
- **Official credit & plan tracking**: subscription credit remaining %, used %, credit cycle expiry, plan title & subscription period, 5-hour rate-limit window + reset time, booster wallet ¥ balances (IDs stripped), and DeepSeek API balance when `DEEPSEEK_API_KEY` is set.
- **Token budgets**: global daily token budget (`dailyTokenBudget`), default per-swarm budget (`swarmTokenBudget`), and per-call `token_budget` on `kimi_swarm`. Stops launching queued work and skips synthesis once exceeded; running turns finish cleanly to avoid half-written files.
- **Context fill gauge**: every turn returns `context` (`contextTokens`, `maxContextTokens`, `contextUsage`, `remainingContextTokens`) and `usage` in tool outputs and UI badges.
- **Live Settings card** ("Credits & Token Usage") with force-refresh, reset counters, and per-run token totals in the Swarm dashboard.
- **`kimi_work_usage` model-facing tool** so DeepSeek itself can check budget/credits before launching an expensive swarm.

## Tier 1 — High impact, verified APIs, low risk

1. **Credit-quota auto-failover (`resource_exhausted` recovery)**
   - Kimi's daemon emits recognizable quota errors (`resource_exhausted: insufficient balance`, `work_month_credit_limit` paywall trigger, and 5h rate-limit messages).
   - On quota hit for model A (e.g. `k3-agent`), transparently retry the failed turn on a cheaper/faster model (`k3d2-flash`), or fail over to DeepSeek's own model as the brain for the synthesis pass. Optionally pause non-urgent background swarms until `rateLimit5h.resetTime` when the 5h window is saturated.

2. **Pre-context-limit auto-handoff (context pressure relief valve)**
   - We already read `contextUsage` and `remainingContextTokens` from `conversations.getContextStatus`.
   - When a long-running worker or continued conversation crosses a configurable threshold (e.g. `contextUsage >= 0.85`), automatically summarize its state into a compact handoff brief and continue in a fresh conversation (`conversations.fork` or clean session with structured state), avoiding hard context overflow failures mid-DAG.

3. **Speculative Race Mode ("fastest good answer wins")**
   - Run N workers (different models or independent seeds) on the *same* prompt; a judge (or deterministic verifier like a unit test command) scores candidates as they finish.
   - First candidate passing verification wins; cancel the remaining racing workers immediately (`conversations.cancel`) and delete their ephemeral conversations. Saves wall-clock time *and* avoids burning credits on the slow tail.

4. **Prefix-cache warmer & shared-prefix discipline**
   - Live telemetry shows `inputCacheRead` dominates token volume on repeated/long-context turns, while cache reads are far cheaper than uncached input.
   - Keep a stable system/role prefix ordering across pipeline stages, avoid injecting volatile timestamps near the top of worker prompts, and track `inputCacheRead / (inputTotal)` cache-hit ratio per model in the usage dashboard so users can see when prompts bust the cache.

5. **Cost-aware model router per worker**
   - Automatically assign cheap/fast models (`k3d2-flash`, `thinking: low`) to extraction, classification, and draft tasks, and reserve heavier models/thinking (`k3-agent`, `thinking: max`) for the final judge or failed-verification escalations.
   - Add a `quality_gate` verifier (LLM judge score or a shell test command run by the implementer) that only escalates to a more expensive model when the cheap model's output fails the gate.

## Tier 2 — Multi-agent superpowers

6. **Git worktree isolation + automatic patch merge for parallel coders**
   - Each `implementer` worker gets its own git worktree/branch so parallel workers never trample the same files on disk.
   - A deterministic merge coordinator (no model tokens needed!) applies non-conflicting diffs, runs the repo's test suite per branch, cherry-picks passing patches, and only sends conflicting or failing hunks to a `reviewer` worker. Huge reliability leap for parallel code swarms.

7. **Artifact handoff ledger instead of prompt-stuffing**
   - Today pipeline/DAG handoffs inline worker text into downstream prompts (which multiplies input tokens). Instead, write large worker outputs/artifacts to `$DSH_HOME/kimi-work-connector/artifacts/<runId>/` and pass *file paths + short structured digests* between stages, letting workers read only the sections they need with their own file tools.

8. **Persistent cross-run swarm memory pool**
   - A lightweight tagged memory store (SQLite/JSONL with full-text search) where workers can `remember` verified findings (repo conventions, architectural decisions, dead-end approaches to avoid) and future swarms auto-inject only relevant memories. Scoped per workspace directory.

9. **Dynamic replanning DAG (self-healing topology)**
   - When a critic/reviewer node outputs `VERDICT: REVISE` with structured feedback, automatically spawn a targeted remediation node wired into the failed upstream node's dependencies rather than re-running the entire graph. Combine with `fork_from` of the failed worker's conversation so remediation starts from its exact context instead of cold.

10. **Token-budget-aware fan-out sizing**
    - Before starting a swarm, estimate system-prompt baseline cost per worker (live measurement shows a fresh Kimi worker's first turn costs roughly ~43k total input tokens including system prompt + tools, so `inputOther` vs `inputCacheRead` split matters). Let `token_budget` warn the model up front: `"Your 16-worker fan-out needs ~700k input tokens minimum; only 3 workers fit this budget — trim tasks to 3 or raise budget."`

11. **Recurring autonomous swarm patrols**
    - DSH Automations + `kimi_swarm` background runs on a schedule: nightly dependency CVE sweep, flaky-test hunter, security lint pass, or docs-drift detector, writing a morning digest into a Canvas widget or markdown file. Respects daily token budgets and pauses automatically if Kimi credit drops below a reserve threshold.

## Tier 3 — Deeper integration & polish

12. **Rich Swarm Command Center (Canvas dashboard + multi-run view)**
    - A live cross-run command board showing active workers across all runs, token burn rate per minute, context-pressure gauges, model distribution, budget burn-down, and one-click steer/cancel/pause buttons (bridging to our existing `/api/swarms/control` routes).
    - Live `conversations.subagents.watch` streaming subscription instead of status polling for even lower-latency subagent updates (verify exact RPC semantics on the daemon version before relying on it).

13. **Automatic historical token backfill (opt-in)**
    - Scan Kimi conversation metadata once (with explicit user opt-in, read-only) to backfill estimated historical token/cost baselines into a separate ledger namespace, clearly labeled as estimates and never mixed with exact `usage.total` deltas.

14. **Credit reserve guard**
    - Block or require confirmation for non-essential swarms when remaining subscription credit falls below a user-set floor (e.g. `< 10%`) or inside the last N hours before a 5h reset, protecting interactive work from background jobs.
