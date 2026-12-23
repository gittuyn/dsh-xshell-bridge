import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BRIDGE_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const runtimeMod = require('../src/runtime.cjs');
const aiReviewMod = require('../src/ai-review.cjs');
const dingtalkMod = require('../src/dingtalk-approval.cjs');
const mcpMod = require('../src/mcp-server.cjs');
const policyMod = require('../src/policy-engine.cjs');

const ROUTE_STATE = '/dsh-xshell-bridge/state';
const ROUTE_AI_REVIEW = '/dsh-xshell-bridge/ai-review';
const ROUTE_AI_REVIEW_TEST = '/dsh-xshell-bridge/ai-review/test';
const ROUTE_BRIDGE_ACTION = '/dsh-xshell-bridge/bridge/action';
const ROUTE_DINGTALK = '/dsh-xshell-bridge/dingtalk';
const ROUTE_DINGTALK_DETECT = '/dsh-xshell-bridge/dingtalk/detect';
const ROUTE_DINGTALK_BIND = '/dsh-xshell-bridge/dingtalk/bind';
const ROUTE_DINGTALK_TEST = '/dsh-xshell-bridge/dingtalk/test';
const ROUTE_DINGTALK_TEMPLATE = '/dsh-xshell-bridge/dingtalk/template';

const MAX_BODY_BYTES = 65536;
const REASONING_LEVEL_ORDER = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'extra', 'max'];
const REASONING_LABELS = {
  off: 'Off (关闭思考)',
  none: 'Off (关闭思考)',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra',
  extra: 'Extra',
  max: 'Max',
};

function firstNonEmptyString(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function isHiddenEntry(entry) {
  if (!entry || typeof entry !== 'object') return true;
  if (entry.hidden === true || entry.disabled === true) return true;
  if (entry.visible === false || entry.enabled === false || entry.showInUi === false || entry.selectable === false) return true;
  return false;
}

function normalizeReasoningInfo(modelRecord, resolvedInfo) {
  const src = resolvedInfo?.reasoning || modelRecord?.reasoning || null;
  const effortsMap = new Map();

  const addEffort = (id, label) => {
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!cleanId) return;
    if (!effortsMap.has(cleanId)) {
      effortsMap.set(cleanId, {
        id: cleanId,
        label: firstNonEmptyString(label, REASONING_LABELS[cleanId.toLowerCase()], cleanId),
      });
    }
  };

  if (Array.isArray(src?.efforts)) {
    for (const e of src.efforts) {
      if (typeof e === 'string') addEffort(e);
      else if (e && typeof e === 'object') addEffort(e.id || e.value, e.label || e.name);
    }
  }
  if (Array.isArray(src?.supportedEfforts)) {
    for (const e of src.supportedEfforts) {
      if (typeof e === 'string') addEffort(e);
      else if (e && typeof e === 'object') addEffort(e.id || e.value, e.label || e.name);
    }
  }
  const effortObj = resolvedInfo?.reasoningEfforts || modelRecord?.reasoningEfforts;
  if (effortObj && typeof effortObj === 'object' && !Array.isArray(effortObj)) {
    for (const key of Object.keys(effortObj)) {
      addEffort(key);
    }
  }
  if (src?.canDisableThinking === true && !effortsMap.has('off') && !effortsMap.has('none') && effortsMap.size > 0) {
    addEffort('off', REASONING_LABELS.off);
  }

  const efforts = [...effortsMap.values()].sort((a, b) => {
    const ia = REASONING_LEVEL_ORDER.indexOf(a.id.toLowerCase());
    const ib = REASONING_LEVEL_ORDER.indexOf(b.id.toLowerCase());
    if (ia === -1 && ib === -1) return 0;
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });

  const defaultEffort = firstNonEmptyString(src?.defaultEffort, resolvedInfo?.defaultReasoningEffort) || null;
  return {
    supported: efforts.length > 0,
    efforts,
    defaultEffort,
    canDisableThinking: Boolean(src?.canDisableThinking),
  };
}

async function listVisibleModelCatalog(llm) {
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
    return [];
  }
  let rawProviders;
  try {
    rawProviders = await Promise.resolve(llm.listProviders());
  } catch {
    return [];
  }
  if (!Array.isArray(rawProviders)) return [];

  const groups = await Promise.all(
    rawProviders.slice(0, 40).map(async (entry) => {
      if (isHiddenEntry(entry)) return null;
      const provider = firstNonEmptyString(entry.provider, entry.route, entry.id);
      if (!provider) return null;
      const providerName = firstNonEmptyString(entry.name, entry.displayName, entry.label, entry.title, provider);

      let rawModels = [];
      try {
        const listed = await Promise.resolve(llm.listModels(provider));
        if (Array.isArray(listed)) rawModels = listed;
      } catch {
        rawModels = [];
      }

      const models = [];
      for (const m of rawModels.slice(0, 100)) {
        if (isHiddenEntry(m)) continue;
        const id = firstNonEmptyString(m.id, m.model, m.name);
        if (!id) continue;
        const name = firstNonEmptyString(m.name, m.displayName, m.label, m.title, id);
        let resolvedInfo = null;
        if (typeof llm.resolveModelInfo === 'function') {
          try {
            resolvedInfo = await Promise.resolve(llm.resolveModelInfo(provider, id));
          } catch {
            resolvedInfo = null;
          }
        }
        if (resolvedInfo && isHiddenEntry(resolvedInfo)) continue;
        models.push({
          id,
          name,
          reasoning: normalizeReasoningInfo(m, resolvedInfo),
        });
      }

      if (models.length === 0) return null;
      return {
        provider,
        name: providerName,
        models,
      };
    })
  );

  return groups.filter(Boolean);
}

function readPackageMeta() {
  try {
    const raw = fs.readFileSync(path.join(BRIDGE_ROOT, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw);
    return {
      name: String(pkg.name || 'dsh-xshell-bridge'),
      version: String(pkg.version || '1.0.0'),
      description: String(pkg.description || ''),
    };
  } catch {
    return {
      name: 'dsh-xshell-bridge',
      version: '1.0.0',
      description: '',
    };
  }
}

function resolveRuntimeDir() {
  return runtimeMod.getRuntimeDir();
}

function syncAgentHint(runtimeDir = resolveRuntimeDir()) {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      updated: false,
      agentPath: path.join(BRIDGE_ROOT, 'xshell', 'dsh-xshell-agent.js'),
      reason: 'UNSUPPORTED_PLATFORM',
    };
  }
  return runtimeMod.syncRuntimeBridgeAssets({ runtimeDir, bridgeRoot: BRIDGE_ROOT });
}

