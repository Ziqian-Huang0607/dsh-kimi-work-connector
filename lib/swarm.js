import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { redactSecret } from './bridge.js';

export const SWARM_MODES = ['parallel', 'dag', 'debate', 'pipeline', 'native'];
export const MAX_SWARM_TASKS = 16;

export const ROLE_PRESETS = Object.freeze({
  researcher: {
    instructions:
      'You are the RESEARCHER on a multi-agent team. Investigate thoroughly, gather concrete evidence, surface edge cases and unknowns, and return structured, factual findings. Be specific and cite concrete details rather than generalities.'
  },
  architect: {
    instructions:
      'You are the ARCHITECT on a multi-agent team. Design clean, pragmatic system structure: components, interfaces, data flow, trade-offs, and a phased implementation plan. Flag hidden coupling and failure modes.'
  },
  implementer: {
    instructions:
      'You are the IMPLEMENTER on a multi-agent team. Produce concrete, working, production-quality implementation: exact code, diffs, commands, or precise steps. Prefer minimal, correct changes over speculative rewrites.'
  },
  reviewer: {
    instructions:
      'You are the REVIEWER on a multi-agent team. Audit proposals and code rigorously for correctness bugs, edge cases, regressions, security holes, and missing tests. Rank findings by severity and give concrete fixes.'
  },
  security: {
    instructions:
      'You are the SECURITY specialist on a multi-agent team. Perform threat modeling: injection, authorization, data leakage, secret handling, unsafe file/network operations, and abuse paths. Give severity and concrete mitigations.'
  },
  tester: {
    instructions:
      'You are the TESTER on a multi-agent team. Design high-signal verification: unit/integration tests, boundary and failure cases, reproducible commands, and acceptance checks. Identify what could silently break.'
  },
  skeptic: {
    instructions:
      'You are the SKEPTIC (devil’s advocate) on a multi-agent team. Attack weak assumptions, find counterexamples, challenge consensus, and stress-test the riskiest claims. Be specific and constructive, not contrarian for its own sake.'
  },
  synthesizer: {
    instructions:
      'You are the SYNTHESIZER. Integrate multiple independent agent reports into one coherent, decisive deliverable that preserves concrete details, code, and evidence.'
  },
  judge: {
    instructions:
      'You are the JUDGE. Compare candidate answers against the original objective, evaluate accuracy, completeness, and risk, resolve disagreements on the merits, and deliver the single best final answer.'
  }
});

const THINKING_LEVELS = new Set(['low', 'high', 'max']);
const PERMISSION_MODES = new Set(['auto', 'yolo', 'manual']);
const MAX_SYNTH_INPUT_CHARS = 140000;
const PER_WORKER_CONTEXT_CHARS = 24000;

function invalidArgs(message) {
  const err = new Error(message);
  err.code = 'INVALID_ARGS';
  return err;
}

function clampInt(value, min, max, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw invalidArgs(`Expected an integer between ${min} and ${max}, got ${String(value)}.`);
  return n;
}

function cleanId(raw, fallback) {
  const base = String(raw || fallback)
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || fallback;
}

