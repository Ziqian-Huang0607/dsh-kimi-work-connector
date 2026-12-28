import { SwarmManager, SWARM_MODES, MAX_SWARM_TASKS } from './swarm.js';

export const SWARM_TOOL_NAME = 'kimi_swarm';
export const SWARM_STATUS_TOOL_NAME = 'kimi_swarm_status';
export const SWARM_CONTROL_TOOL_NAME = 'kimi_swarm_control';

const MAX_TOOL_TIMEOUT_MS = 1860000;

function invalidArgs(message) {
  const err = new Error(message);
  err.code = 'INVALID_ARGS';
  return err;
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function optStr(record, key, maxLen = 200000) {
  const v = record[key];
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw invalidArgs(`Argument "${key}" must be a string.`);
  if (v.length > maxLen) throw invalidArgs(`Argument "${key}" exceeds ${maxLen} characters.`);
  return v;
}

function optBool(record, key, fallback) {
  const v = record[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'boolean') throw invalidArgs(`Argument "${key}" must be a boolean.`);
  return v;
}

function optInt(record, key, min, max) {
  const v = record[key];
  if (v === undefined || v === null) return undefined;
  if (!Number.isInteger(v) || v < min || v > max) throw invalidArgs(`Argument "${key}" must be an integer between ${min} and ${max}.`);
  return v;
}

function textBlock(text) {
  return [{ type: 'text', text: String(text) }];
}

function compactObject(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out;
}

const TASK_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Optional unique task id (e.g. "research", "impl", "review"). Referenced by other tasks via depends_on.' },
    role: { type: 'string', description: 'Role preset name (researcher, architect, implementer, reviewer, security, tester, skeptic) or any custom role name.' },
    prompt: { type: 'string', description: 'Self-contained assignment for this worker.' },
    depends_on: { type: 'array', items: { type: 'string' }, description: 'Task ids whose completed outputs must be injected into this task. Use with mode dag (also honored in parallel).' },
    stage: { type: 'integer', minimum: 1, description: 'Stage number for mode pipeline (stages run sequentially; tasks sharing a stage run in parallel). Omit to make each task its own sequential stage.' },
    model: { type: 'string', description: 'Kimi model alias override for this worker (e.g. k3-agent, k3d2-flash, k2d8-preview). Omit to use default.' },
    thinking: { type: 'string', enum: ['low', 'high', 'max'], description: 'Thinking/effort level override for this worker.' },
    instructions: { type: 'string', description: 'Extra role-specific instructions appended after the role preset.' }
  },
  required: ['prompt'],
  additionalProperties: false
};

const RUN_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    runId: { type: 'string' },
    mode: { type: 'string' },
    status: { type: 'string' },
    goal: { type: 'string' },
    createdAt: { type: 'number' },
    durationMs: { type: 'number' },
    counts: { type: 'object', additionalProperties: true },
    nativeSubagentCount: { type: 'number' },
    hasSynthesis: { type: 'boolean' }
  },
  required: ['runId', 'mode', 'status'],
  additionalProperties: true
};

const SWARM_RESULT_SCHEMA = {
  type: 'object',
  properties: {
    runId: { type: 'string' },
    mode: { type: 'string' },
    status: { type: 'string', enum: ['running', 'completed', 'partial', 'failed', 'cancelled'] },
    background: { type: 'boolean' },
    message: { type: 'string' },
    goal: { type: 'string' },
    durationMs: { type: 'number' },
    counts: { type: 'object', additionalProperties: true },
    nativeSubagentCount: { type: 'number' },
    usage: { type: 'object', additionalProperties: true },
    synthesis: { type: 'string', description: 'Integrated synthesis or debate judge answer (empty when disabled or not yet finished).' },
    agents: { type: 'array', items: { type: 'object', additionalProperties: true } }
  },
  required: ['runId', 'mode', 'status', 'agents'],
  additionalProperties: true
};

