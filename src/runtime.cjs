'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const BRIDGE_ROOT = path.resolve(__dirname, '..');

function getBridgeRoot() {
  return BRIDGE_ROOT;
}

function getRuntimeDir() {
  if (process.env.DSH_XSHELL_RUNTIME_DIR) {
    return path.resolve(process.env.DSH_XSHELL_RUNTIME_DIR);
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'dsh-xshell-bridge');
}

function getStableAgentScriptPath(runtimeDir = getRuntimeDir()) {
  return path.join(runtimeDir, 'dsh-xshell-agent.js');
}

function toPureAsciiJsString(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (code > 127) out += '\\u' + code.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out;
}

function syncRuntimeBridgeAssets(options = {}) {
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  const bridgeRoot = options.bridgeRoot ?? BRIDGE_ROOT;
  const bundledAgentPath = path.join(bridgeRoot, 'xshell', 'dsh-xshell-agent.js');
  const stableAgentPath = getStableAgentScriptPath(runtimeDir);
  const rootFilePath = path.join(runtimeDir, 'bridge-root.txt');

  try {
    ensureRuntimeDirs(runtimeDir);
    const tmpRoot = `${rootFilePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpRoot, bridgeRoot + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpRoot, rootFilePath);

    let agentSynced = false;
    if (fs.existsSync(bundledAgentPath)) {
      const src = fs.readFileSync(bundledAgentPath, 'utf8');
      const stamped = src.replace(
        /^var BRIDGE_ROOT_HINT = ".*";$/m,
        `var BRIDGE_ROOT_HINT = "${toPureAsciiJsString(bridgeRoot)}";`
      );
      const prev = fs.existsSync(stableAgentPath) ? fs.readFileSync(stableAgentPath, 'utf8') : null;
      if (prev !== stamped) {
        const tmpAgent = `${stableAgentPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.writeFileSync(tmpAgent, stamped, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmpAgent, stableAgentPath);
      }
      agentSynced = true;
    }

    return {
      ok: true,
      bridgeRoot,
      rootFilePath,
      agentPath: agentSynced ? stableAgentPath : bundledAgentPath,
      bundledAgentPath,
      updated: agentSynced,
    };
  } catch (err) {
    return {
      ok: false,
      bridgeRoot,
      rootFilePath,
      agentPath: bundledAgentPath,
      bundledAgentPath,
      updated: false,
      reason: err?.message || String(err),
    };
  }
}

function getRuntimeFile(runtimeDir = getRuntimeDir()) {
  return path.join(runtimeDir, 'runtime.json');
}

function getLogsDir(runtimeDir = getRuntimeDir()) {
  return path.join(runtimeDir, 'logs');
}

function ensureRuntimeDirs(runtimeDir = getRuntimeDir()) {
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.mkdirSync(getLogsDir(runtimeDir), { recursive: true });
}

function writeJsonAtomic(filePath, obj) {
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function readRuntimeInfo(runtimeDir = getRuntimeDir()) {
  const filePath = getRuntimeFile(runtimeDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!data || !Number.isInteger(data.port) || typeof data.token !== 'string') {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function requestBridge(runtimeInfo, method, reqPath, body = null, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const payload = body === null ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {
      'X-DSH-Bridge-Token': runtimeInfo.token,
    };
    if (payload !== null) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = payload.length;
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: runtimeInfo.port,
        path: reqPath,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode, data: json });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('BRIDGE_HTTP_TIMEOUT'));
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function isBridgeAlive(runtimeDir = getRuntimeDir()) {
  const info = readRuntimeInfo(runtimeDir);
  if (!info) return null;
  try {
    const res = await requestBridge(info, 'GET', '/api/health', null, 1500);
    if (res.status === 200 && res.data && res.data.ok === true) {
      return info;
    }
  } catch {
    // not alive
  }
  return null;
}

async function ensureBridgeRunning(options = {}) {
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  syncRuntimeBridgeAssets({ runtimeDir });
  const existing = await isBridgeAlive(runtimeDir);
  if (existing) return existing;

  ensureRuntimeDirs(runtimeDir);
  const daemonPath = path.join(__dirname, 'bridge-daemon.cjs');
  const child = spawn(process.execPath, [daemonPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      DSH_XSHELL_RUNTIME_DIR: runtimeDir,
    },
  });
  child.unref();

  const deadline = Date.now() + (options.startupTimeoutMs ?? 6000);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    const alive = await isBridgeAlive(runtimeDir);
    if (alive) return alive;
  }
  throw new Error('Failed to start dsh-xshell-bridge daemon within timeout');
}

module.exports = {
  getBridgeRoot,
  getRuntimeDir,
  getRuntimeFile,
  getLogsDir,
  getStableAgentScriptPath,
  ensureRuntimeDirs,
  syncRuntimeBridgeAssets,
  writeJsonAtomic,
  readRuntimeInfo,
  requestBridge,
  isBridgeAlive,
  ensureBridgeRunning,
};
