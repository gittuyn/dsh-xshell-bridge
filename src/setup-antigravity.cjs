'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { syncRuntimeBridgeAssets } = require('./runtime.cjs');

const BRIDGE_ROOT = path.resolve(__dirname, '..');
const MCP_SCRIPT = path.join(BRIDGE_ROOT, 'src', 'mcp-server.cjs');
const ATTACH_CMD = path.join(BRIDGE_ROOT, 'bin', 'dsh-xshell.cmd');

function getRealHome() {
  const candidates = [process.env.USERPROFILE || '', os.homedir()];
  for (const c of candidates) {
    const m = /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(c);
    if (m) return m[1];
  }
  return os.homedir();
}

function getRuntimeDir(realHome) {
  const localAppData = process.env.LOCALAPPDATA || path.join(realHome, 'AppData', 'Local');
  return path.join(localAppData, 'dsh-xshell-bridge');
}

function findNodeExe(realHome) {
  const candidates = [];
  const dshRuntimes = path.join(realHome, '.dsh', 'dsh-runtimes');
  if (fs.existsSync(dshRuntimes)) {
    const stack = [dshRuntimes];
    while (stack.length > 0) {
      const dir = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (e.isFile() && e.name.toLowerCase() === 'node.exe') candidates.push(full);
      }
    }
  }

  const localAppData = process.env.LOCALAPPDATA || path.join(realHome, 'AppData', 'Local');
  candidates.push(
    path.join(localAppData, 'Programs', 'nodejs', 'node.exe'),
    'C:\\Program Files\\nodejs\\node.exe',
    process.execPath
  );

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return process.execPath;
}

function syncAgentHint(runtimeDir) {
  const res = syncRuntimeBridgeAssets({ runtimeDir, bridgeRoot: BRIDGE_ROOT });
  if (res.ok) {
    console.log(`[OK] Synced bridge-root.txt and stable Xshell script: ${res.agentPath}`);
  } else {
    console.warn(`[WARN] Failed to sync runtime Xshell script: ${res.reason}`);
  }
}

function discoverConfigDirs(realHome) {
  const dirs = [];
  const agyAccounts = path.join(realHome, '.dsh', 'agy-accounts');
  if (fs.existsSync(agyAccounts)) {
    for (const e of fs.readdirSync(agyAccounts, { withFileTypes: true })) {
      if (e.isDirectory()) {
        dirs.push(path.join(agyAccounts, e.name, '.gemini', 'config'));
      }
    }
  }
  const standalone = path.join(realHome, '.gemini', 'config');
  if (!dirs.includes(standalone)) {
    dirs.push(standalone);
  }
  return dirs;
}

function buildSkillMd() {
  return `---
name: xshell-bastion-ssh
description: >-
  Control and inspect remote Linux servers connected via bastion-launched Xshell 8 tabs
  (including terminals embedded in the DSH right-side panel). Use this skill whenever the
  user asks to inspect, diagnose, configure, or run commands on the right-side terminal
  ("右侧终端", "侧边栏终端"), Xshell tab, bastion host ("堡垒机"), or an already-connected
  remote Linux SSH server.
---

# Xshell 8 Bastion SSH Bridge Skill

This machine runs a local Xshell 8 bridge (\`dsh-xshell-bridge\`) that exposes already-authenticated bastion SSH tabs (Linux Shell) with:
- **Read-only & non-risky routine operations auto-allowed** (including diagnostic \`cd\`, read-only \`awk\`/\`sed\`/\`curl GET\`, \`mkdir\`, \`touch\`, non-sensitive \`cp\` backups, \`tar -czf\`, and safe keys \`ctrl_c\`/\`q\`)
- **High-risk operations gated by a Windows TopMost approval popup** (deletion \`rm\`/\`dd\`, service/process control \`systemctl\`/\`kill\`/\`reboot\`, K8s/Docker mutations, permissions/network/firewall/privilege escalation, package installs, \`sed -i\`, \`mv\`, sensitive path writes)
- **Multi-session fail-closed isolation** (explicit \`sessionId\` required whenever 2+ tabs are active)

## Workflow

1. **Prefer native MCP tools first** (server \`xshell-bastion\`):
   - Call \`xshell_list_sessions\` first to see all active mounted Xshell tabs and their exact \`sessionId\` and \`label\`.
   - Call \`xshell_read_output\` to inspect recent terminal output.
   - Call \`xshell_exec\` with the exact \`sessionId\` and a single-line POSIX command (\`bash\`/\`sh\`).
   - Call \`xshell_send_keys\` only when an interactive control key (e.g., \`ctrl_c\`, \`q\`) is needed.

2. **CLI fallback (if MCP tools are not yet visible in the current session)**:
   Use \`run_command\` to call the exact same local bridge CLI (same policy engine, approval popup, and fail-closed guards):
   - List active sessions:
     \`\`\`powershell
     & "${ATTACH_CMD}" list
     \`\`\`
   - Read recent output:
     \`\`\`powershell
     & "${ATTACH_CMD}" read <sessionId> 120
     \`\`\`
   - Execute a command (pass exact \`sessionId\` when multiple sessions exist):
     \`\`\`powershell
     & "${ATTACH_CMD}" exec <sessionId> "uname -a"
     \`\`\`

## Safety Rules

- **Always list sessions first.** When multiple sessions are active (\`AMBIGUOUS_SESSION\`), match the user's target host by \`label\` or ask the user to confirm which \`sessionId\` to operate on—never guess between hosts.
- **Never attempt to bypass the write approval popup.** If \`xshell_exec\` returns \`USER_DENIED\` or \`APPROVAL_TIMED_OUT\`, stop and report to the user without retrying.
- **Single-line commands only** for \`xshell_exec\`; avoid multi-line heredocs unless split into safe reviewed steps.
- If \`list\` returns zero \`ACTIVE\` sessions, ask the user to click their Xshell 8 mount button (\`dsh-xshell-agent.js\`) on the target tab first.
`;
}

