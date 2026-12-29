# DSH Kimi Work 连接器

[English](./README.md) | 中文

将 **DeepSeek Harness**（`dsh` / DeepSeek 桌面应用）连接到本机的 **Kimi Work** 应用（`Kimi.app` / daimon）。这是一个原生 DSH Bundle 插件，支持**在聊天模型下拉列表中直接选择 Kimi 模型**，并内置设置页面、模型工具、原生 `kimi-work` 子智能体提供方，以及 **Kimi Swarm 多智能体编排引擎**（并行扇出、依赖 DAG、多轮辩论、流水线、原生 `agentSwarm` 多领队），并配有聊天内实时卡片和运行看板。

## 功能一览

- **Kimi ↔ DeepSeek 双向记忆同步（v0.7.0+）**：
  - 读取 Kimi Work 本地记忆库（`memory/vault/sections/*.md` → 组装后的 `about_user.md`），写入 DeepSeek 全局指令文件 `~/.dsh/AGENTS.md` 的专属管理块（DSH 原生 `agent-instructions` 会在每个会话自动加载）；反向同步则将 `AGENTS.md` 中的记忆写入 Kimi 记忆库专属分区 `sections/deepseek_sync.md` 并按官方规则重新组装 `about_user.md`（遵守 `inject_char_cap` 上限）。
  - 双向防回声循环设计（只回读本端源数据，不回导对方写入的管理块/分区）；每次写入前自动备份原文件到 `$DSH_HOME/kimi-work-connector/memory-backups/`；支持预览、定时自动同步，以及界面上的单条速记（写入 Kimi / 写入 DeepSeek）。
  - 入口：**Settings → Kimi Work** 中的记忆同步卡片、右侧边栏 **Kimi Usage** 面板底部的记忆同步区块，以及模型工具 `kimi_memory_sync`（可在对话中直接让 DeepSeek 同步双方记忆或记住某条信息）。

- **Token 用量、额度追踪与预算控制（v0.4.0+）**：
  - **精确到单轮的 Token 计量**：通过 Kimi 官方 `conversations.getContextStatus` 在每轮前后读取 `usage.total` 并计算差值（`inputOther` / `inputCacheRead` / `inputCacheCreation` / `output` / `totalTokens`），已在真实会话中与 `usage.currentTurn` 逐 Token 核对一致。同时返回实时**上下文占用率**（`contextUsage` / `remainingContextTokens`）。仅在守护进程计数不可达时才使用字符估算并明确标记 `estimated: true`。
  - **覆盖所有调用入口**：`kimi_work_ask`、`kimi_swarm`（worker、重试与综合总结）、`subagent_kimi_work` 以及 `kimi-work` 聊天模型适配器都会计入 `$DSH_HOME/kimi-work-connector/usage-ledger.json`（权限 `0600`）。**隐私**：账本只保存 Token 计数、模型名、来源标签、运行 ID、耗时与时间戳——绝不保存提示词正文、回复正文或任何凭据。
  - **官方订阅额度查询**（使用本地守护进程会话令牌调用 Kimi 官方会员接口）：
    - 订阅额度**剩余百分比**与已用百分比（官方接口返回的是 `amountUsedRatio` 比例而非绝对额度数值）、额度周期结束时间、套餐名称与订阅周期、**5 小时限速窗口及重置时间**、**加油包钱包 ¥ 余额**（含本月已用/月度上限）。
    - 可选 **DeepSeek API 余额**：设置 `DEEPSEEK_API_KEY` 环境变量后查询 `api.deepseek.com/user/balance`；使用 OAuth 登录且未配置 API Key 时界面会如实提示，不编造数字。
    - 默认 60 秒缓存（`creditRefreshSeconds` 可调 15–3600 秒）；访问令牌只在内存中短暂使用，不写盘、不打印日志、不通过任何工具或 HTTP 接口返回，HTTPS 请求禁止重定向（`redirect: "error"`），钱包字段剔除 `id`/`userId`。
  - **Token 预算控制**：`dailyTokenBudget`（每日总预算）、`swarmTokenBudget`（单次蜂群默认预算）以及 `kimi_swarm` 单次调用的 `token_budget` 参数（0 = 不限）。在**派发新任务/下一波次之前以及综合总结之前**检查：正在执行的一轮允许正常收尾（避免文件写一半），超预算后取消剩余排队任务并跳过 synthesis，运行以 `cancelled` + `budgetExceeded: true` 结束并附带明确原因。
  - **新工具 `kimi_work_usage`**（第 8 个工具）：DeepSeek 可在发起大型蜂群前先查询当前套餐额度、各周期 Token 消耗（今日 / 7 天 / 30 天 / 累计 / 按模型 / 按入口）或某个 `run_id` 的具体 Token 消耗。参数：`include_credits`、`refresh_credits`、`run_id`。
  - **设置页实时卡片**：在 **设置 → Kimi Work** 新增「额度与 Token 用量」卡片（套餐额度进度条、钱包余额、4 个时间维度统计卡、Top 模型与来源拆分、预算进度、手动刷新与清零按钮），蜂群看板同时展示每次运行和每个 worker 的 Token 用量。
  - **统计口径说明**：精确计数覆盖 v0.4.0 加载后经由本连接器发起的轮次，不回溯历史 Kimi 侧边栏对话；领队内部由 Kimi 原生派生的 subagent 消耗，以守护进程是否将其汇总进该会话 `usage.total` 为准。