function getRealUserHome() {
  const candidates = [process.env.USERPROFILE || '', os.homedir()];
  for (const c of candidates) {
    const m = /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(c);
    if (m) return m[1];
  }
  return os.homedir();
}

function detectDshDingTalkConfig(dshHomeOverride = '') {
  // Security boundary: read ONLY non-secret hints (clientId, userId) from dsh-dingtalk.
  // Never read .credentials.yaml or return any plaintext clientSecret over HTTP.
  const realHome = getRealUserHome();
  const rawCandidates = dshHomeOverride
    ? [dshHomeOverride]
    : [
        process.env.DSH_HOME || '',
        path.join(realHome, '.dsh'),
        path.join(os.homedir(), '.dsh'),
      ];
  const dshHomes = [];
  const seen = new Set();
  for (const item of rawCandidates) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    const normalized = path.resolve(trimmed);
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) continue;
    seen.add(key);
    dshHomes.push(normalized);
  }

  let clientId = '';
  let userId = '';
  let source = '';
  const searchedPaths = [];

  for (const dshHome of dshHomes) {
    const base = path.join(dshHome, 'integrations', 'dsh-dingtalk');
    const cfgPath = path.join(base, 'config.json');
    searchedPaths.push(cfgPath);

    try {
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const bot = Array.isArray(cfg?.bots) ? cfg.bots[0] : null;
        if (!clientId && bot?.clientId) {
          clientId = String(bot.clientId).trim();
          source = 'dsh-dingtalk';
        }
        if (!userId && Array.isArray(bot?.approvedSenders) && bot.approvedSenders.length > 0) {
          const firstSender = bot.approvedSenders[0];
          if (typeof firstSender === 'string' && firstSender.trim()) {
            userId = firstSender.trim();
          } else if (firstSender && typeof firstSender === 'object') {
            userId = String(firstSender.userId || firstSender.staffId || firstSender.id || '').trim();
          }
        }
      }
    } catch {
      // ignore
    }
    if (!userId) {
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
    }
    if (clientId && userId) break;
  }

  return {
    found: Boolean(clientId || userId),
    clientId,
    userId,
    source: source || (userId ? 'dsh-dingtalk' : ''),
    searchedPaths,
  };
}

function readDingTalkRawConfig(runtimeDir) {
  const configPath = dingtalkMod.getDingTalkConfigPath(runtimeDir);
  const defaults = {
    exists: false,
    configPath,
    enabled: false,
    deliveryMode: 'card',
    clientId: '',
    hasSecret: false,
    clientSecretMask: '',
    cardTemplateId: '',
    targetType: 'user',
    userId: '',
    openConversationId: '',
    allowedUserIds: [],
    localPopup: true,
    timeoutSeconds: 90,
  };
  if (!fs.existsSync(configPath)) return defaults;
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object') return defaults;
    const secret = String(raw.clientSecret || '').trim();
    const hasRealSecret = Boolean(secret && !secret.includes('请填入'));
    const mask = hasRealSecret
      ? (secret.length > 8 ? `${secret.slice(0, 4)}****${secret.slice(-4)}` : '********')
      : '';
    const userId = String(raw.userId || '').trim();
    const allowedUserIds = Array.isArray(raw.allowedUserIds)
      ? raw.allowedUserIds.map((x) => String(x).trim()).filter(Boolean)
      : (userId ? [userId] : []);
    return {
      ...defaults,
      exists: true,
      enabled: raw.enabled === true,
      deliveryMode: raw.deliveryMode === 'text' ? 'text' : 'card',
      clientId: String(raw.clientId || '').trim(),
      hasSecret: hasRealSecret,
      clientSecretMask: mask,
      cardTemplateId: String(raw.cardTemplateId || '').trim(),
      targetType: raw.targetType === 'group' ? 'group' : 'user',
      userId,
      openConversationId: String(raw.openConversationId || '').trim(),
      allowedUserIds,
      localPopup: raw.localPopup !== false,
      timeoutSeconds: Math.max(15, Math.min(300, Number(raw.timeoutSeconds) || 90)),
    };
  } catch {
    return defaults;
  }
}

function buildDingTalkWritePayload(input, runtimeDir) {
  const configPath = dingtalkMod.getDingTalkConfigPath(runtimeDir);
  let existingRaw = {};
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object') existingRaw = parsed;
    } catch {
      existingRaw = {};
    }
  }

  const enabled = Boolean(input.enabled);
  const deliveryMode = input.deliveryMode === 'text' ? 'text' : 'card';
  const clientId = String(input.clientId ?? existingRaw.clientId ?? '').trim();
  const incomingSecret = typeof input.clientSecret === 'string' ? input.clientSecret.trim() : '';
  const clientSecret = incomingSecret || String(existingRaw.clientSecret || '').trim();
  const cardTemplateId = String(input.cardTemplateId ?? existingRaw.cardTemplateId ?? '').trim();
  const targetType = input.targetType === 'group' ? 'group' : 'user';
  const userId = String(input.userId ?? '').trim();
  const openConversationId = String(input.openConversationId ?? '').trim();
  const localPopup = input.localPopup !== false;
  const timeoutSeconds = Math.max(15, Math.min(300, Number(input.timeoutSeconds) || 90));

  let allowedUserIds = [];
  if (Array.isArray(input.allowedUserIds)) {
    allowedUserIds = input.allowedUserIds.map((x) => String(x).trim()).filter(Boolean);
  } else if (typeof input.allowedUserIds === 'string') {
    allowedUserIds = input.allowedUserIds.split(/[\s,;，；]+/).map((x) => x.trim()).filter(Boolean);
  }
  if (allowedUserIds.length === 0 && userId) {
    allowedUserIds = [userId];
  }

  if (enabled) {
    if (!clientId || !clientSecret || clientSecret.includes('请填入')) {
      throw new Error('启用钉钉审批时必须填写 clientId (AppKey) 和 clientSecret (AppSecret)');
    }
    if (deliveryMode === 'card' && (!cardTemplateId || cardTemplateId.includes('请填入'))) {
      throw new Error('互动卡片模式下必须填写 cardTemplateId；若不想建卡片模板，请切换为「纯文本回复」模式');
    }
    if (targetType === 'group' && !openConversationId) {
      throw new Error('群聊审批模式必须填写群 openConversationId');
    }
    if (targetType === 'user' && !userId) {
      throw new Error('私聊审批模式必须填写接收审批人的钉钉 userId（可用下方「自动绑定」获取）');
    }
  }

  return {
    enabled,
    deliveryMode,
    clientId,
    clientSecret,
    cardTemplateId,
    targetType,
    userId,
    openConversationId,
    allowedUserIds,
    localPopup,
    timeoutSeconds,
  };
}

