# DSH Kimi Work 连接器

[English](./README.md) | 中文

将 **DeepSeek Harness**（`dsh` / DeepSeek 桌面应用）连接到本机的 **Kimi Work** 应用（`Kimi.app` / daimon）。这是一个原生 DSH Bundle 插件，支持**在聊天模型下拉列表中直接选择 Kimi 模型**，并内置设置页面、模型工具以及原生 `kimi-work` 子智能体提供方（subagent provider）。

## 功能一览

- **聊天模型选择器中的 Kimi 模型**（原生 `ctx.llm` LLM 适配器，v0.2.0+）：
  - 通过 `ctx.llm.registerAdapter` 注册提供方 **Kimi Work**（`kimi-work`），本地 Kimi Work 的模型（如 `k3-agent`、`k3d2-flash`、`k3d1-agent`、`k2d8-preview` 等）会以 **Kimi Work** 分组直接出现在 DeepSeek 模型下拉列表中，无需填写 API Key（使用本机已运行的 Kimi Work 与账号）。
  - 选中 Kimi 模型后，对话由 **Kimi.app 内的 Kimi Work 自身智能体循环与工具**执行，思考过程和正文流式返回 DeepSeek 聊天界面。
  - 支持按模型选择推理强度（`Low` / `High` / `Max`）。
  - 每次模型调用在 Kimi 端使用临时对话（历史上下文自动打包进提示词），结束后**自动删除临时对话**，不会在 Kimi Work 侧边栏留下测试对话。
  - 注意：选中 Kimi 模型聊天时，使用的是 **Kimi Work 自身的工具**，而非 DeepSeek 侧的自定义工具。若希望 DeepSeek 自己的工具循环调用 Kimi（或混用 DSH 工具），请保持选择 DeepSeek 模型并让它调用下方的 `kimi_work_*` 工具或 `subagent_kimi_work`。
- **DeepSeek 应用内的「设置 → Kimi Work」页面**（支持中英文）：
  - 实时连接状态、端点地址和可用 Kimi 模型列表
  - 默认模型别名、思考强度（`low` / `high` / `max`）、单轮超时、会话连续对话开关、默认工作目录
  - 高级本地连接覆盖（数据目录、Agent ID、手动 `ws://` 地址与令牌）以及「测试连接」按钮
- **4 个模型可调用工具**：
  | 工具 | 作用 |
  |---|---|
  | `kimi_work_ask` | 向 Kimi Work 发送提示词/任务并等待回复。默认在同一个 DeepSeek 会话内延续同一个 Kimi 对话；支持指定 `conversation_key`、`workspace`、`model`、`thinking`、`timeout_ms`，或 `ephemeral`（回复后自动删除临时会话）。 |
  | `kimi_work_status` | 查看连接状态、Kimi 守护进程端点、可用模型和正在进行的轮次。 |
  | `kimi_work_conversations` | 列出最近的 Kimi 会话（`action: "list"`）或读取指定会话消息（`action: "messages"` + `conversation_key`）。 |
  | `kimi_work_cancel` | 取消正在运行的 Kimi 轮次（按 `conversation_key` 或当前会话映射）。 |
- **原生 `kimi-work` 子智能体提供方 + `subagent_kimi_work` 工具**：
  - 在 `ctx.subagents` 上注册 `kimi-work`。
  - 通过官方 `@deepseek-ai/dsh-tool-subagent` 暴露委派工具 `subagent_kimi_work`，DeepSeek 可以把自包含任务委派给 Kimi Work 并拿到标准结果。
  - 使用 DSH 标准子智能体参数结构：任务指令放在 `prompt` 字段（另附简短 `description`）。

## 前置条件

- **DeepSeek Harness** `>=0.1.7-rc.1 <0.5.0-0`（已在桌面版 `0.4.0-rc.1` 验证），Node `^22.19.0 || >=24.0.0`。
- **Kimi.app** 已安装并**正在运行**，本地守护进程已启用（默认启用）。插件通过 `127.0.0.1` 上的 `control.v1` WebSocket 协议连接。

## 安装

插件全部为纯 JavaScript（Host 端原生 ESM + 预构建的 lazy-CJS 浏览器端代码），**没有任何 `prepare`/`prepack` 构建脚本**，安装时不会触发 pnpm 构建审批。

### 方式 A：在 DeepSeek 应用内直接安装（推荐）

