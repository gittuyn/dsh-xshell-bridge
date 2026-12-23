#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { ensureBridgeRunning, requestBridge, getRuntimeDir, ensureRuntimeDirs } = require('./runtime.cjs');
const { requestHumanApproval } = require('./approval.cjs');
const { getDingTalkConfigPath } = require('./dingtalk-approval.cjs');
const { getAiReviewConfigPath, DEFAULT_ENDPOINT, DEFAULT_MODEL } = require('./ai-review.cjs');
const {
  loadActiveXshellTheme,
  buildOscPaletteApplySequence,
  buildOscPaletteResetSequence,
} = require('./xshell-theme.cjs');

async function cmdStartBridge() {
  const info = await ensureBridgeRunning();
  console.log(`DSH-Xshell Bridge is running on http://127.0.0.1:${info.port} (pid=${info.pid})`);
}

async function cmdStatus() {
  const info = await ensureBridgeRunning();
  const [healthRes, res] = await Promise.all([
    requestBridge(info, 'GET', '/api/health', null, 5000),
    requestBridge(info, 'GET', '/api/sessions', null, 5000),
  ]);
  const sessions = res.data?.sessions ?? [];
  const dt = healthRes.data?.dingtalk;
  console.log(`Bridge: 127.0.0.1:${info.port} (pid=${info.pid})`);
  if (dt) {
    const dtState = !dt.enabled
      ? 'DISABLED'
      : !dt.configured
        ? 'INCOMPLETE_CONFIG'
        : dt.streamConnected
          ? 'STREAM_CONNECTED'
          : `DISCONNECTED (${dt.lastError || 'reconnecting'})`;
    console.log(`DingTalk: ${dtState} | config=${dt.configPath}`);
  }
  const ai = healthRes.data?.aiReview;
  if (ai) {
    const rMode = ai.reviewMode || (ai.enabled ? 'ai' : 'manual');
    const aiState = rMode === 'full'
      ? 'FULL_PERMISSION (完全权限 · 免审查直接执行)'
      : rMode === 'manual'
        ? 'MANUAL (手动审查 · 高危命令直接人工确认)'
        : !ai.configured
          ? 'AI_REVIEW_INCOMPLETE_CONFIG'
          : ai.mode === 'session'
            ? 'AI_REVIEW (DSH 会话模型)'
            : `AI_REVIEW (${ai.model} @ ${ai.provider || ai.endpoint})`;
    console.log(`Review Mode: ${aiState} | config=${ai.configPath}`);
  }
  if (sessions.length === 0) {
    console.log('Sessions: (none) - 请在已登录的 Xshell 8 标签页运行 xshell\\dsh-xshell-agent.js');
    return;
  }
  console.log('Sessions:');
  for (const s of sessions) {
    console.log(
      `  - ${s.sessionId} | ${s.status} | ${s.label} | source=${s.outputSource} | logBytes=${s.logBytesObserved} | heartbeat=${s.lastHeartbeatMsAgo}ms ago`
    );
  }
}

function detectDshDingTalkHints() {
  const candidates = [process.env.USERPROFILE || '', os.homedir()];
  let realHome = os.homedir();
  for (const c of candidates) {
    const m = /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(c);
    if (m) {
      realHome = m[1];
      break;
    }
  }
  const base = path.join(realHome, '.dsh', 'integrations', 'dsh-dingtalk');
  let clientId = '';
  let userId = '';
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8'));
    if (Array.isArray(cfg?.bots) && cfg.bots[0]?.clientId) {
      clientId = String(cfg.bots[0].clientId).trim();
    }
  } catch {
    // ignore
  }
  try {
    const botsDir = path.join(base, 'bots');
    if (fs.existsSync(botsDir)) {
      for (const b of fs.readdirSync(botsDir)) {
        const stPath = path.join(botsDir, b, 'state.json');
        if (!fs.existsSync(stPath)) continue;
        const st = JSON.parse(fs.readFileSync(stPath, 'utf8'));
        for (const k of Object.keys(st?.sessions || {})) {
          if (k.startsWith('p2p:')) {
            userId = k.slice(4);
            break;
          }
        }
        if (userId) break;
      }
    }
  } catch {
    // ignore
  }
  return { clientId, userId };
}

