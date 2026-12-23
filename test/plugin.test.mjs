import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

import { createRequire } from 'node:module';
import { apply, __internals } from '../plugin/index.js';

const require = createRequire(import.meta.url);
const dingtalkMod = require('../src/dingtalk-approval.cjs');
const aiReviewMod = require('../src/ai-review.cjs');
const approvalMod = require('../src/approval.cjs');
const runtimeMod = require('../src/runtime.cjs');
const { createBridgeServer } = require('../src/bridge-daemon.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_ROOT = path.resolve(__dirname, '..');

function makeMockReq(method, bodyObj = null, headers = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = { host: '127.0.0.1:3000', ...headers };
  req.destroy = () => {};
  process.nextTick(() => {
    if (bodyObj !== null) {
      req.emit('data', Buffer.from(JSON.stringify(bodyObj), 'utf8'));
    }
    req.emit('end');
  });
  return req;
}

function makeMockRes() {
  let statusCode = 200;
  let headers = {};
  let body = '';
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = hdrs;
    },
    end(chunk = '') {
      body += String(chunk);
    },
    result() {
      return {
        status: statusCode,
        headers,
        json: body ? JSON.parse(body) : null,
      };
    },
  };
}

test('package.json declares valid DSH bundle & client exports', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(BRIDGE_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-xshell-bridge');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.exports['.'], './plugin/index.js');
  assert.equal(pkg.exports['./client'], './plugin/client.js');
  assert.equal(pkg.exports['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.equal(pkg.scripts?.postinstall, undefined);
  assert.equal(pkg.scripts?.install, undefined);
  assert.ok(fs.existsSync(path.join(BRIDGE_ROOT, 'cordis.patch.yml')));
  assert.ok(fs.existsSync(path.join(BRIDGE_ROOT, 'LICENSE')));
  assert.ok(fs.existsSync(path.join(BRIDGE_ROOT, 'plugin', 'index.js')));
  assert.ok(fs.existsSync(path.join(BRIDGE_ROOT, 'plugin', 'client.js')));
  assert.ok(fs.existsSync(path.join(BRIDGE_ROOT, 'native', 'ApprovalDialog.cs')));
  assert.equal(fs.existsSync(path.join(BRIDGE_ROOT, 'bin', 'approval-dialog.exe')), false);
});

test('plugin host registers 5 native tools and webServer panel routes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xshell-plugin-test-'));
  const prevEnv = process.env.DSH_XSHELL_RUNTIME_DIR;
  process.env.DSH_XSHELL_RUNTIME_DIR = tmpDir;

  const registeredTools = [];
  const routes = new Map();
  const disposers = [];

  const mockCtx = {
    on() {},
    inject(deps, cb) {
      if (deps.includes('tools')) {
        cb({
          tools: {
            register(def) {
              registeredTools.push(def.name);
              return () => {};
            },
          },
          effect(fn) {
            const d = fn();
            if (typeof d === 'function') disposers.push(d);
          },
        });
      }
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register(entry) {
              routes.set(entry.path, entry.handler);
              return () => routes.delete(entry.path);
            },
          },
          effect(fn) {
            const d = fn();
            if (typeof d === 'function') disposers.push(d);
          },
        });
      }
    },
  };

  try {
    apply(mockCtx);
    assert.deepEqual(registeredTools.sort(), [
      'xshell_exec',
      'xshell_list_sessions',
      'xshell_policy_check',
      'xshell_read_output',
      'xshell_send_keys',
    ]);
    assert.ok(routes.has(__internals.ROUTE_STATE));
    assert.ok(routes.has(__internals.ROUTE_AI_REVIEW));
    assert.ok(routes.has(__internals.ROUTE_AI_REVIEW_TEST));
    assert.ok(routes.has(__internals.ROUTE_BRIDGE_ACTION));
    assert.ok(routes.has(__internals.ROUTE_DINGTALK));
    assert.ok(routes.has(__internals.ROUTE_DINGTALK_DETECT));
    assert.ok(routes.has(__internals.ROUTE_DINGTALK_BIND));
    assert.ok(routes.has(__internals.ROUTE_DINGTALK_TEST));
    assert.ok(routes.has(__internals.ROUTE_DINGTALK_TEMPLATE));

    // GET dingtalk card template export
    const tplReq = makeMockReq('GET');
    tplReq.url = `${__internals.ROUTE_DINGTALK_TEMPLATE}?download=1`;
    const tplRes = makeMockRes();
    await routes.get(__internals.ROUTE_DINGTALK_TEMPLATE)(tplReq, tplRes);
    const tplOut = tplRes.result();
    assert.equal(tplOut.status, 200);
    assert.ok(String(tplOut.headers['content-disposition'] || '').includes('dingtalk-card-template-scroll3.json'));
    assert.ok(tplOut.json && typeof tplOut.json === 'object');

    // GET state
    const stateRes = makeMockRes();
    await routes.get(__internals.ROUTE_STATE)(makeMockReq('GET'), stateRes);
    const state = stateRes.result();
    assert.equal(state.status, 200);
    assert.equal(state.json.ok, true);
    assert.equal(state.json.plugin.name, 'dsh-xshell-bridge');
    assert.ok(state.json.plugin.version);
    assert.ok(state.json.plugin.agentScriptPath.endsWith('dsh-xshell-agent.js'));
    assert.ok(state.json.plugin.detachAllCommand.includes('detach --all'));
    assert.ok(state.json.plugin.detachAllVbsPath.endsWith(path.join('bin', 'detach-all-hidden.vbs')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'bridge-root.txt')));

    // POST ai-review (session mode)
    const saveRes = makeMockRes();
    await routes.get(__internals.ROUTE_AI_REVIEW)(
      makeMockReq('POST', { enabled: true, mode: 'session', timeoutMs: 45000, maxTokens: 2048 }),
      saveRes
    );
    const saved = saveRes.result();
    assert.equal(saved.status, 200);
    assert.equal(saved.json.ok, true);
    assert.equal(saved.json.aiReview.enabled, true);
    assert.equal(saved.json.aiReview.mode, 'session');

    // POST ai-review (fixed mode with reasoningEffort)
    const fixedRes = makeMockRes();
    await routes.get(__internals.ROUTE_AI_REVIEW)(
      makeMockReq('POST', {
        enabled: true,
        mode: 'fixed',
        provider: 'antigravity',
        model: 'gemini-4-neon',
        reasoningEffort: 'medium',
        timeoutMs: 45000,
        maxTokens: 2048,
      }),
      fixedRes
    );
    const fixedSaved = fixedRes.result();
    assert.equal(fixedSaved.status, 200);
    assert.equal(fixedSaved.json.ok, true);
    assert.equal(fixedSaved.json.aiReview.provider, 'antigravity');
    assert.equal(fixedSaved.json.aiReview.model, 'gemini-4-neon');
    assert.equal(fixedSaved.json.aiReview.reasoningEffort, 'medium');

    // POST ai-review (fixed mode missing provider -> 400)
    const badRes = makeMockRes();
    await routes.get(__internals.ROUTE_AI_REVIEW)(
      makeMockReq('POST', { enabled: true, mode: 'fixed', provider: '', model: '' }),
      badRes
    );
    assert.equal(badRes.result().status, 400);
  } finally {
    for (const d of disposers) d();
    if (prevEnv === undefined) delete process.env.DSH_XSHELL_RUNTIME_DIR;
    else process.env.DSH_XSHELL_RUNTIME_DIR = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('plugin client module loads via __ModuleLoader__ and registers panel slots', () => {
  const clientCode = fs.readFileSync(path.join(BRIDGE_ROOT, 'plugin', 'client.js'), 'utf8');
  let loadedDef = null;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedDef = def;
        },
      },
    },
    console,
    setTimeout,
  };
  vm.runInNewContext(clientCode, sandbox, { filename: 'plugin/client.js' });
  assert.ok(loadedDef);
  assert.equal(loadedDef.id, 'dsh-xshell-bridge');

  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [init, () => {}],
    useEffect: () => {},
  };
  const exported = loadedDef.factory((mod) => {
    if (mod === 'react') return fakeReact;
    throw new Error(`Unexpected require: ${mod}`);
  });
  assert.equal(typeof exported.apply, 'function');
  assert.deepEqual([...exported.inject], ['slots']);

  const registeredSlots = [];
  exported.apply({
    slots: {
      inject(_name, fn) {
        fn();
      },
      register(meta) {
        registeredSlots.push(`${meta.name}:${meta.id || meta.key}`);
        return () => {};
      },
    },
  });

  assert.deepEqual(registeredSlots.sort(), [
    'main:xshell-bridge-panel',
    'plugins.bundle.config:dsh-xshell-bridge',
    'settings.section.icon:xshell-bridge-settings',
    'settings.section:xshell-bridge-settings',
    'sidebar.panellist:xshell-bridge-panel',
  ]);
});

