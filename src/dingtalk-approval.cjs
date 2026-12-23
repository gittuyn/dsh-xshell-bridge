'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getRuntimeDir } = require('./runtime.cjs');
const { stripAnsi } = require('./ansi.cjs');

const DINGTALK_API_BASE = 'https://api.dingtalk.com';
const CARD_CALLBACK_TOPIC = '/v1.0/card/instances/callback';
const BOT_MESSAGE_TOPIC = '/v1.0/im/bot/messages/get';

// BaseText (size=middle, lineHeight=normal) renders at ~22px per line on DingTalk PC/Mobile.
const COMMAND_LINE_HEIGHT_PX = 22;
const COMMAND_MAX_VISIBLE_LINES = 3;
const COMMAND_VERTICAL_BUFFER_PX = 6;
const COMMAND_WRAP_COLUMNS = 32;
const WS_STALE_BEFORE_SEND_MS = 10 * 60 * 1000;
const WS_WATCHDOG_TIMEOUT_MS = 15 * 60 * 1000;

function formatCommandForCard(command) {
  const raw = stripAnsi(String(command ?? ''))
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const lines = raw.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  const compacted = [];
  let blankRun = 0;
  for (const line of lines) {
    if (line.trim() === '') {
      blankRun += 1;
      if (blankRun <= 1) compacted.push('');
    } else {
      blankRun = 0;
      compacted.push(line);
    }
  }
  return compacted.join('\n');
}

function estimateDisplayColumns(line) {
  let cols = 0;
  for (const ch of String(line || '')) {
    const code = ch.codePointAt(0);
    if (code === 0x09) {
      cols += 4;
    } else if (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6)
    ) {
      cols += 2;
    } else {
      cols += 1;
    }
  }
  return cols;
}

function computeCommandScrollHeight(commandText, options = {}) {
  const lineHeight = Number(options.lineHeightPx) || COMMAND_LINE_HEIGHT_PX;
  const maxLines = Math.max(1, Number(options.maxVisibleLines) || COMMAND_MAX_VISIBLE_LINES);
  const wrapCols = Math.max(12, Number(options.wrapColumns) || COMMAND_WRAP_COLUMNS);
  const bufferPx = Number.isFinite(options.bufferPx) ? options.bufferPx : COMMAND_VERTICAL_BUFFER_PX;

  const formatted = formatCommandForCard(commandText);
  if (!formatted) {
    return lineHeight + bufferPx;
  }

  let visualLines = 0;
  for (const line of formatted.split('\n')) {
    const cols = estimateDisplayColumns(line);
    visualLines += Math.max(1, Math.ceil(cols / wrapCols));
    if (visualLines >= maxLines) {
      visualLines = maxLines;
      break;
    }
  }

  const visibleLines = Math.max(1, Math.min(maxLines, visualLines));
  return visibleLines * lineHeight + bufferPx;
}

function getDingTalkConfigPath(runtimeDir = getRuntimeDir()) {
  return path.join(runtimeDir, 'dingtalk-approval.json');
}

function loadDingTalkConfig(configPath) {
  if (!configPath || !fs.existsSync(configPath)) {
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object') return null;
    const enabled = raw.enabled === true;
    const deliveryMode = raw.deliveryMode === 'text' ? 'text' : 'card';
    const clientId = String(raw.clientId || '').trim();
    const clientSecret = String(raw.clientSecret || '').trim();
    const cardTemplateId = String(raw.cardTemplateId || '').trim();
    const robotCode = String(raw.robotCode || clientId).trim();
    const targetType = raw.targetType === 'group' ? 'group' : 'user';
    const userId = String(raw.userId || '').trim();
    const openConversationId = String(raw.openConversationId || '').trim();
    const localPopup = raw.localPopup !== false;
    const timeoutSeconds = Math.max(15, Math.min(300, Number(raw.timeoutSeconds) || 90));
    const allowedUserIds = Array.isArray(raw.allowedUserIds)
      ? raw.allowedUserIds.map((x) => String(x).trim()).filter(Boolean)
      : userId
        ? [userId]
        : [];
    const apiBase = String(raw.apiBase || DINGTALK_API_BASE).replace(/\/+$/, '');

    return {
      enabled,
      deliveryMode,
      clientId,
      clientSecret,
      cardTemplateId,
      robotCode,
      targetType,
      userId,
      openConversationId,
      localPopup,
      timeoutSeconds,
      allowedUserIds,
      apiBase,
      configPath,
    };
  } catch {
    return null;
  }
}