async function cmdDingTalkInit(flags = []) {
  const runtimeDir = getRuntimeDir();
  ensureRuntimeDirs(runtimeDir);
  const cfgPath = getDingTalkConfigPath(runtimeDir);
  if (fs.existsSync(cfgPath) && !flags.includes('--force')) {
    console.log(`配置文件已存在（未覆盖）：${cfgPath}`);
    console.log('如需重新生成模板，请加参数 --force');
    return;
  }
  const hints = detectDshDingTalkHints();
  const template = {
    enabled: false,
    clientId: hints.clientId || '请填入钉钉企业应用 AppKey (ClientId)',
    clientSecret: '请填入钉钉企业应用 AppSecret (ClientSecret)',
    cardTemplateId: '请填入钉钉卡片平台发布的模板 ID',
    targetType: 'user',
    userId: hints.userId || '请填入接收审批卡片的钉钉员工 userId (staffId)',
    openConversationId: '',
    allowedUserIds: hints.userId ? [hints.userId] : [],
    localPopup: true,
    timeoutSeconds: 90,
  };
  fs.writeFileSync(cfgPath, JSON.stringify(template, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  console.log(`已生成钉钉审批配置文件（仅存本机，不进网盘同步）：`);
  console.log(`  ${cfgPath}`);
  if (hints.clientId) console.log('  - 已自动预填你 DSH 绑定的钉钉机器人 clientId');
  if (hints.userId) console.log('  - 已自动预填你的钉钉 userId 与审批白名单 allowedUserIds');
  console.log('');
  console.log('请补填 clientSecret、cardTemplateId，并将 "enabled" 改为 true，然后运行：');
  console.log('  dsh-xshell.cmd dingtalk-reload');
  console.log('  dsh-xshell.cmd test-dingtalk');
}

async function cmdDingTalkReload() {
  const info = await ensureBridgeRunning();
  const res = await requestBridge(info, 'POST', '/api/dingtalk/reload', {}, 15000);
  console.log(JSON.stringify(res.data, null, 2));
}

async function cmdTestDingTalk(commandParts = [], flags = []) {
  const info = await ensureBridgeRunning();
  const customCmd = commandParts.join(' ').trim();
  const command = customCmd
    ? customCmd
    : flags.includes('--long')
      ? [
          'cat <<\'EOF\' > /tmp/check_es.py',
          'import json, urllib.request',
          'url = "https://logs.example.internal:9200/app-logs-*/_search"',
          'payload = {"size": 0, "aggs": {"by_host": {"terms": {"field": "host.name.keyword", "size": 20}}}}',
          'req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})',
          'with urllib.request.urlopen(req, timeout=15) as resp:',
          '    print(resp.read().decode())',
          'EOF',
          'python3 /tmp/check_es.py',
        ].join('\n')
      : 'systemctl restart nginx';
  console.log('正在触发钉钉 + 本机双通道审批预览（不会执行任何 SSH 命令）...');
  const res = await requestBridge(
    info,
    'POST',
    '/api/approval/test',
    {
      sessionLabel: '测试预览 | prod-web-01 (Bastion SSH)',
      reason: '重启 Nginx 服务会导致短暂连接中断，需人工确认后执行（审批预览，不会执行任何远端命令）。',
      command,
      timeoutSeconds: 90,
    },
    120000
  );
  console.log('审批预览结果:', JSON.stringify(res.data, null, 2));
}

async function cmdAiReviewInit(flags = []) {
  const runtimeDir = getRuntimeDir();
  ensureRuntimeDirs(runtimeDir);
  const cfgPath = getAiReviewConfigPath(runtimeDir);
  if (fs.existsSync(cfgPath) && !flags.includes('--force')) {
    console.log(`AI 审查配置文件已存在（未覆盖）：${cfgPath}`);
    console.log('如需重新生成，请加参数 --force');
    return;
  }
  const option = (name) => flags.find(f => f.startsWith(`--${name}=`))?.slice(name.length + 3).trim();
  const mode = option('mode') ?? 'session';
  const provider = option('provider'), model = option('model');
  if (!['session', 'fixed', 'ollama'].includes(mode) || (mode === 'fixed' && (!provider || !model))) {
    throw Error('请指定 --mode=session、--mode=fixed --provider=服务商ID --model=模型ID 或 --mode=ollama');
  }
  const template = {
    enabled: true, mode,
    ...(mode === 'ollama' ? { endpoint: DEFAULT_ENDPOINT, model: model || DEFAULT_MODEL } : mode === 'fixed' ? { provider, model } : {}),
    timeoutMs: 60000,
    maxTokens: mode === 'ollama' ? 200 : 2048,
    temperature: 0,
    think: false,
  };
  fs.writeFileSync(cfgPath, JSON.stringify(template, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  console.log(`已生成 AI 审查配置文件（仅存本机，不进网盘同步）：`);
  console.log(`  ${cfgPath}`);
  console.log('');
  console.log(mode === 'ollama' ? '请确认 Ollama 可用：' : '请安装并启用 dsh-xshell-bridge 插件。待审命令和会话标签会发给所选 DSH 模型。');
  console.log('  dsh-xshell.cmd ai-review-reload');
  if (mode !== 'session') console.log('  dsh-xshell.cmd test-ai-review "systemctl restart nginx"');
  else console.log('会话模式仅在 DSH 的 Xshell MCP 调用中可识别模型，独立 CLI 将转人工。');
}

async function cmdAiReviewReload() {
  const info = await ensureBridgeRunning();
  const res = await requestBridge(info, 'POST', '/api/ai-review/reload', {}, 15000);
  console.log(JSON.stringify(res.data, null, 2));
}

async function cmdTestAiReview(commandParts) {
  const command = commandParts.join(' ').trim() || 'systemctl restart nginx';
  const info = await ensureBridgeRunning();
  console.log(`正在请求 AI 安全审查（不会执行任何 SSH 命令）：${command}`);
  const res = await requestBridge(
    info,
    'POST',
    '/api/ai-review/test',
    {
      sessionLabel: '测试预览 | AI 安全审查',
      reason: 'PREVIEW_AI_REVIEW（不会执行任何远端命令）',
      command,
    },
    180000
  );
  console.log('AI 审查结果:', JSON.stringify(res.data, null, 2));
}

async function cmdListJson() {
  const info = await ensureBridgeRunning();
  const res = await requestBridge(info, 'GET', '/api/sessions', null, 5000);
  console.log(JSON.stringify(res.data, null, 2));
  if (res.status !== 200 || !res.data?.ok) process.exitCode = 1;
}

async function cmdReadOutput(sessionId, linesArg) {
  const info = await ensureBridgeRunning();
  const sid = encodeURIComponent(sessionId || 'active');
  const lines = Math.max(1, Math.min(2000, Number(linesArg) || 120));
  const res = await requestBridge(info, 'GET', `/api/sessions/${sid}/output?lines=${lines}`, null, 10000);
  console.log(JSON.stringify(res.data, null, 2));
  if (res.status !== 200 || !res.data?.ok) process.exitCode = 1;
}

async function cmdExec(sessionId, commandParts, extraFlags = []) {
  const command = commandParts.join(' ').trim();
  if (!sessionId || !command) {
    console.error('Usage: dsh-xshell exec <sessionId|active> <command>');
    process.exitCode = 1;
    return;
  }
  const timeoutFlag = extraFlags.find((f) => f.startsWith('--timeout='));
  const timeoutMs = timeoutFlag ? Number(timeoutFlag.split('=')[1]) || 30000 : 30000;
  const info = await ensureBridgeRunning();
  const sid = encodeURIComponent(sessionId);
  const res = await requestBridge(
    info,
    'POST',
    `/api/sessions/${sid}/exec`,
    { command, timeoutMs },
    Math.min(400000, timeoutMs + 75000)
  );
  console.log(JSON.stringify(res.data, null, 2));
  if (res.status !== 200 || !res.data?.ok) process.exitCode = 1;
}

async function cmdDetachAll(info) {
  const res = await requestBridge(info, 'POST', '/api/sessions/detach-all', {}, 5000);
  if (res.status === 200 && res.data?.ok) {
    const ids = Array.isArray(res.data.detachedSessionIds) ? res.data.detachedSessionIds : [];
    if (ids.length === 0) {
      console.log('No active sessions to detach.');
    } else {
      console.log(`Detached ${ids.length} session(s): ${ids.join(', ')}`);
    }
    return;
  }

  // Fallback for older running bridge daemon without /api/sessions/detach-all
  if (res.status === 404) {
    const listRes = await requestBridge(info, 'GET', '/api/sessions', null, 5000);
    const active = (listRes.data?.sessions || []).filter((s) => s.status === 'ACTIVE');
    const detachedIds = [];
    for (const s of active) {
      const dRes = await requestBridge(
        info,
        'POST',
        `/api/sessions/${encodeURIComponent(s.sessionId)}/detach`,
        {},
        5000
      );
      if (dRes.status === 200 && dRes.data?.ok) {
        detachedIds.push(s.sessionId);
      }
    }
    if (detachedIds.length === 0) {
      console.log('No active sessions to detach.');
    } else {
      console.log(`Detached ${detachedIds.length} session(s): ${detachedIds.join(', ')}`);
    }
    return;
  }

  console.error(`Detach all failed: ${res.data?.message || res.status}`);
  process.exitCode = 1;
}

async function cmdDetach(sessionId, flags = []) {
  const info = await ensureBridgeRunning();
  const wantAll =
    flags.includes('--all') ||
    flags.includes('-a') ||
    String(sessionId || '').toLowerCase() === 'all' ||
    String(sessionId || '') === '-a';
  if (wantAll) {
    return cmdDetachAll(info);
  }
  const sid = encodeURIComponent(sessionId || 'active');
  const res = await requestBridge(info, 'POST', `/api/sessions/${sid}/detach`, {}, 5000);
  if (res.status === 200 && res.data?.ok) {
    console.log(`Detached session: ${res.data.sessionId}`);
  } else if (res.data?.errorCode === 'AMBIGUOUS_SESSION' && Array.isArray(res.data.activeSessions)) {
    console.error('当前有多个在线会话，请明确指定要解绑的 sessionId（或使用 detach --all 解除全部）：');
    for (const s of res.data.activeSessions) {
      console.error(`  - ${s.sessionId} | ${s.label}`);
    }
    process.exitCode = 1;
  } else {
    console.error(`Detach failed: ${res.data?.message || res.status}`);
    process.exitCode = 1;
  }
}

async function cmdTestPopup() {
  console.log('Opening Windows approval dialog preview...');
  const res = await requestHumanApproval({
    sessionLabel: '测试预览 | prod-web-01 (Bastion SSH)',
    reason: 'PREVIEW_WRITE_APPROVAL (不会执行任何命令)',
    command: 'systemctl restart nginx',
    timeoutSeconds: 30,
  });
  console.log('Approval preview result:', JSON.stringify(res));
}

function promptLine(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    let done = false;
    rl.on('SIGINT', () => {
      if (!done) {
        done = true;
        rl.close();
        resolve('q');
      }
    });
    rl.question(question, (answer) => {
      if (!done) {
        done = true;
        rl.close();
        resolve(String(answer ?? '').trim());
      }
    });
  });
}

async function pickFromMultipleSessions(sessions) {
  process.stdout.write(`\x1b[36m[DSH-Xshell] 检测到 ${sessions.length} 个在线 Xshell 会话，请选择要嵌入的会话：\x1b[0m\r\n`);
  for (let i = 0; i < sessions.length; i++) {
    const s = sessions[i];
    process.stdout.write(`  \x1b[33m[${i + 1}]\x1b[0m ${s.label}  \x1b[90m(${s.sessionId})\x1b[0m\r\n`);
  }
  const ans = await promptLine(`请输入编号 (1-${sessions.length}，r 刷新，q 退出): `);
  if (!ans || ans.toLowerCase() === 'q') {
    process.exit(0);
  }
  if (ans.toLowerCase() === 'r') {
    return null;
  }
  const idx = Number.parseInt(ans, 10);
  if (Number.isInteger(idx) && idx >= 1 && idx <= sessions.length) {
    return sessions[idx - 1];
  }
  process.stdout.write('\x1b[31m[DSH-Xshell] 无效编号，请重新选择。\x1b[0m\r\n');
  return null;
}

async function waitForActiveSession(info, requestedId) {
  let printedWait = false;
  while (true) {
    const res = await requestBridge(info, 'GET', '/api/sessions', null, 5000);
    const sessions = (res.data?.sessions ?? []).filter((s) => s.status === 'ACTIVE');

    if (requestedId && requestedId !== 'active') {
      const exact = sessions.find((s) => s.sessionId === requestedId);
      if (exact) return exact;
      // Also allow matching by unique keyword in label/tab name (e.g. `attach web-01`)
      const needle = requestedId.toLowerCase();
      const matched = sessions.filter((s) => String(s.label || '').toLowerCase().includes(needle));
      if (matched.length === 1) return matched[0];
      if (matched.length > 1) {
        const picked = await pickFromMultipleSessions(matched);
        if (picked) return picked;
        continue;
      }
    } else if (sessions.length === 1) {
      return sessions[0];
    } else if (sessions.length > 1) {
      const picked = await pickFromMultipleSessions(sessions);
      if (picked) return picked;
      continue;
    }

    if (!printedWait) {
      const hint = requestedId && requestedId !== 'active' ? `（目标: ${requestedId}）` : '';
      process.stdout.write(
        `\x1b[33m[DSH-Xshell] 等待 Xshell 8 标签页挂载${hint}（请在已登录的 Xshell 8 标签页运行 dsh-xshell-agent.js，按 Ctrl+C 退出）...\x1b[0m\r\n`
      );
      printedWait = true;
    }
    await new Promise((r) => setTimeout(r, 800));
  }
}

async function cmdAttach(requestedId, extraFlags = []) {
  const info = await ensureBridgeRunning();
  const session = await waitForActiveSession(info, requestedId);

  const disableTheme = extraFlags.includes('--no-theme');
  const theme = disableTheme ? null : loadActiveXshellTheme();
  const themeApplySeq = theme ? buildOscPaletteApplySequence(theme) : '';
  let themeApplied = false;
  let lastThemeApplyAt = 0;

  function applyThemePalette(force = false) {
    if (!themeApplySeq || exiting) return;
    const now = Date.now();
    if (!force && now - lastThemeApplyAt < 500) return;
    lastThemeApplyAt = now;
    process.stdout.write(themeApplySeq);
    themeApplied = true;
  }

  let exiting = false;
  let sseReq = null;
  let commitFallbackTimer = null;
  let themeRefreshTimer = null;

  applyThemePalette(true);

  const themeNote = theme ? ` | 配色: ${theme.name}` : '';
  process.stdout.write(
    `\x1b[32m[DSH-Xshell] 已嵌入挂载会话: ${session.label} (${session.sessionId})${themeNote}\x1b[0m\r\n` +
      `\x1b[90m[DSH-Xshell] 可直接在此终端查看实时输出并输入命令；按 Ctrl+] 断开查看（不关闭 Xshell 连接）。\x1b[0m\r\n`
  );

  // Re-apply OSC 4/10/11/12 palette when DSH remounts/resizes xterm.js after switching sessions
  const onStdoutResize = () => applyThemePalette(true);
  if (themeApplySeq) {
    process.stdout.on('resize', onStdoutResize);
    themeRefreshTimer = setInterval(() => {
      applyThemePalette(false);
    }, 1200);
  }

  function cleanup(code = 0, msg = '') {
    if (exiting) return;
    exiting = true;
    if (commitFallbackTimer) {
      clearTimeout(commitFallbackTimer);
      commitFallbackTimer = null;
    }
    if (themeRefreshTimer) {
      clearInterval(themeRefreshTimer);
      themeRefreshTimer = null;
    }
    process.stdout.off('resize', onStdoutResize);
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
    } catch {
      // ignore
    }
    process.stdin.pause();
    if (sseReq) {
      try {
        sseReq.destroy();
      } catch {
        // ignore
      }
    }
    if (themeApplied) {
      process.stdout.write(buildOscPaletteResetSequence());
    }
    if (msg) {
      process.stdout.write(`\r\n\x1b[33m[DSH-Xshell] ${msg}\x1b[0m\r\n`);
    }
    process.exit(code);
  }

  // Track live uncommitted prompt line rendered from xsh.Screen.CurrentRow/CurrentColumn
  let livePrompt = null; // { line, col, row }
  let livePromptDrawn = false;
  // Hold prompt redraw briefly after pressing Enter so the typed command doesn't vanish
  // before the committed Session Log line flushes (eliminates Enter flicker).
  let awaitingCommitUntil = 0;

  function clearLivePrompt() {
    if (livePromptDrawn) {
      process.stdout.write('\r\x1b[2K');
      livePromptDrawn = false;
    }
  }

  function renderLivePrompt() {
    if (!livePrompt) return;
    const col = Number.isInteger(livePrompt.col) && livePrompt.col >= 1 ? livePrompt.col : livePrompt.line.length + 1;
    // Clear current line, draw live line text, place cursor at exact 1-based display column
    process.stdout.write(`\r\x1b[2K${livePrompt.line}\x1b[${col}G`);
    livePromptDrawn = true;
  }

  function armCommitHold(durationMs = 280) {
    awaitingCommitUntil = Date.now() + durationMs;
    if (commitFallbackTimer) clearTimeout(commitFallbackTimer);
    commitFallbackTimer = setTimeout(() => {
      commitFallbackTimer = null;
      awaitingCommitUntil = 0;
      renderLivePrompt();
    }, durationMs);
  }

  // Serialize & coalesce human keystrokes so fast typing arrives strictly in order.
  let pendingKeys = '';
  let sendingKeys = false;

  async function flushHumanKeys() {
    if (sendingKeys || exiting || !pendingKeys) return;
    sendingKeys = true;
    try {
      while (!exiting && pendingKeys.length > 0) {
        const batch = pendingKeys;
        pendingKeys = '';
        await requestBridge(
          info,
          'POST',
          `/api/sessions/${encodeURIComponent(session.sessionId)}/keys`,
          { keys: batch, source: 'human-tty' },
          5000
        ).catch(() => {
          // ignore transient send errors; SSE close will notify if session died
        });
      }
    } finally {
      sendingKeys = false;
    }
  }

  // Forward human keystrokes typed directly inside DSH Terminal Panel
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();
  process.stdin.on('data', (chunk) => {
    if (exiting) return;
    // Ctrl+] (0x1d) cleanly detaches the local terminal viewer
    if (chunk.length === 1 && chunk[0] === 0x1d) {
      cleanup(0, '已断开终端嵌入视图（Xshell 会话保持在线）。');
      return;
    }
    const text = chunk.toString('utf8');
    applyThemePalette(false);
    // When pressing Enter on a drawn prompt line, freeze the line briefly until Session Log flushes
    if ((text.includes('\r') || text.includes('\n')) && livePromptDrawn) {
      armCommitHold(280);
    }
    pendingKeys += text;
    flushHumanKeys();
  });

  // Subscribe to SSE live raw ANSI stream + live current-line prompt updates
  sseReq = http.request(
    {
      hostname: '127.0.0.1',
      port: info.port,
      path: `/api/sessions/${encodeURIComponent(session.sessionId)}/stream`,
      method: 'GET',
      headers: {
        'X-DSH-Bridge-Token': info.token,
        Accept: 'text/event-stream',
      },
    },
    (res) => {
      if (res.statusCode !== 200) {
        cleanup(1, `连接输出流失败 (HTTP ${res.statusCode})`);
        return;
      }

      let buffer = '';
      let currentEvent = 'message';
      res.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const data = line.slice(5).trim();
            if (currentEvent === 'data' && data) {
              const raw = Buffer.from(data, 'base64');
              awaitingCommitUntil = 0;
              if (commitFallbackTimer) {
                clearTimeout(commitFallbackTimer);
                commitFallbackTimer = null;
              }
              clearLivePrompt();
              process.stdout.write(raw);
              // Re-draw live prompt after any chunk containing a committed newline
              if (raw.length > 0 && raw.includes(0x0a)) {
                renderLivePrompt();
              }
            } else if (currentEvent === 'prompt' && data) {
              try {
                const parsed = JSON.parse(data);
                const prevRow = livePrompt?.row ?? null;
                livePrompt = {
                  line: typeof parsed.line === 'string' ? parsed.line : '',
                  col: Number.isInteger(parsed.col) ? parsed.col : 1,
                  row: Number.isInteger(parsed.row) ? parsed.row : prevRow,
                };
                // If we just pressed Enter (or row jumped waiting for log flush), defer redraw
                // until `event: data` flushes the committed command line.
                if (Date.now() < awaitingCommitUntil) {
                  // keep the typed command visible until `event: data` replaces it seamlessly
                } else {
                  renderLivePrompt();
                }
              } catch {
                // ignore malformed prompt event
              }
            } else if (currentEvent === 'closed') {
              clearLivePrompt();
              let reason = 'CLOSED';
              try {
                reason = JSON.parse(data).reason || reason;
              } catch {
                // ignore
              }
              cleanup(0, `Xshell 会话已关闭 (${reason})。`);
              return;
            }
          } else if (line === '') {
            currentEvent = 'message';
          }
        }
      });

      res.on('end', () => {
        cleanup(0, '输出流已结束。');
      });
    }
  );

  sseReq.on('error', (err) => {
    cleanup(1, `Bridge 连接中断: ${err.message}`);
  });
  sseReq.end();
}

