// Prebuilt lazy-CJS browser entry for DeepSeek Harness module loader.
// Intentionally plain JS (no build step) so GitHub/tarball installs need no build approval.
window.__ModuleLoader__.load({
  id: "dsh-kimi-work-connector",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const react = require("react");
    const h = react.createElement;
    const { useState, useEffect, useCallback } = react;

    const API_PREFIX = "/plugins/dsh-kimi-work-connector/api";
    const LOCALE_NS = "settings.kimiWork";

    const en = {
      nav: "Kimi Work",
      title: "Kimi Work Connector",
      desc: "Bridge DeepSeek Harness to the local Kimi Work app (Kimi.app). Prompts, native model selection, and multi-agent swarms run through Kimi Work's local control daemon on 127.0.0.1.",
      statusLabel: "Connection",
      connected: "Connected",
      disconnected: "Not connected",
      checking: "Checking...",
      modelsLabel: "Detected models",
      endpointLabel: "Endpoint",
      test: "Test connection",
      testing: "Testing...",
      refresh: "Refresh status",
      save: "Save settings",
      saving: "Saving...",
      saved: "Settings saved.",
      testOk: "Connected to Kimi Work successfully.",
      toolsTitle: "Available to DeepSeek",
      toolsDesc: "Chat tools: kimi_work_ask, kimi_work_status, kimi_work_conversations, kimi_work_cancel, kimi_work_usage, kimi_memory_sync. Multi-agent swarms: kimi_swarm, kimi_swarm_status, kimi_swarm_control. Delegation: subagent_kimi_work. Models: select Kimi Work models in the chat model picker.",
      model: "Default Kimi model",
      modelPlaceholder: "Leave empty for Kimi default model",
      thinking: "Default thinking level",
      thinkingDefault: "Default (use Kimi model default)",
      timeout: "Turn timeout (seconds)",
      continueConv: "Continue conversations per DeepSeek session",
      permissionModeLabel: "Default permission mode for parallel/subagent runs",
      permissionModeInherit: "Inherit Kimi app default (swarms still default to auto)",
      permissionModeAuto: "auto — auto-approve safe tools, avoid stalls",
      permissionModeYolo: "yolo — full auto (trusted tasks only)",
      permissionModeManual: "manual — ask before tools",
      memoryTitle: "Memory sync (Kimi ↔ DeepSeek)",
      memoryDesc: "Sync Kimi Work's user memory vault with DeepSeek's global memory (~/.dsh/AGENTS.md). Each side writes only a managed block/section and never re-imports its own exports, so memories never echo or overwrite your native notes. Originals are backed up before writes.",
      memoryDirection: "Sync direction",
      memoryDirK2D: "Kimi Work → DeepSeek",
      memoryDirD2K: "DeepSeek → Kimi Work",
      memoryDirBoth: "Both directions",
      memoryPreviewBtn: "Preview",
      memorySyncBtn: "Sync now",
      memoryBusy: "Working…",
      memoryKimiStatus: "Kimi memory vault",
      memoryDeepseekStatus: "DeepSeek global memory",
      memoryItemsUnit: "items",
      memoryVaultUnavailable: "Kimi vault not found — open Kimi.app once or set Kimi vault path.",
      memoryAutoLabel: "Auto-sync periodically",
      memoryAutoMinutes: "Interval (min)",
      memoryFactPlaceholder: "Optional: type a fact to remember (one per line)…",
      memorySaveToKimi: "Save to Kimi",
      memorySaveToDsh: "Save to DeepSeek",
      memoryLastSync: "Last sync",
      memoryPreviewTitle: "Latest result / preview",
      llmToolModeLabel: "Model selector tool mode (chat models)",
      llmToolModeAuto: "auto — use DSH native tools / run_code when offered",
      llmToolModeNative: "native — always let Kimi run its own tools",
      swarmConcurrencyLabel: "Default swarm concurrency",
      defaultWorkspace: "Default workspace path",
      defaultWorkspacePlaceholder: "Optional absolute directory path (inherits DeepSeek workspace when empty)",
      advanced: "Advanced connection overrides",
      shareDir: "Kimi daimon share directory",
      agentId: "Kimi Agent ID (default: main)",
      wsUrl: "Manual WebSocket URL override",
      token: "Manual control token",
      tokenPlaceholder: "Leave empty to read token automatically from Kimi lock file",
      tokenSaved: "Token saved — leave empty to keep it",
      clearToken: "Clear saved token",
      clearTokenDone: "Saved token cleared.",
      swarmDashTitle: "Kimi Swarm Runs",
      swarmDashDesc: "Live multi-agent runs orchestrated by kimi_swarm (parallel, DAG, debate, pipeline, native swarm). Click a run to inspect per-agent outputs or cancel it.",
      swarmEmpty: "No swarm runs yet. Ask DeepSeek to use kimi_swarm (e.g. “Run a Kimi swarm with researcher, architect and skeptic on …”).",
      cancel: "Cancel",
      cancelRun: "Cancel swarm",
      synthesis: "Synthesis",
      judge: "Judge synthesis",
      workers: "Workers",
      nativeSubs: "native subagents",
      usageCardTitle: "Credits & Token Usage",
      usageCardDesc: "Live Kimi subscription credit, wallet balance and exact token counts from turns run through this connector. Credit snapshot is cached briefly to avoid extra API calls.",
      refreshCredits: "Refresh credits",
      resetting: "Resetting...",
      resetUsage: "Reset counters",
      remaining: "remaining",
      used: "used",
      creditExpires: "Credit cycle ends",
      planPeriodLabel: "Subscription period",
      rateLimit5h: "5-hour rate-limit window active",
      resetsAt: "resets",
      boosterWallet: "Booster wallet balance",
      monthlyUsedLimit: "monthly used / limit",
      deepseekNotConfigured: "DeepSeek API balance: set DEEPSEEK_API_KEY env to also track pay-as-you-go API balance (OAuth login has no API key).",
      dailyBudget: "Daily token budget",
      unlimited: "Unlimited (0 = off)",
      dailyTokenBudgetLabel: "Daily token budget (0 = unlimited)",
      swarmTokenBudgetLabel: "Default per-swarm token budget (0 = unlimited)",
      today: "Today",
      last7d: "Last 7 days",
      last30d: "Last 30 days",
      allTime: "All time",
      turns: "turns",
      byModelTitle: "Top models by tokens",
      bySourceTitle: "By entry point",
      cachedNote: "cached",
      tokenUnit: "tokens",
      usageTabTitle: "Kimi Usage",
      usageTabDesc: "Plan credits, billing, token usage and Kimi bridge status",
      usageBarLabel: "Kimi usage",
      usagePanelTitle: "Kimi Usage & Billing",
      usageBarsTitle: "Usage bars",
      planCreditBar: "Plan credits left",
      kimiCodeBar: "Kimi Code allowance left",
      dailyTokenBar: "Daily token budget",
      periodVolumeTitle: "Token volume by period",
      billingPlanTitle: "Billing & plan",
      priceLabel: "Plan price (cycle)",
      nextBillingLabel: "Next billing",
      periodStartLabel: "Period start",
      periodEndLabel: "Period end",
      membershipLabel: "Membership tier",
      subStatusLabel: "Subscription status",
      deepseekShort: "DeepSeek API balance: not configured",
      deepseekBalanceLabel: "DeepSeek balance",
      availableLabel: "available",
      accountStatusTitle: "Account & connection",
      kimiSessionLabel: "Kimi account session",
      signedIn: "Signed in",
      notSignedIn: "Not signed in",
      daemonLabel: "Local daemon",
      modelsCountLabel: "Models exposed",
      activeTurnsLabel: "Active turns",
      mappedSessionsLabel: "Linked sessions",
      activeSwarmsLabel: "Active swarms",
      noneLabel: "None",
      protocolLabel: "Protocol",
      openUsagePanelTip: "Open Kimi Usage panel in right sidebar",
      lastUpdated: "Updated"
    };

    const zh = {
      nav: "Kimi Work",
      title: "Kimi Work 连接器",
      desc: "将 DeepSeek Harness 连接到本机 Kimi Work 应用（Kimi.app），支持对话、原生模型选择以及多智能体蜂群（Swarm）编排。",
      statusLabel: "连接状态",
      connected: "已连接",
      disconnected: "未连接",
      checking: "检查中...",
      modelsLabel: "可用模型",
      endpointLabel: "连接端点",
      test: "测试连接",
      testing: "测试中...",
      refresh: "刷新状态",
      save: "保存设置",
      saving: "保存中...",
      saved: "设置已保存。",
      testOk: "已成功连接到 Kimi Work。",
      toolsTitle: "DeepSeek 可用能力",
      toolsDesc: "对话工具：kimi_work_ask、kimi_work_status、kimi_work_conversations、kimi_work_cancel、kimi_work_usage。多智能体蜂群：kimi_swarm、kimi_swarm_status、kimi_swarm_control。委派：subagent_kimi_work。模型：可在对话模型列表直接选择 Kimi Work 模型。",
      model: "默认 Kimi 模型",
      modelPlaceholder: "留空则使用 Kimi 默认模型",
      thinking: "默认思考强度",
      thinkingDefault: "默认（跟随 Kimi 模型设置）",
      timeout: "单轮超时（秒）",
      continueConv: "同一 DeepSeek 会话内连续对话",
      permissionModeLabel: "并行/子智能体默认权限模式",
      permissionModeInherit: "跟随 Kimi 应用默认（蜂群仍默认 auto）",
      permissionModeAuto: "auto — 自动批准安全工具，避免卡住",
      permissionModeYolo: "yolo — 完全自动（仅限可信任务）",
      permissionModeManual: "manual — 每次询问",
      memoryTitle: "记忆同步（Kimi ↔ DeepSeek）",
      memoryDesc: "在 Kimi Work 用户记忆库与 DeepSeek 全局记忆（~/.dsh/AGENTS.md）之间双向同步。双方只写入各自专属的管理块/分区，绝不回导对方导出的内容，因此不会产生回声循环或覆盖你的原生笔记。每次写入前自动备份原文件。",
      memoryDirection: "同步方向",
      memoryDirK2D: "Kimi Work → DeepSeek",
      memoryDirD2K: "DeepSeek → Kimi Work",
      memoryDirBoth: "双向同步",
      memoryPreviewBtn: "预览变更",
      memorySyncBtn: "立即同步",
      memoryBusy: "处理中…",
      memoryKimiStatus: "Kimi 记忆库",
      memoryDeepseekStatus: "DeepSeek 全局记忆",
      memoryItemsUnit: "条",
      memoryVaultUnavailable: "未找到 Kimi 记忆库 — 请先打开一次 Kimi.app 或在设置中填写路径。",
      memoryAutoLabel: "定时自动同步",
      memoryAutoMinutes: "间隔（分钟）",
      memoryFactPlaceholder: "可选：输入要记住的信息（每行一条）…",
      memorySaveToKimi: "写入 Kimi",
      memorySaveToDsh: "写入 DeepSeek",
      memoryLastSync: "上次同步",
      memoryPreviewTitle: "最近结果 / 预览",
      llmToolModeLabel: "模型选择器工具模式（对话模型）",
      llmToolModeAuto: "auto — 优先调用 DSH 原生工具 / run_code",
      llmToolModeNative: "native — 始终由 Kimi 自己执行工具",
      swarmConcurrencyLabel: "默认蜂群并发数",
      defaultWorkspace: "默认工作目录",
      defaultWorkspacePlaceholder: "可选，绝对路径（留空则使用 DeepSeek 当前工作目录）",
      advanced: "高级连接覆盖",
      shareDir: "Kimi daimon 数据目录",
      agentId: "Kimi Agent ID（默认：main）",
      wsUrl: "手动 WebSocket 地址覆盖",
      token: "手动控制令牌",
      tokenPlaceholder: "留空则自动从 Kimi 锁文件读取令牌",
      tokenSaved: "令牌已保存 — 留空保持不变",
      clearToken: "清除已存令牌",
      clearTokenDone: "已清除保存的令牌。",
      swarmDashTitle: "Kimi 蜂群运行记录",
      swarmDashDesc: "由 kimi_swarm 编排的实时多智能体任务（并行、DAG、辩论、流水线、原生蜂群）。点击运行查看各智能体输出或取消。",
      swarmEmpty: "暂无蜂群运行记录。让 DeepSeek 调用 kimi_swarm 即可开始。",
      cancel: "取消",
      cancelRun: "取消蜂群",
      synthesis: "综合结论",
      judge: "裁判综合结论",
      workers: "子智能体",
      nativeSubs: "原生 subagents",
      usageCardTitle: "额度与 Token 用量",
      usageCardDesc: "实时展示 Kimi 订阅额度、钱包余额，以及通过本连接器运行产生的精确 Token 计数。额度快照有短暂缓存以减少接口调用。",
      refreshCredits: "刷新额度",
      resetting: "重置中...",
      resetUsage: "清零统计",
      remaining: "剩余",
      used: "已用",
      creditExpires: "额度周期结束",
      planPeriodLabel: "订阅周期",
      rateLimit5h: "5 小时限速窗口生效中",
      resetsAt: "重置时间",
      boosterWallet: "加油包钱包余额",
      monthlyUsedLimit: "本月已用 / 上限",
      deepseekNotConfigured: "DeepSeek API 余额：设置 DEEPSEEK_API_KEY 环境变量后可同时追踪按量付费 API 余额（OAuth 登录无 API Key）。",
      dailyBudget: "每日 Token 预算",
      unlimited: "不限（0 = 关闭）",
      dailyTokenBudgetLabel: "每日 Token 预算（0 = 不限）",
      swarmTokenBudgetLabel: "单次蜂群默认 Token 预算（0 = 不限）",
      today: "今日",
      last7d: "近 7 天",
      last30d: "近 30 天",
      allTime: "累计",
      turns: "轮",
      byModelTitle: "按模型统计（Top）",
      bySourceTitle: "按入口统计",
      cachedNote: "缓存",
      tokenUnit: "tokens",
      usageTabTitle: "Kimi 用量",
      usageTabDesc: "套餐额度、账单、Token 用量与 Kimi 连接状态",
      usageBarLabel: "Kimi 用量",
      usagePanelTitle: "Kimi 用量与账单",
      usageBarsTitle: "用量进度条",
      planCreditBar: "套餐剩余额度",
      kimiCodeBar: "Kimi Code 剩余额度",
      dailyTokenBar: "每日 Token 预算",
      periodVolumeTitle: "各周期 Token 用量",
      billingPlanTitle: "账单与套餐",
      priceLabel: "套餐价格（周期）",
      nextBillingLabel: "下次扣费",
      periodStartLabel: "周期开始",
      periodEndLabel: "周期结束",
      membershipLabel: "会员等级",
      subStatusLabel: "订阅状态",
      deepseekShort: "DeepSeek API 余额：未配置",
      deepseekBalanceLabel: "DeepSeek 余额",
      availableLabel: "可用",
      accountStatusTitle: "账户与连接状态",
      kimiSessionLabel: "Kimi 账户会话",
      signedIn: "已登录",
      notSignedIn: "未登录",
      daemonLabel: "本地守护进程",
      modelsCountLabel: "可用模型数",
      activeTurnsLabel: "进行中轮次",
      mappedSessionsLabel: "已关联会话",
      activeSwarmsLabel: "运行中的蜂群",
      noneLabel: "无",
      protocolLabel: "协议版本",
      openUsagePanelTip: "在右侧边栏打开 Kimi 用量面板",
      lastUpdated: "更新时间"
    };

    function resolveRequestUrl(logical, base) {
      const b = base !== undefined ? base : (typeof document !== "undefined" ? document.baseURI : undefined);
      if (b === undefined) return logical;
      try {
        const url = new URL(logical.replace(/^\/+/u, ""), b);
        return `${url.pathname}${url.search}`;
      } catch {
        return logical;
      }
    }

    function apiUrl(pathSuffix) {
      return resolveRequestUrl(`${API_PREFIX}${pathSuffix}`);
    }

    async function requestJson(pathSuffix, options = {}) {
      const response = await fetch(apiUrl(pathSuffix), {
        method: options.method || "GET",
        credentials: "same-origin",
        headers: { accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}) },
        body: options.body ? JSON.stringify(options.body) : undefined
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const err = new Error(data.error || `HTTP ${response.status}`);
        err.status = response.status;
        throw err;
      }
      return data;
    }

    const styles = {
      wrap: { padding: "20px 24px", maxWidth: 760, display: "flex", flexDirection: "column", gap: 18, fontSize: 13, lineHeight: 1.5 },
      h1: { margin: 0, fontSize: 20, fontWeight: 600 },
      sub: { margin: 0, opacity: 0.75, fontSize: 13 },
      card: { border: "1px solid rgba(128,128,128,0.25)", borderRadius: 10, padding: 16, display: "flex", flexDirection: "column", gap: 12 },
      row: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
      label: { display: "block", fontWeight: 500, marginBottom: 6 },
      field: { display: "flex", flexDirection: "column", gap: 4 },
      input: { width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 7, border: "1px solid rgba(128,128,128,0.35)", background: "transparent", color: "inherit", fontSize: 13, outline: "none" },
      btn: { padding: "7px 14px", borderRadius: 7, border: "1px solid rgba(128,128,128,0.35)", background: "rgba(128,128,128,0.12)", color: "inherit", cursor: "pointer", fontSize: 13 },
      btnPrimary: { padding: "8px 16px", borderRadius: 7, border: "none", background: "#4f7cff", color: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 500 },
      code: { fontFamily: "monospace", fontSize: 12, opacity: 0.85, wordBreak: "break-all" },
      monoSmall: { fontSize: 12, opacity: 0.8, fontFamily: "monospace", wordBreak: "break-all" },
      hint: { fontSize: 12, opacity: 0.7 },
      badgeWrap: { display: "inline-flex", alignItems: "center", gap: 7, padding: "3px 10px", borderRadius: 999, border: "1px solid rgba(128,128,128,0.3)", fontWeight: 500 }
    };

    function dot(color) {
      return h("span", { style: { width: 8, height: 8, borderRadius: "50%", background: color, display: "inline-block" } });
    }

    function statusColor(status) {
      switch (status) {
        case "completed":
          return "#22c55e";
        case "running":
          return "#4f7cff";
        case "partial":
        case "queued":
        case "timeout":
          return "#eab308";
        case "failed":
        case "error":
          return "#ef4444";
        default:
          return "#9ca3af";
      }
    }

    function statusBadge(status) {
      const color = statusColor(status);
      return h(
        "span",
        {
          style: {
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "1px 8px",
            borderRadius: 999,
            fontSize: 11,
            fontWeight: 600,
            color,
            border: `1px solid ${color}55`,
            background: `${color}14`,
            whiteSpace: "nowrap"
          }
        },
        dot(color),
        String(status || "unknown")
      );
    }

    function fmtDuration(ms) {
      const sec = Math.max(0, Math.round((Number(ms) || 0) / 100) / 10);
      return sec >= 60 ? `${Math.floor(sec / 60)}m ${Math.round((sec % 60) * 10) / 10}s` : `${sec}s`;
    }

    function fmtTokens(n) {
      const v = Number(n) || 0;
      if (v >= 1000000) return `${(v / 1000000).toFixed(2)}M`;
      if (v >= 10000) return `${(v / 1000).toFixed(1)}k`;
      return Math.round(v).toLocaleString("en-US");
    }

    function fmtLocalTime(iso) {
      if (!iso) return "";
      try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
        return d.toLocaleString();
      } catch {
        return String(iso).slice(0, 16);
      }
    }

    function UsageCreditsCard(props) {
      const t = props.t;
      const [data, setData] = useState(null);
      const [loading, setLoading] = useState(false);
      const [resetting, setResetting] = useState(false);
      const [errText, setErrText] = useState("");

      const load = useCallback(async (force) => {
        if (force) setLoading(true);
        try {
          const d = await requestJson(force ? "/usage?refresh=1" : "/usage");
          setData(d);
          setErrText("");
        } catch (err) {
          setErrText(String(err && err.message ? err.message : err));
        } finally {
          if (force) setLoading(false);
        }
      }, []);

      useEffect(() => {
        load(false);
        const id = setInterval(() => load(false), 20000);
        return () => clearInterval(id);
      }, [load]);

      const onReset = async () => {
        setResetting(true);
        try {
          await requestJson("/usage/reset", { method: "POST", body: {} });
          await load(false);
        } catch (err) {
          setErrText(String(err && err.message ? err.message : err));
        } finally {
          setResetting(false);
        }
      };

      const u = data && data.usage;
      const c = data && data.credits;
      const credit = c && c.credit;
      const remRatio = credit ? Number(credit.remainingRatio) || 0 : 0;
      const creditColor = remRatio > 0.4 ? "#22c55e" : remRatio >= 0.15 ? "#eab308" : "#ef4444";
      const models = u && u.byModel ? Object.entries(u.byModel).sort((a, b) => (b[1].totalTokens || 0) - (a[1].totalTokens || 0)).slice(0, 6) : [];
      const sources = u && u.bySource ? Object.entries(u.bySource).sort((a, b) => (b[1].totalTokens || 0) - (a[1].totalTokens || 0)) : [];

      return h(
        "div",
        { style: styles.card },
        h(
          "div",
          { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" } },
          h("div", { style: { fontWeight: 600 } }, t("usageCardTitle")),
          h(
            "div",
            { style: { display: "flex", gap: 6 } },
            h("button", { type: "button", style: { ...styles.btn, fontSize: 12, padding: "3px 10px" }, disabled: loading, onClick: () => load(true) }, loading ? t("checking") : t("refreshCredits")),
            h("button", { type: "button", style: { ...styles.btn, fontSize: 12, padding: "3px 10px" }, disabled: resetting, onClick: onReset }, resetting ? t("resetting") : t("resetUsage"))
          )
        ),
        h("div", { style: styles.hint }, t("usageCardDesc")),
        errText ? h("div", { style: { color: "#ef4444", fontSize: 12 } }, errText) : null,
        c
          ? h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 6, border: "1px solid rgba(128,128,128,0.2)", borderRadius: 8, padding: 10 } },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12 } },
                c.plan && c.plan.title ? h("span", { style: { fontWeight: 700, fontSize: 13 } }, c.plan.title) : null,
                c.plan && (c.plan.subscribed || c.plan.active)
                  ? h("span", { style: { fontSize: 11, color: "#22c55e", border: "1px solid #22c55e55", borderRadius: 999, padding: "0 7px" } }, t("connected"))
                  : null,
                c.plan && c.plan.currentEndTime ? h("span", { style: { opacity: 0.65 } }, `${t("planPeriodLabel")}: ${String(c.plan.currentEndTime).slice(0, 10)}`) : null,
                c.fromCache ? h("span", { style: { opacity: 0.45, fontSize: 11 } }, `(${t("cachedNote")})`) : null
              ),
              credit
                ? h(
                    "div",
                    { style: { display: "flex", flexDirection: "column", gap: 4 } },
                    h(
                      "div",
                      { style: { display: "flex", alignItems: "baseline", gap: 8 } },
                      h("span", { style: { fontSize: 22, fontWeight: 700, color: creditColor } }, `${credit.remainingPercent}%`),
                      h("span", { style: { fontSize: 12, opacity: 0.75 } }, `${t("remaining")} · ${credit.usedPercent}% ${t("used")}`)
                    ),
                    h(
                      "div",
                      { style: { height: 6, borderRadius: 6, background: "rgba(128,128,128,0.18)", overflow: "hidden" } },
                      h("div", { style: { width: `${Math.max(0, Math.min(100, remRatio * 100))}%`, height: "100%", background: creditColor, transition: "width 300ms ease" } })
                    ),
                    credit.expireTime ? h("div", { style: { fontSize: 11, opacity: 0.6 } }, `${t("creditExpires")}: ${fmtLocalTime(credit.expireTime)}`) : null
                  )
                : null,
              c.rateLimit5h && c.rateLimit5h.enabled
                ? h("div", { style: { fontSize: 11, opacity: 0.75 } }, `${t("rateLimit5h")}${c.rateLimit5h.resetTime ? ` · ${t("resetsAt")} ${fmtLocalTime(c.rateLimit5h.resetTime)}` : ""}`)
                : null,
              c.walletSummary
                ? h("div", { style: { fontSize: 12 } }, `${t("boosterWallet")}: ¥${c.walletSummary.moneyLeftYuan} ${c.walletSummary.currency} (¥${c.walletSummary.monthlyUsedYuan} / ¥${c.walletSummary.monthlyChargeLimitYuan} ${t("monthlyUsedLimit")})`)
                : null,
              c.deepseek && c.deepseek.configured && c.deepseek.ok && Array.isArray(c.deepseek.balances)
                ? c.deepseek.balances.map((b, i) => h("div", { key: i, style: { fontSize: 12 } }, `DeepSeek API: ${b.totalBalance} ${b.currency}`))
                : h("div", { style: { fontSize: 11, opacity: 0.55 } }, t("deepseekNotConfigured")),
              c.stale || (Array.isArray(c.warnings) && c.warnings.length > 0)
                ? h("div", { style: { fontSize: 11, color: "#eab308", wordBreak: "break-word" } }, (c.warnings || []).join("; ").slice(0, 240))
                : null
            )
          : null,
        u
          ? h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 8 } },
              h(
                "div",
                { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8 } },
                [["today", u.today], ["last7d", u.last7d], ["last30d", u.last30d], ["allTime", u.allTime]].map(([key, b]) =>
                  h(
                    "div",
                    { key, style: { border: "1px solid rgba(128,128,128,0.2)", borderRadius: 8, padding: 8 } },
                    h("div", { style: { fontSize: 11, opacity: 0.7 } }, t(key)),
                    h("div", { style: { fontSize: 17, fontWeight: 700, marginTop: 2 } }, fmtTokens(b && b.totalTokens)),
                    h("div", { style: { fontSize: 10.5, opacity: 0.6, marginTop: 2 } }, `in ${fmtTokens(b && b.inputTotal)} · out ${fmtTokens(b && b.output)}`),
                    h("div", { style: { fontSize: 10.5, opacity: 0.5 } }, `${(b && b.turns) || 0} ${t("turns")}`)
                  )
                )
              ),
              u.budgets && u.budgets.dailyTokenBudget > 0
                ? h(
                    "div",
                    { style: { fontSize: 11.5, opacity: 0.85 } },
                    `${t("dailyBudget")}: ${fmtTokens(u.today ? u.today.totalTokens : 0)} / ${fmtTokens(u.budgets.dailyTokenBudget)} (${Math.round((u.budgets.dailyBudgetUsedRatio || 0) * 100)}%)`
                  )
                : null,
              models.length > 0
                ? h(
                    "div",
                    { style: { fontSize: 11.5 } },
                    h("div", { style: { fontWeight: 600, marginBottom: 3, opacity: 0.8 } }, t("byModelTitle")),
                    models.map(([m, b]) => h("div", { key: m, style: { opacity: 0.8, fontFamily: "monospace", fontSize: 11 } }, `${m}: ${fmtTokens(b.totalTokens)} (${b.turns} ${t("turns")})`))
                  )
                : null,
              sources.length > 0
                ? h(
                    "div",
                    { style: { fontSize: 11, opacity: 0.7 } },
                    `${t("bySourceTitle")}: ` + sources.map(([k, b]) => `${k} ${fmtTokens(b.totalTokens)}`).join(" · ")
                  )
                : null
            )
          : null
      );
    }

    function renderInlineMd(text, keyPrefix) {
      const out = [];
      const re = /(\*\*[\s\S]+?\*\*|`[^`\n]+`)/g;
      let last = 0;
      let m;
      let i = 0;
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) out.push(text.slice(last, m.index));
        const tok = m[0];
        if (tok.startsWith("**")) {
          out.push(h("strong", { key: `${keyPrefix}-b${i++}`, style: { fontWeight: 700 } }, renderInlineMd(tok.slice(2, -2), `${keyPrefix}-bi${i}`)));
        } else {
          out.push(h("code", { key: `${keyPrefix}-c${i++}`, style: { fontFamily: "monospace", fontSize: "0.92em", background: "rgba(128,128,128,0.16)", borderRadius: 3, padding: "0 3px" } }, tok.slice(1, -1)));
        }
        last = m.index + tok.length;
      }
      if (last < text.length) out.push(text.slice(last));
      return out;
    }

    function renderMarkdownText(text, keyPrefix) {
      const lines = String(text || "").split("\n");
      const blocks = [];
      let listBuf = [];
      const flushList = () => {
        if (!listBuf.length) return;
        const idx = blocks.length;
        const items = listBuf;
        listBuf = [];
        blocks.push(
          h("ul", { key: `${keyPrefix}-ul${idx}`, style: { margin: "4px 0", paddingLeft: 18 } },
            items.map((li, j) => h("li", { key: j, style: { marginBottom: 2 } }, renderInlineMd(li, `${keyPrefix}-li${idx}-${j}`)))
          )
        );
      };
      lines.forEach((raw, idx) => {
        const line = raw.replace(/\s+$/, "");
        const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
        if (bullet) {
          listBuf.push(bullet[1]);
          return;
        }
        flushList();
        if (/^\s*---+\s*$/.test(line)) {
          blocks.push(h("hr", { key: `${keyPrefix}-hr${idx}`, style: { border: 0, borderTop: "1px solid rgba(128,128,128,0.25)", margin: "8px 0" } }));
          return;
        }
        const head = /^(#{1,4})\s+(.*)$/.exec(line);
        if (head) {
          const level = head[1].length;
          blocks.push(
            h("div", { key: `${keyPrefix}-h${idx}`, style: { fontWeight: 700, fontSize: level <= 2 ? 13.5 : 12.5, marginTop: idx === 0 ? 0 : 8, marginBottom: 3, lineHeight: 1.4 } },
              renderInlineMd(head[2], `${keyPrefix}-h${idx}`))
          );
          return;
        }
        if (!line.trim()) {
          blocks.push(h("div", { key: `${keyPrefix}-sp${idx}`, style: { height: 5 } }));
          return;
        }
        blocks.push(h("div", { key: `${keyPrefix}-p${idx}`, style: { marginBottom: 3 } }, renderInlineMd(line, `${keyPrefix}-p${idx}`)));
      });
      flushList();
      return h("div", { style: { whiteSpace: "normal", wordBreak: "break-word" } }, blocks);
    }

    function SwarmRunDetail(props) {
      const run = props.run;
      const t = typeof props.t === "function" ? props.t : (k) => en[k] || k;
      const maxBodyH = props.compact ? 140 : 320;
      const maxRoundH = props.compact ? 120 : 180;
      if (!run) return null;
      const agents = Array.isArray(run.agents) ? run.agents : [];
      const counts = run.counts || {};
      const total = counts.total || agents.length || 1;
      const done = (counts.completed || 0) + (counts.failed || 0) + (counts.cancelled || 0) + (counts.skipped || 0);
      const pct = Math.max(0, Math.min(100, Math.round((done / total) * 100)));

      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 10 } },
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
          statusBadge(run.status),
          h("span", { style: { fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: 0.4, opacity: 0.85 } }, String(run.mode || "")),
          h("code", { style: { fontSize: 11, opacity: 0.7 } }, String(run.runId || "")),
          h("span", { style: { fontSize: 11, opacity: 0.7 } }, fmtDuration(run.durationMs)),
          run.usage && run.usage.totalTokens
            ? h("span", { style: { fontSize: 11, opacity: 0.85 } }, `· ${fmtTokens(run.usage.totalTokens)} ${t("tokenUnit")}`)
            : null,
          run.tokenBudget > 0
            ? h("span", { style: { fontSize: 11, opacity: 0.6 } }, `/ ${fmtTokens(run.tokenBudget)}`)
            : null,
          run.budgetExceeded
            ? h("span", { style: { fontSize: 11, color: "#f59e0b", fontWeight: 600 } }, "budget exceeded")
            : null,
          run.nativeSubagentCount
            ? h("span", { style: { fontSize: 11, opacity: 0.85 } }, `· ${run.nativeSubagentCount} ${t("nativeSubs")}`)
            : null,
          run.status === "running" && props.onCancel
            ? h(
                "button",
                {
                  type: "button",
                  style: { ...styles.btn, marginLeft: "auto", padding: "3px 10px", fontSize: 12 },
                  onClick: (e) => {
                    e.stopPropagation();
                    props.onCancel(run.runId);
                  }
                },
                t("cancelRun")
              )
            : null
        ),
        h(
          "div",
          { style: { height: 4, borderRadius: 4, background: "rgba(128,128,128,0.18)", overflow: "hidden" } },
          h("div", { style: { width: `${pct}%`, height: "100%", background: run.status === "failed" ? "#ef4444" : "#4f7cff", transition: "width 300ms ease" } })
        ),
        run.synthesis && run.synthesis.status === "running"
          ? h("div", { style: { fontSize: 12, color: "#6f93ff", fontWeight: 600 } }, run.mode === "debate" ? `${t("judge")} · running…` : `${t("synthesis")} · running…`)
          : null,
        run.synthesis && run.synthesis.text
          ? h(
              "div",
              { style: { border: "1px solid rgba(79,124,255,0.3)", background: "rgba(79,124,255,0.06)", borderRadius: 8, padding: 10 } },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontWeight: 600, fontSize: 12, marginBottom: 6, color: "#6f93ff" } },
                h("span", null, run.mode === "debate" ? t("judge") : t("synthesis")),
                run.synthesis.model ? h("span", { style: { fontSize: 11, fontWeight: 400, opacity: 0.75 } }, String(run.synthesis.model)) : null,
                run.synthesis.durationMs !== undefined ? h("span", { style: { fontSize: 11, fontWeight: 400, opacity: 0.75 } }, fmtDuration(run.synthesis.durationMs)) : null,
                run.synthesis.usage && run.synthesis.usage.totalTokens
                  ? h("span", { style: { fontSize: 11, fontWeight: 400, opacity: 0.75 } }, `· ${fmtTokens(run.synthesis.usage.totalTokens)} ${t("tokenUnit")}`)
                  : null
              ),
              h("div", { style: { wordBreak: "break-word", maxHeight: maxBodyH, overflow: "auto", fontSize: 12.5, lineHeight: 1.5 } }, renderMarkdownText(run.synthesis.text, "judge"))
            )
          : run.synthesis && run.synthesis.status !== "completed" && run.synthesis.error
            ? h("div", { style: { color: "#ef4444", fontSize: 12, whiteSpace: "pre-wrap" } }, `${t("synthesis")}: ${run.synthesis.error}`)
            : null,
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 6 } },
          agents.map((a) =>
            h(
              "details",
              {
                key: a.id,
                open: a.status === "running" && !a.text ? true : undefined,
                style: { border: "1px solid rgba(128,128,128,0.2)", borderRadius: 7, padding: "6px 10px", background: "rgba(128,128,128,0.03)" }
              },
              h(
                "summary",
                { style: { cursor: "pointer", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12 } },
                h("span", { style: { fontWeight: 600 } }, String(a.id)),
                a.role ? h("span", { style: { opacity: 0.65, fontSize: 11 } }, `(${a.role})`) : null,
                statusBadge(a.status),
                a.model ? h("span", { style: { fontSize: 11, opacity: 0.65 } }, String(a.model)) : null,
                h("span", { style: { fontSize: 11, opacity: 0.6 } }, fmtDuration(a.status === "running" && a.startedAt ? Math.max(0, Date.now() - a.startedAt) : a.durationMs)),
                a.usage && a.usage.totalTokens
                  ? h("span", { style: { fontSize: 11, opacity: 0.7 } }, `· ${fmtTokens(a.usage.totalTokens)} tok`)
                  : null,
                a.subagents && a.subagents.length
                  ? h("span", { style: { fontSize: 11, color: "#6f93ff" } }, `· ${a.subagents.length} ${t("nativeSubs")}`)
                  : null
              ),
              h(
                "div",
                { style: { marginTop: 8, display: "flex", flexDirection: "column", gap: 8 } },
                a.phaseLabel && a.status === "running" ? h("div", { style: { fontSize: 11, opacity: 0.7 } }, String(a.phaseLabel)) : null,
                a.error ? h("div", { style: { color: "#ef4444", fontSize: 12, whiteSpace: "pre-wrap" } }, String(a.error)) : null,
                Array.isArray(a.rounds) && a.rounds.length > 1
                  ? a.rounds.map((rd) =>
                      h(
                        "div",
                        { key: `round-${rd.round}`, style: { borderLeft: "2px solid rgba(79,124,255,0.35)", paddingLeft: 8 } },
                        h(
                          "div",
                          { style: { fontSize: 11, fontWeight: 600, opacity: 0.8, marginBottom: 4 } },
                          `Round ${rd.round} · ${String(rd.status || "")} · ${fmtDuration(rd.durationMs)}${rd.usage && rd.usage.totalTokens ? ` · ${fmtTokens(rd.usage.totalTokens)} tok` : ""}`
                        ),
                        rd.text ? h("div", { style: { wordBreak: "break-word", maxHeight: maxRoundH, overflow: "auto", fontSize: 12, lineHeight: 1.5 } }, renderMarkdownText(rd.text, `round-${rd.round}`)) : null
                      )
                    )
                  : a.text
                    ? h("div", { style: { wordBreak: "break-word", maxHeight: maxBodyH, overflow: "auto", fontSize: 12, lineHeight: 1.5 } }, renderMarkdownText(a.text, `agent-${a.id}`))
                    : a.status === "running"
                      ? h("div", { style: { fontSize: 12, opacity: 0.6 } }, "…")
                      : null,
                Array.isArray(a.subagents) && a.subagents.length > 0
                  ? h(
                      "div",
                      { style: { borderTop: "1px dashed rgba(128,128,128,0.25)", paddingTop: 6, display: "flex", flexDirection: "column", gap: 3 } },
                      a.subagents.slice(0, 30).map((s, i) =>
                        h(
                          "div",
                          { key: String(s.id || i), style: { fontSize: 11, opacity: 0.85 } },
                          `${s.phase || "?"} · ${s.description || s.id}${s.summary ? ` — ${String(s.summary).slice(0, 160)}` : ""}`
                        )
                      )
                    )
                  : null
              )
            )
          )
        )
      );
    }

    function extractRunIdFromBlock(block, props) {
      if (!block && !props) return "";
      const chunks = [];
      const pushText = (v) => { if (typeof v === "string" && v) chunks.push(v); };
      if (block && typeof block === "object") {
        if (Array.isArray(block.content)) {
          for (const c of block.content) pushText(c && typeof c.text === "string" ? c.text : "");
        }
        pushText(block.text);
        pushText(block.outputText);
      }
      // Also scan structured result / nested PTC sub-call fields (JSON-serialized once, bounded)
      try {
        const extra = JSON.stringify([
          block && block.content,
          block && block.result,
          block && block.output,
          block && block.error,
          block && block.subCalls,
          block && block.call && block.call.result,
          props && props.result,
          props && props.subCall
        ]);
        if (extra) chunks.push(extra.slice(0, 500000));
      } catch {
        // ignore circular structures
      }
      const m = chunks.join("\n").match(/swarm-[a-z0-9]+-[a-z0-9]+/i);
      return m ? m[0] : "";
    }

    function matchSwarmSummary(runs, goalText, taskCount) {
      const list = Array.isArray(runs) ? runs : [];
      const goal = String(goalText || "").trim();
      if (goal.length >= 12) {
        const prefix = goal.slice(0, 200);
        const byGoal = list.find((r) => r && r.goal && (r.goal === goal || goal.startsWith(r.goal) || r.goal === prefix || String(r.goal).startsWith(goal.slice(0, Math.min(80, goal.length)))));
        if (byGoal) return byGoal;
      }
      return list.find((r) => r && Array.isArray(r.agents) && r.agents.length === taskCount) || null;
    }

    function SwarmToolCard(props) {
      const block = props.block;
      const phase = props.phase || "started";
      const settled = Boolean(block && typeof block === "object" && "kind" in block);
      const isError = Boolean(settled && block.isError);
      let args = {};
      try {
        const raw = (settled && block.call ? block.call.argsRaw : block?.argsRaw) || props.argsRaw || "";
        if (raw) args = typeof raw === "string" ? JSON.parse(raw) : raw;
      } catch {
        args = {};
      }
      const runIdFromBlock = extractRunIdFromBlock(block, props);
      const [recoveredRunId, setRecoveredRunId] = useState("");
      const runId = runIdFromBlock || props.runId || recoveredRunId || "";
      const [run, setRun] = useState(null);
      const [errMsg, setErrMsg] = useState("");

      const modeLabel = args.mode || run?.mode || "parallel";
      const taskCount = Array.isArray(args.tasks) ? args.tasks.length : args.workers || (args.roles ? args.roles.length : 1);
      const goalText = String(args.goal || args.prompt || "");

      useEffect(() => {
        let cancelled = false;
        let timer = null;
        let attempts = 0;
        const load = async () => {
          attempts += 1;
          try {
            if (runId) {
              const data = await requestJson(`/swarms?id=${encodeURIComponent(runId)}`);
              if (cancelled) return;
              setRun(data.run || null);
              setErrMsg("");
              if (data.run && data.run.status === "running" && !cancelled) {
                timer = setTimeout(load, 2000);
              }
            } else if (phase !== "preparing" || settled) {
              // Try recent runs by exact goal/prompt match first (works for settled error blocks without runId),
              // then active runs with full agent snapshots.
              const allData = await requestJson("/swarms").catch(() => ({ runs: [] }));
              if (cancelled) return;
              const summaryMatch = matchSwarmSummary(allData.runs, goalText, -1);
              if (summaryMatch && summaryMatch.runId) {
                setRecoveredRunId(summaryMatch.runId);
                return;
              }
              const data = await requestJson("/swarms?active=1");
              if (cancelled) return;
              const list = Array.isArray(data.runs) ? data.runs : [];
              const match = matchSwarmSummary(list, goalText, taskCount) || list[0] || null;
              if (match && match.runId) {
                if (Array.isArray(match.agents)) setRun(match);
                setRecoveredRunId(match.runId);
                return;
              }
              if (!cancelled && (phase !== "preparing" || attempts < 12)) {
                timer = setTimeout(load, !settled ? 2000 : 5000);
              }
            }
          } catch (err) {
            if (!cancelled) {
              setErrMsg(String(err?.message || err));
              if (attempts < 12) timer = setTimeout(load, 4000);
            }
          }
        };
        load();
        return () => {
          cancelled = true;
          if (timer) clearTimeout(timer);
        };
      }, [runId, settled, phase, taskCount, goalText]);

      const onCancel = useCallback(async (id) => {
        try {
          await requestJson("/swarms/control", { method: "POST", body: { runId: id, action: "cancel" } });
        } catch {
          // ignore cancel network errors
        }
      }, []);

      const cardBox = {
        border: "1px solid rgba(79,124,255,0.32)",
        borderRadius: 10,
        padding: 12,
        margin: "4px 0",
        background: "rgba(79,124,255,0.04)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        fontSize: 12.5,
        maxWidth: "100%"
      };

      if (run) {
        return h(
          "div",
          { "data-tool": "kimi_swarm", "data-state": run.status || "running", style: cardBox },
          h("div", { style: { fontWeight: 600, fontSize: 12, color: "#6f93ff" } }, `Kimi Swarm · ${run.mode || modeLabel}`),
          h(SwarmRunDetail, { run, compact: true, onCancel })
        );
      }

      const headerText = phase === "preparing" || !settled
        ? `Kimi Swarm running… · mode: ${modeLabel} · ${taskCount} task(s)`
        : `Kimi Swarm ${isError ? "failed" : "completed"} · mode: ${modeLabel}`;
      const contentText = settled && Array.isArray(block.content)
        ? block.content.map((c) => (c && c.text ? c.text : "")).join("\n").slice(0, 6000)
        : "";
      return h(
        "div",
        { "data-tool": "kimi_swarm", "data-state": phase, style: cardBox },
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 8 } },
          dot(settled ? (isError ? "#ef4444" : "#22c55e") : "#4f7cff"),
          h("span", { style: { fontWeight: 600 } }, headerText)
        ),
        errMsg ? h("div", { style: { fontSize: 11, opacity: 0.6 } }, errMsg) : null,
        contentText
          ? h("pre", { style: { margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 240, overflow: "auto", fontSize: 12, fontFamily: "inherit" } }, contentText)
          : null
      );
    }

    function SwarmDashboard(props) {
      const t = props.t;
      const [summaries, setSummaries] = useState([]);
      const [selectedId, setSelectedId] = useState("");
      const [detail, setDetail] = useState(null);

      const refreshList = useCallback(async () => {
        try {
          const data = await requestJson("/swarms");
          const list = Array.isArray(data.runs) ? data.runs : [];
          setSummaries(list);
          setSelectedId((prev) => prev || (list[0] ? list[0].runId : ""));
        } catch {
          // Ignore transient fetch failures.
        }
      }, []);

      useEffect(() => {
        refreshList();
        const id = setInterval(refreshList, 4000);
        return () => clearInterval(id);
      }, [refreshList]);

      useEffect(() => {
        if (!selectedId) {
          setDetail(null);
          return undefined;
        }
        let cancelled = false;
        let timer = null;
        const load = async () => {
          try {
            const data = await requestJson(`/swarms?id=${encodeURIComponent(selectedId)}`);
            if (cancelled) return;
            setDetail(data.run || null);
            if (data.run && data.run.status === "running") timer = setTimeout(load, 2000);
          } catch {
            // ignore
          }
        };
        load();
        return () => {
          cancelled = true;
          if (timer) clearTimeout(timer);
        };
      }, [selectedId]);

      const onCancel = useCallback(async (runId) => {
        try {
          await requestJson("/swarms/control", { method: "POST", body: { runId, action: "cancel" } });
        } catch {
          // ignore
        }
      }, []);

      return h(
        "div",
        { style: styles.card },
        h("div", { style: { fontWeight: 600 } }, t("swarmDashTitle")),
        h("div", { style: styles.hint }, t("swarmDashDesc")),
        summaries.length === 0
          ? h("div", { style: styles.hint }, t("swarmEmpty"))
          : h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 6 } },
              summaries.slice(0, 12).map((s) =>
                h(
                  "div",
                  {
                    key: s.runId,
                    onClick: () => setSelectedId(s.runId),
                    style: {
                      cursor: "pointer",
                      padding: "6px 10px",
                      borderRadius: 7,
                      border: s.runId === selectedId ? "1px solid rgba(79,124,255,0.55)" : "1px solid rgba(128,128,128,0.2)",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      fontSize: 12
                    }
                  },
                  statusBadge(s.status),
                  h("span", { style: { fontWeight: 600 } }, s.mode),
                  h("span", { style: { flex: 1, minWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", opacity: 0.8 } }, s.goal || s.runId),
                  s.usage && s.usage.totalTokens
                    ? h("span", { style: { opacity: 0.7, fontSize: 11 } }, `${fmtTokens(s.usage.totalTokens)} tok`)
                    : null,
                  h("span", { style: { opacity: 0.6 } }, fmtDuration(s.durationMs))
                )
              )
            ),
        detail ? h(SwarmRunDetail, { run: detail, t, onCancel }) : null
      );
    }

    function MemorySyncCard(props) {
      const t = typeof props.t === "function" ? props.t : (k) => en[k] || k;
      const compact = Boolean(props.compact);
      const [st, setSt] = useState(null);
      const [direction, setDirection] = useState("kimi-to-dsh");
      const [busy, setBusy] = useState(false);
      const [notice, setNotice] = useState(null);
      const [resultSteps, setResultSteps] = useState(null);
      const [factText, setFactText] = useState("");
      const [autoEnabled, setAutoEnabled] = useState(false);
      const [autoMinutes, setAutoMinutes] = useState("30");

      const refresh = useCallback(async () => {
        try {
          const data = await requestJson("/memory/status");
          setSt(data);
          if (data.autoSync) {
            setAutoEnabled(Boolean(data.autoSync.enabled));
            setAutoMinutes(String(data.autoSync.intervalMinutes || 30));
          }
        } catch (err) {
          setSt({ ok: false, error: String(err && err.message || err) });
        }
      }, []);

      useEffect(() => {
        refresh();
        const id = setInterval(refresh, 25000);
        return () => clearInterval(id);
      }, [refresh]);

      const preview = async () => {
        setBusy(true); setNotice(null);
        try {
          const res = await requestJson("/memory/sync", { method: "POST", body: { direction, dryRun: true } });
          setResultSteps(res.steps || []);
          setNotice({ type: "ok", text: `${t("memoryPreviewBtn")}: ${direction}` });
        } catch (err) {
          setNotice({ type: "err", text: String(err && err.message || err) });
        } finally { setBusy(false); }
      };

      const runSync = async () => {
        setBusy(true); setNotice(null);
        try {
          const res = await requestJson("/memory/sync", { method: "POST", body: { direction } });
          setResultSteps((res.steps || []).map((s) => ({
            kind: s.kind, targetFile: s.targetFile, sourceSummary: s.sourceSummary, stats: s.stats,
            previewLines: (res.previewLines || []).slice(-8)
          })));
          const added = (res.steps || []).reduce((acc, s) => acc + (s.stats && s.stats.addedItems ? s.stats.addedItems : 0), 0);
          setNotice({ type: "ok", text: `${t("memorySyncBtn")} ✓ (+${added})` });
          await refresh();
        } catch (err) {
          setNotice({ type: "err", text: String(err && err.message || err) });
        } finally { setBusy(false); }
      };

      const saveAuto = async (enabled, minutes) => {
        setBusy(true); setNotice(null);
        try {
          await requestJson("/settings", {
            method: "POST",
            body: { settings: { memoryAutoSync: Boolean(enabled), memoryAutoSyncMinutes: Number(minutes) || 30, memoryAutoSyncDirection: direction } }
          });
          await refresh();
        } catch (err) {
          setNotice({ type: "err", text: String(err && err.message || err) });
        } finally { setBusy(false); }
      };

      const saveFact = async (target) => {
        const facts = String(factText || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        if (!facts.length) return;
        setBusy(true); setNotice(null);
        try {
          await requestJson("/memory/sync", { method: "POST", body: { target, facts } });
          setFactText("");
          setNotice({ type: "ok", text: `${target === "kimi" ? t("memorySaveToKimi") : t("memorySaveToDsh")} ✓` });
          await refresh();
        } catch (err) {
          setNotice({ type: "err", text: String(err && err.message || err) });
        } finally { setBusy(false); }
      };

      const kimi = st && st.kimi;
      const dsh = st && st.deepseek;
      const inner = [
        kimi ? h(
          "div",
          { key: "k", style: { fontSize: compact ? 11 : 12, opacity: 0.88, wordBreak: "break-word" } },
          h("strong", null, `${t("memoryKimiStatus")}: `),
          kimi.available
            ? `${kimi.profileChars}/${kimi.cap} chars · ${kimi.sourceItemCount} ${t("memoryItemsUnit")}`
            : h("span", { style: { color: "#eab308" } }, t("memoryVaultUnavailable"))
        ) : h("div", { key: "kl", style: styles.hint }, t("checking")),
        dsh ? h(
          "div",
          { key: "d", style: { fontSize: compact ? 11 : 12, opacity: 0.88, wordBreak: "break-word" } },
          h("strong", null, `${t("memoryDeepseekStatus")}: `),
          `${dsh.sourceItemCount} + ${dsh.syncBlockItemCount} (${dsh.syncBlockItemCount} ← Kimi)`
        ) : null,
        st && st.error ? h("div", { key: "err", style: { fontSize: 11, color: "#ef4444" } }, String(st.error)) : null,
        h("div", { key: "dir", style: styles.field },
          h("label", { style: styles.label }, t("memoryDirection")),
          h("select", { style: styles.input, value: direction, onChange: (e) => setDirection(e.target.value) },
            h("option", { value: "kimi-to-dsh" }, t("memoryDirK2D")),
            h("option", { value: "dsh-to-kimi" }, t("memoryDirD2K")),
            h("option", { value: "both" }, t("memoryDirBoth"))
          )
        ),
        h("div", { key: "btns", style: { ...styles.row, flexWrap: "wrap" } },
          h("button", { type: "button", style: styles.btn, disabled: busy, onClick: preview }, t("memoryPreviewBtn")),
          h("button", { type: "button", style: styles.btnPrimary, disabled: busy, onClick: runSync }, busy ? t("memoryBusy") : t("memorySyncBtn")),
          h("button", { type: "button", style: styles.btn, onClick: refresh }, t("refresh"))
        ),
        notice ? h("div", { key: "notice", style: { fontSize: 11.5, color: notice.type === "err" ? "#ef4444" : "#16a34a", wordBreak: "break-word" } }, notice.text) : null,
        h("label", { key: "auto", style: { ...styles.row, cursor: "pointer", fontSize: 12 } },
          h("input", { type: "checkbox", checked: autoEnabled, onChange: (e) => { setAutoEnabled(e.target.checked); saveAuto(e.target.checked, autoMinutes); } }),
          h("span", null, t("memoryAutoLabel")),
          h("input", {
            type: "number", min: 5, max: 1440, value: autoMinutes,
            style: { ...styles.input, width: 64, padding: "3px 6px" },
            onChange: (e) => setAutoMinutes(e.target.value),
            onBlur: () => { if (autoEnabled) saveAuto(true, autoMinutes); }
          }),
          h("span", { style: { opacity: 0.7, fontSize: 11 } }, t("memoryAutoMinutes"))
        ),
        h("div", { key: "fact", style: { display: "flex", flexDirection: "column", gap: 6 } },
          h("textarea", { rows: compact ? 2 : 2, placeholder: t("memoryFactPlaceholder"), value: factText, onChange: (e) => setFactText(e.target.value), style: { ...styles.input, resize: "vertical", fontFamily: "inherit" } }),
          h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
            h("button", { type: "button", style: styles.btn, disabled: busy || !factText.trim(), onClick: () => saveFact("kimi") }, t("memorySaveToKimi")),
            h("button", { type: "button", style: styles.btn, disabled: busy || !factText.trim(), onClick: () => saveFact("deepseek") }, t("memorySaveToDsh"))
          )
        ),
        st && st.lastSync ? h("div", { key: "last", style: { fontSize: 10.5, opacity: 0.65 } }, `${t("memoryLastSync")}: ${st.lastSync.at} (${st.lastSync.direction})`) : null,
        resultSteps && resultSteps.length ? h(
          "details",
          { key: "prev" },
          h("summary", { style: { cursor: "pointer", fontSize: 11, fontWeight: 600, opacity: 0.85 } }, t("memoryPreviewTitle")),
          h("pre", { style: { ...styles.code, maxHeight: 220, overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 10.5 } },
            JSON.stringify(resultSteps.map((s) => ({ kind: s.kind, stats: s.stats, sample: (s.previewLines || []).slice(-6) })), null, 2)
          )
        ) : null
      ];

      if (props.panelSection) {
        return h(PanelSection, { title: t("memoryTitle"), sectionKey: "memory-sync" }, ...inner);
      }
      return h(
        "div",
        { style: styles.card, "data-kimi-memory-card": "1" },
        h("div", { style: { fontWeight: 600 } }, t("memoryTitle")),
        compact ? null : h("p", { style: { ...styles.hint, margin: 0 } }, t("memoryDesc")),
        ...inner
      );
    }

    function KimiWorkSettings(props) {
      const t = typeof props?.t === "function" ? props.t : (k) => en[k] || k;
      const [form, setForm] = useState(null);
      const [tokenInput, setTokenInput] = useState("");
      const [tokenConfigured, setTokenConfigured] = useState(false);
      const [status, setStatus] = useState(null);
      const [notice, setNotice] = useState(null);
      const [saving, setSaving] = useState(false);
      const [testing, setTesting] = useState(false);

      const applySettingsPayload = useCallback((s) => {
        if (!s) return;
        setTokenConfigured(Boolean(s.tokenConfigured));
        setForm({
          defaultWorkspace: s.defaultWorkspace || "",
          model: s.model || "",
          thinkingLevel: s.thinkingLevel || "",
          sessionKey: s.sessionKey || "agent:main:main",
          turnTimeoutSec: Math.round((s.turnTimeoutMs || 600000) / 1000),
          continueConversations: s.continueConversations !== false,
          permissionMode: s.permissionMode || "",
          llmToolMode: s.llmToolMode || "auto",
          swarmConcurrency: s.swarmConcurrency || 4,
          dailyTokenBudget: s.dailyTokenBudget || 0,
          swarmTokenBudget: s.swarmTokenBudget || 0,
          shareDir: s.shareDir || "",
          agentId: s.agentId || "",
          wsUrl: s.wsUrl || ""
        });
      }, []);

      const loadStatus = useCallback(async (probe) => {
        try {
          const data = await requestJson(probe ? "/status?probe=1" : "/status");
          setStatus(data);
        } catch (err) {
          setStatus({ connected: false, lastError: String(err?.message || err) });
        }
      }, []);

      useEffect(() => {
        let cancelled = false;
        (async () => {
          try {
            const data = await requestJson("/settings");
            if (!cancelled) applySettingsPayload(data.settings);
          } catch (err) {
            if (!cancelled) setNotice({ type: "err", text: String(err?.message || err) });
          }
          loadStatus(true);
        })();
        const id = setInterval(() => loadStatus(false), 10000);
        return () => {
          cancelled = true;
          clearInterval(id);
        };
      }, [applySettingsPayload, loadStatus]);

      const save = async (extraPatch) => {
        if (!form) return;
        setSaving(true);
        setNotice(null);
        try {
          const patch = {
            defaultWorkspace: form.defaultWorkspace,
            model: form.model,
            thinkingLevel: form.thinkingLevel,
            sessionKey: form.sessionKey,
            turnTimeoutMs: Math.min(1800000, Math.max(30000, Number(form.turnTimeoutSec) * 1000 || 600000)),
            continueConversations: Boolean(form.continueConversations),
            permissionMode: form.permissionMode,
            llmToolMode: form.llmToolMode || "auto",
            swarmConcurrency: Math.min(16, Math.max(1, Number(form.swarmConcurrency) || 4)),
            dailyTokenBudget: Math.min(1000000000, Math.max(0, Math.round(Number(form.dailyTokenBudget) || 0))),
            swarmTokenBudget: Math.min(1000000000, Math.max(0, Math.round(Number(form.swarmTokenBudget) || 0))),
            shareDir: form.shareDir,
            agentId: form.agentId,
            wsUrl: form.wsUrl,
            ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
            ...(extraPatch || {})
          };
          const data = await requestJson("/settings", { method: "POST", body: { settings: patch } });
          applySettingsPayload(data.settings);
          setTokenInput("");
          setNotice({ type: "ok", text: t("saved") });
          await loadStatus(true);
        } catch (err) {
          setNotice({ type: "err", text: String(err?.message || err) });
        } finally {
          setSaving(false);
        }
      };

      const test = async () => {
        setTesting(true);
        setNotice(null);
        try {
          const data = await requestJson("/test", { method: "POST", body: {} });
          setStatus((prev) => ({ ...(prev || {}), ...data }));
          setNotice({ type: "ok", text: t("testOk") });
        } catch (err) {
          setNotice({ type: "err", text: String(err?.message || err) });
        } finally {
          setTesting(false);
        }
      };

      const connected = Boolean(status?.connected);
      const models = Array.isArray(status?.models) ? status.models : [];
      const setField = (key, value) => setForm((prev) => ({ ...(prev || {}), [key]: value }));

      return h(
        "div",
        { style: styles.wrap },
        h(
          "div",
          null,
          h("h2", { style: styles.h1 }, t("title")),
          h("p", { style: styles.sub }, t("desc"))
        ),
        h(
          "div",
          { style: styles.card },
          h(
            "div",
            { style: { ...styles.row, justifyContent: "space-between" } },
            h(
              "span",
              { style: styles.badgeWrap },
              dot(connected ? "#22c55e" : "#ef4444"),
              connected ? t("connected") : t("disconnected")
            ),
            h(
              "div",
              { style: styles.row },
              h("button", { type: "button", style: styles.btn, disabled: testing, onClick: () => loadStatus(true) }, t("refresh")),
              h("button", { type: "button", style: styles.btn, disabled: testing, onClick: test }, testing ? t("testing") : t("test"))
            )
          ),
          h(
            "div",
            { style: styles.monoSmall },
            t("endpointLabel") + ": " + (status?.endpoint?.url || "—") + (status?.endpoint?.pid ? ` (PID ${status.endpoint.pid})` : "")
          ),
          h(
            "div",
            { style: styles.hint },
            t("modelsLabel") + ": " + (models.length ? models.map((m) => m.model).filter(Boolean).join(", ") : "—")
          ),
          !connected && status?.lastError
            ? h("div", { style: { color: "#ef4444", fontSize: 12, wordBreak: "break-word" } }, String(status.lastError))
            : null
        ),
        notice
          ? h("div", { style: { color: notice.type === "err" ? "#ef4444" : "#16a34a", fontSize: 12 } }, notice.text)
          : null,
        form
          ? h(
              "div",
              { style: styles.card },
              h(
                "div",
                { style: styles.field },
                h("label", { style: styles.label }, t("model")),
                h("input", {
                  style: styles.input,
                  list: "kimi-work-model-options",
                  value: form.model,
                  placeholder: t("modelPlaceholder"),
                  onChange: (e) => setField("model", e.target.value)
                }),
                h(
                  "datalist",
                  { id: "kimi-work-model-options" },
                  models.map((m) => h("option", { key: m.model, value: m.model }))
                )
              ),
              h(
                "div",
                { style: styles.field },
                h("label", { style: styles.label }, t("thinking")),
                h(
                  "select",
                  { style: styles.input, value: form.thinkingLevel, onChange: (e) => setField("thinkingLevel", e.target.value) },
                  h("option", { value: "" }, t("thinkingDefault")),
                  h("option", { value: "low" }, "low"),
                  h("option", { value: "high" }, "high"),
                  h("option", { value: "max" }, "max")
                )
              ),
              h(
                "div",
                { style: styles.field },
                h("label", { style: styles.label }, t("llmToolModeLabel")),
                h(
                  "select",
                  { style: styles.input, value: form.llmToolMode, onChange: (e) => setField("llmToolMode", e.target.value) },
                  h("option", { value: "auto" }, t("llmToolModeAuto")),
                  h("option", { value: "native" }, t("llmToolModeNative"))
                )
              ),
              h(
                "div",
                { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } },
                h(
                  "div",
                  { style: styles.field },
                  h("label", { style: styles.label }, t("permissionModeLabel")),
                  h(
                    "select",
                    { style: styles.input, value: form.permissionMode, onChange: (e) => setField("permissionMode", e.target.value) },
                    h("option", { value: "" }, t("permissionModeInherit")),
                    h("option", { value: "auto" }, t("permissionModeAuto")),
                    h("option", { value: "yolo" }, t("permissionModeYolo")),
                    h("option", { value: "manual" }, t("permissionModeManual"))
                  )
                ),
                h(
                  "div",
                  { style: styles.field },
                  h("label", { style: styles.label }, t("swarmConcurrencyLabel")),
                  h("input", {
                    type: "number",
                    min: 1,
                    max: 16,
                    style: styles.input,
                    value: form.swarmConcurrency,
                    onChange: (e) => setField("swarmConcurrency", e.target.value)
                  })
                )
              ),
              h(
                "div",
                { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } },
                h(
                  "div",
                  { style: styles.field },
                  h("label", { style: styles.label }, t("dailyTokenBudgetLabel")),
                  h("input", {
                    type: "number",
                    min: 0,
                    max: 1000000000,
                    step: 100000,
                    style: styles.input,
                    value: form.dailyTokenBudget,
                    onChange: (e) => setField("dailyTokenBudget", e.target.value)
                  })
                ),
                h(
                  "div",
                  { style: styles.field },
                  h("label", { style: styles.label }, t("swarmTokenBudgetLabel")),
                  h("input", {
                    type: "number",
                    min: 0,
                    max: 1000000000,
                    step: 100000,
                    style: styles.input,
                    value: form.swarmTokenBudget,
                    onChange: (e) => setField("swarmTokenBudget", e.target.value)
                  })
                )
              ),
              h(
                "div",
                { style: styles.field },
                h("label", { style: styles.label }, t("timeout")),
                h("input", {
                  type: "number",
                  min: 30,
                  max: 1800,
                  style: styles.input,
                  value: form.turnTimeoutSec,
                  onChange: (e) => setField("turnTimeoutSec", e.target.value)
                })
              ),
              h(
                "div",
                { style: styles.field },
                h("label", { style: styles.label }, t("defaultWorkspace")),
                h("input", {
                  style: styles.input,
                  value: form.defaultWorkspace,
                  placeholder: t("defaultWorkspacePlaceholder"),
                  onChange: (e) => setField("defaultWorkspace", e.target.value)
                })
              ),
              h(
                "label",
                { style: { ...styles.row, cursor: "pointer" } },
                h("input", {
                  type: "checkbox",
                  checked: form.continueConversations,
                  onChange: (e) => setField("continueConversations", e.target.checked)
                }),
                h("span", null, t("continueConv"))
              ),
              h(
                "details",
                null,
                h("summary", { style: { cursor: "pointer", opacity: 0.85, fontWeight: 500 } }, t("advanced")),
                h(
                  "div",
                  { style: { display: "flex", flexDirection: "column", gap: 10, marginTop: 10 } },
                  h(
                    "div",
                    { style: styles.field },
                    h("label", { style: styles.label }, t("shareDir")),
                    h("input", { style: styles.input, value: form.shareDir, onChange: (e) => setField("shareDir", e.target.value) })
                  ),
                  h(
                    "div",
                    { style: styles.field },
                    h("label", { style: styles.label }, t("agentId")),
                    h("input", { style: styles.input, value: form.agentId, placeholder: "main", onChange: (e) => setField("agentId", e.target.value) })
                  ),
                  h(
                    "div",
                    { style: styles.field },
                    h("label", { style: styles.label }, t("wsUrl")),
                    h("input", { style: styles.input, value: form.wsUrl, placeholder: "ws://127.0.0.1:PORT/control", onChange: (e) => setField("wsUrl", e.target.value) })
                  ),
                  h(
                    "div",
                    { style: styles.field },
                    h("label", { style: styles.label }, t("token")),
                    h("input", {
                      type: "password",
                      style: styles.input,
                      value: tokenInput,
                      placeholder: tokenConfigured ? t("tokenSaved") : t("tokenPlaceholder"),
                      onChange: (e) => setTokenInput(e.target.value),
                      autoComplete: "off"
                    }),
                    tokenConfigured
                      ? h("button", { type: "button", style: { ...styles.btn, alignSelf: "flex-start", marginTop: 4 }, onClick: () => save({ clearToken: true, token: "" }) }, t("clearToken"))
                      : null
                  )
                )
              ),
              h(
                "div",
                { style: styles.row },
                h("button", { type: "button", style: styles.btnPrimary, disabled: saving, onClick: () => save() }, saving ? t("saving") : t("save"))
              )
            )
          : null,
        h(MemorySyncCard, { t }),
        h(UsageCreditsCard, { t }),
        h(SwarmDashboard, { t }),
        h(
          "div",
          { style: styles.card },
          h("div", { style: { fontWeight: 600 } }, t("toolsTitle")),
          h("div", { style: styles.hint }, t("toolsDesc")),
          h("div", { style: styles.code }, "subagent provider: kimi-work · tool: subagent_kimi_work · LLM provider: kimi-work · swarm tool: kimi_swarm")
        )
      );
    }


    const USAGE_TAB_ID = "kimi-work-usage";
    const USAGE_TAB_KIND = "kimi-work-usage";

    function UsageGlyph(props) {
      const size = (props && props.size) || 16;
      const cls = props && props.className;
      return h(
        "svg",
        { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", className: cls, style: { flexShrink: 0, display: "inline-block", verticalAlign: "middle" } },
        h("line", { x1: 4, y1: 20, x2: 4, y2: 14 }),
        h("line", { x1: 10, y1: 20, x2: 10, y2: 8 }),
        h("line", { x1: 16, y1: 20, x2: 16, y2: 4 }),
        h("line", { x1: 2, y1: 20, x2: 22, y2: 20 })
      );
    }

    function clampRatio(r) {
      const v = Number(r);
      if (!Number.isFinite(v)) return 0;
      return Math.max(0, Math.min(1, v));
    }

    function creditColor(remRatio) {
      const r = clampRatio(remRatio);
      if (r > 0.4) return "#22c55e";
      if (r >= 0.15) return "#eab308";
      return "#ef4444";
    }

    function budgetColor(usedRatio) {
      const r = clampRatio(usedRatio);
      if (r < 0.7) return "#4f7cff";
      if (r < 0.9) return "#eab308";
      return "#ef4444";
    }

    function fmtPrice(cents, currency) {
      const n = Number(cents);
      if (!Number.isFinite(n)) return "";
      const sym = currency === "USD" ? "$" : currency === "CNY" || !currency ? "¥" : `${currency} `;
      return `${sym}${(n / 100).toFixed(2)}`;
    }

    function humanizeEnum(v) {
      if (v === undefined || v === null || v === "") return "";
      const str = String(v);
      if (/^[A-Z][A-Z0-9_]+$/.test(str) && str.indexOf("_") !== -1) {
        const cleaned = str.replace(/^(SUBSCRIPTION_STATUS_|LEVEL_|PLAN_)/, "").toLowerCase().replace(/_/g, " ");
        return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      }
      return str;
    }

    function fmtDay(iso) {
      if (!iso) return "";
      const str = String(iso);
      return str.length >= 10 ? str.slice(0, 10) : str;
    }

    function UsageBarRow(props) {
      const r = clampRatio(props.ratio);
      const color = props.color || creditColor(r);
      const height = props.height || 6;
      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 4, minWidth: 0 } },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, fontSize: 11 } },
          h("span", { style: { opacity: 0.85, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, props.label),
          h("span", { style: { fontWeight: 600, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" } }, props.valueText)
        ),
        h(
          "div",
          { "data-usage-track": props.barKey || "bar", "data-ratio": r.toFixed(4), style: { height, borderRadius: 999, background: "rgba(128,128,128,0.2)", overflow: "hidden" } },
          h("div", { style: { width: `${(r * 100).toFixed(2)}%`, height: "100%", background: color, borderRadius: 999 } })
        ),
        props.hint ? h("div", { style: { fontSize: 10, opacity: 0.65 } }, props.hint) : null
      );
    }

    function useUsageFeed(pollMs) {
      const [data, setData] = useState(null);
      const [loading, setLoading] = useState(false);
      const [error, setError] = useState("");
      const load = useCallback(async (force) => {
        setLoading(true);
        try {
          const res = await requestJson(force ? "/usage?refresh=1&probe=1" : "/usage");
          setData(res);
          setError("");
        } catch (err) {
          setError(String((err && err.message) || err));
        } finally {
          setLoading(false);
        }
      }, []);
      useEffect(() => {
        load(false);
        const ms = typeof pollMs === "number" && pollMs > 0 ? pollMs : 20000;
        const timer = setInterval(() => load(false), ms);
        return () => clearInterval(timer);
      }, [pollMs, load]);
      return { data, loading, error, refresh: () => load(true) };
    }

    function PanelSection(props) {
      return h(
        "div",
        { "data-panel-section": props.sectionKey || undefined, style: { border: "1px solid rgba(128,128,128,0.22)", borderRadius: 10, padding: 11, display: "flex", flexDirection: "column", gap: 9, minWidth: 0 } },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 } },
          h("div", { style: { fontWeight: 600, fontSize: 12 } }, props.title),
          props.right || null
        ),
        props.children
      );
    }

    function kvRow(label, value, mono) {
      if (value === undefined || value === null || value === "") return null;
      return h(
        "div",
        { key: String(label), style: { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, fontSize: 11, lineHeight: 1.45 } },
        h("span", { style: { opacity: 0.68, flexShrink: 0 } }, label),
        h("span", { style: { textAlign: "right", fontWeight: 500, wordBreak: "break-all", ...(mono ? { fontFamily: "monospace", fontSize: 10.5 } : { fontVariantNumeric: "tabular-nums" }) } }, String(value))
      );
    }

    function UsageSidePanel(props) {
      const t = typeof props.t === "function" ? props.t : (k) => en[k] || k;
      const feed = useUsageFeed(15000);
      const data = feed.data || {};
      const u = data.usage || null;
      const c = data.credits || null;
      const st = data.status || null;
      const activeSwarms = Array.isArray(data.activeSwarms) ? data.activeSwarms : [];
      const credit = c && c.credit ? c.credit : null;
      const plan = c && c.plan ? c.plan : null;
      const wallet = c && c.walletSummary ? c.walletSummary : null;
      const ds = c && c.deepseek ? c.deepseek : null;

      let remRatio = null;
      if (credit) {
        if (typeof credit.remainingRatio === "number") remRatio = credit.remainingRatio;
        else if (typeof credit.remainingPercent === "number") remRatio = credit.remainingPercent / 100;
        else if (typeof credit.usedRatio === "number") remRatio = 1 - credit.usedRatio;
      }
      const budgets = u && u.budgets ? u.budgets : {};
      const todayTokens = u && u.today ? u.today.totalTokens : 0;
      const modelEntries = u && u.byModel
        ? Object.entries(u.byModel).sort((a, b) => (Number(b[1].totalTokens) || 0) - (Number(a[1].totalTokens) || 0)).slice(0, 5)
        : [];
      const topModelTokens = modelEntries.length ? Math.max(1, Number(modelEntries[0][1].totalTokens) || 0) : 1;
      const periodVals = u ? [Number(u.today && u.today.totalTokens) || 0, Number(u.last7d && u.last7d.totalTokens) || 0, Number(u.last30d && u.last30d.totalTokens) || 0] : [0, 0, 0];
      const periodMax = Math.max(1, ...periodVals);

      const monthlyLimit = wallet ? Number(wallet.monthlyChargeLimitYuan) : 0;
      const monthlyUsed = wallet ? Number(wallet.monthlyUsedYuan) : 0;
      const commercialChips = [];
      if (c && c.commercialLimits && typeof c.commercialLimits === "object") {
        for (const [k, v] of Object.entries(c.commercialLimits)) {
          if (commercialChips.length >= 6) break;
          if (/token|secret|key|auth|cookie/i.test(k)) continue;
          if (v === null || (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean")) continue;
          const sv = String(v);
          if (sv.length > 40) continue;
          commercialChips.push(`${k}: ${sv}`);
        }
      }

      const warnings = [];
      if (st && st.lastError) warnings.push(String(st.lastError));
      if (c && Array.isArray(c.warnings)) for (const w of c.warnings) if (w) warnings.push(String(w));
      if (feed.error) warnings.push(feed.error);

      return h(
        "div",
        { "data-kimi-usage-panel": "1", style: { padding: 12, fontSize: 12, display: "flex", flexDirection: "column", gap: 10, overflowY: "auto", height: "100%", boxSizing: "border-box" } },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 } },
          h("div", { style: { display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 } }, h(UsageGlyph, { size: 15 }), t("usagePanelTitle")),
          h("button", { type: "button", onClick: () => feed.refresh(), style: { ...styles.btn, padding: "3px 9px", fontSize: 11 } }, feed.loading ? t("checking") : t("refreshCredits"))
        ),

        h(
          PanelSection,
          { title: t("usageBarsTitle"), sectionKey: "bars" },
          remRatio !== null
            ? h(UsageBarRow, { barKey: "plan-credit", label: t("planCreditBar"), valueText: `${Math.round(clampRatio(remRatio) * 1000) / 10}% ${t("remaining")}`, ratio: remRatio })
            : h("div", { style: styles.hint }, t("checking")),
          credit && typeof credit.kimiCodeUsedRatio === "number"
            ? h(UsageBarRow, { barKey: "kimi-code", label: t("kimiCodeBar"), valueText: `${Math.round((1 - credit.kimiCodeUsedRatio) * 1000) / 10}% ${t("remaining")}`, ratio: 1 - credit.kimiCodeUsedRatio })
            : null,
          credit && credit.expireTime ? kvRow(t("creditExpires"), fmtDay(credit.expireTime)) : null,
          c && c.rateLimit5h && c.rateLimit5h.enabled ? h("div", { style: styles.hint }, `${t("rateLimit5h")} · ${t("resetsAt")} ${fmtLocalTime(c.rateLimit5h.resetTime)}`) : null,
          Number(budgets.dailyTokenBudget) > 0
            ? h(UsageBarRow, {
                barKey: "daily-budget",
                label: t("dailyTokenBar"),
                valueText: `${fmtTokens(todayTokens)} / ${fmtTokens(budgets.dailyTokenBudget)}`,
                ratio: todayTokens / Number(budgets.dailyTokenBudget),
                color: budgetColor(todayTokens / Number(budgets.dailyTokenBudget))
              })
            : null,
          u
            ? h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: 7, marginTop: 2 } },
                h("div", { style: { fontSize: 10, opacity: 0.65, fontWeight: 600 } }, t("periodVolumeTitle")),
                h(UsageBarRow, { barKey: "vol-today", label: t("today"), valueText: fmtTokens(periodVals[0]), ratio: periodVals[0] / periodMax, color: "#4f7cff", height: 4 }),
                h(UsageBarRow, { barKey: "vol-7d", label: t("last7d"), valueText: fmtTokens(periodVals[1]), ratio: periodVals[1] / periodMax, color: "#6366f1", height: 4 }),
                h(UsageBarRow, { barKey: "vol-30d", label: t("last30d"), valueText: fmtTokens(periodVals[2]), ratio: periodVals[2] / periodMax, color: "#8b5cf6", height: 4 })
              )
            : null
        ),

        h(
          PanelSection,
          { title: t("billingPlanTitle"), sectionKey: "billing", right: plan && plan.subscribed ? h("span", { style: { display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10.5, color: "#22c55e", fontWeight: 600 } }, dot("#22c55e"), humanizeEnum(plan.status) || t("connected")) : null },
          plan ? h("div", { style: { fontWeight: 600, fontSize: 12 } }, plan.title || "Kimi") : h("div", { style: styles.hint }, t("notSignedIn")),
          plan ? kvRow(t("membershipLabel"), humanizeEnum(plan.membershipLevel)) : null,
          plan ? kvRow(t("subStatusLabel"), humanizeEnum(plan.status) || (plan.subscribed ? "active" : "none")) : null,
          plan && Number(plan.priceCents) > 0 ? kvRow(t("priceLabel"), fmtPrice(plan.priceCents, plan.currency)) : null,
          plan ? kvRow(t("periodStartLabel"), fmtDay(plan.currentStartTime)) : null,
          plan ? kvRow(t("periodEndLabel"), fmtDay(plan.currentEndTime)) : null,
          plan ? kvRow(t("nextBillingLabel"), plan.nextBillingTime ? fmtLocalTime(plan.nextBillingTime) : "") : null,
          wallet ? kvRow(t("boosterWallet"), `¥${wallet.moneyLeftYuan}`) : null,
          wallet && monthlyLimit > 0
            ? h(UsageBarRow, {
                barKey: "wallet-monthly",
                label: t("monthlyUsedLimit"),
                valueText: `¥${wallet.monthlyUsedYuan} / ¥${wallet.monthlyChargeLimitYuan}`,
                ratio: monthlyUsed / monthlyLimit,
                color: budgetColor(monthlyUsed / monthlyLimit),
                height: 5
              })
            : null,
          ds && ds.configured
            ? (Array.isArray(ds.balances) && ds.balances.length
                ? ds.balances.map((b, idx) =>
                    h("div", { key: `ds-bal-${idx}`, style: { fontSize: 11, display: "flex", flexDirection: "column", gap: 2, borderTop: "1px solid rgba(128,128,128,0.15)", paddingTop: 6 } },
                      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontWeight: 600 } },
                        h("span", null, `${t("deepseekBalanceLabel")} (${b.currency || "CNY"})`),
                        ds.isAvailable !== undefined ? h("span", { style: { fontSize: 10, color: ds.isAvailable ? "#22c55e" : "#eab308" } }, ds.isAvailable ? t("availableLabel") : t("disconnected")) : null
                      ),
                      h("div", { style: { fontVariantNumeric: "tabular-nums" } }, String(b.totalBalance ?? "-")),
                      kvRow(t("remaining"), `${b.grantedBalance ?? "-"} + ${b.toppedUpBalance ?? "-"}`)
                    )
                  )
                : h("div", { style: styles.hint }, ds.error ? String(ds.error).slice(0, 160) : t("deepseekShort")))
            : h("div", { style: styles.hint }, t("deepseekShort")),
          commercialChips.length
            ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: 4 } },
                commercialChips.map((chip) => h("span", { key: chip, style: { fontSize: 10, padding: "1px 6px", borderRadius: 6, background: "rgba(128,128,128,0.14)", opacity: 0.85 } }, chip)))
            : null,
          c && c.fromCache ? h("div", { style: { fontSize: 10, opacity: 0.55 } }, `${t("cachedNote")} · ${t("lastUpdated")} ${fmtLocalTime(c.fetchedAt)}`) : null
        ),

        h(
          PanelSection,
          { title: t("accountStatusTitle"), sectionKey: "account" },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11 } },
            h("span", { style: { opacity: 0.75 } }, t("kimiSessionLabel")),
            h("span", { style: { display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 } },
              dot(c && c.ok !== false && (plan || credit) ? "#22c55e" : "#9ca3af"),
              c && c.ok !== false && (plan || credit) ? t("signedIn") : t("notSignedIn"))
          ),
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11 } },
            h("span", { style: { opacity: 0.75 } }, t("daemonLabel")),
            h("span", { style: { display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 } },
              dot(st && st.connected ? "#22c55e" : st && st.connecting ? "#eab308" : "#ef4444"),
              st && st.connected ? t("connected") : st && st.connecting ? t("checking") : t("disconnected"))
          ),
          st && st.endpoint ? kvRow(t("endpointLabel"), st.endpoint.url, true) : null,
          st && st.endpoint && st.endpoint.pid ? kvRow("PID / Agent", `${st.endpoint.pid} · ${st.endpoint.agentId || "main"}`) : null,
          st ? kvRow(t("protocolLabel"), st.protocolVersion) : null,
          st ? kvRow(t("modelsCountLabel"), st.modelCount) : null,
          st ? kvRow(t("activeTurnsLabel"), st.activeTurns) : null,
          st ? kvRow(t("mappedSessionsLabel"), st.mappedSessions) : null,
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 5, borderTop: "1px solid rgba(128,128,128,0.15)", paddingTop: 7 } },
            h("div", { style: { display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 600 } },
              h("span", null, t("activeSwarmsLabel")),
              h("span", { style: { opacity: 0.7 } }, activeSwarms.length)
            ),
            activeSwarms.length
              ? activeSwarms.slice(0, 3).map((s) =>
                  h("div", { key: s.runId, style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, fontSize: 10.5 } },
                    h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "monospace" } }, `${s.mode || "swarm"} · ${(s.agents && s.agents.length) || 0}a`),
                    statusBadge(s.status || "running")
                  )
                )
              : h("div", { style: styles.hint }, t("noneLabel"))
          ),
          warnings.length
            ? h("div", { style: { fontSize: 10.5, color: "#eab308", background: "rgba(234,179,8,0.1)", borderRadius: 6, padding: "5px 7px", wordBreak: "break-word" } }, warnings.join(" · ").slice(0, 240))
            : null
        ),

        h(
          PanelSection,
          { title: t("usageCardTitle"), sectionKey: "tokens" },
          u
            ? h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 } },
                [[t("today"), u.today], [t("last7d"), u.last7d], [t("last30d"), u.last30d], [t("allTime"), u.allTime]].map(([lbl, b]) =>
                  h("div", { key: lbl, style: { background: "rgba(128,128,128,0.09)", borderRadius: 8, padding: "7px 8px", display: "flex", flexDirection: "column", gap: 2 } },
                    h("span", { style: { fontSize: 10, opacity: 0.68 } }, lbl),
                    h("span", { style: { fontSize: 14, fontWeight: 700, fontVariantNumeric: "tabular-nums" } }, fmtTokens(b && b.totalTokens)),
                    h("span", { style: { fontSize: 10, opacity: 0.6 } }, `${(b && b.turns) || 0} ${t("turns")}`)
                  )
                )
              )
            : h("div", { style: styles.hint }, t("checking")),
          modelEntries.length
            ? h("div", { style: { display: "flex", flexDirection: "column", gap: 7, marginTop: 2 } },
                h("div", { style: { fontSize: 10, opacity: 0.68, fontWeight: 600 } }, t("byModelTitle")),
                modelEntries.map(([m, b]) =>
                  h(UsageBarRow, { barKey: `model-${m}`, key: m, label: m, valueText: fmtTokens(b.totalTokens), ratio: (Number(b.totalTokens) || 0) / topModelTokens, color: "#4f7cff", height: 4 })
                )
              )
            : null
        ),

        h(MemorySyncCard, { t, compact: true, panelSection: true })
      );
    }

    function pickRemainingPct(data) {
      const c = data && data.credits;
      if (c && c.credit) {
        if (typeof c.credit.remainingPercent === "number") return clampRatio(c.credit.remainingPercent / 100);
        if (typeof c.credit.remainingRatio === "number") return clampRatio(c.credit.remainingRatio);
        if (typeof c.credit.usedRatio === "number") return clampRatio(1 - c.credit.usedRatio);
      }
      return null;
    }

    function UsageFooterBar(props) {
      const t = typeof props.t === "function" ? props.t : (k) => en[k] || k;
      const feed = useUsageFeed(30000);
      const rem = pickRemainingPct(feed.data);
      const pctText = rem === null ? "--%" : `${Math.round(rem * 100)}%`;
      const r = rem === null ? 0 : rem;
      const color = rem === null ? "#4f7cff" : creditColor(r);
      const tip = `${t("usageBarLabel")}: ${pctText} ${t("remaining")} — ${t("openUsagePanelTip")}`;
      const handleClick = () => { if (typeof props.openUsageTab === "function") props.openUsageTab(); };

      if (props.wide === false) {
        return h(
          "button",
          { type: "button", title: tip, "data-kimi-usage-footer": "narrow", onClick: handleClick, style: { width: 34, height: 34, borderRadius: 8, border: "1px solid rgba(128,128,128,0.25)", background: "rgba(128,128,128,0.1)", color: "inherit", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, padding: 3 } },
          h(UsageGlyph, { size: 14 }),
          h("div", { style: { width: 22, height: 3, borderRadius: 99, background: "rgba(128,128,128,0.25)", overflow: "hidden" } },
            h("div", { "data-footer-fill": "1", style: { width: `${r * 100}%`, height: "100%", background: color } })
          )
        );
      }
      return h(
        "button",
        { type: "button", title: tip, "data-kimi-usage-footer": "wide", onClick: handleClick, style: { flex: 1, minWidth: 0, height: 32, borderRadius: 8, border: "1px solid rgba(128,128,128,0.25)", background: "rgba(128,128,128,0.08)", color: "inherit", cursor: "pointer", display: "flex", alignItems: "center", gap: 7, padding: "0 9px", fontSize: 11.5 } },
        h(UsageGlyph, { size: 14 }),
        h("span", { style: { fontWeight: 600, whiteSpace: "nowrap" } }, `Kimi ${pctText}`),
        h("div", { style: { flex: 1, minWidth: 14, height: 5, borderRadius: 99, background: "rgba(128,128,128,0.25)", overflow: "hidden" } },
          h("div", { "data-footer-fill": "1", style: { width: `${r * 100}%`, height: "100%", background: color } })
        )
      );
    }

    function UsageComposerBar(props) {
      const t = typeof props.t === "function" ? props.t : (k) => en[k] || k;
      const feed = useUsageFeed(30000);
      const data = feed.data || {};
      const rem = pickRemainingPct(data);
      const pctText = rem === null ? "--%" : `${Math.round(rem * 100)}%`;
      const r = rem === null ? 0 : rem;
      const color = rem === null ? "#4f7cff" : creditColor(r);
      const todayTokens = data.usage && data.usage.today ? data.usage.today.totalTokens : 0;
      const st = data.status || {};
      const activeCount = (st.activeTurns || 0) + (Array.isArray(data.activeSwarms) ? data.activeSwarms.length : 0);
      const tip = `${t("usageBarLabel")}: ${pctText} ${t("remaining")} · ${t("today")} ${fmtTokens(todayTokens)} ${t("tokenUnit")} — ${t("openUsagePanelTip")}`;
      const handleClick = () => { if (typeof props.openUsageTab === "function") props.openUsageTab(); };
      return h(
        "button",
        { type: "button", title: tip, "data-kimi-usage-composer": "1", onClick: handleClick, style: { display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, whiteSpace: "nowrap", fontSize: 11, lineHeight: 1.4, padding: "3px 9px", borderRadius: 999, border: "1px solid rgba(79,124,255,0.35)", background: "rgba(79,124,255,0.08)", color: "inherit", cursor: "pointer", fontVariantNumeric: "tabular-nums" } },
        h(UsageGlyph, { size: 11 }),
        h("span", { style: { fontWeight: 600, whiteSpace: "nowrap", flexShrink: 0 } }, `Kimi ${pctText}`),
        h("span", { style: { width: 28, height: 4, borderRadius: 99, background: "rgba(128,128,128,0.25)", overflow: "hidden", display: "inline-block", flexShrink: 0 } },
          h("span", { style: { display: "block", width: `${r * 100}%`, height: "100%", background: color } })
        ),
        activeCount > 0 ? h("span", { style: { width: 5, height: 5, borderRadius: "50%", background: "#4f7cff", display: "inline-block", flexShrink: 0 } }) : null
      );
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh, en }), "dsh-kimi-work-connector: settings locale");
      const t = ctx.locale.bind(LOCALE_NS);
      const disposeSlot = ctx.slots.inject("settings.section", () => {
        return ctx.slots.register(
          {
            name: "settings.section",
            id: "kimi-work-connector",
            order: 36,
            label: () => t("nav"),
            locale: LOCALE_NS,
            inject: () => ({ t, surface: "settings" })
          },
          KimiWorkSettings
        );
      });
      ctx.effect(
        () => () => {
          if (typeof disposeSlot === "function") disposeSlot();
        },
        "dsh-kimi-work-connector: settings section"
      );

      try {
        const disposeToolSlot = ctx.slots.inject("tool.call.toolview", () => {
          return ctx.slots.register(
            {
              name: "tool.call.toolview",
              key: "kimi_swarm",
              locale: LOCALE_NS
            },
            SwarmToolCard
          );
        });
        ctx.effect(
          () => () => {
            if (typeof disposeToolSlot === "function") disposeToolSlot();
          },
          "dsh-kimi-work-connector: kimi_swarm tool card"
        );
      } catch (toolViewErr) {
        if (typeof console !== "undefined" && typeof console.warn === "function") {
          console.warn("[dsh-kimi-work-connector] tool.call.toolview registration skipped:", toolViewErr);
        }
      }

      let sidebarRightService = null;
      const openUsageTab = () => {
        const sr = sidebarRightService || ctx.sidebarRight || null;
        try {
          if (sr && typeof sr.openTab === "function") {
            sr.openTab(USAGE_TAB_KIND);
            return true;
          }
        } catch {}
        try {
          if (sr && typeof sr.openTabFromTarget === "function" && typeof sr.commandTarget === "function" && typeof document !== "undefined") {
            sr.openTabFromTarget(USAGE_TAB_KIND, sr.commandTarget(document.body));
            return true;
          }
        } catch {}
        try {
          if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
            const label = t("usageTabTitle");
            const tabs = document.querySelectorAll('button[role="tab"]');
            for (const el of tabs) {
              if (el.textContent && el.textContent.indexOf(label) !== -1) {
                if (el.getAttribute("aria-selected") !== "true" && typeof el.click === "function") el.click();
                return true;
              }
            }
          }
        } catch {}
        return false;
      };

      const registerSafeSlot = (slotName, desc, component, label) => {
        try {
          const dispose = ctx.slots.inject(slotName, () => ctx.slots.register(desc, component));
          if (typeof ctx.effect === "function") {
            ctx.effect(() => () => { if (typeof dispose === "function") dispose(); }, label);
          }
        } catch (slotErr) {
          if (typeof console !== "undefined" && typeof console.warn === "function") {
            console.warn(`[dsh-kimi-work-connector] ${slotName} registration skipped:`, slotErr);
          }
        }
      };

      registerSafeSlot(
        "sidebar.footer.action",
        { name: "sidebar.footer.action", id: "kimi-work-usage-bar", order: 50, label: () => t("usageBarLabel"), locale: LOCALE_NS, inject: () => ({ t, openUsageTab }) },
        UsageFooterBar,
        "dsh-kimi-work-connector: footer usage bar"
      );
      registerSafeSlot(
        "conversation.composer.dock",
        { name: "conversation.composer.dock", id: "kimi-work-usage-bar", order: 60, label: () => t("usageBarLabel"), locale: LOCALE_NS, inject: () => ({ t, openUsageTab }) },
        UsageComposerBar,
        "dsh-kimi-work-connector: composer usage bar"
      );
      registerSafeSlot(
        "sidebar.right.pane.tab",
        { name: "sidebar.right.pane.tab", key: USAGE_TAB_ID, locale: LOCALE_NS, inject: () => ({ t, openUsageTab }) },
        UsageSidePanel,
        "dsh-kimi-work-connector: right usage panel"
      );
      registerSafeSlot(
        "sidebar.right.pane.tab.title",
        { name: "sidebar.right.pane.tab.title", key: USAGE_TAB_ID },
        () => h("span", { style: { display: "inline-flex", alignItems: "center", gap: 5 } }, h(UsageGlyph, { size: 12 }), h("span", null, t("usageTabTitle"))),
        "dsh-kimi-work-connector: right usage tab title"
      );

      if (typeof ctx.inject === "function") {
        try {
          const handle = ctx.inject(["sidebarRightTabs", "sidebarRight"], (scope) => {
            const cleanups = [];
            const pushDispose = (d) => { if (typeof d === "function") cleanups.push(d); else if (d && typeof d.dispose === "function") cleanups.push(() => d.dispose()); };
            try {
              if (scope && scope.sidebarRight) sidebarRightService = scope.sidebarRight;
              const tabsSvc = scope && scope.sidebarRightTabs;
              if (tabsSvc && typeof tabsSvc.register === "function") {
                pushDispose(tabsSvc.register({
                  id: USAGE_TAB_ID,
                  kind: USAGE_TAB_KIND,
                  title: () => t("usageTabTitle"),
                  guide: [{
                    id: USAGE_TAB_ID,
                    order: 18,
                    title: () => t("usageTabTitle"),
                    description: () => t("usageTabDesc"),
                    icon: UsageGlyph
                  }]
                }));
              }
            } catch (innerErr) {
              if (typeof console !== "undefined" && typeof console.warn === "function") {
                console.warn("[dsh-kimi-work-connector] sidebarRightTabs registration skipped:", innerErr);
              }
            }
            return () => { for (const fn of cleanups.splice(0)) { try { fn(); } catch {} } };
          });
          if (typeof ctx.effect === "function") {
            ctx.effect(() => () => { if (handle && typeof handle.dispose === "function") handle.dispose(); else if (typeof handle === "function") handle(); }, "dsh-kimi-work-connector: right usage tab");
          }
        } catch (injectErr) {
          if (typeof console !== "undefined" && typeof console.warn === "function") {
            console.warn("[dsh-kimi-work-connector] sidebarRightTabs inject skipped:", injectErr);
          }
        }
      }
    }

    exports.apply = apply;
    exports.inject = ["slots", "locale"];
    exports.name = "dsh-kimi-work-connector-client";
    return module.exports;
  }
});