function isConfigComplete(cfg) {
  if (!cfg || !cfg.enabled) return false;
  if (!cfg.clientId || !cfg.clientSecret) return false;
  if (cfg.clientSecret.includes('请填入')) return false;
  if (cfg.deliveryMode !== 'text') {
    if (!cfg.cardTemplateId || cfg.cardTemplateId.includes('请填入')) return false;
  }
  if (cfg.targetType === 'group') return Boolean(cfg.openConversationId);
  return Boolean(cfg.userId);
}

function parseTextReplyAction(rawText) {
  const cleaned = String(rawText || '')
    .replace(/@\S+/g, ' ')
    .trim();
  if (!cleaned) return { decision: null, code: null };
  const m = /^(y|yes|ok|allow|approve|同意|允许|通过|确认|n|no|deny|reject|cancel|拒绝|取消|不同意|驳回)(?:\s+#?(\d{4,6}))?$/i.exec(cleaned);
  if (!m) return { decision: null, code: null };
  const verb = m[1].toLowerCase();
  const code = m[2] || null;
  const approveVerbs = new Set(['y', 'yes', 'ok', 'allow', 'approve', '同意', '允许', '通过', '确认']);
  return {
    decision: approveVerbs.has(verb) ? 'APPROVED' : 'DENIED',
    code,
  };
}

function parseCallbackAction(payload) {
  const outTrackId = String(payload?.outTrackId || '').trim();
  const userId = String(payload?.userId || '').trim();

  let contentObj = payload?.content;
  if (typeof contentObj === 'string') {
    try {
      contentObj = JSON.parse(contentObj);
    } catch {
      contentObj = {};
    }
  }
  const params =
    contentObj?.cardPrivateData?.params ||
    contentObj?.params ||
    payload?.cardPrivateData?.params ||
    {};
  const actionIds =
    contentObj?.cardPrivateData?.actionIds ||
    payload?.cardPrivateData?.actionIds ||
    [];
  const firstActionId = Array.isArray(actionIds) && actionIds.length > 0 ? actionIds[0] : '';

  const rawAction = String(
    params.action ?? params.decision ?? params.cmd ?? params.value ?? firstActionId ?? ''
  )
    .trim()
    .toLowerCase();

  let decision = null;
  if (['approve', 'allow', 'confirm', 'yes', 'ok', '1', 'true'].includes(rawAction)) {
    decision = 'APPROVED';
  } else if (['deny', 'reject', 'cancel', 'no', '0', 'false'].includes(rawAction)) {
    decision = 'DENIED';
  }

  const approvalId = String(params.approvalId || outTrackId || '').trim();
  return { outTrackId, approvalId, userId, decision, rawAction };
}

function createDingTalkApprovalManager(options = {}) {
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  const configPath = options.configPath ?? getDingTalkConfigPath(runtimeDir);
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const WebSocketCtor = options.WebSocketCtor ?? globalThis.WebSocket;
  const logger = options.logger ?? (() => {});

  let config = options.config ?? loadDingTalkConfig(configPath);
  let accessToken = null;
  let accessTokenExpiresAt = 0;
  let ws = null;
  let wsConnected = false;
  let connectInFlight = null;
  let lastWsActivityAt = 0;
  let wsWatchdogTimer = null;
  let relayLastSeenAt = 0;
  let relayCount = 0;
  let stopped = false;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let lastError = null;
  const pending = new Map(); // approvalId -> { resolve, outTrackId, allowedUserIds, deliveryMode, code }
  let bindState = {
    active: false,
    status: 'IDLE', // IDLE | WAITING | CAPTURED | TIMED_OUT | ERROR
    captured: null,
    error: null,
    expiresAt: null,
    ws: null,
    timer: null,
  };

  function log(msg) {
    try {
      logger(`[dingtalk] ${msg}`);
    } catch {
      // ignore
    }
  }

  function reloadConfig() {
    if (!options.config) {
      config = loadDingTalkConfig(configPath);
    }
    return config;
  }

  function getStatus() {
    const cfg = reloadConfig();
    if (!cfg) {
      return { enabled: false, configured: false, streamConnected: false, configPath, lastError: null };
    }
    const configured = isConfigComplete(cfg);
    return {
      enabled: cfg.enabled,
      deliveryMode: cfg.deliveryMode || 'card',
      configured,
      streamConnected: wsConnected,
      relayCount,
      relayLastSeenAt: relayLastSeenAt || null,
      targetType: cfg.targetType,
      localPopup: cfg.localPopup,
      timeoutSeconds: cfg.timeoutSeconds,
      configPath,
      lastError,
    };
  }

  async function getAccessToken() {
    const cfg = config;
    if (!cfg) throw new Error('DINGTALK_NOT_CONFIGURED');
    if (accessToken && Date.now() < accessTokenExpiresAt - 300000) {
      return accessToken;
    }
    const res = await fetchFn(`${cfg.apiBase}/v1.0/oauth2/accessToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appKey: cfg.clientId,
        appSecret: cfg.clientSecret,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.accessToken) {
      throw new Error(`DINGTALK_TOKEN_ERROR:${res.status}:${data.message || data.code || 'unknown'}`);
    }
    accessToken = data.accessToken;
    const expireInSec = Number(data.expireIn) || 7200;
    accessTokenExpiresAt = Date.now() + expireInSec * 1000;
    return accessToken;
  }

  function sendWsAck(messageId, dataObj) {
    if (!ws || ws.readyState !== 1) return;
    const frame = {
      code: 200,
      headers: {
        contentType: 'application/json',
        messageId: String(messageId || ''),
      },
      message: 'OK',
      data: typeof dataObj === 'string' ? dataObj : JSON.stringify(dataObj ?? {}),
    };
    try {
      ws.send(JSON.stringify(frame));
    } catch {
      // ignore
    }
  }

  function processCardCallbackPayload(payload, source = 'ws') {
    const parsed = parseCallbackAction(payload);
    const entry = pending.get(parsed.approvalId) || pending.get(parsed.outTrackId);

    if (!entry) {
      log(`Ignored callback (${source}) for unknown/expired approvalId=${parsed.approvalId}`);
      return { handled: false, reason: 'UNKNOWN_OR_EXPIRED', approvalId: parsed.approvalId };
    }

    if (entry.allowedUserIds.length > 0 && parsed.userId && !entry.allowedUserIds.includes(parsed.userId)) {
      log(`Rejected callback (${source}) from unauthorized userId=${parsed.userId} for approvalId=${parsed.approvalId}`);
      return { handled: false, reason: 'UNAUTHORIZED', approvalId: parsed.approvalId };
    }

    if (!parsed.decision) {
      log(`Ignored callback (${source}) with unrecognized action=${parsed.rawAction}`);
      return { handled: false, reason: 'UNRECOGNIZED_ACTION', approvalId: parsed.approvalId };
    }

    pending.delete(entry.approvalId);
    log(`Resolved approvalId=${entry.approvalId} decision=${parsed.decision} via=${source}`);
    entry.resolve({
      approved: parsed.decision === 'APPROVED',
      status: parsed.decision,
      channel: 'dingtalk',
      approverUserId: parsed.userId || null,
      callbackSource: source,
    });
    return { handled: true, approvalId: entry.approvalId, decision: parsed.decision };
  }

  function processBotMessagePayload(payload, source = 'ws') {
    const userId = String(payload?.senderStaffId || payload?.senderId || '').trim();
    const textContent = String(payload?.text?.content || '').trim();
    const parsed = parseTextReplyAction(textContent);
    if (!parsed.decision) return { handled: false, reason: 'NOT_AN_APPROVAL_REPLY' };

    const textPending = [...pending.values()].filter((e) => e.deliveryMode === 'text');
    if (textPending.length === 0) return { handled: false, reason: 'NO_PENDING_TEXT_APPROVAL' };

    let entry = null;
    if (parsed.code) {
      entry = textPending.find((e) => e.code === parsed.code) || null;
    } else if (textPending.length === 1) {
      entry = textPending[0];
    }
    if (!entry) {
      log(`Ignored text reply (${source}) without matching code: text="${textContent}"`);
      return { handled: false, reason: 'CODE_MISMATCH' };
    }

    if (entry.allowedUserIds.length > 0 && userId && !entry.allowedUserIds.includes(userId)) {
      log(`Rejected text reply (${source}) from unauthorized userId=${userId} for approvalId=${entry.approvalId}`);
      return { handled: false, reason: 'UNAUTHORIZED' };
    }

    pending.delete(entry.approvalId);
    log(`Resolved text approvalId=${entry.approvalId} decision=${parsed.decision} via=${source}`);
    entry.resolve({
      approved: parsed.decision === 'APPROVED',
      status: parsed.decision,
      channel: 'dingtalk',
      approverUserId: userId || null,
      callbackSource: source,
    });

    const webhook = typeof payload?.sessionWebhook === 'string' ? payload.sessionWebhook.trim() : '';
    if (webhook) {
      const replyMsg = parsed.decision === 'APPROVED'
        ? `✅ 已记录审批结果：允许执行（验证码 ${entry.code}）`
        : `⛔ 已记录审批结果：拒绝执行（验证码 ${entry.code}）`;
      fetchFn(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: replyMsg } }),
      }).catch(() => {});
    }
    return { handled: true, approvalId: entry.approvalId, decision: parsed.decision };
  }

  function handleExternalCallback(topic, rawPayload) {
    let payload = rawPayload;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = {};
      }
    }
    payload = payload && typeof payload === 'object' ? payload : {};
    relayLastSeenAt = Date.now();
    relayCount += 1;

    if (topic === CARD_CALLBACK_TOPIC) {
      return processCardCallbackPayload(payload, 'dsh-im-relay');
    }
    if (topic === BOT_MESSAGE_TOPIC) {
      return processBotMessagePayload(payload, 'dsh-im-relay');
    }
    return { handled: false, reason: 'UNSUPPORTED_TOPIC' };
  }

  function handleStreamMessage(rawText) {
    lastWsActivityAt = Date.now();
    let frame;
    try {
      frame = JSON.parse(String(rawText));
    } catch {
      return;
    }
    const type = frame?.type;
    const topic = frame?.headers?.topic;
    const messageId = frame?.headers?.messageId;

    if (type === 'SYSTEM') {
      if (topic === 'ping') {
        sendWsAck(messageId, frame.data ?? '{}');
      } else if (topic === 'disconnect') {
        sendWsAck(messageId, '{}');
        try {
          ws?.close();
        } catch {
          // ignore
        }
      }
      return;
    }

    if (type === 'CALLBACK' && topic === CARD_CALLBACK_TOPIC) {
      let payload = {};
      try {
        payload = typeof frame.data === 'string' ? JSON.parse(frame.data) : frame.data || {};
      } catch {
        payload = {};
      }
      // Always ACK DingTalk promptly to prevent retries
      sendWsAck(messageId, { response: { status: 'SUCCESS' } });
      processCardCallbackPayload(payload, 'ws');
      return;
    }

    if (type === 'CALLBACK' && topic === BOT_MESSAGE_TOPIC) {
      let payload = {};
      try {
        payload = typeof frame.data === 'string' ? JSON.parse(frame.data) : frame.data || {};
      } catch {
        payload = {};
      }
      sendWsAck(messageId, { response: { status: 'SUCCESS' } });
      processBotMessagePayload(payload, 'ws');
    }
  }

  function stopWsWatchdog() {
    if (wsWatchdogTimer) {
      clearInterval(wsWatchdogTimer);
      wsWatchdogTimer = null;
    }
  }

  function startWsWatchdog() {
    stopWsWatchdog();
    wsWatchdogTimer = setInterval(() => {
      if (stopped || !wsConnected || !ws) return;
      if (lastWsActivityAt > 0 && Date.now() - lastWsActivityAt > WS_WATCHDOG_TIMEOUT_MS) {
        log('Stream WebSocket heartbeat silent timeout; reconnecting...');
        const stale = ws;
        ws = null;
        wsConnected = false;
        try {
          stale.close();
        } catch {
          // ignore
        }
        scheduleReconnect();
      }
    }, 30000);
    wsWatchdogTimer.unref?.();
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    const delayMs = Math.min(30000, 1000 * Math.pow(2, Math.min(reconnectAttempt, 5)));
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectStream().catch(() => {});
    }, delayMs);
    reconnectTimer.unref?.();
  }

  async function connectStream(opts = {}) {
    if (stopped) return false;
    const force = Boolean(opts && opts.force);
    const cfg = reloadConfig();
    if (!isConfigComplete(cfg)) return false;

    if (!force && ws && ws.readyState === 1 && wsConnected) {
      return true;
    }
    if (!force && connectInFlight) {
      return await connectInFlight;
    }

    if (force && ws) {
      const oldSocket = ws;
      ws = null;
      wsConnected = false;
      try {
        oldSocket.close();
      } catch {
        // ignore
      }
    }

    const attempt = (async () => {
      try {
        const subscriptions = [{ type: 'CALLBACK', topic: CARD_CALLBACK_TOPIC }];
        if (cfg.deliveryMode === 'text') {
          subscriptions.push({ type: 'CALLBACK', topic: BOT_MESSAGE_TOPIC });
        }
        const openRes = await fetchFn(`${cfg.apiBase}/v1.0/gateway/connections/open`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId: cfg.clientId,
            clientSecret: cfg.clientSecret,
            subscriptions,
            ua: 'dsh-xshell-bridge/1.3',
            localIp: '127.0.0.1',
          }),
        });
        const openData = await openRes.json().catch(() => ({}));
        if (!openRes.ok || !openData.endpoint || !openData.ticket) {
          throw new Error(`STREAM_OPEN_ERROR:${openRes.status}:${openData.message || openData.code || 'unknown'}`);
        }
        if (stopped) return false;

        // Close any leftover socket before binding the new one
        if (ws) {
          const prev = ws;
          ws = null;
          wsConnected = false;
          try {
            prev.close();
          } catch {
            // ignore
          }
        }

        const sep = openData.endpoint.includes('?') ? '&' : '?';
        const wsUrl = `${openData.endpoint}${sep}ticket=${encodeURIComponent(openData.ticket)}`;

        await new Promise((resolve, reject) => {
          const socket = new WebSocketCtor(wsUrl);
          ws = socket;
          let settled = false;

          const openTimer = setTimeout(() => {
            if (!settled) {
              settled = true;
              try {
                socket.close();
              } catch {
                // ignore
              }
              if (ws === socket) {
                ws = null;
                wsConnected = false;
              }
              reject(new Error('STREAM_WS_OPEN_TIMEOUT'));
            }
          }, 10000);

          socket.addEventListener('open', () => {
            clearTimeout(openTimer);
            if (stopped || ws !== socket) {
              try {
                socket.close();
              } catch {
                // ignore
              }
              if (!settled) {
                settled = true;
                resolve();
              }
              return;
            }
            wsConnected = true;
            lastWsActivityAt = Date.now();
            reconnectAttempt = 0;
            lastError = null;
            startWsWatchdog();
            log(`Stream WebSocket connected (${cfg.deliveryMode === 'text' ? 'card+bot topics' : 'card callback topic only'})`);
            if (!settled) {
              settled = true;
              resolve();
            }
          });

          socket.addEventListener('message', (evt) => {
            if (ws !== socket) return;
            handleStreamMessage(evt.data);
          });

          socket.addEventListener('error', () => {
            if (ws !== socket) return;
            lastError = 'STREAM_WS_ERROR';
            if (!settled) {
              settled = true;
              clearTimeout(openTimer);
              reject(new Error('STREAM_WS_ERROR'));
            }
          });

          socket.addEventListener('close', () => {
            clearTimeout(openTimer);
            const isCurrent = ws === socket;
            if (isCurrent) {
              wsConnected = false;
              ws = null;
              stopWsWatchdog();
            }
            if (!settled) {
              settled = true;
              reject(new Error('STREAM_WS_CLOSED'));
            }
            if (isCurrent && !stopped) {
              scheduleReconnect();
            }
          });
        });

        return wsConnected;
      } catch (err) {
        lastError = err?.message || 'STREAM_CONNECT_FAILED';
        log(`Stream connect failed: ${lastError}`);
        scheduleReconnect();
        return false;
      } finally {
        if (connectInFlight === attempt) {
          connectInFlight = null;
        }
      }
    })();

    connectInFlight = attempt;
    return await attempt;
  }

  async function sendApprovalCard({ approvalId, sessionLabel, reason, command, timeoutSeconds }) {
    const cfg = reloadConfig();
    if (!isConfigComplete(cfg)) {
      throw new Error('DINGTALK_NOT_CONFIGURED');
    }
    const token = await getAccessToken();

    const formattedCommand = formatCommandForCard(command);
    const commandHeight = computeCommandScrollHeight(formattedCommand);

    const body = {
      cardTemplateId: cfg.cardTemplateId,
      outTrackId: approvalId,
      callbackType: 'STREAM',
      cardData: {
        cardParamMap: {
          approvalId,
          title: 'DSH 安全审批 - 堡垒机高危操作确认',
          sessionLabel: String(sessionLabel || '(未命名会话)').trim(),
          reason: String(reason || '高危操作需人工确认').trim(),
          command: formattedCommand,
          commandHeight: String(commandHeight),
          status: `待审批（${timeoutSeconds}秒内有效）`,
          showButtons: 'true',
          flowStatus: '3',
        },
      },
    };

    if (cfg.targetType === 'group') {
      body.openSpaceId = `dtv1.card//IM_GROUP.${cfg.openConversationId}`;
      body.imGroupOpenSpaceModel = { supportForward: false };
      body.imGroupOpenDeliverModel = { robotCode: cfg.robotCode };
    } else {
      body.openSpaceId = `dtv1.card//IM_ROBOT.${cfg.userId}`;
      body.imRobotOpenSpaceModel = { supportForward: false };
      body.imRobotOpenDeliverModel = { spaceType: 'IM_ROBOT', robotCode: cfg.robotCode };
    }

    const res = await fetchFn(`${cfg.apiBase}/v1.0/card/instances/createAndDeliver`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-acs-dingtalk-access-token': token,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`CARD_DELIVER_ERROR:${res.status}:${data.message || data.code || 'unknown'}`);
    }
    return data;
  }

  async function sendApprovalTextMessage({ approvalId, code, sessionLabel, reason, command, timeoutSeconds }) {
    const cfg = reloadConfig();
    if (!isConfigComplete(cfg)) {
      throw new Error('DINGTALK_NOT_CONFIGURED');
    }
    const token = await getAccessToken();
    const formattedCommand = formatCommandForCard(command);
    const title = 'DSH 安全审批 - 堡垒机高危操作确认';
    const mdLines = [
      `### ${title}`,
      `- **目标会话**：${String(sessionLabel || '(未命名会话)').trim()}`,
      `- **触发原因**：${String(reason || '高危操作需人工确认').trim()}`,
      `- **待执行命令**：`,
      '```bash',
      formattedCommand || '(empty)',
      '```',
      `请在 **${timeoutSeconds} 秒** 内直接回复：`,
      `- 允许执行：\`y ${code}\`（或 \`允许 ${code}\`）`,
      `- 拒绝执行：\`n ${code}\`（或 \`拒绝 ${code}\`）`,
      `> 仅有一条待审批时直接回复 \`y\` 或 \`n\` 也可生效（ID: ${approvalId}）`,
    ];
    const msgParam = JSON.stringify({
      title,
      text: mdLines.join('\n'),
    });

    const isGroup = cfg.targetType === 'group';
    const url = isGroup
      ? `${cfg.apiBase}/v1.0/robot/groupMessages/send`
      : `${cfg.apiBase}/v1.0/robot/oToMessages/batchSend`;
    const body = isGroup
      ? {
          robotCode: cfg.robotCode,
          openConversationId: cfg.openConversationId,
          msgKey: 'sampleMarkdown',
          msgParam,
        }
      : {
          robotCode: cfg.robotCode,
          userIds: [cfg.userId],
          msgKey: 'sampleMarkdown',
          msgParam,
        };

    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-acs-dingtalk-access-token': token,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`TEXT_DELIVER_ERROR:${res.status}:${data.message || data.code || 'unknown'}`);
    }
    return data;
  }

  async function updateApprovalCard(approvalId, statusText, options = {}) {
    const cfg = reloadConfig();
    if (!isConfigComplete(cfg)) return { ok: false, skipped: true };
    if (cfg.deliveryMode === 'text') return { ok: true, skipped: true };
    const maxAttempts = Math.max(1, Number(options.retries) || 2);
    let lastErr = 'unknown';
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        if (attempt > 1) {
          accessToken = null;
          accessTokenExpiresAt = 0;
        }
        const token = await getAccessToken();
        const res = await fetchFn(`${cfg.apiBase}/v1.0/card/instances`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-acs-dingtalk-access-token': token,
          },
          body: JSON.stringify({
            outTrackId: approvalId,
            cardData: {
              cardParamMap: {
                status: statusText,
                showButtons: 'false',
                flowStatus: '3',
              },
            },
            cardUpdateOptions: {
              updateCardDataByKey: true,
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          return { ok: true, data };
        }
        lastErr = `CARD_UPDATE_ERROR:${res.status}:${data.message || data.code || 'unknown'}`;
        log(`Update card failed (attempt ${attempt}/${maxAttempts}, approvalId=${approvalId}): ${lastErr}`);
      } catch (err) {
        lastErr = err?.message || 'unknown';
        log(`Update card exception (attempt ${attempt}/${maxAttempts}, approvalId=${approvalId}): ${lastErr}`);
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    return { ok: false, error: lastErr };
  }

  async function requestDingTalkApproval({ approvalId, sessionLabel, reason, command, timeoutSeconds, signal }) {
    const cfg = reloadConfig();
    if (!isConfigComplete(cfg)) {
      return { ok: false, skipped: true, error: 'DINGTALK_NOT_CONFIGURED' };
    }

    // Ensure Stream callback channel is up and fresh before delivering the interactive card
    const isStaleSocket = wsConnected && lastWsActivityAt > 0 && Date.now() - lastWsActivityAt > WS_STALE_BEFORE_SEND_MS;
    if (!wsConnected || isStaleSocket) {
      const ok = await connectStream({ force: isStaleSocket });
      if (!ok) {
        return { ok: false, skipped: false, error: lastError || 'STREAM_NOT_CONNECTED' };
      }
    }

    const effTimeout = Math.max(15, Math.min(300, Number(timeoutSeconds) || cfg.timeoutSeconds || 90));
    const deliveryMode = cfg.deliveryMode === 'text' ? 'text' : 'card';
    const shortCode = String(Math.floor(1000 + Math.random() * 9000));

    let resolvePending;
    const waitPromise = new Promise((resolve) => {
      resolvePending = resolve;
    });

    pending.set(approvalId, {
      approvalId,
      outTrackId: approvalId,
      allowedUserIds: cfg.allowedUserIds,
      deliveryMode,
      code: shortCode,
      resolve: resolvePending,
    });

    try {
      if (deliveryMode === 'text') {
        await sendApprovalTextMessage({
          approvalId,
          code: shortCode,
          sessionLabel,
          reason,
          command,
          timeoutSeconds: effTimeout,
        });
      } else {
        await sendApprovalCard({
          approvalId,
          sessionLabel,
          reason,
          command,
          timeoutSeconds: effTimeout,
        });
      }
    } catch (err) {
      pending.delete(approvalId);
      lastError = err?.message || (deliveryMode === 'text' ? 'TEXT_DELIVER_FAILED' : 'CARD_DELIVER_FAILED');
      log(`Deliver approval (${deliveryMode}) failed: ${lastError}`);
      return { ok: false, skipped: false, error: lastError };
    }

    const onAbort = () => {
      if (pending.has(approvalId)) {
        pending.delete(approvalId);
        resolvePending({ approved: false, status: 'ABORTED', channel: 'dingtalk' });
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      if (pending.has(approvalId)) {
        pending.delete(approvalId);
        resolvePending({ approved: false, status: 'TIMED_OUT', channel: 'dingtalk' });
      }
    }, effTimeout * 1000);
    timer.unref?.();

    const result = await waitPromise;
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    return { ok: true, result };
  }

  function start() {
    stopped = false;
    const cfg = reloadConfig();
    if (isConfigComplete(cfg)) {
      connectStream().catch(() => {});
    }
  }

  function closeBindSocket() {
    if (bindState.timer) {
      clearTimeout(bindState.timer);
      bindState.timer = null;
    }
    if (bindState.ws) {
      try {
        bindState.ws.close();
      } catch {
        // ignore
      }
      bindState.ws = null;
    }
    bindState.active = false;
  }

  function getBindStatus() {
    return {
      active: bindState.active,
      status: bindState.status,
      captured: bindState.captured,
      error: bindState.error,
      expiresAt: bindState.expiresAt,
    };
  }

  function cancelBindCapture() {
    closeBindSocket();
    bindState.status = 'IDLE';
    bindState.error = null;
    bindState.expiresAt = null;
    return getBindStatus();
  }

  async function startBindCapture(opts = {}) {
    closeBindSocket();
    const cfg = reloadConfig();
    const clientId = String(opts.clientId || cfg?.clientId || '').trim();
    const clientSecret = String(opts.clientSecret || cfg?.clientSecret || '').trim();
    const apiBase = String(opts.apiBase || cfg?.apiBase || DINGTALK_API_BASE).replace(/\/+$/, '');
    const timeoutSec = Math.max(15, Math.min(180, Number(opts.timeoutSeconds) || 90));

    if (!clientId || !clientSecret) {
      bindState.status = 'ERROR';
      bindState.error = '请先填写 clientId (AppKey) 和 clientSecret (AppSecret)';
      return getBindStatus();
    }

    try {
      const openRes = await fetchFn(`${apiBase}/v1.0/gateway/connections/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          clientSecret,
          subscriptions: [{ type: 'CALLBACK', topic: BOT_MESSAGE_TOPIC }],
          ua: 'dsh-xshell-bridge-bind/1.2',
          localIp: '127.0.0.1',
        }),
      });
      const openData = await openRes.json().catch(() => ({}));
      if (!openRes.ok || !openData.endpoint || !openData.ticket) {
        throw new Error(`STREAM_OPEN_ERROR:${openRes.status}:${openData.message || openData.code || 'unknown'}`);
      }

      const sep = openData.endpoint.includes('?') ? '&' : '?';
      const wsUrl = `${openData.endpoint}${sep}ticket=${encodeURIComponent(openData.ticket)}`;

      await new Promise((resolve, reject) => {
        const socket = new WebSocketCtor(wsUrl);
        bindState.ws = socket;
        let settled = false;
        const openTimer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try { socket.close(); } catch {}
            reject(new Error('BIND_STREAM_OPEN_TIMEOUT'));
          }
        }, 10000);

        socket.addEventListener('open', () => {
          clearTimeout(openTimer);
          bindState.active = true;
          bindState.status = 'WAITING';
          bindState.captured = null;
          bindState.error = null;
          bindState.expiresAt = Date.now() + timeoutSec * 1000;
          bindState.timer = setTimeout(() => {
            if (bindState.active && bindState.status === 'WAITING') {
              closeBindSocket();
              bindState.status = 'TIMED_OUT';
              bindState.error = '等待钉钉消息超时，请重试并在钉钉中向机器人发送任意消息';
            }
          }, timeoutSec * 1000);
          bindState.timer.unref?.();
          if (!settled) {
            settled = true;
            resolve();
          }
        });

        socket.addEventListener('message', (evt) => {
          let frame;
          try { frame = JSON.parse(String(evt.data)); } catch { return; }
          const type = frame?.type;
          const topic = frame?.headers?.topic;
          const messageId = frame?.headers?.messageId;
          if (type === 'SYSTEM' && topic === 'ping') {
            try {
              socket.send(JSON.stringify({
                code: 200,
                headers: { contentType: 'application/json', messageId: String(messageId || '') },
                message: 'OK',
                data: typeof frame.data === 'string' ? frame.data : JSON.stringify(frame.data ?? {}),
              }));
            } catch {}
            return;
          }
          if (type === 'CALLBACK' && topic === BOT_MESSAGE_TOPIC) {
            try {
              socket.send(JSON.stringify({
                code: 200,
                headers: { contentType: 'application/json', messageId: String(messageId || '') },
                message: 'OK',
                data: JSON.stringify({ response: { status: 'SUCCESS' } }),
              }));
            } catch {}
            let payload = {};
            try {
              payload = typeof frame.data === 'string' ? JSON.parse(frame.data) : frame.data || {};
            } catch {
              payload = {};
            }
            const userId = String(payload?.senderStaffId || payload?.senderId || '').trim();
            if (!userId) return;
            const senderNick = String(payload?.senderNick || '').trim();
            const conversationId = String(payload?.conversationId || '').trim();
            const isGroup = String(payload?.conversationType || '') === '2';

            bindState.captured = {
              userId,
              senderNick,
              openConversationId: isGroup ? conversationId : '',
              targetType: isGroup ? 'group' : 'user',
              capturedAt: Date.now(),
            };
            bindState.status = 'CAPTURED';
            bindState.error = null;
            closeBindSocket();

            const webhook = typeof payload?.sessionWebhook === 'string' ? payload.sessionWebhook.trim() : '';
            if (webhook) {
              fetchFn(webhook, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  msgtype: 'text',
                  text: {
                    content: `✅ 已自动捕获 DSH-Xshell 审批账号：${senderNick ? senderNick + ' ' : ''}(${userId})，请返回插件面板点击「保存并热加载」。`,
                  },
                }),
              }).catch(() => {});
            }
          }
        });

        socket.addEventListener('error', () => {
          if (!settled) {
            settled = true;
            clearTimeout(openTimer);
            reject(new Error('BIND_STREAM_WS_ERROR'));
          }
        });

        socket.addEventListener('close', () => {
          clearTimeout(openTimer);
          if (!settled) {
            settled = true;
            reject(new Error('BIND_STREAM_WS_CLOSED'));
          }
        });
      });

      return getBindStatus();
    } catch (err) {
      closeBindSocket();
      bindState.status = 'ERROR';
      bindState.error = err?.message || 'BIND_STREAM_FAILED';
      return getBindStatus();
    }
  }

  function stop() {
    stopped = true;
    stopWsWatchdog();
    closeBindSocket();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    for (const [id, entry] of pending.entries()) {
      pending.delete(id);
      entry.resolve({ approved: false, status: 'ABORTED', channel: 'dingtalk' });
    }
    if (ws) {
      const old = ws;
      ws = null;
      try {
        old.close();
      } catch {
        // ignore
      }
    }
    wsConnected = false;
    lastWsActivityAt = 0;
  }

  return {
    start,
    stop,
    getStatus,
    reloadConfig,
    connectStream,
    requestDingTalkApproval,
    updateApprovalCard,
    handleExternalCallback,
    startBindCapture,
    getBindStatus,
    cancelBindCapture,
    isEnabledAndConfigured: () => isConfigComplete(reloadConfig()),
  };
}

module.exports = {
  CARD_CALLBACK_TOPIC,
  BOT_MESSAGE_TOPIC,
  COMMAND_LINE_HEIGHT_PX,
  COMMAND_MAX_VISIBLE_LINES,
  formatCommandForCard,
  computeCommandScrollHeight,
  getDingTalkConfigPath,
  loadDingTalkConfig,
  isConfigComplete,
  parseCallbackAction,
  parseTextReplyAction,
  createDingTalkApprovalManager,
};
