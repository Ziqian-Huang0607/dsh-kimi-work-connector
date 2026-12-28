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
      desc: "Bridge DeepSeek Harness to the local Kimi Work app (Kimi.app). Prompts run through Kimi Work's local control daemon on 127.0.0.1.",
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
      toolsDesc: "Tools: kimi_work_ask, kimi_work_status, kimi_work_conversations, kimi_work_cancel. Delegation tool: subagent_kimi_work (subagent provider: kimi-work).",
      model: "Default Kimi model",
      modelPlaceholder: "Leave empty for Kimi default model",
      thinking: "Default thinking level",
      thinkingDefault: "Default (use Kimi model default)",
      timeout: "Turn timeout (seconds)",
      continueConv: "Continue conversations per DeepSeek session",
      defaultWorkspace: "Default workspace path",
      defaultWorkspacePlaceholder: "Optional absolute directory path (inherits DeepSeek workspace when empty)",
      advanced: "Advanced connection overrides",
      shareDir: "Kimi daimon share directory",
      agentId: "Kimi agent ID (default: main)",
      wsUrl: "Manual WebSocket URL override",
      token: "Manual control token",
      tokenPlaceholder: "Leave empty to read token automatically from Kimi lock file",
      tokenSaved: "Token saved — leave empty to keep it",
      clearToken: "Clear saved token",
      clearTokenDone: "Saved token cleared."
    };

    const zh = {
      nav: "Kimi Work",
      title: "Kimi Work 连接器",
      desc: "将 DeepSeek Harness 连接到本机 Kimi Work 应用（Kimi.app），通过 127.0.0.1 上的本地控制通道与 Kimi 协作。",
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
      toolsDesc: "工具：kimi_work_ask、kimi_work_status、kimi_work_conversations、kimi_work_cancel。委派工具：subagent_kimi_work（子智能体提供方：kimi-work）。",
      model: "默认 Kimi 模型",
      modelPlaceholder: "留空则使用 Kimi 默认模型",
      thinking: "默认思考强度",
      thinkingDefault: "默认（跟随 Kimi 模型设置）",
      timeout: "单轮超时（秒）",
      continueConv: "同一 DeepSeek 会话内连续对话",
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
      clearTokenDone: "已清除保存的令牌。"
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
        // Status card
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
        // Settings form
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
        h(
          "div",
          { style: styles.card },
          h("div", { style: { fontWeight: 600 } }, t("toolsTitle")),
          h("div", { style: styles.hint }, t("toolsDesc")),
          h("div", { style: styles.code }, "subagent provider: kimi-work · tool: subagent_kimi_work")
        )
      );
    }

    function apply(ctx) {
      try {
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
      } catch (error) {
        console.error("[dsh-kimi-work-connector] settings page registration failed:", error);
      }
    }

    exports.apply = apply;
    exports.inject = ["slots", "locale"];
    exports.name = "dsh-kimi-work-connector-client";
    return module.exports;
  }
});
