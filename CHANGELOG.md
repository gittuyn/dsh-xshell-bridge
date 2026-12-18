# Changelog

All notable changes to `dsh-xshell-bridge` will be documented in this file.

## [1.0.0] - 2026-12-18

### Added
- Unified **DeepSeek Harness (DSH)** bundle plugin (`package.json`, `cordis.patch.yml`, `plugin/index.js`, `plugin/client.js`) with zero external npm dependencies and zero build step.
- Native DSH tool registration (`xshell_list_sessions`, `xshell_read_output`, `xshell_exec`, `xshell_send_keys`, `xshell_policy_check`) plus standalone stdio MCP server (`src/mcp-server.cjs`) for Antigravity, Cursor, and other MCP clients.
- Tabbed DSH control panel (Overview & Sessions, AI Safety Review with DSH model & reasoning effort picker, DingTalk card/text-reply approval setup, and Xshell 8 mount guide).
- On-demand local compilation of `native/ApprovalDialog.cs` via Windows built-in `.NET Framework 4` `csc.exe` with SHA-256 caching (zero opaque `.exe` binaries shipped in Git/npm).
- Automatic syncing of `bridge-root.txt` and stable `%LOCALAPPDATA%\dsh-xshell-bridge\dsh-xshell-agent.js` so Xshell 8 toolbar shortcuts survive plugin upgrades.
- DSH browser-session authentication guard (`connection.browserAuth.isAuthenticated`) and same-origin protection on all control panel HTTP routes.
- Full bilingual documentation (`README.md`, `README.zh.md`), `SECURITY.md`, DingTalk guides, and GitHub Actions CI/Release workflows.