- **Kimi Swarm 多智能体编排（v0.3.0+）**：在 DeepSeek 的一轮对话里指挥一整支 Kimi 智能体团队。
  - **五种模式**：
    - `parallel`：受并发上限约束的并行扇出 + 可选综合总结（synthesis）。
    - `dag`：通过 `depends_on` 声明依赖图，上游结果自动注入下游提示词；依赖失败时下游自动跳过。
    - `debate`：多轮匿名交叉互评（`rounds` 控制轮数），最后由 `judge` 裁判模型给出最终裁决。
    - `pipeline`：分阶段顺序接力，后续阶段自动拿到前面各阶段的产出继续加工。
    - `native`：领队智能体以 Kimi 原生 `agentSwarm: true` 运行，真实派出 Kimi 自己的原生 subagent，实时状态和总结都会回传到 DeepSeek。
  - **角色预设**：每个 worker 可指定 `researcher`、`architect`、`implementer`、`reviewer`、`security`、`tester`、`skeptic`、`synthesizer`、`judge`，也可填写任意自定义角色名。
  - **异构模型与参数**：每个 worker（以及综合/裁判环节 `synthesis_model`、`synthesis_thinking`）都可以单独指定 `model`（如 `k3-agent`、`k3d2-flash`）、`thinking`（`low`/`high`/`max`）和 `instructions`。
  - **运行中转向（steer）与取消**：`kimi_swarm_control` 通过 `conversations.steer` 向正在生成的 worker 注入新指令（**不中断重启当前轮**），或取消整个 swarm / 指定某一个 worker。
  - **可靠性与持久化**：worker 失败/超时自动重试（`retries` 0–3，每次重试使用新会话）；运行快照以 `0600` 权限落盘（`$DSH_HOME/kimi-work-connector/swarms/`），重启后仍可查询历史结果。
  - **默认零侧边栏污染**：worker 与综合会话默认都是临时的（`ephemeral: true`），结束或取消后自动删除，不会在 Kimi Work 侧边栏留下一堆碎片对话。需要保留回看时可传 `keep_conversations: true`；也可以用 `fork_from: "<conversationKey>"` 让每个 worker 都从同一个已有 Kimi 会话分叉，共享前置上下文。
  - **子智能体清理与权限安全**：`subagent_kimi_work` / `ctx.subagents` 的 Kimi 会话现在也**默认在完成后删除**（可在设置中开启 `keepSubagentConversations` 保留）。Swarm 默认 `permission_mode: "auto"`（可选 `auto`/`yolo`/`manual`），并使用**有作用域限定的自动批准**：只自动确认「本插件创建且当前正持有活跃轮次租约」的会话里的工具确认请求（`confirmation`）；`question` 和 `plan-review` 永不自动回答，你自己在 Kimi.app 里开的窗口完全不受影响。
- **3 个新 Swarm 工具 + 实时聊天卡片 + 运行看板**：
  | 工具 | 作用 |
  |---|---|
  | `kimi_swarm` | 启动一个 swarm 并等待结果（或传 `background: true` 立即返回 `runId` 后台运行）。支持 `mode`、`prompt`/`goal`、`tasks`（`id`、`prompt`、`role`、`model`、`thinking`、`depends_on`、`stage`、`instructions`）、`workers`/`roles` 简写、`rounds`、`concurrency`（1–16）、`retries`（0–3）、`timeout_ms`（30s–1800s）、`synthesis`/`synthesis_instructions`/`synthesis_model`/`synthesis_thinking`、`permission_mode`、`model`、`thinking`、`workspace`、`fork_from`（上下文分叉）、`token_budget`（0 = 不限）、`keep_conversations`、`background`。 |
  | `kimi_swarm_status` | 按 `run_id` 获取完整实时结果（每个 worker 状态、流式文本、原生 subagent 状态、综合结论），或不传 `run_id` 列出最近/正在运行的 swarm（`active_only`、`limit`）。 |
  | `kimi_swarm_control` | `action: "steer"` 向运行中的 worker 发送中途指令（多个 worker 同时运行时需指定 `agent_id`）；`action: "cancel"` 取消整个 swarm 或指定 `agent_id`。 |
  - **聊天内实时工具卡片**：为 `kimi_swarm` 注册了 `tool.call.toolview` 专属卡片，展示运行状态、进度条、综合/裁判结论、可折叠的各 worker 输出以及 Kimi 原生子智能体状态，运行期间每 2 秒自动刷新（若客户端不加载自定义卡片，仍会正常显示 Markdown 结果）。
  - **设置页内置 Swarm 看板**：在 **设置 → Kimi Work** 下方查看活跃和历史 swarm 进度、worker 详情、综合结论，并可一键取消；设置项新增 `permissionMode` 和 `swarmConcurrency` 默认值。