function readAiReviewRawConfig(runtimeDir) {
  const configPath = aiReviewMod.getAiReviewConfigPath(runtimeDir);
  const defaults = {
    reviewMode: 'manual',
    enabled: false,
    mode: 'session',
    provider: '',
    model: '',
    reasoningEffort: '',
    endpoint: aiReviewMod.DEFAULT_ENDPOINT,
    ollamaModel: aiReviewMod.DEFAULT_MODEL,
    timeoutMs: 60000,
    maxTokens: 2048,
    temperature: 0,
    think: false,
    systemPrompt: '',
    defaultSystemPrompt: aiReviewMod.DEFAULT_SYSTEM_PROMPT,
    configPath,
    exists: false,
  };
  if (!fs.existsSync(configPath)) return defaults;
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object') return defaults;
    const reviewMode = aiReviewMod.normalizeReviewMode(raw.reviewMode, raw.enabled);
    const mode = raw.mode === undefined ? 'ollama' : String(raw.mode);
    return {
      ...defaults,
      exists: true,
      reviewMode,
      enabled: reviewMode === 'ai',
      mode: ['session', 'fixed', 'ollama'].includes(mode) ? mode : 'ollama',
      provider: typeof raw.provider === 'string' ? raw.provider : '',
      model: typeof raw.model === 'string' ? raw.model : (mode === 'ollama' ? aiReviewMod.DEFAULT_MODEL : ''),
      reasoningEffort: typeof raw.reasoningEffort === 'string' ? raw.reasoningEffort.trim() : '',
      endpoint: typeof raw.endpoint === 'string' && raw.endpoint.trim() ? raw.endpoint.trim() : aiReviewMod.DEFAULT_ENDPOINT,
      timeoutMs: Math.max(5000, Math.min(300000, Number(raw.timeoutMs) || 60000)),
      maxTokens: Math.max(32, Math.min(8192, Number(raw.maxTokens) || (mode === 'ollama' ? 200 : 2048))),
      temperature: Number.isFinite(Number(raw.temperature)) ? Number(raw.temperature) : 0,
      think: raw.think === true,
      systemPrompt: typeof raw.systemPrompt === 'string' ? raw.systemPrompt : '',
    };
  } catch {
    return defaults;
  }
}

function buildAiReviewWritePayload(input) {
  const reviewMode = aiReviewMod.normalizeReviewMode(input.reviewMode, input.enabled);
  const mode = ['session', 'fixed', 'ollama'].includes(String(input.mode)) ? String(input.mode) : 'session';
  const enabled = reviewMode === 'ai';
  const timeoutMs = Math.max(5000, Math.min(300000, Number(input.timeoutMs) || 60000));
  const maxTokens = Math.max(32, Math.min(8192, Number(input.maxTokens) || (mode === 'ollama' ? 200 : 2048)));
  const temperature = Number.isFinite(Number(input.temperature)) ? Math.max(0, Math.min(2, Number(input.temperature))) : 0;

  const out = {
    reviewMode,
    enabled,
    mode,
    timeoutMs,
    maxTokens,
    temperature,
  };

  if (mode === 'fixed') {
    const provider = String(input.provider || '').trim();
    const model = String(input.model || '').trim();
    const reasoningEffort = String(input.reasoningEffort || '').trim();
    if (enabled && (!provider || !model)) {
      throw new Error('指定模型（fixed）模式下必须选择模型（provider 和 model）');
    }
    if (provider) out.provider = provider;
    if (model) out.model = model;
    if (reasoningEffort) {
      out.reasoningEffort = reasoningEffort;
    }
  } else if (mode === 'ollama') {
    const endpoint = String(input.endpoint || aiReviewMod.DEFAULT_ENDPOINT).trim().replace(/\/+$/, '');
    const model = String(input.model || aiReviewMod.DEFAULT_MODEL).trim();
    if (enabled && (!endpoint || !model)) {
      throw new Error('Ollama 模式下必须填写 endpoint 和 model');
    }
    out.endpoint = endpoint;
    out.model = model;
    out.think = Boolean(input.think);
  }

  const prompt = typeof input.systemPrompt === 'string' ? input.systemPrompt.trim() : '';
  if (prompt && prompt !== aiReviewMod.DEFAULT_SYSTEM_PROMPT.trim()) {
    out.systemPrompt = prompt;
  }

  return out;
}

const DWCLIENT_RELAY_SYM = Symbol.for('dsh-xshell-bridge.dwclient-relay.v1');

function attachDwClientRelay(DWClient, listener) {
  if (!DWClient || typeof DWClient.prototype?.onCallback !== 'function' || typeof listener !== 'function') {
    return () => {};
  }
  const proto = DWClient.prototype;
  if (!proto[DWCLIENT_RELAY_SYM]) {
    const origOnCallback = proto.onCallback;
    const listeners = new Set();
    proto[DWCLIENT_RELAY_SYM] = { listeners, origOnCallback };
    proto.onCallback = function dshXshellRelayedOnCallback(message) {
      const ret = origOnCallback.call(this, message);
      for (const fn of [...listeners]) {
        try {
          fn(message, this);
        } catch {
          // isolate relay listener failures from host DWClient
        }
      }
      return ret;
    };
  }
  proto[DWCLIENT_RELAY_SYM].listeners.add(listener);
  return () => {
    try {
      proto[DWCLIENT_RELAY_SYM]?.listeners?.delete(listener);
    } catch {
      // ignore
    }
  };
}