function compactSnapshotToResult(snap, background = false) {
  return compactObject({
    runId: snap.runId,
    mode: snap.mode,
    status: snap.status,
    ...(background ? { background: true, message: `Swarm started in background. Run ID: ${snap.runId}. Poll with kimi_swarm_status, steer or stop with kimi_swarm_control.` } : {}),
    goal: snap.goal,
    durationMs: snap.durationMs,
    counts: snap.counts,
    nativeSubagentCount: snap.nativeSubagentCount,
    ...(snap.usage ? { usage: snap.usage } : {}),
    synthesis: snap.synthesis ? snap.synthesis.text || '' : '',
    ...(snap.synthesis && snap.synthesis.status !== 'completed' && snap.synthesis.error ? { synthesisError: snap.synthesis.error } : {}),
    agents: (snap.agents || []).map((a) => compactObject({
      id: a.id,
      role: a.role,
      model: a.model,
      thinking: a.thinking,
      status: a.status,
      durationMs: a.durationMs,
      ...(a.usage ? { usage: { totalTokens: a.usage.totalTokens, inputTotal: a.usage.inputTotal, output: a.usage.output } } : {}),
      text: a.text,
      ...(a.subagents && a.subagents.length > 0 ? { nativeSubagents: a.subagents } : {}),
      ...(a.error ? { error: a.error } : {}),
      ...(a.conversationKey ? { conversationKey: a.conversationKey } : {})
    })),
    ...(snap.error ? { error: snap.error } : {})
  });
}

function renderSwarmResult(_args, value) {
  const v = asRecord(value);
  const lines = [];
  lines.push(`## Kimi Swarm · status: **${v.status || 'unknown'}** · mode: ${v.mode || 'parallel'}`);
  lines.push(`Run ID: \`${v.runId || ''}\``);
  if (v.counts) {
    const c = v.counts;
    lines.push(`Workers: ${c.completed || 0} completed, ${c.failed || 0} failed, ${c.skipped || 0} skipped, ${c.running || 0} running / ${c.total || 0} total · duration: ${Math.round((v.durationMs || 0) / 100) / 10}s` + (v.nativeSubagentCount ? ` · native Kimi subagents tracked: ${v.nativeSubagentCount}` : ''));
  }
  if (v.usage && v.usage.totalTokens) {
    lines.push(`Tokens: ${Number(v.usage.totalTokens).toLocaleString('en-US')} (input ${Number(v.usage.inputTotal || 0).toLocaleString('en-US')} / output ${Number(v.usage.output || 0).toLocaleString('en-US')}${v.usage.inputCacheRead ? ` · cache read ${Number(v.usage.inputCacheRead).toLocaleString('en-US')}` : ''})`);
  }
  if (v.background) {
    lines.push(`\n${v.message || 'Swarm running in background.'}`);
    return textBlock(lines.join('\n'));
  }
  if (v.error) lines.push(`\nRun error: ${v.error}`);
  if (v.synthesis) {
    lines.push(`\n### ${v.mode === 'debate' ? 'Judge synthesis' : 'Synthesized answer'}\n\n${v.synthesis}`);
  } else if (v.synthesisError) {
    lines.push(`\n### Synthesis failed\n${v.synthesisError}`);
  }
  const agents = Array.isArray(v.agents) ? v.agents : [];
  if (agents.length > 0) {
    lines.push('\n### Worker outputs');
    for (const a of agents) {
      const head = `- **${a.id}**${a.role ? ` (${a.role})` : ''} · ${a.status}${a.model ? ` · model ${a.model}` : ''} · ${Math.round((a.durationMs || 0) / 100) / 10}s`;
      lines.push(head);
      if (a.error) lines.push(`  error: ${a.error}`);
      if (a.text) {
        const capped = a.text.length > 16000 ? `${a.text.slice(0, 16000)}\n…[truncated]` : a.text;
        lines.push('', capped);
      }
      if (Array.isArray(a.nativeSubagents) && a.nativeSubagents.length > 0) {
        lines.push(`Native Kimi subagents spawned by this leader (${a.nativeSubagents.length}):`);
        for (const s of a.nativeSubagents.slice(0, 24)) {
          lines.push(`- ${s.id}: ${s.phase || 'unknown'}${s.description ? ` — ${s.description}` : ''}${s.summary ? ` — ${String(s.summary).slice(0, 300)}` : ''}`);
        }
      }
    }
  }
  return textBlock(lines.join('\n'));
}

