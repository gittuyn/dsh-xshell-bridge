# dsh-xshell-bridge

English | [简体中文](./README.zh.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#requirements)
[![Node.js: >=20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](#requirements)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#architecture)

A **compliant, zero-dependency Windows Xshell 8 SSH & Bastion Bridge** for **DeepSeek Harness (DSH)** and MCP clients (Antigravity, Cursor, Claude Desktop, etc.).

Let AI agents inspect, diagnose, and safely operate remote Linux servers through your **already-authenticated official Xshell 8 tabs**—preserving bastion SSO clients, MFA, and corporate audit trails intact—backed by a fail-closed command policy engine, optional AI safety review, Windows TopMost approval popups, and DingTalk remote approval.

---

## Highlights

- **Zero Intrusion into Bastion & Xshell 8**: Works with any bastion client that launches official Xshell 8 (e.g., Mingyu / JumpServer / Qizhi / direct SSH). Never extracts or stores SSH/bastion credentials.
- **One-Click DSH Bundle Plugin + Standalone MCP Server**:
  - Install into DSH directly via `dsh-market` / `dsh plugin add` to get 5 native tools, a tabbed control panel (Overview, AI Safety Review, DingTalk Approval, Xshell Mount Guide), and the DSH AI review host automatically.
  - Keeps `src/mcp-server.cjs` and CLI (`bin/dsh-xshell.cmd`) for Antigravity, Cursor, or any stdio MCP client.
- **3-Layer Fail-Closed Safety Model & 3 Review Modes**:
  1. **Lexical Policy Engine** (`src/policy-engine.cjs`): Auto-allows read-only diagnostics and low-risk routine operations (or strict read-only via `policy-overrides.json`). High-risk/destructive operations (`rm`, `dd`, `systemctl`, `kill`, `reboot`, `chmod`/`chown`, `mv`, `sed -i`, K8s/Docker mutations, etc.) always require review/approval.
  2. **Three Configurable Review Modes** (`src/ai-review.cjs`): Switch live in the plugin panel between **AI Auto Review (`ai`)** (reviews flagged commands with the calling DSH session model, a fixed DSH model with reasoning-effort picker, or local Ollama, and surfaces the AI's brief risk explanation in approvals), **Manual Review (`manual`)** (always prompts human approval with humanized explanations), and **Full Permission (`full`)** (direct execution for trusted dev/test hosts while retaining multi-session isolation). Any AI error, timeout, or invalid output fails closed to human approval.
  3. **Dual-Channel Human Approval**:
     - **Windows TopMost Dialog**: Shipped as auditable C# source (`native/ApprovalDialog.cs`), compiled locally on demand via built-in `.NET Framework 4` `csc.exe` (no opaque `.exe` binaries in the repo). Defaults focus to **Deny (Esc)** with a 450 ms accidental-click lock and auto-deny countdown.
     - **DingTalk Remote Approval**: Supports both Interactive Cards (compact 3-line scrollable command box with zero top whitespace + Approve/Deny buttons) and zero-template Text Reply mode over DingTalk Stream WebSocket (no public IP required), plus built-in DSH-IM `DWClient` callback relay so approvals always succeed on the first click even when sharing an AppKey with DSH-IM. First decision wins across PC and DingTalk.
- **Multi-Session Fail-Closed Isolation**: Binds to a single tab's identity snapshot (`RemoteAddress`, `RemotePort`, `SessionName`, `Path`, `TabText`), stops immediately on disconnect or tab change, and rejects ambiguous calls (`AMBIGUOUS_SESSION`) when 2+ tabs are active without an explicit `sessionId`.
- **Embedded Terminal View**: Stream real-time ANSI color output into DSH's terminal panel (`dsh-xshell attach`) and take over manually anytime (`Ctrl+]` detaches the view without closing Xshell).

---

## Requirements

- **OS**: Windows 10 / 11 (for Xshell 8 and Windows approval dialog; the DSH plugin loads safely and degrades gracefully on macOS/Linux).
- **Xshell 8** (official client).
- **Node.js >= 20** (bundled inside DSH Desktop or installed standalone).

---

## Installation

### Option 1: Install in DeepSeek Harness (Recommended)

- **Via `dsh-market` (DSH Desktop & `dsh web`)**:
  Open **Plugins → Plugin Market**, search **`dsh-xshell-bridge`**, click **Install**, and enable.
- **Via DSH UI (npm package or `.tgz`)**:
  Open **Plugins → Add Plugin**, enter `dsh-xshell-bridge`, click **Install**, and enable.
- **Via CLI (`dsh web`)**:
  ```bash
  dsh plugin --profile web add dsh-xshell-bridge
  ```

After enabling and reloading DSH:
1. Open the **Xshell Bridge** panel in the sidebar or Settings.
2. Go to the **Xshell Mount Guide** tab and copy the auto-synced stable script path:
   ```text
   %LOCALAPPDATA%\dsh-xshell-bridge\dsh-xshell-agent.js
   ```
3. In **Xshell 8**: **View → Quick Command Bar** → right-click → **Add** → Action: **Run Script** → paste the path above → name it `Mount to DSH`.
4. Open any Linux SSH session in Xshell 8 (via your bastion or directly), click **Mount to DSH**, and ask your DSH agent to inspect or manage the server!

> Because the script is automatically synced to `%LOCALAPPDATA%\dsh-xshell-bridge\dsh-xshell-agent.js` together with `bridge-root.txt`, your Xshell toolbar button continues to work seamlessly across plugin upgrades.
>
> **Closing Xshell tabs / window**: While an Xshell 8 script is running, Xshell blocks closing the tab or main window. Click **Detach / Detach All** in the DSH plugin panel, run `dsh-xshell detach --all` (or bind `bin\detach-all-hidden.vbs` to an Xshell Quick Command "Launch Application" button via `wscript.exe`), disconnect SSH (`exit` / `Ctrl+D`), or use **Tools → Script → Cancel**.

### Option 2: Standalone MCP Server (Antigravity / Cursor / Claude Desktop)

Clone or install globally (`npm install -g dsh-xshell-bridge`), then register the stdio MCP server:

```json
{
  "mcpServers": {
    "xshell-bastion": {
      "command": "node",
      "args": ["<PATH_TO_DSH_XSHELL_BRIDGE>\\src\\mcp-server.cjs"]
    }
  }
}
```

For **Antigravity (`agy` CLI)**, run the bundled helper (or click **Sync Antigravity** in the DSH plugin panel):

```powershell
node "<PATH_TO_DSH_XSHELL_BRIDGE>\src\setup-antigravity.cjs"
```

---

## Exposed Tools

| Tool | Description | Approval Policy |
| :--- | :--- | :--- |
| `xshell_list_sessions` | List mounted Xshell 8 sessions (`sessionId`, `status`, `label`) | Auto-allowed (read-only) |
| `xshell_read_output` | Read recent full terminal output from Session Log (not truncated to viewport) | Auto-allowed (read-only) |
| `xshell_exec` | Run a single-line Linux command and return stdout/stderr + exit code | Policy-checked → AI Review → Human Approval |
| `xshell_send_keys` | Send control keys (`ctrl_c`, `q`, `enter`, etc.) or raw text | `ctrl_c` / `q` auto-allowed; others reviewed/approved |
| `xshell_policy_check` | Dry-run policy classification without executing anything | Auto-allowed (read-only) |

---

## Architecture

| Path | Role |
| :--- | :--- |
| `plugin/index.js`, `plugin/client.js` | Unified DSH plugin host (native tools, AI review host, authenticated webServer API) + zero-build tabbed React UI |
| `cordis.patch.yml` | DSH Cordis bundle patch manifest |
| `xshell/dsh-xshell-agent.js` | Pure ES3 ASCII JScript for Xshell 8 official scripting engine (zero external deps, fail-closed identity check) |
| `src/bridge-daemon.cjs` | Local `127.0.0.1` token-authenticated daemon (Session Log UTF-16LE/UTF-8 tailing, SSE stream, sentinel exit-code extraction) |
| `src/policy-engine.cjs` | Fail-closed POSIX shell lexer & command risk classifier |
| `src/ai-review.cjs` | Standalone AI safety reviewer (`session` / `fixed` / `ollama`) |
| `src/approval.cjs`, `native/ApprovalDialog.cs` | Dual-channel approval orchestrator + auditable C# WinForms TopMost dialog compiled locally on demand via `csc.exe` |
| `src/dingtalk-approval.cjs` | DingTalk Stream interactive card & text-reply remote approval engine |
| `src/mcp-server.cjs` | Standalone stdio JSON-RPC 2.0 MCP server |
| `src/attach-cli.cjs`, `bin/dsh-xshell.cmd` | Interactive DSH terminal panel attach client & maintenance CLI |

---

## Configuration & Guides

- **Custom Policy Overrides**: Copy `policy-overrides.example.json` to `policy-overrides.json` in the package directory (or `%LOCALAPPDATA%\dsh-xshell-bridge\policy-overrides.json`) to switch to `strict-readonly` or customize `extraReadonlyCommands` / `forceApprovalCommands`.
- **DingTalk Remote Approval**: Configure visually in the **DingTalk Approval** tab, or follow [DINGTALK_APPROVAL.md](./DINGTALK_APPROVAL.md) and [DINGTALK_APPROVAL_AI_RUNBOOK.md](./DINGTALK_APPROVAL_AI_RUNBOOK.md). The ready-to-import 3-line scrolling card schema is in [templates/dingtalk-card-template-scroll3.json](./templates/dingtalk-card-template-scroll3.json).
- **Security Architecture**: See [SECURITY.md](./SECURITY.md).

---

## CLI Quick Reference

```bat
:: Check Bridge, DingTalk, AI review, and mounted Xshell sessions
dsh-xshell status

:: Attach an interactive ANSI terminal view inside DSH Terminal Panel (Ctrl+] to detach view)
dsh-xshell attach

:: Detach an active Xshell tab cleanly (or detach all tabs so Xshell can close immediately)
dsh-xshell detach
dsh-xshell detach --all

:: Preview Windows TopMost approval dialog (executes nothing remotely)
dsh-xshell test-popup

:: Configure and test AI safety review
dsh-xshell ai-review-init --mode=session
dsh-xshell ai-review-reload
dsh-xshell test-ai-review "systemctl restart nginx"

:: Configure and test DingTalk remote approval
dsh-xshell dingtalk-init
dsh-xshell dingtalk-reload
dsh-xshell test-dingtalk --long
```

---

## Development & Testing

```bash
npm run check
npm test
```

## License

[MIT](./LICENSE)
