# Security Policy

`dsh-xshell-bridge` bridges AI agents to already-authenticated Xshell 8 SSH sessions on Windows. Because remote shells are security-sensitive, every layer is designed **fail-closed**.

## Security Boundaries & Architecture

1. **Zero Intrusion into Bastion / Xshell Authentication**
   - Uses only official Xshell 8 scripting (`xsh.Session` / `xsh.Screen` / Session Log) on tabs that you explicitly mount.
   - Never intercepts, extracts, or stores bastion or SSH credentials.
   - Immediately stops (`DISCONNECTED` / `IDENTITY_CHANGED`) if a mounted tab disconnects or changes host/session identity, and never replays pending commands.

2. **Loopback-Only Local Services with Random Token Auth**
   - `src/bridge-daemon.cjs` binds exclusively to `127.0.0.1` and requires a per-process random 48-hex `X-DSH-Bridge-Token` stored in `%LOCALAPPDATA%\dsh-xshell-bridge\runtime.json` (`0600`).
   - The DSH AI review host in `plugin/index.js` binds exclusively to `127.0.0.1` on an ephemeral port and requires a per-process 64-hex `Bearer` token stored in `%LOCALAPPDATA%\dsh-xshell-bridge\review-host.json` (`0600`).
   - All DSH `webServer` control panel routes verify the host's signed DSH browser session (`connection.browserAuth.isAuthenticated`) when available and enforce same-origin checks on all `POST` mutations.

3. **No Precompiled Opaque Executables**
   - No `.exe` binary is committed to Git or published to npm.
   - The Windows TopMost approval dialog is shipped as auditable C# source (`native/ApprovalDialog.cs`) and compiled locally on demand with Windows' built-in `.NET Framework 4` `csc.exe`, cached by SHA-256 hash under `%LOCALAPPDATA%\dsh-xshell-bridge\bin\`.
   - The approval popup defaults focus to **Deny (Esc)**, enforces a **450 ms accidental-click lock** on the Allow button, and **auto-denies on timeout**.

4. **Command Policy, AI Review, and Data Scope**
   - High-risk/destructive operations require approval (default `high-risk-only` mode; optional `strict-readonly` mode via `policy-overrides.json`).
   - When multiple Xshell tabs are mounted, omitting `sessionId` fails closed with `AMBIGUOUS_SESSION`.
   - **Review Modes & AI Safety Review (`ai-review.json`)**: Supports `manual` (default — human approval for flagged operations), `ai` (opt-in standalone review prompt with no chat history or tools, failing closed to human approval on any error/timeout/truncation), and `full` (opt-in direct execution for trusted dev/test hosts while preserving multi-session `AMBIGUOUS_SESSION` isolation).
   - **DingTalk Remote Approval (`dingtalk-approval.json`)**: Disabled unless explicitly enabled. Uses DingTalk official HTTPS/Stream endpoints (`https://api.dingtalk.com`), accepts decisions only from `allowedUserIds`, optionally relays matching `dsh-appr-*` callbacks received by DSH-IM's local `DWClient` over authenticated loopback `POST /api/dingtalk/callback`, and never reads DSH's `.credentials.yaml`. Local secrets remain strictly in `%LOCALAPPDATA%\dsh-xshell-bridge\dingtalk-approval.json` (`0600`).

## Reporting a Vulnerability

Please open a private security advisory on GitHub or report the issue without including live credentials, internal hostnames, or private IPs.