export function createSwarmTools(deps) {
  const swarms = deps.swarms || new SwarmManager(deps);
  const { bridge, store } = deps;

  const swarmTool = {
    name: SWARM_TOOL_NAME,
    description:
      'Orchestrate a multi-agent swarm of Kimi Work agents from DeepSeek Harness. Goes beyond single-agent Kimi Work: ' +
      'run heterogeneous parallel workers on different Kimi models/roles, DAG workflows with dependency fan-in (depends_on), ' +
      'multi-round adversarial debate + judge, staged pipelines, or hierarchical native Kimi swarms (mode native enables Kimi agentSwarm so each leader spawns native subagents; pass leaders > 1 for multi-leader swarms). ' +
      'Returns a synthesized/judged answer plus per-worker outputs. By default worker conversations are temporary and auto-deleted after results are collected. ' +
      'Timing: a multi-round debate or multi-stage DAG plus synthesis typically takes 2-4 minutes. ' +
      'When calling through DeepSeek Harness PTC mode (`run_code`), note that `run_code` has its own default 120000ms (2 min) deadline which aborts nested tools — pass `timeoutMs: 480000` to `run_code` itself (its parameter, max 600000, distinct from kimi_swarm `timeout_ms` which is per-worker turn timeout) or call with background=true and poll with kimi_swarm_status. ' +
      'Set background=true to start without blocking and monitor with kimi_swarm_status / kimi_swarm_control.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: SWARM_MODES,
          description: 'parallel (fan-out independent workers), dag (dependency-ordered tasks via depends_on), debate (proposal -> cross-critique -> judge), pipeline (sequential stages with parallel tasks per stage), native (Kimi native agentSwarm leaders; combine with leaders>1 for multi-swarm hierarchy). Default parallel.'
        },
        prompt: { type: 'string', description: 'Overall task/prompt. Use with workers or roles to auto-generate tasks when tasks array is omitted (required for native single-leader shorthand).' },
        tasks: { type: 'array', items: TASK_ITEM_SCHEMA, maxItems: MAX_SWARM_TASKS, description: 'Explicit worker task specs (1..16). Either tasks or prompt is required. In native mode each task is an independent swarm leader.' },
        workers: { type: 'integer', minimum: 1, maximum: 16, description: 'Number of auto-generated workers when using prompt shorthand (default 3).' },
        roles: { type: 'array', items: { type: 'string' }, description: 'Role presets for prompt shorthand (e.g. ["researcher","security","reviewer"]). Overrides workers count when given.' },
        goal: { type: 'string', description: 'Overall objective passed to the synthesis/judge pass (defaults to prompt).' },
        leaders: { type: 'integer', minimum: 1, maximum: 8, description: 'For mode=native with prompt shorthand: number of independent Kimi swarm leaders (default 1).' },
        concurrency: { type: 'integer', minimum: 1, maximum: 16, description: 'Max workers running concurrently (default plugin setting swarmConcurrency, initially 4).' },
        rounds: { type: 'integer', minimum: 1, maximum: 3, description: 'For mode=debate: total debate rounds (1 = proposals only, 2 = proposals + cross-critique; default 2).' },
        synthesis: { type: 'boolean', description: 'Whether to run a synthesis/judge pass merging worker outputs. Default true when >1 worker (and for multi-leader native), false for single worker.' },
        synthesis_instructions: { type: 'string', description: 'Custom instructions for the synthesis/judge pass (also implies synthesis unless synthesis=false).' },
        synthesis_model: { type: 'string', description: 'Kimi model alias for the synthesis/judge pass.' },
        synthesis_thinking: { type: 'string', enum: ['low', 'high', 'max'], description: 'Thinking level for the synthesis/judge pass.' },
        model: { type: 'string', description: 'Default Kimi model alias for workers that do not specify their own model.' },
        thinking: { type: 'string', enum: ['low', 'high', 'max'], description: 'Default thinking level for workers.' },
        token_budget: { type: 'integer', minimum: 0, maximum: 1000000000, description: 'Max total tokens (input + output) this swarm run may consume before cancelling remaining queued work and skipping synthesis (0 = unlimited; default from Settings swarmTokenBudget). Running turns are allowed to finish so partial usage stays accounted.' },
        retries: { type: 'integer', minimum: 0, maximum: 3, description: 'Retries per worker on error/timeout using a fresh conversation (default 0).' },
        timeout_ms: { type: 'integer', minimum: 30000, maximum: 1800000, description: 'Per-worker turn timeout in ms (default plugin turnTimeoutMs = 600000). This is NOT a total-run budget and does not extend host run_code timeoutMs.' },
        permission_mode: { type: 'string', enum: ['auto', 'yolo', 'manual'], description: 'Kimi permissionMode for unattended swarm workers (default "auto": safe tools auto-approved so parallel workers never stall on hidden prompts). Use yolo only for trusted fully-autonomous runs.' },
        workspace: { type: 'string', description: 'Absolute workspace path for worker conversations (defaults to plugin default or current workspace).' },
        fork_from: { type: 'string', description: 'Optional Kimi conversationKey: each worker forks this conversation to branch from shared context.' },
        keep_conversations: { type: 'boolean', description: 'Keep worker Kimi conversations after completion for inspection (default false: clean up all temporary conversations).' },
        background: { type: 'boolean', description: 'If true, start the swarm and return immediately with runId instead of waiting for completion. Default false.' }
      },
      additionalProperties: false
    },
    output: {
      schema: SWARM_RESULT_SCHEMA,
      render: renderSwarmResult
    },
    timeoutMs: MAX_TOOL_TIMEOUT_MS,
    async execute(rawArgs, exec = {}) {
      const args = asRecord(rawArgs);
      const allowed = new Set(Object.keys(swarmTool.parameters.properties));
      for (const key of Object.keys(args)) {
        if (!allowed.has(key)) throw invalidArgs(`Unknown argument "${key}" for ${SWARM_TOOL_NAME}.`);
      }

      const workspace = optStr(args, 'workspace', 4096);
      if (workspace) {
        const pathMod = await import('node:path');
        if (!pathMod.isAbsolute(workspace)) throw invalidArgs('Argument "workspace" must be an absolute path.');
      }

      const tasks = args.tasks;
      if (tasks !== undefined && !Array.isArray(tasks)) throw invalidArgs('tasks must be an array.');

      let synthesis;
      if (args.synthesis === false) synthesis = false;
      else if (args.synthesis === true) {
        synthesis =
          args.synthesis_instructions || args.synthesis_model || args.synthesis_thinking
            ? compactObject({ instructions: optStr(args, 'synthesis_instructions'), model: optStr(args, 'synthesis_model'), thinking: optStr(args, 'synthesis_thinking') })
            : true;
      } else if (args.synthesis_instructions || args.synthesis_model || args.synthesis_thinking) {
        synthesis = compactObject({ instructions: optStr(args, 'synthesis_instructions'), model: optStr(args, 'synthesis_model'), thinking: optStr(args, 'synthesis_thinking') });
      }

      const opts = compactObject({
        mode: optStr(args, 'mode', 32),
        prompt: optStr(args, 'prompt'),
        tasks,
        workers: optInt(args, 'workers', 1, 16),
        roles: Array.isArray(args.roles) ? args.roles.map((r) => String(r)) : undefined,
        goal: optStr(args, 'goal', 20000),
        leaders: optInt(args, 'leaders', 1, 8),
        concurrency: optInt(args, 'concurrency', 1, 16),
        rounds: optInt(args, 'rounds', 1, 3),
        synthesis,
        retries: optInt(args, 'retries', 0, 3),
        token_budget: optInt(args, 'token_budget', 0, 1000000000),
        timeout_ms: optInt(args, 'timeout_ms', 30000, 1800000),
        permission_mode: optStr(args, 'permission_mode', 16),
        model: optStr(args, 'model', 128),
        thinking: optStr(args, 'thinking', 16),
        workspace,
        fork_from: optStr(args, 'fork_from', 512),
        keep_conversations: args.keep_conversations === undefined ? undefined : Boolean(args.keep_conversations)
      });

      const background = optBool(args, 'background', false);
      if (background) {
        const run = swarms.start(opts, {});
        return compactObject({
          runId: run.runId,
          mode: run.mode,
          status: 'running',
          background: true,
          message: `Swarm started in background with ${run.agents.length} task(s). Use kimi_swarm_status with run_id="${run.runId}" to check progress or results, and kimi_swarm_control to steer or cancel.`,
          agents: []
        });
      }

      const snap = await swarms.startAndWait(opts, { signal: exec?.signal });
      return compactSnapshotToResult(snap, false);
    }
  };

  const statusTool = {
    name: SWARM_STATUS_TOOL_NAME,
    description:
      'List recent/active Kimi Work swarm runs or fetch full live results (per-agent status, streaming text, native subagent states, and synthesis) for a run_id returned by kimi_swarm.',
    parameters: {
      type: 'object',
      properties: {
        run_id: { type: 'string', description: 'Swarm runId to fetch. Omit to list runs.' },
        active_only: { type: 'boolean', description: 'When listing runs, return only currently running swarms. Default false.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Max summaries to return when listing (default 20).' }
      },
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          found: { type: 'boolean' },
          run: { type: 'object', additionalProperties: true },
          runs: { type: 'array', items: RUN_SUMMARY_SCHEMA },
          message: { type: 'string' }
        },
        required: ['runs'],
        additionalProperties: false
      },
      render(_args, value) {
        const v = asRecord(value);
        if (v.run) {
          return renderSwarmResult({}, compactSnapshotToResult(v.run, v.run.status === 'running'));
        }
        const lines = (v.runs || []).map(
          (r) => `- \`${r.runId}\` · ${r.mode} · **${r.status}** · ${r.counts ? `${r.counts.completed}/${r.counts.total} ok` : ''} · ${Math.round((r.durationMs || 0) / 100) / 10}s · ${String(r.goal || '').slice(0, 120)}`
        );
        return textBlock([v.message || (lines.length ? `Kimi Swarm runs (${lines.length}):` : 'No Kimi Swarm runs yet.'), ...lines].join('\n'));
      }
    },
    timeoutMs: 60000,
    async execute(rawArgs) {
      const args = asRecord(rawArgs);
      const runId = optStr(args, 'run_id', 128);
      if (runId) {
        const run = swarms.get(runId);
        if (!run) return { found: false, runs: [], message: `No swarm run found with run_id "${runId}".` };
        return { found: true, run: swarms.snapshot(run, { forHttp: false }), runs: [] };
      }
      const runs = swarms.list({ activeOnly: optBool(args, 'active_only', false) });
      const limit = optInt(args, 'limit', 1, 50) || 20;
      return { found: true, runs: runs.slice(0, limit) };
    }
  };

  const controlTool = {
    name: SWARM_CONTROL_TOOL_NAME,
    description:
      'Control a Kimi Swarm run: "steer" sends a mid-turn steering instruction to a running worker via Kimi conversations.steer (without restarting it); "cancel" stops the whole swarm or one specific worker (agent_id).',
    parameters: {
      type: 'object',
      properties: {
        run_id: { type: 'string', description: 'Swarm runId to control.' },
        action: { type: 'string', enum: ['steer', 'cancel'], description: 'Action to perform.' },
        agent_id: { type: 'string', description: 'Target worker id. For cancel, omit to cancel the whole swarm. For steer, required unless exactly one worker is running.' },
        text: { type: 'string', description: 'Steering instruction text (required for action=steer).' }
      },
      required: ['run_id', 'action'],
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          runId: { type: 'string' },
          run: { type: 'object', additionalProperties: true }
        },
        required: ['ok', 'message'],
        additionalProperties: false
      },
      render(_args, value) {
        const v = asRecord(value);
        return textBlock(v.message || (v.ok ? 'Action applied.' : 'Action failed.'));
      }
    },
    timeoutMs: 60000,
    async execute(rawArgs) {
      const args = asRecord(rawArgs);
      const runId = optStr(args, 'run_id', 128);
      if (!runId) throw invalidArgs('run_id is required.');
      const action = args.action;
      if (action !== 'steer' && action !== 'cancel') throw invalidArgs('action must be steer or cancel.');
      const agentId = optStr(args, 'agent_id', 64);

      if (action === 'cancel') {
        const run = swarms.get(runId);
        if (!run) return { ok: false, message: `No swarm run found with run_id "${runId}".` };
        const res = swarms.cancel(runId, agentId);
        const msg = agentId
          ? `Requested cancellation of worker "${agentId}" in ${runId} (${res.cancelled} active target(s) affected).`
          : `Requested cancellation of swarm ${runId} (${res.cancelled} active task(s) affected).`;
        return { ok: true, message: msg, runId };
      }

      const text = optStr(args, 'text', 20000);
      if (!text) throw invalidArgs('text is required for action=steer.');
      const run = swarms.get(runId);
      if (!run) return { ok: false, message: `No swarm run found with run_id "${runId}".` };
      let targetId = agentId;
      if (!targetId) {
        const running = run.agents.filter((a) => a.status === 'running' && a.conversationKey);
        if (running.length !== 1) {
          throw invalidArgs(`Specify agent_id: ${running.length} running steerable workers (${running.map((a) => a.id).join(', ') || 'none'}).`);
        }
        targetId = running[0].id;
      }
      await swarms.steer(runId, targetId, text);
      return { ok: true, message: `Steering instruction sent to worker "${targetId}" in swarm ${runId}.`, runId };
    }
  };

  void bridge;
  void store;
  return [swarmTool, statusTool, controlTool];
}