test('listVisibleModelCatalog filters hidden/disabled models and extracts reasoning efforts', async () => {
  const fakeLlm = {
    async listProviders() {
      return [
        { id: 'antigravity', name: 'Antigravity (agy CLI)' },
        { id: 'disabled-provider', name: 'Hidden Provider', disabled: true },
        { id: 'empty-provider', name: 'Empty Provider' },
      ];
    },
    async listModels(provider) {
      if (provider === 'antigravity') {
        return [
          { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
          { id: 'unchecked-model', name: 'Unchecked', hidden: true },
          { id: 'disabled-model', name: 'Disabled', enabled: false },
          { id: 'plain-model', name: 'Plain Model' },
        ];
      }
      return [];
    },
    async resolveModelInfo(_provider, modelId) {
      if (modelId === 'gemini-4-neon') {
        return {
          reasoning: {
            efforts: [{ id: 'high' }, { id: 'low' }, { id: 'medium' }, { id: 'xhigh' }],
            defaultEffort: 'medium',
          },
        };
      }
      return {};
    },
  };

  const catalog = await __internals.listVisibleModelCatalog(fakeLlm);
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].provider, 'antigravity');
  assert.deepEqual(
    catalog[0].models.map((m) => m.id),
    ['gemini-4-neon', 'plain-model']
  );
  assert.equal(catalog[0].models[0].reasoning.supported, true);
  assert.deepEqual(
    catalog[0].models[0].reasoning.efforts.map((e) => e.id),
    ['low', 'medium', 'high', 'xhigh']
  );
  assert.equal(catalog[0].models[0].reasoning.defaultEffort, 'medium');
  assert.equal(catalog[0].models[1].reasoning.supported, false);
});