1. 打开 **DeepSeek Harness → 插件（Plugins）→ 添加插件（Add plugin）**。
2. 粘贴下面任一地址并确认安装：
   - Release 预构建压缩包（推荐，免 git clone、版本固定）：
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.2.0/dsh-kimi-work-connector-0.2.0.tgz`
   - GitHub 仓库地址：
     `https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector`
     或 `github:Ziqian-Huang0607/dsh-kimi-work-connector`
3. 按提示重启 DeepSeek Harness（或手动重启应用）以加载插件层。

### 方式 B：使用 DSH 命令行

`dsh` 随 DeepSeek Harness 一起提供（macOS 桌面版路径为 `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`）：

```bash
dsh plugin --profile desktop add https://github.com/Ziqian-Huang0607/dsh-kimi-work-connector/releases/download/v0.2.0/dsh-kimi-work-connector-0.2.0.tgz
# 或直接从 GitHub 源码安装：
dsh plugin --profile desktop add github:Ziqian-Huang0607/dsh-kimi-work-connector
```

检查合成后的配置：

```bash
dsh --profile desktop --dump-config
```

其中应能看到 `kimi-work-connector` 和 `kimi-work-subagent-tool` 两个条目。

## 使用方法

先确保 **Kimi.app 正在运行**。

**直接用 Kimi 模型聊天**：在 DeepSeek 聊天输入框旁点击模型选择器，在 **Kimi Work** 分组下选择模型（例如 `k3d2-flash` 速度快，`k3-agent` 适合复杂任务）。

**让 DeepSeek 模型调用 Kimi**：在对话中用自然语言提出需求，例如：

- 「用 `kimi_work_ask` 让 Kimi Work 帮我审查 `/Users/me/project/src/auth.ts` 并总结问题。」
- 「调用 `kimi_work_status` 看看当前有哪些可用的 Kimi 模型。」
- 「用 `subagent_kimi_work` 把这个调研任务委派给 Kimi Work。」

会话连续性：
- 默认开启连续对话：同一个 DeepSeek 会话里多次调用 `kimi_work_ask` 会复用同一个 Kimi 对话。
- 想接着特定对话传 `conversation_key`；想每次开新对话传 `continue_conversation: false`；临时任务可用 `ephemeral: true` 自动清理 Kimi 端临时会话。

## 设置与安全

- **仅限回环地址**：Kimi 控制 WebSocket 必须是 `ws://` 且主机名为 `127.0.0.1` / `localhost` / `::1`，非回环地址直接拒绝，防止控制令牌外发。
- **令牌保护**：
  - 默认不在插件里保存令牌——每次连接/重连都从 Kimi 的 `state-root.lock`（或 `runner.state.json`）重新读取，因此 Kimi 重启后端口和令牌变化也能自动恢复。
  - 若在设置中手动填写令牌覆盖，令牌只保存在 Host 本地 `$DSH_HOME/kimi-work-connector/settings.json`（权限 `0600`）。
  - 令牌**绝不会**出现在 `/api/settings`、`/api/status` 响应、工具输出或错误日志中（错误信息也会做脱敏处理）。设置页只显示是否已配置令牌，不回填密码框。
- **HTTP 接口**：挂在 DSH 的 `ctx.webServer` 下 `/plugins/dsh-kimi-work-connector/api/*`，沿用宿主默认鉴权，并做请求方法校验、64 KB 体积上限和 Origin 校验（仅允许本地回环、同主机或 `dsh-app://` 桌面协议）。
- **数据流向**：发送给 `kimi_work_*` 工具的内容会从 DeepSeek 发往本机 `127.0.0.1` 上的 Kimi 守护进程，再由 Kimi 使用你自己的 Kimi 账号调用模型——与你在 Kimi Work 里直接输入一致。

## 卸载

在应用内通过 **插件 → 我的插件 → 卸载** 操作，或使用命令行：

```bash
dsh plugin --profile desktop remove dsh-kimi-work-connector
```

卸载后重启 DeepSeek Harness。本地设置与映射缓存位于 `$DSH_HOME/kimi-work-connector/`（默认 `~/.dsh/kimi-work-connector/`），可按需手动删除。非临时模式创建的对话会保留在 Kimi 历史记录中；子智能体结束/销毁时默认取消正在运行的轮次（不删除会话），方便你在 Kimi Work 中回看。

## 开发与测试

```bash
npm test   # 基于 Node 内置 node:test，无第三方依赖
```

## License

MIT