function capText(text, max) {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max)}\n…[truncated ${s.length - max} chars]` : s;
}

function isOkStatus(status) {
  return status === 'completed';
}

function agentStatusFromTurn(status, controllerAborted) {
  if (controllerAborted) return 'cancelled';
  switch (status) {
    case 'completed':
      return 'completed';
    case 'aborted':
    case 'cancelled':
      return 'cancelled';
    case 'timeout':
      return 'timeout';
    default:
      return 'error';
  }
}

export function resolveRolePreset(role) {
  if (!role) return null;
  const key = String(role).trim().toLowerCase();
  return ROLE_PRESETS[key] || null;
}

function roleInstructionsFor(task) {
  const preset = resolveRolePreset(task.role);
  const base = preset ? preset.instructions : task.role ? `You are the "${task.role}" specialist on a multi-agent team. Apply deep domain expertise from that perspective.` : '';
  return [base, task.instructions ? String(task.instructions) : ''].filter(Boolean).join('\n\n');
}

export function mergeUsageList(list = []) {
  const items = (Array.isArray(list) ? list : []).filter((u) => u && typeof u === 'object' && Number.isFinite(Number(u.totalTokens)));
  if (items.length === 0) return null;
  const sum = (k) => items.reduce((acc, u) => acc + (Number(u[k]) || 0), 0);
  const turns = items.reduce((acc, u) => {
    const t = Number(u.turns);
    return acc + (Number.isFinite(t) && t > 0 ? t : 1);
  }, 0);
  return {
    turns,
    inputOther: sum('inputOther'),
    inputCacheRead: sum('inputCacheRead'),
    inputCacheCreation: sum('inputCacheCreation'),
    inputTotal: sum('inputTotal'),
    output: sum('output'),
    totalTokens: sum('totalTokens'),
    estimated: items.some((u) => u.estimated)
  };
}

/**
 * Accumulate per-turn usage into a running total for an agent across debate rounds / retries.
 * Without this, assigning `a.usage = out.usage` overwrites earlier rounds and under-reports both
 * displayed token counts and per-run `token_budget` enforcement.
 */
export function addTurnUsage(acc, next) {
  if (!next || typeof next !== 'object') return acc || null;
  const single = { turns: 1, ...next };
  if (!acc || typeof acc !== 'object') return { ...single };
  return mergeUsageList([acc, single]);
}

/**
 * Validate and normalize swarm options synchronously (before any Kimi conversation is created).
 */
export function normalizeSwarmOptions(raw = {}, settings = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalidArgs('Swarm options must be an object.');
  const mode = raw.mode === undefined || raw.mode === '' ? 'parallel' : String(raw.mode);
  if (!SWARM_MODES.includes(mode)) throw invalidArgs(`mode must be one of ${SWARM_MODES.join(', ')}.`);

  const topPrompt = typeof raw.prompt === 'string' && raw.prompt.trim() ? raw.prompt.trim() : '';
  let rawTasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const leadersCount = raw.leaders === undefined ? undefined : clampInt(raw.leaders, 1, 8, 1);

  if (rawTasks.length === 0) {
    if (!topPrompt) throw invalidArgs('Provide non-empty "prompt" or a non-empty "tasks" array.');
    if (mode === 'native') {
      const count = leadersCount || 1;
      const angles = ['architecture and implementation strategy', 'security and edge-case resilience', 'independent end-to-end execution'];
      rawTasks = Array.from({ length: count }, (_, i) => ({
        id: count > 1 ? `leader-${i + 1}` : 'native-leader',
        role: 'architect',
        prompt: count > 1 ? `${topPrompt}\n\n(Independent leader #${i + 1} of ${count}; focus especially on ${angles[i % angles.length]}.)` : topPrompt
      }));
    } else {
      const count = raw.workers === undefined ? (mode === 'debate' ? 3 : 3) : clampInt(raw.workers, 1, MAX_SWARM_TASKS, 3);
      const defaults =
        mode === 'debate'
          ? ['architect', 'skeptic', 'researcher', 'implementer']
          : mode === 'pipeline'
            ? ['researcher', 'implementer', 'reviewer']
            : ['researcher', 'implementer', 'reviewer', 'security'];
      const roles = Array.isArray(raw.roles) && raw.roles.length > 0 ? raw.roles : defaults;
      const n = Array.isArray(raw.roles) && raw.roles.length > 0 ? raw.roles.length : count;
      rawTasks = Array.from({ length: Math.min(MAX_SWARM_TASKS, n) }, (_, i) => ({
        role: String(roles[i % roles.length]),
        prompt: topPrompt
      }));
    }
  }

  if (rawTasks.length < 1 || rawTasks.length > MAX_SWARM_TASKS) {
    throw invalidArgs(`tasks must contain between 1 and ${MAX_SWARM_TASKS} items.`);
  }

  const usedIds = new Set();
  const tasks = rawTasks.map((item, index) => {
    const obj = item && typeof item === 'object' && !Array.isArray(item) ? item : { prompt: String(item || '') };
    const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
    if (!prompt) throw invalidArgs(`Task at index ${index} must have a non-empty string "prompt".`);
    if (prompt.length > 200000) throw invalidArgs(`Task at index ${index} prompt exceeds 200,000 characters.`);
    let id = cleanId(obj.id, obj.role ? `${cleanId(obj.role, 'agent')}-${index + 1}` : `agent-${index + 1}`);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    usedIds.add(id);
    const dependsOn = Array.isArray(obj.depends_on)
      ? obj.depends_on.map((d) => cleanId(d, '')).filter(Boolean)
      : obj.depends_on !== undefined && obj.depends_on !== null
        ? [cleanId(obj.depends_on, '')]
        : [];
    const thinking = obj.thinking || obj.reasoning_effort || undefined;
    if (thinking !== undefined && !THINKING_LEVELS.has(thinking)) {
      throw invalidArgs(`Task "${id}" thinking must be low, high, or max.`);
    }
    const model = obj.model !== undefined && obj.model !== '' ? String(obj.model).slice(0, 128) : undefined;
    const instructions = obj.instructions ? String(obj.instructions).slice(0, 20000) : undefined;
    const role = obj.role ? String(obj.role).slice(0, 64) : undefined;
    const stage = obj.stage === undefined ? undefined : clampInt(obj.stage, 1, 1000, 1);
    return { id, role, prompt, dependsOn: [...new Set(dependsOn)], stage, model, thinking, instructions };
  });

  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const t of tasks) {
    for (const dep of t.dependsOn) {
      if (!byId.has(dep)) throw invalidArgs(`Task "${t.id}" depends_on unknown task id "${dep}".`);
      if (dep === t.id) throw invalidArgs(`Task "${t.id}" cannot depend on itself.`);
    }
  }

  if (mode === 'parallel') {
    // Explicit depends_on is honored as a DAG; default parallel fan-out has no dependencies.
  }

  // Topological order validation for any dependency graph (also catches cycles upfront).
  {
    const state = new Map();
    const visit = (id) => {
      const s = state.get(id) || 0;
      if (s === 1) throw invalidArgs(`Dependency cycle detected involving task "${id}".`);
      if (s === 2) return;
      state.set(id, 1);
      for (const dep of byId.get(id).dependsOn) visit(dep);
      state.set(id, 2);
    };
    for (const t of tasks) visit(t.id);
  }

  let pipelineStages = null;
  if (mode === 'pipeline') {
    const anyExplicitStage = tasks.some((t) => t.stage !== undefined);
    const groups = new Map();
    let lastStage = 0;
    tasks.forEach((t, i) => {
      const st = anyExplicitStage ? (t.stage !== undefined ? t.stage : lastStage + 1) : i + 1;
      lastStage = st;
      if (!groups.has(st)) groups.set(st, []);
      groups.get(st).push(t);
    });
    pipelineStages = [...groups.keys()].sort((a, b) => a - b).map((k) => ({ stage: k, tasks: groups.get(k) }));
  }

  const concurrency = clampInt(raw.concurrency, 1, 16, settings.swarmConcurrency || 4);
  const timeoutMs = clampInt(raw.timeout_ms, 30000, 1800000, settings.turnTimeoutMs || 600000);
  const retries = clampInt(raw.retries, 0, 3, 0);
  const permissionMode =
    raw.permission_mode !== undefined && raw.permission_mode !== ''
      ? PERMISSION_MODES.has(raw.permission_mode)
        ? raw.permission_mode
        : (() => { throw invalidArgs('permission_mode must be auto, yolo, or manual.'); })()
      : settings.permissionMode || 'auto';

  let synthesisMode;
  let synthesisConfig = {};
  if (typeof raw.synthesis === 'string') {
    synthesisMode = true;
    synthesisConfig = { instructions: raw.synthesis };
  } else if (raw.synthesis && typeof raw.synthesis === 'object' && !Array.isArray(raw.synthesis)) {
    synthesisMode = true;
    synthesisConfig = raw.synthesis;
  } else if (typeof raw.synthesis === 'boolean') {
    synthesisMode = raw.synthesis;
  } else {
    synthesisMode = mode === 'native' ? tasks.length > 1 : tasks.length > 1 || mode === 'debate';
  }
  if (synthesisConfig.model !== undefined && synthesisConfig.model !== '') synthesisConfig.model = String(synthesisConfig.model).slice(0, 128);
  if (synthesisConfig.thinking !== undefined && synthesisConfig.thinking !== '') {
    if (!THINKING_LEVELS.has(synthesisConfig.thinking)) throw invalidArgs('synthesis.thinking must be low, high, or max.');
  }
  if (synthesisConfig.instructions !== undefined) synthesisConfig.instructions = String(synthesisConfig.instructions).slice(0, 20000);

  const thinkingDefault = raw.thinking || raw.reasoning_effort || undefined;
  if (thinkingDefault !== undefined && !THINKING_LEVELS.has(thinkingDefault)) throw invalidArgs('thinking must be low, high, or max.');

  const tokenBudgetRaw = raw.token_budget !== undefined && raw.token_budget !== null && raw.token_budget !== '' ? Number(raw.token_budget) : Number(settings.swarmTokenBudget || 0);
  if (!Number.isFinite(tokenBudgetRaw) || !Number.isInteger(tokenBudgetRaw) || tokenBudgetRaw < 0 || tokenBudgetRaw > 1000000000) {
    throw invalidArgs('token_budget must be an integer between 0 (unlimited) and 1000000000.');
  }
  const ephemeral = raw.ephemeral !== undefined ? Boolean(raw.ephemeral) : !(raw.keep_conversations === true);
  const rounds = mode === 'debate' ? clampInt(raw.rounds, 1, 3, 2) : 1;
  const goal = (typeof raw.goal === 'string' && raw.goal.trim()) || topPrompt || tasks.map((t) => t.prompt).join('\n').slice(0, 2000);

  return {
    mode,
    goal: goal.slice(0, 20000),
    tasks,
    pipelineStages,
    rounds,
    concurrency,
    timeoutMs,
    retries,
    permissionMode,
    tokenBudget: tokenBudgetRaw,
    synthesisMode,
    synthesisConfig,
    defaultModel: raw.model ? String(raw.model).slice(0, 128) : settings.model || undefined,
    defaultThinking: thinkingDefault || settings.thinkingLevel || undefined,
    workspace: raw.workspace ? String(raw.workspace) : settings.defaultWorkspace || process.cwd(),
    ephemeral,
    forkFrom: raw.fork_from ? String(raw.fork_from) : undefined
  };
}

