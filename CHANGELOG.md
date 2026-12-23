# Changelog

All notable changes to `dsh-xshell-bridge` will be documented in this file.

## [1.2.0] - 2026-12-23

### Added
- **Three Security Review Modes (`reviewMode`)**: switch seamlessly in the DSH plugin panel between **AI Auto Review (`ai`)**, **Manual Review (`manual`)**, and **Full Permission (`full`)** (direct execution with multi-session guard retained), hot-reloaded without restarting Bridge.
- **Human-Readable AI Judgment Reason**: escalated approvals now display the AI reviewer's concise Chinese risk explanation (or humanized policy explanation in manual/fallback mode) in both DingTalk cards and Windows approval popups instead of raw policy codes.
- **DSH-IM DingTalk Callback Relay (`DWClient` non-destructive hook + `POST /api/dingtalk/callback`)**: eliminates multi-click retries when sharing the same DingTalk AppKey with DSH-IM, combined with a concurrent `connectStream` mutex and WebSocket activity watchdog.
- **Improved DSH AI Review Host**: sends schema-compliant DSH `UserMessage` payloads, automatically retries once without explicit `reasoningEffort` if a provider rejects it, and falls back to DSH's default model (`agentDefaultModel`) when invoked from external MCP clients in `session` mode.
- **DingTalk Card Template Layout & Editor Shortcuts**: updated `templates/dingtalk-card-template-scroll3.json` (`containerHeight=0`, `scrollAreaHeight` bound to `commandHeight`, `maxHeight=72`, zero margin, 4-line reason) to remove top blank padding in the command scroll box, plus direct template editor links in the panel and `DINGTALK_APPROVAL.md`.

## [1.1.0] - 2026-12-19

### Added
- **One-click session detach & detach-all** to cleanly release Xshell 8 tabs and exit Xshell 8 while mount scripts are running:
  - `POST /api/sessions/detach-all` in `src/bridge-daemon.cjs`
  - `dsh-xshell detach --all` / `dsh-xshell detach-all` in `src/attach-cli.cjs`
  - Silent helper `bin/detach-all-hidden.vbs` bindable to an Xshell 8 Quick Command ("Launch Application") button
  - Per-session **Detach** and **Detach All** buttons + close-tab guide in the DSH plugin panel (`plugin/index.js`, `plugin/client.js`)
- Improved multi-path `DSH_HOME` candidate probing (non-secret hints only) with diagnostic `searchedPaths` in DingTalk auto-detection.
- Added 180×180 PNG storefront icon (`assets/icon-180.png`) for `dsh-market` / `awesome-dsh-plugin`.

## [1.0.0] - 2026-12-18

### Added
- Unified **DeepSeek Harness (DSH)** bundle plugin (`package.json`, `cordis.patch.yml`, `plugin/index.js`, `plugin/client.js`) with zero external npm dependencies and zero build step.
- Native DSH tool registration (`xshell_list_sessions`, `xshell_read_output`, `xshell_exec`, `xshell_send_keys`, `xshell_policy_check`) plus standalone stdio MCP server (`src/mcp-server.cjs`) for Antigravity, Cursor, and other MCP clients.
- Tabbed DSH control panel (Overview & Sessions, AI Safety Review with DSH model & reasoning effort picker, DingTalk card/text-reply approval setup, and Xshell 8 mount guide).
- On-demand local compilation of `native/ApprovalDialog.cs` via Windows built-in `.NET Framework 4` `csc.exe` with SHA-256 caching (zero opaque `.exe` binaries shipped in Git/npm).
- Automatic syncing of `bridge-root.txt` and stable `%LOCALAPPDATA%\dsh-xshell-bridge\dsh-xshell-agent.js` so Xshell 8 toolbar shortcuts survive plugin upgrades.
- DSH browser-session authentication guard (`connection.browserAuth.isAuthenticated`) and same-origin protection on all control panel HTTP routes.
- Full bilingual documentation (`README.md`, `README.zh.md`), `SECURITY.md`, DingTalk guides, and GitHub Actions CI/Release workflows.
