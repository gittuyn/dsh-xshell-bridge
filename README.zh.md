# dsh-xshell-bridge

[English](./README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#环境要求)
[![Node.js: >=20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](#环境要求)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#目录结构)

面向 **DeepSeek Harness (DSH)** 与 MCP 客户端（Antigravity、Cursor、Claude Desktop 等）的 **Windows Xshell 8 堡垒机 / SSH 合规安全桥接插件**。

零侵入复用你已经通过堡垒机或直连打开的**官方 Xshell 8 标签页**，完整保留企业堡垒机 SSO 客户端、MFA 与审计链路，同时提供 Fail-closed 命令安全策略引擎、可选 AI 自动安全审查、Windows 顶置防误触审批弹窗以及钉钉远程审批。

---

## 核心特性

- **零侵入堡垒机与 Xshell 8**：兼容各类通过官方 Xshell 8 拉起的企业堡垒机（如明御、JumpServer、齐治、行云管家等）及普通直连 SSH，绝不窃取、拦截或存储任何堡垒机/SSH 凭据。
- **DSH 一体化插件 + 独立 MCP Server 双形态**：
  - 通过 `dsh-market` 或 DSH 插件页一键安装，开箱自动注册 5 个原生工具、内置可视化控制面板（概览与会话、AI 安全审查、钉钉审批、Xshell 挂载指引）与 AI 审查宿主，**零手动改配置**。
  - 同时保留标准 stdio MCP 服务（`src/mcp-server.cjs`）与统一命令行（`bin/dsh-xshell.cmd`），支持 Antigravity、Cursor 等外部客户端接入。
- **三层 Fail-closed 安全防线与三种审查模式**：
  1. **词法级命令策略引擎**（`src/policy-engine.cjs`）：默认高危拦截模式自动放行只读诊断与低风险常规操作（可通过 `policy-overrides.json` 切换为严格只读模式）；删除、重启、停服、权限/网络/防火墙变更、K8s/Docker 变更等高危操作必须进入审查与审批。
  2. **三种可热切换的审查模式**（`src/ai-review.cjs`）：可在插件面板随时切换 **AI 自动审查（`ai`）**（支持跟随当前 DSH 会话模型、指定 DSH 模型与思考强度或本地 Ollama，并在转人工时直接展示 AI 的简明中文风险判断说明）、**手动审查（`manual`）**（高危命令直接弹窗/发钉钉并展示可读中文风险说明）或 **完全权限（`full`）**（面向受信任测试环境的免审查直接执行，仍保留多标签防串台保护）；AI 审查任何超时、异常、截断或无法解析输出一律 **fail-closed 转人工审批**。
  3. **本机弹窗 + 钉钉双通道人工审批**：
     - **Windows 顶置审批弹窗**：仓库只分发可审计的 C# 明文源码（`native/ApprovalDialog.cs`），首次使用时调用 Windows 原生 `.NET Framework 4` `csc.exe` 在本机按需编译并按 SHA-256 缓存到 `%LOCALAPPDATA%\dsh-xshell-bridge\bin\`（零黑盒 `.exe` 二进制）。默认焦点在「拒绝 (Esc)」，450ms 防误触锁定，超时自动拒绝。
     - **钉钉 Stream 远程审批**：无需公网 IP，支持「互动卡片按钮（命令区 3 行动态滑动、无顶部空白 + AI 简要判断 4 行展示）」与「纯文本验证码回复（免建卡片模板）」双模式，并内置 DSH-IM `DWClient` 回调协同转发与 WebSocket 活性看门狗，与 DSH 钉钉机器人共用 AppKey 时也能**首次点击立即生效**；电脑端与钉钉端并行竞速，先操作生效，另一端自动关闭/更新状态。
- **多会话 Fail-closed 防串台**：严格绑定单标签会话身份快照，断连、切页、关页立即熔断停止且绝不重放命令；同时挂载 ≥2 个会话时未显式指定 `sessionId` 直接返回 `AMBIGUOUS_SESSION` 拦截。
- **嵌入式终端查看与手动接管**：可在 DSH Terminal Panel 中运行 `dsh-xshell attach` 实时观看带色 ANSI 输出并随时手动接管输入（按 `Ctrl+]` 仅退出查看视图，不关闭 Xshell）。

---

## 环境要求

- **操作系统**：Windows 10 / 11（运行 Xshell 8 与 Windows 审批弹窗；非 Windows 平台下 DSH 插件会安全降级，不会影响宿主启动）。
- **Xshell 8**（官方客户端）。
- **Node.js >= 20**（DSH 桌面端已内置，或单独安装）。

---

## 快速安装

### 方式一：在 DeepSeek Harness (DSH) 中一键安装（推荐）

- **通过 `dsh-market` 插件市场（桌面端 / `dsh web` 均适用）**：
  打开 **插件 → 插件市场**，搜索 **`dsh-xshell-bridge`**，点击 **安装** 并启用。
- **通过 DSH 插件页安装 npm 包或 `.tgz`**：
  打开 **插件 → 添加插件**，输入 `dsh-xshell-bridge`，点击 **安装** 并立即启用。
- **通过命令行（`dsh web`）**：
  ```bash
  dsh plugin --profile web add dsh-xshell-bridge
  ```

启用后只需一次性绑定 Xshell 8 快捷按钮：
1. 在 DSH 侧边栏或设置中打开 **「Xshell 堡垒机」** 控制面板。
2. 切到 **「Xshell 挂载指引」** 页签，复制自动同步的稳定脚本路径：
   ```text
   %LOCALAPPDATA%\dsh-xshell-bridge\dsh-xshell-agent.js
   ```
3. 打开 **Xshell 8** → **查看(V) → 快速命令栏(Q)** → 右键 **添加** → 操作类型选 **运行脚本** → 粘贴上方路径，名称填 `挂载到DSH` 并保存。
4. 通过堡垒机或直连 SSH 打开目标 Linux 会话后，点击 **`挂载到DSH`** 按钮，即可在 DSH 对话中让 AI 排查或安全操作远端主机。

> 插件每次启动都会自动同步 `%LOCALAPPDATA%\dsh-xshell-bridge\dsh-xshell-agent.js` 与 `bridge-root.txt`，后续在 `dsh-market` 一键升级插件后，Xshell 按钮无需重新绑定。
>
> **如何正常关闭标签页与退出 Xshell**：Xshell 8 运行内置脚本期间会拦截关闭标签页或主窗口。关闭前在 DSH 插件面板点击 **「解除挂载 / 全部解除挂载」**、运行 `dsh-xshell detach --all`（或在 Xshell 快速命令栏以「启动应用程序」绑定 `wscript.exe` + `bin\detach-all-hidden.vbs`）、断开 SSH（`exit` / `Ctrl+D`），或点击菜单 **工具 → 脚本 → 取消** 即可在 45ms 内安全释放。

### 方式二：作为独立 MCP Server 接入 Antigravity / Cursor / Claude Desktop

在对应客户端的 MCP 配置中添加 stdio 服务：

```json
{
  "mcpServers": {
    "xshell-bastion": {
      "command": "node",
      "args": ["<安装目录>\\src\\mcp-server.cjs"]
    }
  }
}
```

如果使用 **Antigravity (`agy` CLI)**，可直接运行自动配置脚本（或在 DSH 插件面板点击 **「同步 Antigravity」**）：

```powershell
node "<安装目录>\src\setup-antigravity.cjs"
```

---

## 内置工具说明

| 工具名 | 作用 | 安全放行规则 |
| :--- | :--- | :--- |
| `xshell_list_sessions` | 查看已挂载的 Xshell 8 会话列表与在线状态 | 只读自动放行 |
| `xshell_read_output` | 读取近期完整终端输出（基于 Session Log，无可视区截断） | 只读自动放行 |
| `xshell_exec` | 在远端 Linux Shell 执行单行命令并返回输出与退出码 | 策略分级 → 可选 AI 审查 → 人工弹窗/钉钉审批 |
| `xshell_send_keys` | 发送控制键（`ctrl_c`、`q`、`enter` 等）或原始文本 | `ctrl_c` / `q` 自动放行，其余经审查/审批 |
| `xshell_policy_check` | 预检命令风险分类（不实际执行） | 只读自动放行 |

---

## 目录结构

| 路径 | 作用 |
| :--- | :--- |
| `plugin/index.js`、`plugin/client.js` | DSH 一体化插件宿主（原生工具、AI 审查宿主、带鉴权面板 API）与零构建多页签控制面板 |
| `cordis.patch.yml` | DSH Cordis Bundle 挂载声明 |
| `xshell/dsh-xshell-agent.js` | Xshell 8 官方内置脚本（纯 ES3 ASCII JScript，动态读取 `bridge-root.txt`，断连/串台自动熔断） |
| `src/bridge-daemon.cjs` | 本机 `127.0.0.1` 随机 Token 鉴权守护进程（Session Log 实时 tail、SSE 推流、哨兵提取） |
| `src/policy-engine.cjs` | Fail-closed Linux 命令词法分析与风险分级引擎 |
| `src/ai-review.cjs` | AI 自动安全审查客户端（支持 `session` / `fixed` / `ollama`） |
| `src/approval.cjs`、`native/ApprovalDialog.cs` | 双通道审批编排器与按需本地编译的 C# Windows 顶置审批窗 |
| `src/dingtalk-approval.cjs` | 钉钉 Stream 互动卡片与纯文本回复远程审批引擎 |
| `src/mcp-server.cjs` | 标准 stdio JSON-RPC 2.0 MCP 服务 |
| `src/attach-cli.cjs`、`bin/dsh-xshell.cmd` | DSH 终端附着客户端与统一维护命令行 |
| `templates/dingtalk-card-template-scroll3.json` | 钉钉 3 行命令滑动审批卡片标准模板（已脱敏） |

---

## 进阶配置与文档

- **自定义策略覆盖**：复制 `policy-overrides.example.json` 为 `policy-overrides.json`，按需切换 `strict-readonly` 或配置 `extraReadonlyCommands` / `forceApprovalCommands`。
- **钉钉远程审批配置**：可直接在插件面板「钉钉审批」页签可视化完成，或参考 [DINGTALK_APPROVAL.md](./DINGTALK_APPROVAL.md) 与 [DINGTALK_APPROVAL_AI_RUNBOOK.md](./DINGTALK_APPROVAL_AI_RUNBOOK.md)。
- **安全边界与威胁模型**：详见 [SECURITY.md](./SECURITY.md)。

---

## 常用维护命令

```bat
:: 查看 Bridge、钉钉、AI 审查与已挂载会话状态
dsh-xshell status

:: 在 DSH 终端面板中嵌入查看与手动接管（Ctrl+] 退出视图）
dsh-xshell attach

:: 主动解除当前 Xshell 标签页挂载（或一键解除全部挂载以便关闭 Xshell）
dsh-xshell detach
dsh-xshell detach --all

:: 预览 Windows 审批弹窗（不执行任何远端命令）
dsh-xshell test-popup

:: AI 审查配置与测试
dsh-xshell ai-review-init --mode=session
dsh-xshell ai-review-reload
dsh-xshell test-ai-review "systemctl restart nginx"

:: 钉钉审批配置与测试
dsh-xshell dingtalk-init
dsh-xshell dingtalk-reload
dsh-xshell test-dingtalk --long
```

---

## 本地开发与测试

```bash
npm run check
npm test
```

## 开源协议

本项目基于 [MIT](./LICENSE) 协议开源。