function buildWorkerPrompt(task, norm, depsResults, extraContext) {
  const parts = [];
  const roleText = roleInstructionsFor(task);
  if (roleText) parts.push(roleText);
  parts.push(`Your task ID on the team is "${task.id}".`);

  if (norm.mode === 'pipeline' && extraContext?.priorStages?.length) {
    parts.push(
      'Earlier pipeline stage outputs (build on them, do not repeat them verbatim):\n\n' +
        extraContext.priorStages
          .map((st) => {
            const body = st.agents
              .filter((a) => a.status === 'completed' && a.text)
              .map((a) => `### ${a.id}${a.role ? ` (${a.role})` : ''}\n${capText(a.text, PER_WORKER_CONTEXT_CHARS)}`)
              .join('\n\n');
            return `## Stage ${st.stage}\n${body}`;
          })
          .join('\n\n')
    );
  }

  if (depsResults && depsResults.length > 0) {
    parts.push(
      'Upstream dependency results you MUST build on:\n\n' +
        depsResults
          .map((d) => `### Dependency ${d.id}${d.role ? ` (${d.role})` : ''}\n${capText(d.text, PER_WORKER_CONTEXT_CHARS)}`)
          .join('\n\n')
    );
  }

  if (extraContext?.peerReview) {
    parts.push(
      'Peer answers to critique and improve upon (anonymized). Identify concrete flaws, omissions, and risks in peers, then produce YOUR improved, self-contained final answer (not just a critique list):\n\n' +
        extraContext.peerReview
    );
  }

  parts.push(`---\nAssignment:\n${task.prompt}`);
  return parts.join('\n\n');
}

function buildSynthesisPrompt(run, norm) {
  const okAgents = run.agents.filter((a) => a.status === 'completed' && a.text);
  const failedAgents = run.agents.filter((a) => a.status !== 'completed');
  const blocks = okAgents.map(
    (a, idx) =>
      `### Candidate ${idx + 1} — ${a.id}${a.role ? ` (${a.role})` : ''} [model: ${a.model || 'default'}, status: ${a.status}]\n${capText(a.text, PER_WORKER_CONTEXT_CHARS)}`
  );
  const failureNote =
    failedAgents.length > 0
      ? `\n\nSome workers did not complete successfully (${failedAgents.map((a) => `${a.id}: ${a.status}${a.error ? ` — ${a.error}` : ''}`).join('; ')}). Do not fabricate missing results from them; synthesize from the available results and flag material gaps if relevant.`
      : '';

  const custom =
    typeof run.synthesisConfig?.instructions === 'string' && run.synthesisConfig.instructions.trim()
      ? `\n\nAdditional synthesis instructions:\n${run.synthesisConfig.instructions.trim()}`
      : '';

  const roleHeader =
    norm.mode === 'debate'
      ? ROLE_PRESETS.judge.instructions
      : ROLE_PRESETS.synthesizer.instructions;

  const prompt =
    `${roleHeader}\n\n` +
    `Original objective:\n${norm.goal}\n\n` +
    `You are given ${okAgents.length} completed worker result(s) from a "${norm.mode}" multi-agent swarm. ` +
    `Merge them into ONE decisive, self-contained final deliverable that directly answers the objective. ` +
    `Resolve conflicting recommendations on their merits (do not average contradictions), keep concrete code/steps/evidence, and eliminate redundancy.` +
    failureNote +
    custom +
    `\n\n---\nWorker results:\n\n${blocks.join('\n\n')}`;

  return capText(prompt, MAX_SYNTH_INPUT_CHARS);
}