- **聊天模型选择器中的 Kimi 模型**（原生 `ctx.llm` LLM 适配器，v0.2.0+）：
  - 通过 `ctx.llm.registerAdapter` 注册提供方 **Kimi Work**（`kimi-work`），本地 Kimi Work 的模型（如 `k3-agent`、`k3d2-flash`、`k3d1-agent`、`k2d8-preview` 等）会以 **Kimi Work** 分组直接出现在 DeepSeek 模型下拉列表中，无需填写 API Key。
  - 选中 Kimi 模型后直接输入普通文本即可：Kimi 会在当前 DSH 工作目录中**自主调用自身的 Bash / Read / Edit / Write 工具完成实际工作**，思考过程、正文与 Token `usage` 实时流式返回 DeepSeek 聊天界面。
  - **原生 DSH 工具桥（默认 `llmToolMode: "auto"`，v0.6.1+）**：当 DSH 向模型提供工具时（PTC 模式下的 `run_code` 或标准模式下的 `bash`/文件工具），Kimi 通过结构化工具协议请求这些工具，由 **DSH 原生执行**——直接显示 DSH 原生工具卡片并遵循 DSH 工作区/沙箱权限模式。设为 `native`（或 DSH 未提供工具时）则由 Kimi 在 Kimi.app 内使用自己的原生工具执行。工作目录自动跟随 DSH 会话的工作目录。
  - 支持按模型选择推理强度（`Low` / `High` / `Max`）。**同一工作目录复用一个持久 Kimi 会话**（使用独立的 `agent:main:dsh-kwc-*` 内核会话与 `clientInstructions`，与主交互 Kimi 会话隔离，并在 Kimi.app 中标记为 `DSH · <工作目录>`），因此 `continue` 等多轮指令拥有完整上下文；回合期间自动批准权限提示（`permissionMode: "auto"` + 回合级自动批准租约），适配器卸载时自动清理会话。
  - 注意：选中 Kimi 模型聊天时，使用的是 **Kimi Work 自身的工具**，而非 DeepSeek 侧的自定义工具。若希望 DeepSeek 自己的工具循环调用 Kimi Swarm / 工具，请保持选择 DeepSeek 模型并让它调用下方的 `kimi_swarm` 或 `kimi_work_*` 工具。
- **原生 `kimi-work` 子智能体提供方 + `subagent_kimi_work` 工具**：
  - 在 `ctx.subagents` 上注册 `kimi-work`，支持 `agentOptions`（DSH 调用时传的 `model`、`reasoningEffort` 会映射到 Kimi 的 `modelAlias`、`thinkingLevel`）。
  - 通过官方 `@deepseek-ai/dsh-tool-subagent` 暴露委派工具 `subagent_kimi_work`（参数 `prompt` + 简短 `description`）。
- **单智能体与统计工具**：`kimi_work_ask`、`kimi_work_status`、`kimi_work_conversations`、`kimi_work_cancel`、`kimi_work_usage`（查询额度与 Token 用量）。

### 为什么比原版 Kimi Work 更强

- **跨模型、跨角色自由组队**：例如用 `k3d2-flash` 跑快速并行调研员，用 `k3-agent`（`thinking: max`）当 `skeptic` 或裁判——原版 Kimi Work 无法在一个界面里声明异构角色分工和跨模型裁决。
- **显式拓扑而非扁平委派**：原版 `agentSwarm` 只由单个模型临时扁平委派子任务；这里支持声明式 `depends_on` DAG 汇聚、多轮匿名互评 + 裁判裁决、多阶段流水线。
- **跨应用外部中途介入**：由 DeepSeek（或你在看板中）在 Kimi worker 执行中途 steer 纠偏、单独取消某个分支。
- **多领队原生 Swarm 叠加**：`mode: "native"` 可同时派出多个领队，每个领队内部再跑 Kimi 原生 `agentSwarm`，并把子智能体进度实时汇总到 DeepSeek。

> 后续规划与脑洞清单见 [docs/ROADMAP.md](./docs/ROADMAP.md)。