async function resolveDshDingTalkStreamModule() {
  try {
    const mod = await import('dingtalk-stream');
    if (mod?.DWClient) return mod;
  } catch {
    // fallback to known DSH profile node_modules locations
  }
  const realHome = getRealUserHome();
  const candidates = [
    path.join(process.cwd(), 'node_modules', 'dingtalk-stream', 'dist', 'index.mjs'),
    process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'profiles', 'desktop', 'node_modules', 'dingtalk-stream', 'dist', 'index.mjs') : '',
    path.join(realHome, '.dsh', 'profiles', 'desktop', 'node_modules', 'dingtalk-stream', 'dist', 'index.mjs'),
    path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dingtalk-stream', 'dist', 'index.mjs'),
  ].filter(Boolean);
  for (const fp of candidates) {
    try {
      if (!fs.existsSync(fp)) continue;
      const mod = await import(pathToFileURL(fp).href);
      if (mod?.DWClient) return mod;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function shouldRelayDingTalkCallback(topic, payload) {
  if (topic === dingtalkMod.CARD_CALLBACK_TOPIC) {
    const parsed = dingtalkMod.parseCallbackAction(payload);
    return (
      String(parsed.approvalId || '').startsWith('dsh-appr-') ||
      String(parsed.outTrackId || '').startsWith('dsh-appr-')
    );
  }
  if (topic === dingtalkMod.BOT_MESSAGE_TOPIC) {
    const textContent = String(payload?.text?.content || '').trim();
    const parsed = dingtalkMod.parseTextReplyAction(textContent);
    return Boolean(parsed && parsed.decision);
  }
  return false;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sameOrigin(req) {
  const origin = req.headers?.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', () => reject(new Error('REQUEST_ERROR')));
  });
}

function runSetupAntigravity() {
  return new Promise((resolve) => {
    const scriptPath = path.join(BRIDGE_ROOT, 'src', 'setup-antigravity.cjs');
    execFile(process.execPath, [scriptPath], { cwd: BRIDGE_ROOT, timeout: 20000, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        error: err ? err.message : null,
      });
    });
  });
}