export class SwarmManager {
  constructor(deps = {}) {
    this.bridge = deps.bridge;
    this.store = deps.store;
    this.usage = deps.usage || null;
    this.logger = deps.logger || console;
    this.persistDir = deps.persistDir || null;
    this.runs = new Map();
    this.maxFinishedKept = deps.maxFinishedKept || 50;
    this._restorePersistedRuns();
  }

  _settings() {
    return this.store && typeof this.store.get === 'function' ? this.store.get() : {};
  }

  _newRunId() {
    return `swarm-${Date.now().toString(36)}-${randomUUID().replace(/-/g, '').slice(0, 8)}`;
  }

  start(rawOptions, exec = {}) {
    const norm = normalizeSwarmOptions(rawOptions, this._settings());
    const runId = this._newRunId();
    const now = Date.now();
    const runController = new AbortController();
    const externalSignal = exec.signal && exec.background !== true ? exec.signal : null;
    const onExternalAbort = () => runController.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const run = {
      runId,
      mode: norm.mode,
      goal: norm.goal,
      status: 'running',
      createdAt: now,
      startedAt: now,
      finishedAt: null,
      durationMs: 0,
      concurrency: norm.concurrency,
      tokenBudget: norm.tokenBudget || 0,
      workspace: norm.workspace,
      ephemeral: norm.ephemeral,
      synthesisRequested: norm.synthesisMode,
      synthesisConfig: norm.synthesisConfig,
      synthesis: null,
      error: undefined,
      agents: norm.tasks.map((t) => ({
        id: t.id,
        role: t.role,
        prompt: t.prompt,
        model: t.model || norm.defaultModel,
        thinking: t.thinking || norm.defaultThinking,
        dependsOn: t.dependsOn,
        stage: t.stage,
        status: 'queued',
        attempt: 0,
        phaseLabel: 'Queued',
        text: '',
        reasoning: '',
        subagents: [],
        rounds: [],
        startedAt: null,
        finishedAt: null,
        durationMs: 0
      })),
      _norm: norm,
      _controller: runController,
      _agentControllers: new Map(),
      _agentPromises: new Map(),
      _externalCleanup: () => externalSignal?.removeEventListener('abort', onExternalAbort)
    };

    this.runs.set(runId, run);
    this._persist(run);
    this._pruneFinished();

    const promise = this._execute(run)
      .catch((err) => {
        run.status = runController.signal.aborted ? 'cancelled' : 'failed';
        run.error = redactSecret(err?.message || err, this.bridge?.token || '');
        for (const a of run.agents) {
          if (a.status === 'queued' || a.status === 'running') a.status = runController.signal.aborted ? 'cancelled' : 'error';
        }
      })
      .finally(() => {
        run.finishedAt = Date.now();
        run.durationMs = run.finishedAt - run.startedAt;
        if (run.status === 'running') run.status = this._finalStatus(run);
        run._externalCleanup();
        this._persist(run);
        this._pruneFinished();
      })
      .then(() => this.snapshot(run));

    Object.defineProperty(run, 'promise', { value: promise, enumerable: false });
    return run;
  }

  async startAndWait(rawOptions, exec = {}) {
    const run = this.start(rawOptions, exec);
    await run.promise;
    return this.snapshot(run);
  }

  _finalStatus(run) {
    if (run._controller.signal.aborted) return 'cancelled';
    const anyCompleted = run.agents.some((a) => a.status === 'completed');
    const anyBad = run.agents.some((a) => a.status !== 'completed');
    if (!anyCompleted) return run.agents.some((a) => a.status === 'error' || a.status === 'timeout') ? 'failed' : 'cancelled';
    if (run.synthesisRequested && run.synthesis && run.synthesis.status !== 'completed' && run.agents.length > 0) {
      return anyBad ? 'partial' : 'completed';
    }
    return anyBad ? 'partial' : 'completed';
  }

  _publicAgent(a, run, forHttp = false) {
    const keepKey = !run.ephemeral || a.status === 'running' || a.status === 'queued';
    const out = {
      id: a.id,
      role: a.role,
      model: a.model,
      thinking: a.thinking,
      dependsOn: a.dependsOn,
      stage: a.stage,
      status: a.status,
      phaseLabel: a.phaseLabel,
      attempt: a.attempt,
      durationMs: a.durationMs,
      startedAt: a.startedAt,
      finishedAt: a.finishedAt,
      text: capText(a.text, forHttp ? 60000 : 100000),
      ...(forHttp && a.reasoning ? { reasoning: capText(a.reasoning, 20000) } : {}),
      ...(a.subagents && a.subagents.length > 0 ? { subagents: a.subagents.slice(0, 64) } : {}),
      ...(a.error ? { error: a.error } : {}),
      ...(a.usage ? { usage: a.usage } : {}),
      ...(a.context ? { context: a.context } : {}),
      ...(keepKey && a.conversationKey ? { conversationKey: a.conversationKey } : {}),
      ...(a.rounds && a.rounds.length > 1 ? { rounds: a.rounds.map((r) => ({ round: r.round, status: r.status, durationMs: r.durationMs, text: capText(r.text, 20000), ...(r.usage ? { usage: r.usage } : {}) })) } : {})
    };
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return out;
  }

