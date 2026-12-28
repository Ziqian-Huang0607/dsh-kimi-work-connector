export const USAGE_TOOL_NAME = 'kimi_work_usage';

function fmtNum(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  return String(Math.round(v));
}

function fmtFull(n) {
  return (Number(n) || 0).toLocaleString('en-US');
}

function bar(ratio) {
  const r = Math.min(1, Math.max(0, Number(ratio) || 0));
  const filled = Math.round(r * 12);
  return '█'.repeat(filled) + '░'.repeat(12 - filled);
}

export function renderCreditsSection(c) {
  if (!c) return ['Credits: not available (credit monitor not configured).'];
  const lines = ['### Kimi Work plan & credit'];
  if (!c.ok && !c.credit) {
    lines.push(`Credit lookup failed: ${(c.warnings || []).join('; ') || 'unavailable'}`);
  }
  if (c.plan) {
    const p = c.plan;
    const expiry = p.currentEndTime ? ` · renews/ends ${String(p.currentEndTime).slice(0, 10)}` : '';
    lines.push(`- Plan: **${p.title}**${p.subscribed ? ' (active)' : ''}${expiry}`);
  }
  if (c.credit) {
    lines.push(
      `- Subscription credit remaining: **${c.credit.remainingPercent}%** (${c.credit.usedPercent}% used) \`${bar(c.credit.remainingRatio)}\``
    );
    if (c.credit.expireTime) lines.push(`  - Credit cycle expires: ${String(c.credit.expireTime).slice(0, 16).replace('T', ' ')} UTC`);
    if (c.credit.kimiCodeUsedRatio > 0) {
      lines.push(`  - Kimi Code quota used: ${(c.credit.kimiCodeUsedRatio * 100).toFixed(1)}%`);
    }
  }
  if (c.rateLimit5h?.enabled) {
    lines.push(`- 5h rate-limit window: enabled${c.rateLimit5h.resetTime ? ` · resets ${c.rateLimit5h.resetTime.slice(11, 19)} UTC` : ''}`);
  }
  if (c.walletSummary) {
    lines.push(
      `- Booster wallet balance: **¥${c.walletSummary.moneyLeftYuan} ${c.walletSummary.currency}** (monthly used ¥${c.walletSummary.monthlyUsedYuan} / limit ¥${c.walletSummary.monthlyChargeLimitYuan})`
    );
  }
  if (c.deepseek?.configured && c.deepseek.ok) {
    const b = c.deepseek.balances || [];
    for (const row of b) {
      lines.push(`- DeepSeek API balance: **${row.totalBalance} ${row.currency}** (granted ${row.grantedBalance}, topped up ${row.toppedUpBalance})`);
    }
  } else if (c.deepseek?.configured && c.deepseek.error) {
    lines.push(`- DeepSeek API balance lookup error: ${c.deepseek.error}`);
  }
  if (c.stale) lines.push(`- Note: showing cached credit snapshot (${c.fetchedAt}); refresh failed.`);
  return lines;
}