async function main() {
  const [, , cmd = 'attach', ...rest] = process.argv;
  if (cmd === 'exec') {
    const flags = [];
    const args = [];
    for (const a of rest) {
      if (args.length === 0 && a.startsWith('--timeout=')) flags.push(a);
      else args.push(a);
    }
    const [sessionId, ...cmdParts] = args;
    return cmdExec(sessionId, cmdParts, flags);
  }
  const positional = rest.filter((a) => !a.startsWith('--'));
  const flags = rest.filter((a) => a.startsWith('--'));
  if (cmd === 'start-bridge') return cmdStartBridge();
  if (cmd === 'status') return cmdStatus();
  if (cmd === 'list') return cmdListJson();
  if (cmd === 'read') return cmdReadOutput(positional[0], positional[1]);
  if (cmd === 'detach') return cmdDetach(positional[0], flags);
  if (cmd === 'detach-all') return cmdDetach('all', flags);
  if (cmd === 'test-popup') return cmdTestPopup();
  if (cmd === 'dingtalk-init') return cmdDingTalkInit(flags);
  if (cmd === 'dingtalk-reload') return cmdDingTalkReload();
  if (cmd === 'test-dingtalk') return cmdTestDingTalk(positional, flags);
  if (cmd === 'ai-review-init') return cmdAiReviewInit(flags);
  if (cmd === 'ai-review-reload') return cmdAiReviewReload();
  if (cmd === 'test-ai-review') return cmdTestAiReview(positional);
  if (cmd === 'attach') return cmdAttach(positional[0], flags);

  console.log(
    'Usage: dsh-xshell <attach [sessionId] [--no-theme] | status | list | read [sessionId] [lines] | exec <sessionId|active> <cmd> | start-bridge | detach [sessionId|--all] | detach-all | mcp | test-popup | dingtalk-init | dingtalk-reload | test-dingtalk | ai-review-init | ai-review-reload | test-ai-review [cmd]>'
  );
  process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[DSH-Xshell] Error: ${err.message}`);
    process.exit(1);
  });
}