## 前置条件

- **DeepSeek Harness** `>=0.1.7-rc.1 <0.5.0-0`（已在桌面版 `0.4.0-rc.1` 验证），Node `^22.19.0 || >=24.0.0`。
- **Kimi.app** 已安装并**正在运行**，本地守护进程已启用（默认启用）。插件通过 `127.0.0.1` 上的 `control.v1` WebSocket 协议连接。

## 安装

插件全部为纯 JavaScript（Host 端原生 ESM + 预构建的 lazy-CJS 浏览器端代码），**没有任何 `prepare`/`prepack` 构建脚本**，安装时不会触发 pnpm 构建审批。

### 方式 A：在 DeepSeek 应用内直接安装（推荐）

1. 打开 **DeepSeek Harness → 插件（Plugins）→ 添加插件（Add plugin）**。
2. 粘贴下面任一地址并确认安装：
   - Release 预构建压缩包（推荐）：
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.4.0/dsh-kimi-work-connector-0.4.0.tgz`
   - GitHub 仓库地址：
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector`
     或 `github:Ziqian-Huang0607/dsh-kimi-work-connector`
3. 按提示重启 DeepSeek Harness（或手动重启应用）以加载插件层。

### 方式 B：使用 DSH 命令行

```bash
dsh plugin --profile desktop add https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.4.0/dsh-kimi-work-connector-0.4.0.tgz
# 或直接从 GitHub 源码安装：
dsh plugin --profile desktop add github:Ziqian-Huang0607/dsh-kimi-work-connector
```

## 使用方法

先确保 **Kimi.app 正在运行**。

**直接用 Kimi 模型聊天**：在 DeepSeek 模型选择器里选 **Kimi Work** 分组下的模型（例如 `k3d2-flash`）。

**让 DeepSeek 模型指挥 Kimi Swarm**（请保持选择 DeepSeek 模型，这样 DeepSeek 才能调用 `kimi_swarm` 等工具）：

- **并行调研 + 综合**：「用 `kimi_swarm` parallel 模式派 3 个 `researcher`（并发 3）分别调研缓存、数据库索引、CDN 方案，最后综合成一份建议。」
- **多角色 DAG 评审**：「用 `kimi_swarm` DAG 模式：两个并行 worker 分别用 `security` 和 `tester` 角色评审方案，第三个 `architect` worker 设置 `depends_on` 依赖前两个，输出加固后的架构设计。」
- **多轮辩论 + 裁判**：「用 `kimi_swarm` 的 `debate` 模式（`rounds: 2`），让 `skeptic`、`architect`、`implementer` 三个角色辩论小团队该用微服务还是模块化单体，最后由裁判给出结论。」
- **流水线接力**：「用 `kimi_swarm` 的 `pipeline` 模式分 3 个阶段：先写需求大纲，再按大纲写 TypeScript 实现，最后由 `tester` 角色补齐测试。」
- **原生多领队 Swarm**：「用 `kimi_swarm` 的 `native` 模式派 2 个领队任务，让每个领队各自派出 Kimi 原生 subagent swarm。」
- **中途转向 / 查询 / 取消**：「查一下 `kimi_swarm_status` 里正在跑的 swarm，用 `kimi_swarm_control` 让还没写完的那个 worker 直接收尾。」也可以到 **设置 → Kimi Work → Swarm 看板** 操作。

## 设置与安全

- **仅限回环地址**：Kimi 控制 WebSocket 必须是 `ws://` 且主机名为 `127.0.0.1` / `localhost` / `::1`。
- **令牌保护**：默认每次连接/重连从 Kimi `state-root.lock` 读取令牌，不落盘、不出现在 HTTP 响应、工具输出或日志中；手动覆盖的令牌只存于 Host 本地 `0600` 文件。
- **自动批准范围**：只对插件自己创建/分叉且处于活跃执行租约期内的会话自动确认工具确认弹窗；不回答 `question` / `plan-review`；收到不支持的服务端主动 RPC 请求会回复 JSON-RPC `-32601` 错误，避免守护进程挂起等待。
- **HTTP 接口**：`/plugins/dsh-kimi-work-connector/api/*`（含 `GET /swarms` 与 `POST /swarms/control`），带 Origin 校验、方法校验和请求体大小上限。

## 卸载

在应用内通过 **插件 → 我的插件 → 卸载** 操作，或执行 `dsh plugin --profile desktop remove dsh-kimi-work-connector`，然后重启 DeepSeek Harness。本地设置与 swarm 快照位于 `$DSH_HOME/kimi-work-connector/`，可手动删除。

## 开发与测试

```bash
npm test   # 基于 Node 内置 node:test，无第三方依赖
```

## License

MIT