function buildRuleBlock() {
  const start = '<!-- dsh-xshell-bridge:start -->';
  const end = '<!-- dsh-xshell-bridge:end -->';
  const block = `${start}
## Remote Linux SSH via Local Xshell 8 Bastion Bridge

When the user asks to inspect, diagnose, configure, or execute commands on a remote Linux server, internal IP address, bastion host ("堡垒机"), Xshell tab, or the DSH right-side/sidebar terminal ("右侧终端" / "侧边栏终端"):
- **Do NOT immediately claim the local environment cannot access the server.**
- First check mounted Xshell 8 sessions by calling MCP tool \`xshell_list_sessions\` on server \`xshell-bastion\` (or CLI fallback \`& "${ATTACH_CMD}" list\`).
- If one or more matching \`ACTIVE\` sessions exist, operate through \`xshell_exec\` / \`xshell_read_output\` / \`xshell_send_keys\` with the exact \`sessionId\` (read-only and low-risk non-destructive operations plus \`ctrl_c\`/\`q\` auto-allow; high-risk operations automatically trigger the local human approval popup).
- Only report unavailable if \`xshell_list_sessions\` confirms no matching \`ACTIVE\` Xshell tab is mounted, and remind the user to click the Xshell 8 mount button (\`dsh-xshell-agent.js\`) on that tab.
${end}`;
  return { start, end, block };
}

function main() {
  const realHome = getRealHome();
  const runtimeDir = getRuntimeDir(realHome);
  const nodeExe = findNodeExe(realHome);

  syncAgentHint(runtimeDir);

  const configDirs = discoverConfigDirs(realHome);
  const skillMd = buildSkillMd();
  const { start, end, block } = buildRuleBlock();

  for (const cfgDir of configDirs) {
    fs.mkdirSync(cfgDir, { recursive: true });

    // 1. Merge xshell-bastion into mcp_config.json
    const mcpFile = path.join(cfgDir, 'mcp_config.json');
    let mcpObj = {};
    if (fs.existsSync(mcpFile)) {
      const raw = fs.readFileSync(mcpFile, 'utf8').trim();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') mcpObj = parsed;
        } catch {
          mcpObj = {};
        }
      }
    }
    if (!mcpObj.mcpServers || typeof mcpObj.mcpServers !== 'object') {
      mcpObj.mcpServers = {};
    }
    mcpObj.mcpServers['xshell-bastion'] = {
      command: nodeExe,
      args: [MCP_SCRIPT],
      env: {
        DSH_XSHELL_RUNTIME_DIR: runtimeDir,
      },
    };
    fs.writeFileSync(mcpFile, JSON.stringify(mcpObj, null, 2) + '\n', 'utf8');

    // 2. Write global skill
    const skillDir = path.join(cfgDir, 'skills', 'xshell-bastion-ssh');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillMd, 'utf8');

    // 3. Upsert always-on rule in GEMINI.md
    const geminiFile = path.join(cfgDir, 'GEMINI.md');
    let existing = fs.existsSync(geminiFile) ? fs.readFileSync(geminiFile, 'utf8') : '';
    const startIdx = existing.indexOf(start);
    const endIdx = existing.indexOf(end);
    let nextMd;
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      nextMd = existing.slice(0, startIdx) + block + existing.slice(endIdx + end.length);
    } else if (!existing.trim()) {
      nextMd = block + '\n';
    } else {
      nextMd = existing.trimEnd() + '\n\n' + block + '\n';
    }
    fs.writeFileSync(geminiFile, nextMd, 'utf8');

    console.log(`[OK] Configured Antigravity directory: ${cfgDir}`);
  }

  console.log('');
  console.log('Antigravity (neon) setup complete!');
  console.log(`  NodeExe   : ${nodeExe}`);
  console.log(`  BridgeRoot: ${BRIDGE_ROOT}`);
  console.log('  Next step : Restart DSH and open a new neon conversation.');
}

if (require.main === module) {
  main();
}