async function restartBridgeDaemon(runtimeDir) {
  const existing = runtimeMod.readRuntimeInfo(runtimeDir);
  if (existing && Number.isInteger(existing.pid) && existing.pid > 0 && existing.pid !== process.pid) {
    try {
      process.kill(existing.pid);
    } catch {
      // ignore if already gone
    }
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const alive = await runtimeMod.isBridgeAlive(runtimeDir);
      if (!alive) break;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return await runtimeMod.ensureBridgeRunning({ runtimeDir });
}

function getConnectionService(scoped, ctx) {
  for (const scope of [scoped, ctx]) {
    try {
      if (typeof scope?.get === 'function') {
        const found = scope.get('connection');
        if (found !== null && found !== undefined) return found;
      }
    } catch {
      // ignore if connection service is absent in this profile
    }
  }
  return null;
}

function checkBrowserSession(req, scoped, ctx) {
  const connection = getConnectionService(scoped, ctx);
  const auth = connection?.browserAuth;
  if (!auth || typeof auth.isAuthenticated !== 'function') return null;
  let secure = false;
  try {
    secure = scoped?.get?.('webServer')?.protocol === 'https:';
  } catch {
    secure = false;
  }
  try {
    return auth.isAuthenticated(req, secure) === true;
  } catch {
    return false;
  }
}

export function apply(ctx) {
  const pkg = readPackageMeta();
  const runtimeDir = resolveRuntimeDir();
  const platformSupported = process.platform === 'win32';
  const mcpHandler = mcpMod.createMcpHandler({ runtimeDir });

  // Best-effort sync bridge-root.txt and stable Xshell script under %LOCALAPPDATA%\dsh-xshell-bridge
  const initialSync = syncAgentHint(runtimeDir);

  const reviewHostState = {
    running: false,
    port: null,
    pid: process.pid,
  };

  // Relay DingTalk card/bot callbacks received by DSH-IM's DWClient (when sharing the same AppKey)
  // straight to local bridge-daemon so clicks ALWAYS succeed on the very first click.
  const dingtalkRelayState = {
    hooked: false,
    forwardedCount: 0,
    lastForwardedAt: null,
  };
  let disposeRelay = null;
  let relayDisposed = false;
  resolveDshDingTalkStreamModule()
    .then((mod) => {
      if (relayDisposed || !mod?.DWClient) return;
      disposeRelay = attachDwClientRelay(mod.DWClient, (message) => {
        const topic = String(message?.headers?.topic || '');
        if (topic !== dingtalkMod.CARD_CALLBACK_TOPIC && topic !== dingtalkMod.BOT_MESSAGE_TOPIC) return;
        let payload = message?.data;
        if (typeof payload === 'string') {
          try {
            payload = JSON.parse(payload);
          } catch {
            return;
          }
        }
        if (!payload || typeof payload !== 'object') return;
        if (!shouldRelayDingTalkCallback(topic, payload)) return;
        const bridgeInfo = runtimeMod.readRuntimeInfo(runtimeDir);
        if (!bridgeInfo) return;
        dingtalkRelayState.forwardedCount += 1;
        dingtalkRelayState.lastForwardedAt = Date.now();
        runtimeMod.requestBridge(bridgeInfo, 'POST', '/api/dingtalk/callback', { topic, payload }, 5000).catch(() => {});
      });
      dingtalkRelayState.hooked = true;
    })
    .catch(() => {});

  const cleanupRelay = () => {
    relayDisposed = true;
    dingtalkRelayState.hooked = false;
    if (typeof disposeRelay === 'function') {
      try { disposeRelay(); } catch { /* ignore */ }
      disposeRelay = null;
    }
  };
  if (typeof ctx?.effect === 'function') {
    ctx.effect(() => cleanupRelay, 'dsh-xshell-bridge: dingtalk-stream relay');
  } else if (typeof ctx?.on === 'function') {
    ctx.on('dispose', cleanupRelay);
  }

  // Helper: extract { provider, model } from a DSH agent/session or DSH default model service
  function extractRouteFromConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return null;
    const provider = typeof cfg.provider === 'string' ? cfg.provider.trim() : '';
    const model = typeof cfg.model === 'string' ? cfg.model.trim() : '';
    if (!provider || !model) return null;
    return { provider, model };
  }

  function extractRouteFromAgent(agent) {
    if (!agent || typeof agent !== 'object') return null;
    try {
      const rh = agent.session?.requestHeader;
      const header = typeof rh === 'function' ? rh.call(agent.session) : rh;
      const fromHeader = extractRouteFromConfig(header?.config ?? header);
      if (fromHeader) return fromHeader;
    } catch {
      // ignore
    }
    return (
      extractRouteFromConfig(agent.options) ||
      extractRouteFromConfig(agent.config) ||
      extractRouteFromConfig(agent.session?.config) ||
      null
    );
  }

  function resolveDefaultDshRoute() {
    if (typeof ctx?.get !== 'function') return null;
    try {
      const defModel = ctx.get('agentDefaultModel');
      if (defModel && typeof defModel.currentSelection === 'function') {
        const picked = extractRouteFromConfig(defModel.currentSelection());
        if (picked) return picked;
      }
    } catch {
      // ignore
    }
    try {
      const settings = ctx.get('settings');
      if (settings && typeof settings.get === 'function') {
        const picked = extractRouteFromConfig(settings.get('agent-default-model'));
        if (picked) return picked;
      }
    } catch {
      // ignore
    }
    return null;
  }

  // Track in-flight xshell_exec / xshell_send_keys calls for session-mode AI review
  const activeToolCalls = new Set();
  const handleToolsExecute = async (exec, next) => {
    const match = /(?:^|__|[:/])xshell_(exec|send_keys)$/.exec(String(exec?.name || ''));
    if (!match || !exec?.agent) return next();
    const args = exec.arguments || exec.args || exec.input || {};
    const route = extractRouteFromAgent(exec.agent);
    const call = {
      target: String(args.sessionId || '').trim() || 'active',
      kind: match[1],
      signal: exec.signal,
      command: match[1] === 'exec'
        ? String(args.command ?? '')
        : args.specialKey
          ? `[SPECIAL KEY: ${args.specialKey}]`
          : String(args.keys ?? ''),
      provider: route?.provider,
      model: route?.model,
    };
    activeToolCalls.add(call);
    try {
      return await next();
    } finally {
      activeToolCalls.delete(call);
    }
  };
  let rootToolsHooked = false;
  if (typeof ctx?.on === 'function') {
    ctx.on('tools/execute', handleToolsExecute);
    rootToolsHooked = true;
  }

  // 1. Native DSH tool registration (zero manual cordis.patch.yml editing required)
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['tools'], (scoped) => {
      if (typeof scoped?.tools?.register !== 'function') return;
      const disposers = [];
      if (!rootToolsHooked && typeof scoped.on === 'function') {
        const stopHook = scoped.on('tools/execute', handleToolsExecute);
        if (typeof stopHook === 'function') disposers.push(stopHook);
      }
      for (const toolDef of mcpMod.TOOLS) {
        try {
          const dispose = scoped.tools.register({
            name: toolDef.name,
            description: toolDef.description,
            parameters: toolDef.inputSchema,
            output: {
              schema: { type: 'object' },
              render(_args, value) {
                return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
              },
            },
            async execute(args) {
              if (!platformSupported) {
                return {
                  ok: false,
                  errorCode: 'UNSUPPORTED_PLATFORM',
                  message: `dsh-xshell-bridge requires Windows with Xshell 8 (current platform: ${process.platform}).`,
                };
              }
              const res = await mcpHandler.callTool(toolDef.name, args || {});
              return res.payload;
            },
          });
          if (typeof dispose === 'function') disposers.push(dispose);
        } catch {
          // ignore if already registered by another instance
        }
      }
      const cleanup = () => {
        for (const fn of disposers) {
          try { fn(); } catch { /* ignore */ }
        }
      };
      if (typeof scoped.effect === 'function') {
        scoped.effect(() => cleanup, 'dsh-xshell-bridge: native tools');
      } else if (typeof scoped.on === 'function') {
        scoped.on('dispose', cleanup);
      }
    });
  }

  // 2. AI Review Host (serves session & fixed DSH models to bridge-daemon)
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['llm'], (scoped) => {
      if (!scoped?.llm || typeof scoped.llm.stream !== 'function') return;
      const startHost = () => {
        fs.mkdirSync(runtimeDir, { recursive: true });
        const file = path.join(runtimeDir, 'review-host.json');
        const token = randomBytes(32).toString('hex');
        const shutdown = new AbortController();
        const server = http.createServer(async (req, res) => {
          if (req.method !== 'POST' || req.url !== '/review' || req.headers.authorization !== `Bearer ${token}`) {
            res.writeHead(403).end();
            return;
          }
          const controller = new AbortController();
          res.on('close', () => controller.abort());
          try {
            let body = '';
            req.setEncoding('utf8');
            for await (const chunk of req) {
              body += chunk;
              if (body.length > 131072) throw new Error('BODY_TOO_LARGE');
            }
            const input = JSON.parse(body);
            let { provider, model } = input;
            const signals = [controller.signal, shutdown.signal, AbortSignal.timeout(300000)];
            if (input.mode === 'session') {
              const matches = [...activeToolCalls].filter(
                (c) =>
                  c.kind === input.kind &&
                  c.command === input.command &&
                  (!input.target || c.target === input.target || c.target === 'active' || input.target === 'active')
              );
              if (matches.length > 1 || (matches.length === 1 && matches[0].used)) {
                res.writeHead(409, { 'content-type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'DSH_SESSION_NOT_UNIQUE' }));
                return;
              }
              if (matches.length === 1 && matches[0].provider && matches[0].model) {
                const call = matches[0];
                call.used = true;
                provider = call.provider;
                model = call.model;
                if (call.signal) signals.push(call.signal);
              } else {
                // External MCP client (e.g. Antigravity) or panel test: fall back to DSH's currently selected default model
                const fallbackRoute = resolveDefaultDshRoute();
                if (!fallbackRoute) {
                  res.writeHead(409, { 'content-type': 'application/json; charset=utf-8' });
                  res.end(JSON.stringify({ error: 'DSH_SESSION_NOT_UNIQUE_OR_MISSING' }));
                  return;
                }
                provider = fallbackRoute.provider;
                model = fallbackRoute.model;
              }
            } else if (input.mode !== 'fixed') {
              throw new Error('UNSUPPORTED_MODE');
            }
            if (!provider || !model) throw new Error('MISSING_MODEL');
            const signal = AbortSignal.any(signals);

            let requestedEffort = '';
            if (input.mode === 'fixed' && typeof input.reasoningEffort === 'string' && input.reasoningEffort.trim()) {
              let allowEffort = true;
              if (typeof scoped.llm.resolveModelInfo === 'function') {
                try {
                  const info = await Promise.resolve(scoped.llm.resolveModelInfo(provider, model));
                  const norm = normalizeReasoningInfo(null, info);
                  if (!norm.supported) allowEffort = false;
                } catch {
                  // best-effort check
                }
              }
              if (allowEffort) {
                requestedEffort = input.reasoningEffort.trim();
              }
            }

            const runLlmOnce = async (effort) => {
              const userMessage = Object.freeze({
                id: randomUUID(),
                role: 'user',
                content: [{ type: 'text', text: String(input.user ?? '') }],
                source: { kind: 'plugin:dsh-xshell-bridge' },
              });
              const streamReq = {
                provider,
                model,
                sessionId: 'dsh-xshell-ai-review',
                signal,
                system: input.system,
                messages: [userMessage],
                maxTokens: input.maxTokens,
                tools: [],
                ...(effort ? { reasoningEffort: effort } : {}),
              };
              let text = '';
              let finishReason = null;
              for await (const chunk of scoped.llm.stream(streamReq)) {
                if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
                if (chunk.type === 'tool-call-delta') throw new Error('UNEXPECTED_TOOL_CALL');
                if (chunk.type === 'error') {
                  const f = chunk.error ?? chunk.message;
                  throw new Error(typeof f === 'string' ? f : (f?.message || 'LLM_STREAM_ERROR'));
                }
                if (chunk.type === 'finish') {
                  finishReason = chunk.reason || null;
                  if (chunk.reason?.kind === 'error') {
                    const msg = chunk.reason?.failure?.message || chunk.reason?.failure?.code || 'LLM_FINISH_ERROR';
                    throw new Error(String(msg));
                  }
                  if (chunk.reason?.kind && chunk.reason.kind !== 'stop') {
                    throw new Error(`NON_STOP_FINISH:${chunk.reason.kind}`);
                  }
                }
              }
              if (!finishReason || signal.aborted) throw new Error('INCOMPLETE');
              if (!text.trim()) throw new Error('EMPTY_LLM_RESPONSE');
              return text;
            };

            let content;
            try {
              content = await runLlmOnce(requestedEffort);
            } catch (firstErr) {
              // If explicit reasoningEffort caused rejection/truncation, retry once with model default
              if (requestedEffort && !signal.aborted) {
                content = await runLlmOnce('');
              } else {
                throw firstErr;
              }
            }

            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ provider, model, content }));
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err || 'REVIEW_HOST_ERROR');
            res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: errMsg }));
          }
        });
        server.listen(0, '127.0.0.1', () => {
          const port = server.address()?.port || null;
          reviewHostState.running = Boolean(port);
          reviewHostState.port = port;
          reviewHostState.pid = process.pid;
          try {
            fs.writeFileSync(file, JSON.stringify({ port, token, pid: process.pid }), { mode: 0o600 });
          } catch {
            // ignore
          }
        });
        return () => {
          reviewHostState.running = false;
          reviewHostState.port = null;
          shutdown.abort();
          server.close();
          if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
          try {
            if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.unlinkSync(file);
          } catch {
            // ignore
          }
        };
      };
      if (typeof scoped.effect === 'function') {
        scoped.effect(startHost, 'dsh-xshell-bridge: ai-review host');
      } else {
        const stop = startHost();
        scoped.on?.('dispose', stop);
      }
    });
  }

  // 3. Panel HTTP API routes on DSH webServer (guarded by DSH browserAuth + same-origin)
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['webServer'], (scoped) => {
      if (typeof scoped?.webServer?.register !== 'function') return;

      const enforceAuth = (req, res, { requireSameOrigin = false } = {}) => {
        if (checkBrowserSession(req, scoped, ctx) === false) {
          sendJson(res, 401, {
            ok: false,
            error: 'UNAUTHORIZED',
            message: 'Request must originate from an authenticated DSH browser session.',
          });
          return false;
        }
        if (requireSameOrigin && !sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: 'FORBIDDEN_ORIGIN' });
          return false;
        }
        return true;
      };

      async function buildStateSnapshot() {
        const bundledAgentScriptPath = path.join(BRIDGE_ROOT, 'xshell', 'dsh-xshell-agent.js');
        const stableAgentScriptPath = runtimeMod.getStableAgentScriptPath(runtimeDir);
        const agentScriptPath = initialSync?.ok && fs.existsSync(stableAgentScriptPath)
          ? stableAgentScriptPath
          : bundledAgentScriptPath;
        const attachCmdPath = path.join(BRIDGE_ROOT, 'bin', 'dsh-xshell.cmd');
        const detachAllVbsPath = path.join(BRIDGE_ROOT, 'bin', 'detach-all-hidden.vbs');
        const bridgeInfo = platformSupported ? await runtimeMod.isBridgeAlive(runtimeDir) : null;
        let bridgeHealth = null;
        let sessions = [];

        if (bridgeInfo) {
          try {
            const [healthRes, sessionsRes] = await Promise.all([
              runtimeMod.requestBridge(bridgeInfo, 'GET', '/api/health', null, 2000),
              runtimeMod.requestBridge(bridgeInfo, 'GET', '/api/sessions', null, 2000),
            ]);
            if (healthRes.status === 200 && healthRes.data?.ok) {
              bridgeHealth = healthRes.data;
            }
            if (sessionsRes.status === 200 && sessionsRes.data?.ok && Array.isArray(sessionsRes.data.sessions)) {
              sessions = sessionsRes.data.sessions;
            }
          } catch {
            // ignore transient bridge error
          }
        }

        const llmService = typeof ctx?.get === 'function' ? ctx.get('llm') : null;
        const catalog = await listVisibleModelCatalog(llmService);

        return {
          ok: true,
          plugin: {
            name: pkg.name,
            version: pkg.version,
            description: pkg.description,
            platform: process.platform,
            platformSupported,
            installDir: BRIDGE_ROOT,
            runtimeDir,
            agentScriptPath,
            bundledAgentScriptPath,
            attachCommand: `"${attachCmdPath}" attach`,
            detachAllCommand: `"${attachCmdPath}" detach --all`,
            detachAllVbsPath,
            nodeVersion: process.version,
          },
          bridge: {
            alive: Boolean(bridgeInfo),
            pid: bridgeHealth?.pid ?? bridgeInfo?.pid ?? null,
            port: bridgeHealth?.port ?? bridgeInfo?.port ?? null,
            activeSessions: bridgeHealth?.activeSessions ?? sessions.filter((s) => s.status === 'ACTIVE').length,
            dingtalk: bridgeHealth?.dingtalk ?? null,
            aiReviewStatus: bridgeHealth?.aiReview ?? null,
          },
          sessions,
          reviewHost: { ...reviewHostState },
          dingtalkRelay: { ...dingtalkRelayState },
          aiReview: readAiReviewRawConfig(runtimeDir),
          dingtalk: readDingTalkRawConfig(runtimeDir),
          catalog,
        };
      }

      const handleState = async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res)) return;
        try {
          sendJson(res, 200, await buildStateSnapshot());
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleAiReview = async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res, { requireSameOrigin: true })) return;
        try {
          const body = await readJsonBody(req);
          const nextConfig = buildAiReviewWritePayload(body);
          fs.mkdirSync(runtimeDir, { recursive: true });
          const configPath = aiReviewMod.getAiReviewConfigPath(runtimeDir);
          runtimeMod.writeJsonAtomic(configPath, nextConfig);

          let reloaded = false;
          let aiReviewStatus = null;
          const bridgeInfo = await runtimeMod.isBridgeAlive(runtimeDir);
          if (bridgeInfo) {
            try {
              const reloadRes = await runtimeMod.requestBridge(bridgeInfo, 'POST', '/api/ai-review/reload', {}, 5000);
              reloaded = reloadRes.status === 200 && reloadRes.data?.ok === true;
              aiReviewStatus = reloadRes.data?.aiReview ?? null;
            } catch {
              reloaded = false;
            }
          }

          sendJson(res, 200, {
            ok: true,
            savedPath: configPath,
            reloaded,
            aiReviewStatus,
            aiReview: readAiReviewRawConfig(runtimeDir),
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleAiReviewTest = async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res, { requireSameOrigin: true })) return;
        try {
          const body = await readJsonBody(req);
          const command = String(body.command || 'systemctl restart nginx').trim();
          const policy = policyMod.classifyCommand(command);
          const bridgeInfo = await runtimeMod.ensureBridgeRunning({ runtimeDir });
          const testRes = await runtimeMod.requestBridge(
            bridgeInfo,
            'POST',
            '/api/ai-review/test',
            {
              command,
              sessionLabel: '插件面板 | AI 安全审查测试',
              reason: policy.reason || 'PANEL_AI_REVIEW_TEST',
            },
            90000
          );
          sendJson(res, 200, {
            ok: testRes.status === 200 && testRes.data?.ok === true,
            command,
            policy,
            review: testRes.data?.review ?? null,
            aiReview: testRes.data?.aiReview ?? null,
          });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleBridgeAction = async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res, { requireSameOrigin: true })) return;
        try {
          const body = await readJsonBody(req);
          const action = String(body.action || '').trim();

          if (action === 'start') {
            const info = await runtimeMod.ensureBridgeRunning({ runtimeDir });
            sendJson(res, 200, { ok: true, action, bridge: info });
            return;
          }
          if (action === 'restart') {
            const info = await restartBridgeDaemon(runtimeDir);
            sendJson(res, 200, { ok: true, action, bridge: info });
            return;
          }
          if (action === 'test-popup') {
            const info = await runtimeMod.ensureBridgeRunning({ runtimeDir });
            const popRes = await runtimeMod.requestBridge(
              info,
              'POST',
              '/api/approval/test',
              {
                sessionLabel: '插件面板 | 审批弹窗测试',
                command: 'systemctl restart nginx',
              },
              70000
            );
            sendJson(res, 200, { ok: popRes.status === 200, action, result: popRes.data });
            return;
          }
          if (action === 'sync-antigravity') {
            const result = await runSetupAntigravity();
            sendJson(res, result.ok ? 200 : 500, { action, ...result });
            return;
          }
          if (action === 'sync-agent-hint') {
            const result = syncAgentHint(runtimeDir);
            sendJson(res, result.ok ? 200 : 500, { action, ...result });
            return;
          }
          if (action === 'detach-session') {
            const sessionId = String(body.sessionId || '').trim();
            if (!sessionId) {
              sendJson(res, 400, { ok: false, action, error: 'MISSING_SESSION_ID' });
              return;
            }
            const info = await runtimeMod.isBridgeAlive(runtimeDir);
            if (!info) {
              sendJson(res, 400, { ok: false, action, error: 'BRIDGE_NOT_RUNNING' });
              return;
            }
            const dRes = await runtimeMod.requestBridge(
              info,
              'POST',
              `/api/sessions/${encodeURIComponent(sessionId)}/detach`,
              {},
              5000
            );
            sendJson(res, dRes.status === 200 && dRes.data?.ok ? 200 : 400, {
              ok: dRes.status === 200 && dRes.data?.ok === true,
              action,
              sessionId: dRes.data?.sessionId || sessionId,
              error: dRes.data?.message || dRes.data?.errorCode || (dRes.status === 200 ? undefined : `HTTP_${dRes.status}`),
            });
            return;
          }
          if (action === 'detach-all') {
            const info = await runtimeMod.isBridgeAlive(runtimeDir);
            if (!info) {
              sendJson(res, 200, { ok: true, action, detachedCount: 0, detachedSessionIds: [] });
              return;
            }
            const dRes = await runtimeMod.requestBridge(info, 'POST', '/api/sessions/detach-all', {}, 5000);
            if (dRes.status === 200 && dRes.data?.ok) {
              sendJson(res, 200, {
                ok: true,
                action,
                detachedCount: Number(dRes.data.detachedCount || 0),
                detachedSessionIds: Array.isArray(dRes.data.detachedSessionIds) ? dRes.data.detachedSessionIds : [],
              });
              return;
            }
            // Fallback for older running bridge daemon without /api/sessions/detach-all
            if (dRes.status === 404) {
              const listRes = await runtimeMod.requestBridge(info, 'GET', '/api/sessions', null, 5000);
              const active = (listRes.data?.sessions || []).filter((s) => s.status === 'ACTIVE');
              const detachedSessionIds = [];
              for (const s of active) {
                const oneRes = await runtimeMod.requestBridge(
                  info,
                  'POST',
                  `/api/sessions/${encodeURIComponent(s.sessionId)}/detach`,
                  {},
                  5000
                );
                if (oneRes.status === 200 && oneRes.data?.ok) {
                  detachedSessionIds.push(s.sessionId);
                }
              }
              sendJson(res, 200, {
                ok: true,
                action,
                detachedCount: detachedSessionIds.length,
                detachedSessionIds,
              });
              return;
            }
            sendJson(res, 500, {
              ok: false,
              action,
              error: dRes.data?.message || dRes.data?.errorCode || `HTTP_${dRes.status}`,
            });
            return;
          }

          sendJson(res, 400, { ok: false, error: `UNKNOWN_ACTION: ${action}` });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleDingTalkSave = async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res, { requireSameOrigin: true })) return;
        try {
          const body = await readJsonBody(req);
          const nextConfig = buildDingTalkWritePayload(body, runtimeDir);
          fs.mkdirSync(runtimeDir, { recursive: true });
          const configPath = dingtalkMod.getDingTalkConfigPath(runtimeDir);
          runtimeMod.writeJsonAtomic(configPath, nextConfig);

          let reloaded = false;
          let dingtalkStatus = null;
          const bridgeInfo = nextConfig.enabled
            ? await runtimeMod.ensureBridgeRunning({ runtimeDir })
            : await runtimeMod.isBridgeAlive(runtimeDir);
          if (bridgeInfo) {
            try {
              const reloadRes = await runtimeMod.requestBridge(bridgeInfo, 'POST', '/api/dingtalk/reload', {}, 8000);
              reloaded = reloadRes.status === 200 && reloadRes.data?.ok === true;
              dingtalkStatus = reloadRes.data?.dingtalk ?? null;
            } catch {
              reloaded = false;
            }
          }

          sendJson(res, 200, {
            ok: true,
            savedPath: configPath,
            reloaded,
            dingtalkStatus,
            dingtalk: readDingTalkRawConfig(runtimeDir),
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleDingTalkDetect = async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res)) return;
        try {
          sendJson(res, 200, { ok: true, detected: detectDshDingTalkConfig() });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleDingTalkBind = async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res, { requireSameOrigin: true })) return;
        try {
          const body = await readJsonBody(req);
          const action = String(body.action || 'status').trim();
          const bridgeInfo = await runtimeMod.ensureBridgeRunning({ runtimeDir });

          if (action === 'start') {
            const startRes = await runtimeMod.requestBridge(
              bridgeInfo,
              'POST',
              '/api/dingtalk/bind/start',
              {
                clientId: body.clientId,
                clientSecret: body.clientSecret,
                timeoutSeconds: body.timeoutSeconds || 90,
              },
              15000
            );
            sendJson(res, startRes.status === 200 ? 200 : 400, startRes.data || { ok: false, error: 'BIND_START_FAILED' });
            return;
          }
          if (action === 'cancel') {
            const cancelRes = await runtimeMod.requestBridge(bridgeInfo, 'POST', '/api/dingtalk/bind/cancel', {}, 5000);
            sendJson(res, 200, cancelRes.data || { ok: true });
            return;
          }
          const stRes = await runtimeMod.requestBridge(bridgeInfo, 'GET', '/api/dingtalk/bind/status', null, 5000);
          sendJson(res, 200, stRes.data || { ok: true, bind: { active: false, status: 'IDLE' } });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleDingTalkTest = async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res, { requireSameOrigin: true })) return;
        try {
          const body = await readJsonBody(req);
          const bridgeInfo = await runtimeMod.ensureBridgeRunning({ runtimeDir });
          const testRes = await runtimeMod.requestBridge(
            bridgeInfo,
            'POST',
            '/api/approval/test',
            {
              sessionLabel: '插件面板 | 钉钉审批测试',
              reason: '重启 Nginx 服务会导致短暂连接中断，需人工确认后执行（审批预览，不会执行任何远端命令）。',
              command: String(body.command || 'systemctl restart nginx'),
              timeoutSeconds: 90,
            },
            100000
          );
          sendJson(res, testRes.status === 200 ? 200 : 500, testRes.data || { ok: false, error: 'TEST_FAILED' });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        }
      };

      const handleDingTalkTemplate = async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        if (!enforceAuth(req, res)) return;
        try {
          const candidates = [
            path.join(BRIDGE_ROOT, 'templates', 'dingtalk-card-template-scroll3.json'),
            path.join(BRIDGE_ROOT, 'dingtalk-card-template-scroll3.json'),
          ];
          const tplPath = candidates.find((p) => fs.existsSync(p));
          if (!tplPath) {
            sendJson(res, 404, { ok: false, error: 'TEMPLATE_NOT_FOUND' });
            return;
          }
          const raw = fs.readFileSync(tplPath, 'utf8');
          const reqUrl = new URL(req.url || ROUTE_DINGTALK_TEMPLATE, 'http://127.0.0.1');
          const isDownload = reqUrl.searchParams.get('download') === '1';
          const headers = {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          };
          if (isDownload) {
            headers['content-disposition'] = 'attachment; filename="dingtalk-card-template-scroll3.json"';
          }
          res.writeHead(200, headers);
          res.end(raw);
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        }
      };

      const registerRoute = (routePath, handler) => {
        const reg = () => scoped.webServer.register({ kind: 'exact', path: routePath, handler });
        if (typeof scoped.effect === 'function') {
          scoped.effect(reg, `dsh-xshell-bridge: ${routePath}`);
        } else {
          reg();
        }
      };

      registerRoute(ROUTE_STATE, handleState);
      registerRoute(ROUTE_AI_REVIEW, handleAiReview);
      registerRoute(ROUTE_AI_REVIEW_TEST, handleAiReviewTest);
      registerRoute(ROUTE_BRIDGE_ACTION, handleBridgeAction);
      registerRoute(ROUTE_DINGTALK, handleDingTalkSave);
      registerRoute(ROUTE_DINGTALK_DETECT, handleDingTalkDetect);
      registerRoute(ROUTE_DINGTALK_BIND, handleDingTalkBind);
      registerRoute(ROUTE_DINGTALK_TEST, handleDingTalkTest);
      registerRoute(ROUTE_DINGTALK_TEMPLATE, handleDingTalkTemplate);
    });
  }
}

export const __internals = {
  BRIDGE_ROOT,
  ROUTE_STATE,
  ROUTE_AI_REVIEW,
  ROUTE_AI_REVIEW_TEST,
  ROUTE_BRIDGE_ACTION,
  ROUTE_DINGTALK,
  ROUTE_DINGTALK_DETECT,
  ROUTE_DINGTALK_BIND,
  ROUTE_DINGTALK_TEST,
  ROUTE_DINGTALK_TEMPLATE,
  readPackageMeta,
  readAiReviewRawConfig,
  buildAiReviewWritePayload,
  readDingTalkRawConfig,
  buildDingTalkWritePayload,
  detectDshDingTalkConfig,
  syncAgentHint,
  listVisibleModelCatalog,
  normalizeReasoningInfo,
  attachDwClientRelay,
  shouldRelayDingTalkCallback,
};