export function renderUsageMarkdown(result) {
  const lines = [`## Token usage & credits`, ''];
  lines.push(...renderCreditsSection(result.credits), '');
  const u = result.usage;
  if (u) {
    const row = (label, b) =>
      `| ${label} | ${fmtFull(b.totalTokens)} | ${fmtFull(b.inputTotal)} | ${fmtFull(b.output)} | ${fmtFull(b.inputCacheRead)} | ${b.turns} |`;
    lines.push('### Token consumption (connector calls through Kimi Work)', '', '| Period | Total tokens | Input | Output | Cache read | Turns |', '|---|---:|---:|---:|---:|---:|');
    lines.push(row('Today', u.today || {}), row('Last 7d', u.last7d || {}), row('Last 30d', u.last30d || {}), row('All time', u.allTime || {}));
    lines.push('');
    if (u.budgets && (u.budgets.dailyTokenBudget > 0 || u.budgets.swarmTokenBudget > 0)) {
      if (u.budgets.dailyTokenBudget > 0) {
        lines.push(`- Daily budget: ${fmtFull(u.today?.totalTokens || 0)} / ${fmtFull(u.budgets.dailyTokenBudget)} tokens`);
      }
      if (u.budgets.swarmTokenBudget > 0) lines.push(`- Default per-swarm budget: ${fmtFull(u.budgets.swarmTokenBudget)} tokens`);
      lines.push('');
    }
    const models = Object.entries(u.byModel || {}).sort((a, b) => (b[1].totalTokens || 0) - (a[1].totalTokens || 0)).slice(0, 8);
    if (models.length > 0) {
      lines.push('Top models: ' + models.map(([m, b]) => `\`${m}\` ${fmtNum(b.totalTokens)}`).join(' · '), '');
    }
  }
  if (result.runId && result.runUsage) {
    lines.push(`Run \`${result.runId}\` recorded usage: **${fmtFull(result.runUsage.totalTokens || 0)}** tokens across ${result.runUsage.turns || 0} worker turns.`, '');
  } else if (result.runId) {
    lines.push(`Run \`${result.runId}\` not found in the usage ledger (or used 0 recorded tokens).`, '');
  }
  lines.push('_Counts cover turns routed through this connector (kimi_work_*, kimi_swarm, subagent_kimi_work, kimi-work LLM adapter). Native subagent tokens are included where Kimi aggregates them._');
  return [{ type: 'text', text: lines.join('\n') }];
}

export function createUsageTool(deps) {
  const { usage, credits } = deps;
  return {
    name: USAGE_TOOL_NAME,
    description:
      'Report Kimi Work plan/credit remaining (subscription credit %, expiry, 5-hour rate-limit window, booster wallet ¥ balance, DeepSeek API balance when DEEPSEEK_API_KEY is set) and exact token usage tracked across connector calls (today, 7d, 30d, all-time, by model, by source, and per swarm run).',
    parameters: {
      type: 'object',
      properties: {
        include_credits: { type: 'boolean', description: 'Include live Kimi subscription credit/plan/wallet lookup (default true). Set false for a fast local token-only answer.' },
        refresh_credits: { type: 'boolean', description: 'Force refresh from Kimi membership API instead of cached snapshot (default false; cache TTL defaults to 60s).' },
        run_id: { type: 'string', description: 'Optional swarm runId to report the token usage attributed to that specific swarm run.' }
      },
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          generatedAt: { type: 'number' },
          runId: { type: 'string' },
          usage: { type: 'object', additionalProperties: true },
          runUsage: { type: 'object', additionalProperties: true },
          credits: { type: 'object', additionalProperties: true }
        },
        required: ['ok'],
        additionalProperties: false
      },
      render(_args, value) {
        return renderUsageMarkdown(value || {});
      }
    },
    timeoutMs: 60000,
    async execute(rawArgs) {
      const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
      const includeCredits = args.include_credits !== false;
      const runId = typeof args.run_id === 'string' && args.run_id ? args.run_id : undefined;
      const settings = deps.store?.get ? deps.store.get() : {};
      const usageSummary = usage ? usage.summary() : null;
      let creditsData;
      if (includeCredits && credits) {
        creditsData = await credits.getCredits(settings, { force: args.refresh_credits === true }).catch((err) => ({ ok: false, warnings: [String(err?.message || err)] }));
      }
      let runUsage;
      if (runId && usageSummary?.runs) runUsage = usageSummary.runs[runId];
      return {
        ok: true,
        generatedAt: Date.now(),
        ...(usageSummary ? { usage: usageSummary } : {}),
        ...(runId ? { runId } : {}),
        ...(runUsage ? { runUsage } : {}),
        ...(creditsData ? { credits: creditsData } : {})
      };
    }
  };
}