  /**
   * Runs persisted before v0.4.2 stored only the last debate round in agent usage, so their
   * computed usage.totalTokens is lower than the exact per-turn ledger bucket. When the ledger
   * reports a larger total for this runId, backfill run-level usage from the ledger (never
   * overwriting per-agent attribution, which the ledger does not split by agent).
   */
  _effectiveRunUsage(runId, computed) {
    if (!this.usage || typeof this.usage.summary !== 'function') return computed;
    try {
      const summary = this.usage.summary();
      const b = summary && summary.runs ? summary.runs[runId] : null;
      if (!b || !Number.isFinite(Number(b.totalTokens))) return computed;
      const ledgerTotal = Number(b.totalTokens);
      const computedTotal = computed ? Number(computed.totalTokens) || 0 : 0;
      if (ledgerTotal <= computedTotal) return computed;
      return {
        turns: Number(b.turns) || (computed ? computed.turns : 0) || 0,
        inputOther: Number(b.inputOther) || 0,
        inputCacheRead: Number(b.inputCacheRead) || 0,
        inputCacheCreation: Number(b.inputCacheCreation) || 0,
        inputTotal: Number(b.inputTotal) || 0,
        output: Number(b.output) || 0,
        totalTokens: ledgerTotal,
        estimated: false,
        source: 'ledger'
      };
    } catch {
      return computed;
    }
  }

  snapshot(runOrId, options = {}) {
    const run = typeof runOrId === 'string' ? this.runs.get(runOrId) : runOrId;
    if (!run) return null;
    const counts = { total: run.agents.length, queued: 0, running: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0 };
    for (const a of run.agents) {
      if (a.status === 'queued') counts.queued += 1;
      else if (a.status === 'running') counts.running += 1;
      else if (a.status === 'completed') counts.completed += 1;
      else if (a.status === 'skipped') counts.skipped += 1;
      else if (a.status === 'cancelled') counts.cancelled += 1;
      else counts.failed += 1;
    }
    const nativeSubagentCount = run.agents.reduce((sum, a) => sum + (a.subagents ? a.subagents.length : 0), 0);
    const runUsage = this._effectiveRunUsage(run.runId, mergeUsageList([...run.agents.map((a) => a.usage), run.synthesis ? run.synthesis.usage : null]));
    const now = Date.now();
    const snap = {
      runId: run.runId,
      mode: run.mode,
      status: run.status,
      goal: capText(run.goal, 2000),
      createdAt: run.createdAt,
      finishedAt: run.finishedAt,
      durationMs: run.finishedAt ? run.durationMs : now - run.startedAt,
      workspace: run.workspace,
      ephemeral: run.ephemeral,
      concurrency: run.concurrency,
      counts,
      nativeSubagentCount,
      tokenBudget: run.tokenBudget || 0,
      ...(runUsage ? { usage: runUsage } : {}),
      ...(run.budgetExceeded ? { budgetExceeded: true } : {}),
      synthesisRequested: run.synthesisRequested,
      synthesis: run.synthesis
        ? {
            status: run.synthesis.status,
            text: capText(run.synthesis.text || '', options.forHttp ? 80000 : 200000),
            ...(run.synthesis.model ? { model: run.synthesis.model } : {}),
            ...(run.synthesis.durationMs !== undefined ? { durationMs: run.synthesis.durationMs } : {}),
            ...(run.synthesis.usage ? { usage: run.synthesis.usage } : {}),
            ...(run.synthesis.error ? { error: run.synthesis.error } : {})
          }
        : null,
      agents: run.agents.map((a) => this._publicAgent(a, run, Boolean(options.forHttp)))
    };
    if (run.error) snap.error = run.error;
    return snap;
  }

  summaryOf(run) {
    const snap = this.snapshot(run, { forHttp: true });
    return {
      runId: snap.runId,
      mode: snap.mode,
      status: snap.status,
      goal: snap.goal.slice(0, 200),
      createdAt: snap.createdAt,
      durationMs: snap.durationMs,
      counts: snap.counts,
      nativeSubagentCount: snap.nativeSubagentCount,
      ...(snap.usage ? { usage: { totalTokens: snap.usage.totalTokens, inputTotal: snap.usage.inputTotal, output: snap.usage.output } } : {}),
      hasSynthesis: Boolean(snap.synthesis && snap.synthesis.text)
    };
  }

  list(options = {}) {
    const activeOnly = Boolean(options.activeOnly);
    const out = [];
    for (const run of [...this.runs.values()].sort((a, b) => b.createdAt - a.createdAt)) {
      if (activeOnly && run.status !== 'running') continue;
      out.push(activeOnly ? this.snapshot(run, { forHttp: true }) : this.summaryOf(run));
      if (out.length >= 50) break;
    }
    return out;
  }

  get(runId) {
    return this.runs.get(runId) || null;
  }

