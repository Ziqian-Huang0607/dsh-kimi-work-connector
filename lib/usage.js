import fs from 'node:fs';
import path from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAILY_DAYS = 95;
const MAX_RUN_BUCKETS = 250;
const MAX_RECENT = 200;

function emptyBucket() {
  return {
    turns: 0,
    inputOther: 0,
    inputCacheRead: 0,
    inputCacheCreation: 0,
    inputTotal: 0,
    output: 0,
    totalTokens: 0,
    durationMs: 0,
    estimatedTurns: 0
  };
}

function addToBucket(b, u, durationMs) {
  b.turns += 1;
  b.inputOther += u.inputOther || 0;
  b.inputCacheRead += u.inputCacheRead || 0;
  b.inputCacheCreation += u.inputCacheCreation || 0;
  b.inputTotal += u.inputTotal || 0;
  b.output += u.output || 0;
  b.totalTokens += u.totalTokens || 0;
  b.durationMs += Math.max(0, Math.round(durationMs || 0));
  if (u.estimated) b.estimatedTurns += 1;
}

function localDayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  // Rough heuristic for mixed CJK/ASCII text: ~2.5 chars/token is a middle ground; used only when daemon counters unavailable.
  const cjk = (s.match(/[一-鿿぀-ヿ가-힯]/g) || []).length;
  const rest = s.length - cjk;
  return Math.max(1, Math.round(cjk * 0.9 + rest / 4));
}

/**
 * Normalizes Kimi context-status usage block + baseline into one turn's token usage.
 * Uses exact delta of `usage.total` when baseline exists, else `usage.currentTurn`.
 */
export function computeTurnUsage(beforeCtx, afterCtx, fallback = {}) {
  const total = afterCtx?.usage?.total;
  const current = afterCtx?.usage?.currentTurn;
  const pickNum = (obj, k) => (Number.isFinite(Number(obj?.[k])) ? Math.max(0, Math.round(Number(obj[k]))) : 0);

  let inputOther = 0;
  let inputCacheRead = 0;
  let inputCacheCreation = 0;
  let output = 0;
  let estimated = false;

  if (total && beforeCtx?.usage?.total) {
    inputOther = Math.max(0, pickNum(total, 'inputOther') - pickNum(beforeCtx.usage.total, 'inputOther'));
    inputCacheRead = Math.max(0, pickNum(total, 'inputCacheRead') - pickNum(beforeCtx.usage.total, 'inputCacheRead'));
    inputCacheCreation = Math.max(0, pickNum(total, 'inputCacheCreation') - pickNum(beforeCtx.usage.total, 'inputCacheCreation'));
    output = Math.max(0, pickNum(total, 'output') - pickNum(beforeCtx.usage.total, 'output'));
  } else if (total && !beforeCtx) {
    // Brand-new ephemeral conversation: cumulative total is this turn's usage.
    inputOther = pickNum(total, 'inputOther');
    inputCacheRead = pickNum(total, 'inputCacheRead');
    inputCacheCreation = pickNum(total, 'inputCacheCreation');
    output = pickNum(total, 'output');
  } else if (current) {
    inputOther = pickNum(current, 'inputOther');
    inputCacheRead = pickNum(current, 'inputCacheRead');
    inputCacheCreation = pickNum(current, 'inputCacheCreation');
    output = pickNum(current, 'output');
  } else {
    estimated = true;
    output = estimateTokens(fallback.text || '');
    inputOther = estimateTokens(fallback.prompt || '');
  }

  const inputTotal = inputOther + inputCacheRead + inputCacheCreation;
  const context = afterCtx && Number.isFinite(Number(afterCtx.contextTokens))
    ? {
        contextTokens: Math.round(Number(afterCtx.contextTokens)),
        ...(Number.isFinite(Number(afterCtx.maxContextTokens)) ? { maxContextTokens: Math.round(Number(afterCtx.maxContextTokens)) } : {}),
        ...(Number.isFinite(Number(afterCtx.contextUsage)) ? { contextUsage: Number(afterCtx.contextUsage) } : {}),
        ...(Number.isFinite(Number(afterCtx.remainingContextTokens)) ? { remainingContextTokens: Math.round(Number(afterCtx.remainingContextTokens)) } : {})
      }
    : undefined;

  return {
    inputOther,
    inputCacheRead,
    inputCacheCreation,
    inputTotal,
    output,
    totalTokens: inputTotal + output,
    estimated,
    ...(context ? { context } : {}),
    ...(afterCtx?.model ? { model: afterCtx.model } : {})
  };
}

/**
 * Durable, privacy-safe token usage ledger. Stores token counts, model names, source tags,
 * and timestamps only — never prompt or response text, and never credentials.
 */
export class UsageTracker {
  constructor(options = {}) {
    this.dir = options.dir || null;
    this.file = this.dir ? path.join(this.dir, 'usage-ledger.json') : null;
    this.settingsStore = options.settingsStore || null;
    this.onSaveError = options.onSaveError || (() => {});
    this._timer = null;
    this.state = this._load() || this._fresh();
  }

  _fresh() {
    return {
      version: 1,
      createdAt: Date.now(),
      totals: emptyBucket(),
      daily: {},
      byModel: {},
      bySource: {},
      runs: {},
      recent: []
    };
  }