test('DingTalk text-reply parser and deliveryMode config validation', () => {
  assert.deepEqual(dingtalkMod.parseTextReplyAction('y 3821'), { decision: 'APPROVED', code: '3821' });
  assert.deepEqual(dingtalkMod.parseTextReplyAction('允许 3821'), { decision: 'APPROVED', code: '3821' });
  assert.deepEqual(dingtalkMod.parseTextReplyAction('@审批机器人 n 9999'), { decision: 'DENIED', code: '9999' });
  assert.deepEqual(dingtalkMod.parseTextReplyAction('拒绝'), { decision: 'DENIED', code: null });
  assert.deepEqual(dingtalkMod.parseTextReplyAction('随便聊聊'), { decision: null, code: null });

  // text mode does NOT require cardTemplateId
  assert.equal(
    dingtalkMod.isConfigComplete({
      enabled: true,
      deliveryMode: 'text',
      clientId: 'ding-app',
      clientSecret: 'sec-1234',
      cardTemplateId: '',
      targetType: 'user',
      userId: 'staff-1',
    }),
    true
  );

  // card mode requires cardTemplateId
  assert.equal(
    dingtalkMod.isConfigComplete({
      enabled: true,
      deliveryMode: 'card',
      clientId: 'ding-app',
      clientSecret: 'sec-1234',
      cardTemplateId: '',
      targetType: 'user',
      userId: 'staff-1',
    }),
    false
  );

  // buildDingTalkWritePayload allows text mode without cardTemplateId and preserves existing secret
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xshell-dt-test-'));
  try {
    const first = __internals.buildDingTalkWritePayload(
      {
        enabled: true,
        deliveryMode: 'text',
        clientId: 'ding-app',
        clientSecret: 'super-secret-value',
        targetType: 'user',
        userId: 'staff-1',
        localPopup: true,
        timeoutSeconds: 90,
      },
      tmpDir
    );
    assert.equal(first.deliveryMode, 'text');
    assert.deepEqual(first.allowedUserIds, ['staff-1']);

    fs.writeFileSync(dingtalkMod.getDingTalkConfigPath(tmpDir), JSON.stringify(first), 'utf8');
    const second = __internals.buildDingTalkWritePayload(
      {
        enabled: true,
        deliveryMode: 'text',
        clientId: 'ding-app',
        clientSecret: '',
        targetType: 'user',
        userId: 'staff-1',
      },
      tmpDir
    );
    assert.equal(second.clientSecret, 'super-secret-value');

    assert.throws(() =>
      __internals.buildDingTalkWritePayload(
        {
          enabled: true,
          deliveryMode: 'card',
          clientId: 'ding-app',
          clientSecret: '',
          cardTemplateId: '',
          targetType: 'user',
          userId: 'staff-1',
        },
        tmpDir
      )
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('detectDshDingTalkConfig reads only non-secret hints and ignores .credentials.yaml', () => {
  const tmpDsh = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-home-detect-'));
  try {
    const dtDir = path.join(tmpDsh, 'integrations', 'dsh-dingtalk');
    const botDir = path.join(dtDir, 'bots', 'dt_test1');
    fs.mkdirSync(botDir, { recursive: true });
    fs.writeFileSync(
      path.join(dtDir, 'config.json'),
      JSON.stringify({
        bots: [{ clientId: 'ding-test-key', secretRef: 'DSH_DINGTALK_BOT_SECRET_TEST1' }],
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(botDir, 'state.json'),
      JSON.stringify({ sessions: { 'p2p:staff-xyz': {} } }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDsh, '.credentials.yaml'),
      'DSH_DINGTALK_BOT_SECRET_TEST1: "must-never-be-read"\n',
      'utf8'
    );

    const detected = __internals.detectDshDingTalkConfig(tmpDsh);
    assert.equal(detected.found, true);
    assert.equal(detected.clientId, 'ding-test-key');
    assert.equal(detected.clientSecret, undefined);
    assert.equal(detected.userId, 'staff-xyz');
  } finally {
    fs.rmSync(tmpDsh, { recursive: true, force: true });
  }
});

test('webServer routes enforce DSH browserAuth session guard and same-origin on POST', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xshell-auth-test-'));
  const prevEnv = process.env.DSH_XSHELL_RUNTIME_DIR;
  process.env.DSH_XSHELL_RUNTIME_DIR = tmpDir;

  const routes = new Map();
  let authed = false;
  const mockCtx = {
    on() {},
    get(service) {
      if (service === 'connection') {
        return { browserAuth: { isAuthenticated: () => authed } };
      }
      return null;
    },
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({
          get(service) {
            return mockCtx.get(service);
          },
          webServer: {
            register(entry) {
              routes.set(entry.path, entry.handler);
              return () => routes.delete(entry.path);
            },
          },
        });
      }
    },
  };

  try {
    apply(mockCtx);
    // Unauthenticated GET -> 401
    const unauthRes = makeMockRes();
    await routes.get(__internals.ROUTE_STATE)(makeMockReq('GET'), unauthRes);
    assert.equal(unauthRes.result().status, 401);

    // Unauthenticated POST -> 401
    const unauthPost = makeMockRes();
    await routes.get(__internals.ROUTE_AI_REVIEW)(makeMockReq('POST', { enabled: false }), unauthPost);
    assert.equal(unauthPost.result().status, 401);

    // Authenticated GET -> 200
    authed = true;
    const authRes = makeMockRes();
    await routes.get(__internals.ROUTE_STATE)(makeMockReq('GET'), authRes);
    assert.equal(authRes.result().status, 200);

    // Authenticated POST with cross-origin header -> 403
    const crossPost = makeMockRes();
    await routes.get(__internals.ROUTE_AI_REVIEW)(
      makeMockReq('POST', { enabled: false }, { origin: 'https://evil.example' }),
      crossPost
    );
    assert.equal(crossPost.result().status, 403);
  } finally {
    if (prevEnv === undefined) delete process.env.DSH_XSHELL_RUNTIME_DIR;
    else process.env.DSH_XSHELL_RUNTIME_DIR = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AI review host isolates session routes, supports fixed model, and fails closed', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xshell-review-host-test-'));
  const prev = process.env.DSH_XSHELL_RUNTIME_DIR;
  process.env.DSH_XSHELL_RUNTIME_DIR = dir;
  let dispatch;
  const disposers = [];
  t.after(() => {
    for (const d of disposers) {
      try { d(); } catch { /* ignore */ }
    }
    if (prev === undefined) delete process.env.DSH_XSHELL_RUNTIME_DIR;
    else process.env.DSH_XSHELL_RUNTIME_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const config = (data) => fs.writeFileSync(aiReviewMod.getAiReviewConfigPath(dir), JSON.stringify({ enabled: true, ...data }));
  const reviewer = aiReviewMod.createAiReviewer({ runtimeDir: dir });
  config({ mode: 'session' });
  const op = { kind: 'exec', target: 'active', command: 'echo demo' };
  assert.equal((await reviewer.review(op)).decision, 'escalate');

  const calls = [];
  let output = '{"decision":"allow","reason":"低风险"}';
  let finish = 'stop';

  apply({
    on(name, handler) {
      if (name === 'tools/execute') dispatch = handler;
    },
    inject(deps, cb) {
      if (deps.includes('llm')) {
        cb({
          effect(fn) {
            const d = fn();
            if (typeof d === 'function') disposers.push(d);
          },
          llm: {
            async *stream(opts) {
              calls.push(opts);
              yield { type: 'reasoning-delta', text: 'ignored' };
              yield { type: 'text-delta', text: output };
              yield { type: 'finish', reason: { kind: finish } };
            },
          },
        });
      }
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 50));

  const run = (model, next, args = { command: op.command }, name = 'xshell_exec') =>
    dispatch(
      {
        name,
        arguments: args,
        signal: new AbortController().signal,
        agent: { session: { requestHeader: () => ({ config: { provider: 'p', model } }) } },
      },
      next
    );

  // Outside an active tool call -> escalate
  assert.equal((await reviewer.review(op)).decision, 'escalate');

  // Inside an active native tool call with explicit sessionId -> isolates target and matches once
  await run(
    'session-model-1',
    async () => {
      assert.equal((await reviewer.review({ ...op, target: 'other' })).decision, 'escalate');
      const r = await reviewer.review({ ...op, target: 'sess-a' });
      assert.equal(r.model, 'session-model-1');
      assert.equal(r.decision, 'allow');
      assert.equal((await reviewer.review({ ...op, target: 'sess-a' })).decision, 'escalate');
    },
    { command: op.command, sessionId: 'sess-a' }
  );

  // Concurrent identical calls -> conflict -> escalate
  await run('m2', () => run('m3', async () => assert.equal((await reviewer.review(op)).decision, 'escalate')));
  assert.equal(calls.length, 1);

  // MCP alias matching
  const key = await run(
    'mcp-model',
    () => reviewer.review({ target: 'test', kind: 'send_keys', command: '[SPECIAL KEY: enter]' }),
    { specialKey: 'enter', sessionId: 'test' },
    'mcp__xshell-bastion__xshell_send_keys'
  );
  assert.equal(key.model, 'mcp-model');

  // Fixed model & fail-closed on truncation / non-JSON
  config({ mode: 'fixed', provider: 'fixed-provider', model: 'fixed-model' });
  const fixedRes = await reviewer.review(op);
  assert.equal(fixedRes.model, 'fixed-model');
  assert.equal(fixedRes.provider, 'fixed-provider');
  finish = 'max-tokens';
  assert.equal((await reviewer.review(op)).decision, 'escalate');
  finish = 'stop';
  output = 'not JSON';
  assert.equal((await reviewer.review(op)).decision, 'escalate');
});

test('ApprovalDialog.cs compiles cleanly on-demand on Windows without prebuilt .exe', () => {
  if (process.platform !== 'win32') return;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xshell-csc-test-'));
  try {
    const first = approvalMod.ensureApprovalDialogBinary({ runtimeDir: tmpDir, prebuiltPath: '' });
    assert.equal(first.ok, true, first.message || 'compile failed');
    assert.equal(first.source, 'compiled');
    assert.ok(fs.existsSync(first.exePath));

    const second = approvalMod.ensureApprovalDialogBinary({ runtimeDir: tmpDir, prebuiltPath: '' });
    assert.equal(second.ok, true);
    assert.equal(second.source, 'cached');
    assert.equal(second.exePath, first.exePath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('syncRuntimeBridgeAssets writes bridge-root.txt and portable stable Xshell agent script', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xshell-sync-test-'));
  try {
    const res = runtimeMod.syncRuntimeBridgeAssets({ runtimeDir: tmpDir });
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'bridge-root.txt'), 'utf8').trim(), BRIDGE_ROOT);
    assert.ok(fs.existsSync(path.join(tmpDir, 'dsh-xshell-agent.js')));
    const bundled = fs.readFileSync(path.join(BRIDGE_ROOT, 'xshell', 'dsh-xshell-agent.js'), 'utf8');
    assert.ok(bundled.includes('var BRIDGE_ROOT_HINT = "";'), 'Bundled agent must not hardcode a personal path');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('plugin bridge action supports detach-session and detach-all against live bridge', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xshell-plugin-detach-'));
  const prevEnv = process.env.DSH_XSHELL_RUNTIME_DIR;
  process.env.DSH_XSHELL_RUNTIME_DIR = tmpDir;

  const bridge = createBridgeServer({ runtimeDir: tmpDir, port: 0, writeRuntimeFile: true });
  const info = await bridge.start();
  const routes = new Map();
  const disposers = [];

  const mockCtx = {
    on() {},
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register(entry) {
              routes.set(entry.path, entry.handler);
              return () => routes.delete(entry.path);
            },
          },
          effect(fn) {
            const d = fn();
            if (typeof d === 'function') disposers.push(d);
          },
        });
      }
    },
  };

  try {
    apply(mockCtx);
    const actionHandler = routes.get(__internals.ROUTE_BRIDGE_ACTION);
    assert.ok(typeof actionHandler === 'function');

    const reg = async (sid, name) => {
      await runtimeMod.requestBridge(info, 'POST', '/agent/register', {
        sessionId: sid,
        generation: `gen-${sid}`,
        identity: { remoteAddress: '198.51.100.15', remotePort: '60022', sessionName: name, path: '', tabText: name },
        logFilePath: null,
        loggingActive: false,
        screenText: `[root@${name} ~]#`,
      });
    };

    await reg('xsh-p-1', 'node-1');
    await reg('xsh-p-2', 'node-2');
    await reg('xsh-p-3', 'node-3');

    // Detach one session
    const oneRes = makeMockRes();
    await actionHandler(makeMockReq('POST', { action: 'detach-session', sessionId: 'xsh-p-1' }), oneRes);
    const oneOut = oneRes.result();
    assert.equal(oneOut.status, 200);
    assert.equal(oneOut.json.ok, true);
    assert.equal(oneOut.json.sessionId, 'xsh-p-1');

    // Detach all remaining active sessions
    const allRes = makeMockRes();
    await actionHandler(makeMockReq('POST', { action: 'detach-all' }), allRes);
    const allOut = allRes.result();
    assert.equal(allOut.status, 200);
    assert.equal(allOut.json.ok, true);
    assert.equal(allOut.json.detachedCount, 2);
    assert.deepEqual([...allOut.json.detachedSessionIds].sort(), ['xsh-p-2', 'xsh-p-3']);
  } finally {
    for (const d of disposers) d();
    await bridge.stop();
    if (prevEnv === undefined) delete process.env.DSH_XSHELL_RUNTIME_DIR;
    else process.env.DSH_XSHELL_RUNTIME_DIR = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('attachDwClientRelay non-destructively relays dsh-appr callbacks and cleans up on dispose', () => {
  const hostCalls = [];
  const relayed = [];
  class MockDWClient {
    onCallback(msg) {
      hostCalls.push(msg);
      return 'host-ok';
    }
  }

  const detach = __internals.attachDwClientRelay(MockDWClient, (msg) => {
    relayed.push(msg);
  });

  const client = new MockDWClient();
  const apprMsg = {
    headers: { topic: dingtalkMod.CARD_CALLBACK_TOPIC },
    data: JSON.stringify({
      outTrackId: 'dsh-appr-abc123',
      userId: 'u1',
      content: JSON.stringify({ cardPrivateData: { params: { action: 'approve', approvalId: 'dsh-appr-abc123' } } }),
    }),
  };
  const ret = client.onCallback(apprMsg);
  assert.equal(ret, 'host-ok');
  assert.equal(hostCalls.length, 1);
  assert.equal(relayed.length, 1);
  assert.equal(__internals.shouldRelayDingTalkCallback(dingtalkMod.CARD_CALLBACK_TOPIC, JSON.parse(apprMsg.data)), true);
  assert.equal(
    __internals.shouldRelayDingTalkCallback(dingtalkMod.CARD_CALLBACK_TOPIC, { outTrackId: 'other-card-1' }),
    false
  );

  detach();
  client.onCallback(apprMsg);
  assert.equal(hostCalls.length, 2);
  assert.equal(relayed.length, 1, 'Detached relay listener must not fire again');
});

test('plugin review-host sends valid DSH UserMessage, retries rejected reasoningEffort, and falls back to DSH default model in session mode', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xshell-revhost-test-'));
  const prevEnv = process.env.DSH_XSHELL_RUNTIME_DIR;
  process.env.DSH_XSHELL_RUNTIME_DIR = tmpDir;

  const { createAiReviewer, getAiReviewConfigPath, humanizePolicyReason } = aiReviewMod;
  assert.ok(humanizePolicyReason('KUBECTL_NOT_READONLY:exec').includes('kubectl exec'));

  const streamCalls = [];
  const disposers = [];

  const mockCtx = {
    on() {},
    get(name) {
      if (name === 'agentDefaultModel') {
        return {
          currentSelection: () => ({ provider: 'example-provider', model: 'example-model-flash' }),
        };
      }
      return undefined;
    },
    inject(deps, cb) {
      if (deps.includes('llm')) {
        cb({
          llm: {
            async *stream(req) {
              streamCalls.push(req);
              assert.ok(req.sessionId, 'sessionId must be provided');
              assert.deepEqual(req.tools, [], 'tools: [] must be passed to prevent tool calls during review');
              assert.ok(Array.isArray(req.messages) && req.messages.length === 1);
              assert.ok(typeof req.messages[0].id === 'string' && req.messages[0].id.length > 0);
              assert.equal(req.messages[0].role, 'user');
              assert.ok(req.messages[0].source && req.messages[0].source.kind);

              if (req.reasoningEffort === 'max') {
                yield { type: 'finish', reason: { kind: 'error', failure: { code: 'INVALID_REQUEST', message: 'unsupported effort' } } };
                return;
              }
              yield { type: 'text-delta', text: '```json\n{"decision":"escalate","reason":"进入容器执行数据库查询需人工确认"}\n```' };
              yield { type: 'finish', reason: { kind: 'stop' } };
            },
          },
          effect(fn) {
            const d = fn();
            if (typeof d === 'function') disposers.push(d);
          },
        });
      }
    },
  };

  try {
    apply(mockCtx);
    await new Promise((r) => setTimeout(r, 60));

    // 1. Fixed mode with rejected reasoningEffort='max' -> retries without effort and parses fenced JSON
    fs.writeFileSync(
      getAiReviewConfigPath(tmpDir),
      JSON.stringify({
        reviewMode: 'ai',
        enabled: true,
        mode: 'fixed',
        provider: 'example-provider',
        model: 'example-model-flash',
        reasoningEffort: 'max',
      }),
      'utf8'
    );
    const reviewer = createAiReviewer({ runtimeDir: tmpDir });
    const rFixed = await reviewer.review({
      sessionLabel: 'prod-k8s',
      reason: 'KUBECTL_NOT_READONLY:exec',
      command: 'kubectl -n app exec db-0 -- mysql -e "SELECT 1"',
      kind: 'exec',
      target: 'active',
    });
    assert.equal(rFixed.status, 'OK');
    assert.equal(rFixed.decision, 'escalate');
    assert.equal(rFixed.reason, '进入容器执行数据库查询需人工确认');
    assert.equal(streamCalls.length, 2, 'Should retry once without reasoningEffort');
    assert.equal(streamCalls[0].reasoningEffort, 'max');
    assert.equal(streamCalls[1].reasoningEffort, undefined);

    // 2. Session mode called from external MCP (no active tools/execute) -> falls back to DSH agentDefaultModel
    fs.writeFileSync(
      getAiReviewConfigPath(tmpDir),
      JSON.stringify({ reviewMode: 'ai', enabled: true, mode: 'session' }),
      'utf8'
    );
    const rSession = await reviewer.review({
      sessionLabel: 'prod-k8s',
      reason: 'KUBECTL_NOT_READONLY:exec',
      command: 'kubectl -n app exec db-0 -- mysql -e "SELECT 1"',
      kind: 'exec',
      target: 'active',
    });
    assert.equal(rSession.status, 'OK');
    assert.equal(rSession.provider, 'example-provider');
    assert.equal(rSession.model, 'example-model-flash');
    assert.equal(rSession.reason, '进入容器执行数据库查询需人工确认');
  } finally {
    for (const d of disposers) d();
    if (prevEnv === undefined) delete process.env.DSH_XSHELL_RUNTIME_DIR;
    else process.env.DSH_XSHELL_RUNTIME_DIR = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