  cancel(runId, agentId) {
    const run = this.runs.get(runId);
    if (!run) {
      const err = new Error(`Unknown swarm runId: ${runId}`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const targets = agentId ? run.agents.filter((a) => a.id === agentId) : run.agents;
    if (agentId && targets.length === 0) throw invalidArgs(`Unknown agent id "${agentId}" on run ${runId}.`);
    for (const a of targets) {
      if (a.status !== 'running' && a.status !== 'queued') continue;
      const ctrl = run._agentControllers.get(a.id);
      ctrl?.abort();
      a.status = 'cancelled';
      a.phaseLabel = 'Cancelling…';
      if (a.conversationKey) this.bridge.cancelConversation(a.conversationKey).catch(() => undefined);
    }
    if (!agentId) run._controller.abort();
    this._persist(run);
    return { runId, cancelled: targets.length, agentId: agentId || undefined };
  }

  async steer(runId, agentId, text, instructionsOnly = false) {
    const run = this.runs.get(runId);
    if (!run) throw Object.assign(new Error(`Unknown swarm runId: ${runId}`), { code: 'NOT_FOUND' });
    const agent = run.agents.find((a) => a.id === agentId);
    if (!agent) throw invalidArgs(`Unknown agent id "${agentId}" on run ${runId}.`);
    if (!agent.conversationKey) throw invalidArgs(`Agent "${agentId}" has no active conversation to steer.`);
    if (!text || typeof text !== 'string') throw invalidArgs('steer text must be a non-empty string.');
    const res = await this.bridge.steerConversation(agent.conversationKey, text, {
      clientSteerId: `kwc-${Date.now().toString(36)}`
    });
    agent.phaseLabel = 'Steered mid-turn';
    this._persist(run);
    return { steered: true, runId, agentId, conversationKey: agent.conversationKey, result: res };
  }

  _pruneFinished() {
    const finished = [...this.runs.values()].filter((r) => r.status !== 'running').sort((a, b) => a.createdAt - b.createdAt);
    while (finished.length > this.maxFinishedKept) {
      const oldest = finished.shift();
      this.runs.delete(oldest.runId);
    }
  }

  _persist(run) {
    const dir = this.persistDir;
    if (!dir) return;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `${run.runId}.json`);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.snapshot(run, { forHttp: true })), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // Persistence is best-effort; never break orchestration.
    }
  }

  _restorePersistedRuns() {
    if (!this.persistDir) return;
    try {
      if (!fs.existsSync(this.persistDir)) return;
      const files = fs
        .readdirSync(this.persistDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => ({ f, mtime: fs.statSync(path.join(this.persistDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 20);
      for (const { f } of files) {
        try {
          const snap = JSON.parse(fs.readFileSync(path.join(this.persistDir, f), 'utf8'));
          if (!snap || typeof snap.runId !== 'string' || this.runs.has(snap.runId)) continue;
          const run = {
            ...snap,
            synthesisConfig: {},
            _norm: null,
            _controller: new AbortController(),
            _agentControllers: new Map(),
            _externalCleanup: () => {}
          };
          if (run.status === 'running') {
            run.status = 'cancelled';
            for (const a of run.agents || []) if (a.status === 'running' || a.status === 'queued') a.status = 'cancelled';
          }
          for (const a of run.agents || []) {
            a.reasoning = a.reasoning || '';
            a.subagents = a.subagents || [];
            a.rounds = [];
          }
          this.runs.set(run.runId, run);
        } catch {
          // Skip corrupt snapshot files.
        }
      }
    } catch {
      // Best-effort restore.
    }
  }

  async _createWorkerConversation(norm) {
    if (norm.forkFrom && typeof this.bridge.forkConversation === 'function') {
      try {
        return await this.bridge.forkConversation(norm.forkFrom);
      } catch {
        // Fall back to a fresh conversation if forking is unavailable for this source.
      }
    }
    return this.bridge.createConversation({ workspacePath: norm.workspace });
  }

  async _runSingleTurn(run, a, prompt, norm, controller, conversationKey) {
    const releaseAutoApprove = this.bridge.acquireAutoApprove ? this.bridge.acquireAutoApprove(conversationKey) : () => {};
    try {
      return await this.bridge.sendAndWait({
        conversationKey,
        text: prompt,
        modelAlias: a.model || undefined,
        thinkingLevel: a.thinking || undefined,
        systemPrompt: (a.role || norm.mode === 'native') ? roleInstructionsFor(a) || undefined : undefined,
        permissionMode: norm.permissionMode,
        agentSwarm: norm.mode === 'native' ? true : undefined,
        usageTag: norm.mode === 'native' ? 'native-leader' : 'swarm-worker',
        runId: run.runId,
        timeoutMs: norm.timeoutMs,
        signal: controller.signal,
        onProgress: (p) => {
          if (p.text) a.text = p.text;
          if (p.reasoning) a.reasoning = p.reasoning;
          if (Array.isArray(p.subagents)) {
            a.subagents = p.subagents;
            const terminal = new Set(['completed', 'done', 'finished', 'error', 'failed', 'cancelled']);
            const activeSubs = p.subagents.filter((s) => !s.phase || !terminal.has(String(s.phase).toLowerCase())).length;
            if (a.status === 'running') {
              a.phaseLabel =
                p.subagents.length > 0
                  ? `Swarming (${p.subagents.length} native, ${activeSubs} active)`
                  : 'Running';
            }
          }
        }
      });
    } finally {
      releaseAutoApprove();
    }
  }

  async _runAgentWithLifecycle(run, a, promptBuilder, norm) {
    const controller = new AbortController();
    run._agentControllers.set(a.id, controller);
    const onRunAbort = () => controller.abort();
    run._controller.signal.addEventListener('abort', onRunAbort, { once: true });

    const maxAttempts = 1 + norm.retries;
    let finalStatus = 'error';
    let finalError;
    const startedAt = Date.now();
    a.startedAt = startedAt;

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        if (run._controller.signal.aborted || controller.signal.aborted) {
          finalStatus = 'cancelled';
          break;
        }
        a.attempt = attempt;
        a.status = 'running';
        a.phaseLabel = attempt > 1 ? `Retry ${attempt - 1}` : 'Running';
        a.text = '';
        a.reasoning = '';
        a.subagents = [];
        let conversationKey;
        let out;
        try {
          conversationKey = await this._createWorkerConversation(norm);
          a.conversationKey = conversationKey;
          if (controller.signal.aborted || run._controller.signal.aborted) {
            finalStatus = 'cancelled';
            break;
          }
          const prompt = promptBuilder(attempt);
          out = await this._runSingleTurn(run, a, prompt, norm, controller, conversationKey);
          finalStatus = agentStatusFromTurn(out.status, controller.signal.aborted || run._controller.signal.aborted);
          finalError = out.error;
          if (out.text) a.text = out.text;
          if (out.usage) a.usage = addTurnUsage(a.usage, { model: a.model || undefined, ...out.usage });
          if (out.context) a.context = out.context;
          if (out.reasoning) a.reasoning = out.reasoning;
          if (Array.isArray(out.subagents) && out.subagents.length > 0) a.subagents = out.subagents;
          if (finalStatus === 'completed') {
            a.status = 'completed';
            a.rounds.push({
              round: a.rounds.length + 1,
              status: 'completed',
              durationMs: out.durationMs,
              text: a.text,
              ...(out.usage ? { usage: { inputTotal: out.usage.inputTotal || 0, output: out.usage.output || 0, totalTokens: out.usage.totalTokens || 0 } } : {})
            });
          }
        } catch (err) {
          finalStatus = controller.signal.aborted || run._controller.signal.aborted ? 'cancelled' : 'error';
          finalError = redactSecret(err?.message || err, this.bridge?.token || '');
        } finally {
          if (conversationKey && (norm.ephemeral || finalStatus !== 'completed')) {
            await this.bridge.deleteConversation(conversationKey).catch(() => undefined);
            if (norm.ephemeral) delete a.conversationKey;
          }
        }
        if (finalStatus === 'completed' || finalStatus === 'cancelled') break;
      }
    } finally {
      run._controller.signal.removeEventListener('abort', onRunAbort);
      run._agentControllers.delete(a.id);
      a.status = finalStatus;
      a.phaseLabel =
        a.status === 'completed' ? 'Completed' : a.status === 'cancelled' ? 'Cancelled' : a.status === 'timeout' ? 'Timed out' : 'Failed';
      if (finalError && a.status !== 'completed') a.error = finalError;
      else if (a.status === 'completed') delete a.error;
      a.finishedAt = Date.now();
      a.durationMs = a.finishedAt - startedAt;
      if (norm.ephemeral) delete a.conversationKey;
      this._persist(run);
    }
    return a;
  }

  _currentRunTokens(run) {
    const u = this._effectiveRunUsage(run.runId, mergeUsageList([...run.agents.map((a) => a.usage), run.synthesis ? run.synthesis.usage : null]));
    return u ? u.totalTokens : 0;
  }

  _budgetExceededReason(run) {
    if (this.usage && typeof this.usage.isDailyBudgetExceeded === 'function' && this.usage.isDailyBudgetExceeded()) {
      return `Daily token budget exceeded (limit ${this.usage.getBudgets().dailyTokenBudget} tokens). Stopping remaining swarm work.`;
    }
    if (run.tokenBudget > 0 && this._currentRunTokens(run) >= run.tokenBudget) {
      return `Swarm token budget exceeded (${this._currentRunTokens(run)} / ${run.tokenBudget} tokens). Stopping remaining queued work.`;
    }
    return null;
  }

  _abortForBudget(run, reason) {
    run.budgetExceeded = true;
    run.error = reason;
    run._controller.abort();
    for (const a of run.agents) {
      if (a.status === 'queued') {
        a.status = 'cancelled';
        a.phaseLabel = 'Cancelled (token budget)';
        a.error = reason;
        a.finishedAt = Date.now();
      }
    }
    this._persist(run);
  }

  async _runPool(run, taskSpecs, concurrency, promptForTask, norm) {
    const queue = [...taskSpecs];
    const workers = [];
    const runOne = async (t) => {
      const a = run.agents.find((item) => item.id === t.id);
      if (a.status === 'cancelled' || run._controller.signal.aborted) return;
      await this._runAgentWithLifecycle(run, a, (attempt) => promptForTask(t, a, attempt), norm);
    };
    const runner = async () => {
      while (queue.length > 0) {
        if (run._controller.signal.aborted) break;
        const budgetMsg = this._budgetExceededReason(run);
        if (budgetMsg) {
          this._abortForBudget(run, budgetMsg);
          break;
        }
        const next = queue.shift();
        await runOne(next);
      }
    };
    const n = Math.min(concurrency, Math.max(1, queue.length));
    for (let i = 0; i < n; i += 1) workers.push(runner());
    await Promise.all(workers);
  }

  async _runDag(run, norm) {
    const byId = new Map(norm.tasks.map((t) => [t.id, t]));
    const finishedOk = new Set();
    const finishedBad = new Set();
    const pending = new Map(norm.tasks.map((t) => [t.id, t]));
    const running = new Map();

    while (pending.size > 0 || running.size > 0) {
      if (!run._controller.signal.aborted) {
        const budgetMsg = this._budgetExceededReason(run);
        if (budgetMsg) this._abortForBudget(run, budgetMsg);
      }
      if (run._controller.signal.aborted) {
        for (const [id] of pending) {
          const a = run.agents.find((x) => x.id === id);
          a.status = 'cancelled';
          a.phaseLabel = 'Cancelled';
          pending.delete(id);
        }
        break;
      }

      for (const [id, t] of [...pending.entries()]) {
        const badDep = t.dependsOn.find((d) => finishedBad.has(d));
        if (badDep) {
          const a = run.agents.find((x) => x.id === id);
          a.status = 'skipped';
          a.phaseLabel = 'Skipped (dependency failed)';
          a.error = `Dependency "${badDep}" did not complete.`;
          finishedBad.add(id);
          pending.delete(id);
          this._persist(run);
        }
      }

      for (const [id, t] of [...pending.entries()]) {
        if (running.size >= norm.concurrency) break;
        if (!t.dependsOn.every((d) => finishedOk.has(d))) continue;
        pending.delete(id);
        const a = run.agents.find((x) => x.id === id);
        const depsResults = t.dependsOn.map((d) => run.agents.find((x) => x.id === d)).filter(Boolean);
        const p = this._runAgentWithLifecycle(run, a, () => buildWorkerPrompt(t, norm, depsResults), norm).then(() => {
          if (a.status === 'completed') finishedOk.add(id);
          else finishedBad.add(id);
          running.delete(id);
        });
        running.set(id, p);
      }

      if (running.size > 0) {
        await Promise.race(running.values());
      } else if (pending.size > 0) {
        // Defensive: topological validation already rejects cycles.
        for (const [id] of pending) {
          const a = run.agents.find((x) => x.id === id);
          a.status = 'skipped';
          a.error = 'Unresolved dependency graph.';
        }
        if (running.size > 0) await Promise.all(running.values());
        this._persist(run);
        break;
      }
    }
    if (running.size > 0) await Promise.all(running.values());
    void byId;
  }

  async _execute(run) {
    const norm = run._norm;
    if (norm.mode === 'dag' || norm.mode === 'parallel') {
      await this._runDag(run, norm);
    } else if (norm.mode === 'pipeline') {
      for (const stage of norm.pipelineStages) {
        if (run._controller.signal.aborted) {
          for (const t of stage.tasks) {
            const a = run.agents.find((x) => x.id === t.id);
            a.status = 'cancelled';
          }
          continue;
        }
        const priorStages = norm.pipelineStages
          .filter((s) => s.stage < stage.stage)
          .map((s) => ({ stage: s.stage, agents: run.agents.filter((a) => s.tasks.some((t) => t.id === a.id)) }));
        const anyFailed = priorStages.some((s) => s.agents.some((a) => a.status !== 'completed'));
        if (anyFailed) {
          for (const t of stage.tasks) {
            const a = run.agents.find((x) => x.id === t.id);
            a.status = 'skipped';
            a.phaseLabel = 'Skipped (prior stage incomplete)';
          }
          continue;
        }
        await this._runPool(run, stage.tasks, norm.concurrency, (t) => buildWorkerPrompt(t, norm, null, { priorStages }), norm);
      }
    } else if (norm.mode === 'debate') {
      const byId = new Map(norm.tasks.map((t) => [t.id, t]));
      // Keep one conversation per debater across rounds so they refine their own position.
      for (let round = 1; round <= norm.rounds; round += 1) {
        if (run._controller.signal.aborted) break;
        const priorSnapshot = run.agents
          .filter((a) => a.text && (a.rounds.length > 0 || a.status === 'completed'))
          .map((a) => ({ id: a.id, role: a.role, text: a.text }));
        const roundPrompts = new Map();
        for (const t of norm.tasks) {
          let peerReview;
          if (round > 1 && priorSnapshot.length > 1) {
            const others = priorSnapshot.filter((a) => a.id !== t.id);
            peerReview = others
              .map((a, idx) => `### Candidate ${String.fromCharCode(65 + idx)} (${a.role || 'participant'})\n${capText(a.text, PER_WORKER_CONTEXT_CHARS)}`)
              .join('\n\n');
          }
          roundPrompts.set(t.id, buildWorkerPrompt(t, norm, null, { peerReview }));
        }
        await this._runPool(
          run,
          norm.tasks.filter((t) => {
            const a = run.agents.find((x) => x.id === t.id);
            return a.status !== 'cancelled' && !(round > 1 && a.status !== 'completed');
          }),
          norm.concurrency,
          (t) => roundPrompts.get(t.id),
          norm
        );
      }
      void byId;
    } else if (norm.mode === 'native') {
      await this._runPool(run, norm.tasks, norm.concurrency, (t) => buildWorkerPrompt(t, norm, null), norm);
    }

    if (!run._controller.signal.aborted) {
      const budgetMsg = this._budgetExceededReason(run);
      if (budgetMsg) this._abortForBudget(run, budgetMsg);
    }

    // Synthesis pass when requested and at least one worker completed with text.
    const okCount = run.agents.filter((a) => a.status === 'completed' && a.text).length;
    if (norm.synthesisMode && okCount > 0 && !run._controller.signal.aborted) {
      await this._runSynthesis(run, norm);
    } else {
      run.synthesis = null;
    }
    run.status = this._finalStatus(run);
  }

  async _runSynthesis(run, norm) {
    const cfg = norm.synthesisConfig || {};
    const synthState = {
      status: 'running',
      text: '',
      model: cfg.model || norm.defaultModel || undefined,
      durationMs: 0
    };
    run.synthesis = synthState;
    this._persist(run);

    const synthAgent = {
      id: 'synthesis',
      role: norm.mode === 'debate' ? 'judge' : 'synthesizer',
      model: synthState.model,
      thinking: cfg.thinking || norm.defaultThinking
    };
    const controller = new AbortController();
    const onRunAbort = () => controller.abort();
    run._controller.signal.addEventListener('abort', onRunAbort, { once: true });
    const startedAt = Date.now();
    let conversationKey;
    try {
      conversationKey = await this.bridge.createConversation({ workspacePath: norm.workspace });
      synthState.conversationKey = conversationKey;
      const prompt = buildSynthesisPrompt(run, norm);
      const release = this.bridge.acquireAutoApprove ? this.bridge.acquireAutoApprove(conversationKey) : () => {};
      let out;
      try {
        out = await this.bridge.sendAndWait({
          conversationKey,
          text: prompt,
          modelAlias: synthAgent.model || undefined,
          thinkingLevel: synthAgent.thinking || undefined,
          systemPrompt: roleInstructionsFor(synthAgent) || undefined,
          permissionMode: norm.permissionMode,
          usageTag: 'swarm-synthesis',
          runId: run.runId,
          timeoutMs: norm.timeoutMs,
          signal: controller.signal,
          onProgress: (p) => {
            if (p.text) synthState.text = p.text;
          }
        });
      } finally {
        release();
      }
      synthState.status = out.status;
      synthState.text = out.text || synthState.text || '';
      if (out.usage) synthState.usage = out.usage;
      synthState.durationMs = Date.now() - startedAt;
      if (out.error) synthState.error = out.error;
    } catch (err) {
      synthState.status = controller.signal.aborted ? 'aborted' : 'error';
      synthState.error = redactSecret(err?.message || err, this.bridge?.token || '');
      synthState.durationMs = Date.now() - startedAt;
    } finally {
      if (conversationKey && norm.ephemeral) await this.bridge.deleteConversation(conversationKey).catch(() => undefined);
      if (norm.ephemeral) delete synthState.conversationKey;
      run._controller.signal.removeEventListener('abort', onRunAbort);
      this._persist(run);
    }
  }

  dispose() {
    for (const run of this.runs.values()) {
      if (run.status !== 'running') continue;
      run._controller.abort();
      for (const ctrl of run._agentControllers.values()) ctrl.abort();
      for (const a of run.agents) {
        if (a.status === 'running' && a.conversationKey) this.bridge.cancelConversation(a.conversationKey).catch(() => undefined);
      }
    }
  }
}