  _load() {
    if (!this.file) return null;
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const j = JSON.parse(raw);
      if (!j || j.version !== 1 || !j.totals) return null;
      return j;
    } catch {
      return null;
    }
  }

  record(entry = {}) {
    const u = entry.usage;
    if (!u || typeof u !== 'object') return;
    const totalTokens = Number(u.totalTokens) || 0;
    const inputTotal = Number(u.inputTotal) || 0;
    const output = Number(u.output) || 0;
    if (totalTokens <= 0 && inputTotal <= 0 && output <= 0 && !u.estimated) return;

    const at = Number(entry.at) || Date.now();
    const model = String(entry.model || u.model || 'unknown').slice(0, 128);
    const tag = String(entry.tag || 'other').slice(0, 64);
    const day = localDayKey(at);
    const dur = Number(entry.durationMs) || 0;

    const norm = {
      inputOther: Number(u.inputOther) || 0,
      inputCacheRead: Number(u.inputCacheRead) || 0,
      inputCacheCreation: Number(u.inputCacheCreation) || 0,
      inputTotal: inputTotal || (Number(u.inputOther) || 0) + (Number(u.inputCacheRead) || 0) + (Number(u.inputCacheCreation) || 0),
      output,
      totalTokens: totalTokens || inputTotal + output,
      estimated: Boolean(u.estimated)
    };

    addToBucket(this.state.totals, norm, dur);
    const daily = this.state.daily[day] || (this.state.daily[day] = emptyBucket());
    addToBucket(daily, norm, dur);
    const mb = this.state.byModel[model] || (this.state.byModel[model] = emptyBucket());
    addToBucket(mb, norm, dur);
    const sb = this.state.bySource[tag] || (this.state.bySource[tag] = emptyBucket());
    addToBucket(sb, norm, dur);

    if (entry.runId) {
      const rid = String(entry.runId).slice(0, 128);
      const rb = this.state.runs[rid] || (this.state.runs[rid] = emptyBucket());
      addToBucket(rb, norm, dur);
      const runKeys = Object.keys(this.state.runs);
      if (runKeys.length > MAX_RUN_BUCKETS) {
        for (const k of runKeys.slice(0, runKeys.length - MAX_RUN_BUCKETS)) delete this.state.runs[k];
      }
    }

    this.state.recent.push({
      at,
      model,
      tag,
      ...(entry.runId ? { runId: String(entry.runId).slice(0, 128) } : {}),
      status: String(entry.status || 'completed').slice(0, 32),
      durationMs: Math.max(0, Math.round(dur)),
      totalTokens: norm.totalTokens,
      inputTotal: norm.inputTotal,
      output: norm.output,
      inputCacheRead: norm.inputCacheRead,
      estimated: norm.estimated
    });
    if (this.state.recent.length > MAX_RECENT) {
      this.state.recent.splice(0, this.state.recent.length - MAX_RECENT);
    }

    const dayKeys = Object.keys(this.state.daily).sort();
    while (dayKeys.length > MAX_DAILY_DAYS) {
      const oldest = dayKeys.shift();
      delete this.state.daily[oldest];
    }
    this._scheduleSave();
  }

  _scheduleSave() {
    if (!this.file || this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, 500);
    this._timer.unref?.();
  }

  flush() {
    if (!this.file) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state), { encoding: 'utf8', mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this.onSaveError(err);
    }
  }

  _sumDays(days) {
    const out = emptyBucket();
    for (let i = 0; i < days; i += 1) {
      const b = this.state.daily[localDayKey(Date.now() - i * DAY_MS)];
      if (!b) continue;
      for (const k of ['turns', 'inputOther', 'inputCacheRead', 'inputCacheCreation', 'inputTotal', 'output', 'totalTokens', 'durationMs', 'estimatedTurns']) {
        out[k] += b[k] || 0;
      }
    }
    return out;
  }

  getBudgets() {
    const s = this.settingsStore?.get ? this.settingsStore.get() : {};
    return {
      dailyTokenBudget: Math.max(0, Number(s.dailyTokenBudget) || 0),
      swarmTokenBudget: Math.max(0, Number(s.swarmTokenBudget) || 0)
    };
  }

  isDailyBudgetExceeded() {
    const { dailyTokenBudget } = this.getBudgets();
    if (dailyTokenBudget <= 0) return false;
    return this.state.daily[localDayKey()]?.totalTokens >= dailyTokenBudget;
  }

  summary() {
    const today = this.state.daily[localDayKey()] || emptyBucket();
    return {
      allTime: this.state.totals,
      today,
      last7d: this._sumDays(7),
      last30d: this._sumDays(30),
      byModel: this.state.byModel,
      bySource: this.state.bySource,
      runs: this.state.runs,
      recentTurns: this.state.recent.slice(-20).reverse(),
      budgets: {
        ...this.getBudgets(),
        dailyBudgetUsedRatio: this.getBudgets().dailyTokenBudget > 0
          ? Math.min(1, today.totalTokens / this.getBudgets().dailyTokenBudget)
          : null
      },
      updatedAt: Date.now()
    };
  }

  reset() {
    this.state = this._fresh();
    this.flush();
  }

  dispose() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
    this.flush();
  }
}
