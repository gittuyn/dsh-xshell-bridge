'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { stripAnsi, createNonce, buildWrappedCommand, extractSentinelOutput } = require('./ansi.cjs');
const { classifyCommand } = require('./policy-engine.cjs');
const { createDualChannelApprover } = require('./approval.cjs');
const { createDingTalkApprovalManager } = require('./dingtalk-approval.cjs');
const { createAiReviewer, formatApprovalReason } = require('./ai-review.cjs');
const {
  getRuntimeDir,
  getRuntimeFile,
  ensureRuntimeDirs,
  writeJsonAtomic,
} = require('./runtime.cjs');

const MAX_RAW_RING_BYTES = 512 * 1024;
const MAX_CLEAN_RING_CHARS = 256 * 1024;
const EXEC_HEAD_CAPTURE_CHARS = 64 * 1024;
const EXEC_TAIL_CAPTURE_CHARS = 192 * 1024;
const MAX_LOG_CHUNKS_PER_TICK = 8;
const LOG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const HEARTBEAT_STALE_MS = 8000;
const HEARTBEAT_CLOSE_MS = 30000;

function normalizeIdentity(id = {}) {
  return {
    remoteAddress: String(id.remoteAddress ?? '').trim(),
    remotePort: String(id.remotePort ?? '').trim(),
    sessionName: String(id.sessionName ?? '').trim(),
    path: String(id.path ?? '').trim(),
    tabText: String(id.tabText ?? '').trim(),
  };
}

function identitiesMatch(a, b) {
  return (
    a.remoteAddress === b.remoteAddress &&
    a.remotePort === b.remotePort &&
    a.sessionName === b.sessionName &&
    a.path === b.path &&
    a.tabText === b.tabText
  );
}

function timingSafeEqualsStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('BODY_TOO_LARGE'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendPlain(res, status, text) {
  const body = Buffer.from(String(text), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function createBridgeServer(options = {}) {
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  const preferredPort = options.port ?? (Number(process.env.DSH_XSHELL_PORT) || 17923);
  const token = options.token ?? crypto.randomBytes(24).toString('hex');
  const daemonLogPath = path.join(runtimeDir, 'daemon.log');
  const dingtalkManager =
    options.dingtalkManager ??
    createDingTalkApprovalManager({
      runtimeDir,
      logger: (msg) => {
        try {
          fs.appendFileSync(daemonLogPath, `${new Date().toISOString()} ${msg}\n`);
        } catch {
          // ignore
        }
      },
    });
  const approvalFn = options.approvalFn ?? createDualChannelApprover({ dingtalkManager });
  const aiReviewer =
    options.aiReviewer ??
    createAiReviewer({
      runtimeDir,
      logger: (msg) => {
        try {
          fs.appendFileSync(daemonLogPath, `${new Date().toISOString()} ${msg}\n`);
        } catch {
          // ignore
        }
      },
    });
  const policyOptions = options.policyOptions ?? {};
  const writeRuntimeFile = options.writeRuntimeFile !== false;
  const staleMs = options.staleMs ?? HEARTBEAT_STALE_MS;
  const closeMs = options.closeMs ?? HEARTBEAT_CLOSE_MS;

  ensureRuntimeDirs(runtimeDir);

  // Best-effort cleanup of stale session log files older than 7 days
  try {
    const logsDir = path.join(runtimeDir, 'logs');
    const cutoff = Date.now() - LOG_RETENTION_MS;
    for (const name of fs.readdirSync(logsDir)) {
      if (!name.endsWith('.log')) continue;
      const fp = path.join(logsDir, name);
      try {
        const st = fs.statSync(fp);
        if (st.isFile() && st.mtimeMs < cutoff) fs.unlinkSync(fp);
      } catch {
        // ignore in-use files
      }
    }
  } catch {
    // ignore
  }

  const sessions = new Map();
  let server = null;
  let boundPort = null;
  let pollTimer = null;

  function makeSessionLabel(session) {
    const id = session.identity;
    const parts = [];
    if (id.tabText) parts.push(id.tabText);
    if (id.sessionName && id.sessionName !== id.tabText) parts.push(id.sessionName);
    if (id.remoteAddress) {
      parts.push(id.remotePort ? `${id.remoteAddress}:${id.remotePort}` : id.remoteAddress);
    }
    return parts.length > 0 ? parts.join(' | ') : session.sessionId;
  }

  function appendRawChunk(session, buf) {
    if (!buf || buf.length === 0) return;
    session.rawBytesTotal += buf.length;
    session.rawBuffer = Buffer.concat([session.rawBuffer, buf]);
    if (session.rawBuffer.length > MAX_RAW_RING_BYTES) {
      session.rawBuffer = session.rawBuffer.subarray(session.rawBuffer.length - MAX_RAW_RING_BYTES);
    }

    const clean = stripAnsi(buf.toString('utf8'));
    if (clean.length > 0) {
      session.cleanTotalChars += clean.length;
      session.cleanBuffer += clean;
      if (session.cleanBuffer.length > MAX_CLEAN_RING_CHARS) {
        session.cleanBuffer = session.cleanBuffer.slice(session.cleanBuffer.length - MAX_CLEAN_RING_CHARS);
      }
    }

    // Stream live raw ANSI bytes to attached DSH terminal subscribers
    if (session.sseClients.size > 0) {
      const msg = `event: data\ndata: ${buf.toString('base64')}\n\n`;
      for (const client of session.sseClients) {
        try {
          client.write(msg);
        } catch {
          session.sseClients.delete(client);
        }
      }
    }

    if (clean.length > 0 && session.activeExec) {
      session.activeExec.feedLogChunk(clean);
    }
  }

  function detectLogEncoding(filePath) {
    let fd = null;
    try {
      fd = fs.openSync(filePath, 'r');
      const header = Buffer.alloc(3);
      const n = fs.readSync(fd, header, 0, 3, 0);
      if (n >= 2 && header[0] === 0xff && header[1] === 0xfe) {
        return { encoding: 'utf16le', bomBytes: 2 };
      }
      if (n >= 2 && header[0] === 0xfe && header[1] === 0xff) {
        return { encoding: 'utf16be', bomBytes: 2 };
      }
      if (n >= 3 && header[0] === 0xef && header[1] === 0xbb && header[2] === 0xbf) {
        return { encoding: 'utf8', bomBytes: 3 };
      }
      if (n >= 2) {
        return { encoding: 'utf8', bomBytes: 0 };
      }
      return null;
    } catch {
      return null;
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
  }

  function decodeLogChunkToUtf8Buffer(session, buf) {
    if (!buf || buf.length === 0) return Buffer.alloc(0);
    if (session.logEncoding === 'utf16le') {
      const text = buf.toString('utf16le').replace(/\uFEFF/g, '');
      return Buffer.from(text, 'utf8');
    }
    if (session.logEncoding === 'utf16be') {
      const swapped = Buffer.from(buf);
      swapped.swap16();
      const text = swapped.toString('utf16le').replace(/\uFEFF/g, '');
      return Buffer.from(text, 'utf8');
    }
    const text = buf.toString('utf8').replace(/\uFEFF/g, '');
    return Buffer.from(text, 'utf8');
  }

  function tailSessionLog(session) {
    if (!session.logFilePath || session.status === 'CLOSED') return;
    let stat;
    try {
      stat = fs.statSync(session.logFilePath);
    } catch {
      return;
    }
    if (!stat.isFile() || stat.size === 0) return;

    // Detect Xshell Session Log encoding (Xshell 8 defaults to UTF-16LE with FF FE BOM)
    if (!session.logEncoding) {
      const detected = detectLogEncoding(session.logFilePath);
      if (!detected) return;
      session.logEncoding = detected.encoding;
      if (session.logOffset < detected.bomBytes) {
        session.logOffset = detected.bomBytes;
      }
      if ((session.logEncoding === 'utf16le' || session.logEncoding === 'utf16be') && session.logOffset % 2 !== 0) {
        session.logOffset -= 1;
      }
    }

    // Handle log truncation/rotation
    if (stat.size < session.logOffset) {
      session.logOffset = session.logEncoding === 'utf16le' || session.logEncoding === 'utf16be' ? 2 : 0;
    }

    let fd = null;
    try {
      fd = fs.openSync(session.logFilePath, 'r');
      for (let chunkIdx = 0; chunkIdx < MAX_LOG_CHUNKS_PER_TICK; chunkIdx++) {
        let delta = stat.size - session.logOffset;
        if (delta <= 0) break;

        // Never split a 2-byte UTF-16 code unit across reads
        if (session.logEncoding === 'utf16le' || session.logEncoding === 'utf16be') {
          delta = delta - (delta % 2);
          if (delta <= 0) break;
        }

        const toRead = Math.min(delta, 256 * 1024);
        const buf = Buffer.allocUnsafe(toRead);
        let bytesRead = fs.readSync(fd, buf, 0, toRead, session.logOffset);
        if (session.logEncoding === 'utf16le' || session.logEncoding === 'utf16be') {
          bytesRead = bytesRead - (bytesRead % 2);
        }
        if (bytesRead <= 0) break;
        session.logOffset += bytesRead;
        session.logBytesObserved += bytesRead;
        const utf8Buf = decodeLogChunkToUtf8Buffer(session, buf.subarray(0, bytesRead));
        appendRawChunk(session, utf8Buf);
      }
    } catch {
      // ignore transient Windows file sharing errors
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
  }

  function closeSession(session, reason) {
    if (session.status === 'CLOSED') return;
    session.status = 'CLOSED';
    session.closeReason = reason;
    session.closedAt = Date.now();
    session.stopRequestedReason = reason;
    session.outbox = [];

    if (session.activeExec) {
      const active = session.activeExec;
      session.activeExec = null;
      active.fail('SESSION_CLOSED', `Session closed: ${reason}`);
    }

    for (const waiter of session.execQueue) {
      waiter.reject(new Error(`SESSION_CLOSED:${reason}`));
    }
    session.execQueue = [];

    const closeEvent = `event: closed\ndata: ${JSON.stringify({ reason })}\n\n`;
    for (const client of session.sseClients) {
      try {
        client.write(closeEvent);
        client.end();
      } catch {
        // ignore
      }
    }
    session.sseClients.clear();
  }

  function checkPendingExecScreenFallback(session) {
    const active = session.activeExec;
    if (!active) return;
    if (session.lastScreenClean) {
      const parsedScreen = extractSentinelOutput(session.lastScreenClean, active.nonce);
      if (parsedScreen.started) {
        active.markStarted('screen-fallback');
      }
      if (parsedScreen.completed) {
        session.activeExec = null;
        active.complete({
          exitCode: parsedScreen.exitCode,
          output: parsedScreen.output,
          truncated: false,
          totalOutputChars: parsedScreen.output.length,
          outputSource: 'screen-fallback',
        });
      }
    }
  }

  function getEffectiveStatus(session) {
    if (session.status === 'CLOSED') return 'CLOSED';
    const age = Date.now() - session.lastHeartbeatAt;
    if (age > closeMs) {
      closeSession(session, 'HEARTBEAT_EXPIRED');
      return 'CLOSED';
    }
    if (age > staleMs) {
      return 'STALE';
    }
    return 'ACTIVE';
  }

  function serializeSessionSummary(session) {
    const status = getEffectiveStatus(session);
    return {
      sessionId: session.sessionId,
      generation: session.generation,
      label: makeSessionLabel(session),
      status,
      closeReason: session.closeReason,
      identity: session.identity,
      loggingActive: session.loggingActive,
      logBytesObserved: session.logBytesObserved,
      outputSource: session.logBytesObserved > 0 ? 'session-log' : 'screen-fallback',
      busy: Boolean(session.activeExec),
      queueLength: session.execQueue.length,
      registeredAt: new Date(session.registeredAt).toISOString(),
      lastHeartbeatMsAgo: Date.now() - session.lastHeartbeatAt,
    };
  }

  function resolveSession(idOrAuto) {
    if (idOrAuto && idOrAuto !== 'active' && idOrAuto !== 'default') {
      const exact = sessions.get(idOrAuto) ?? null;
      if (!exact) {
        return { ok: false, errorCode: 'SESSION_NOT_FOUND' };
      }
      return { ok: true, session: exact };
    }
    // Fail-closed in multi-tab mode: only auto-select when strictly ONE ACTIVE session exists.
    const activeList = [];
    for (const s of sessions.values()) {
      if (getEffectiveStatus(s) === 'ACTIVE') activeList.push(s);
    }
    if (activeList.length === 0) {
      return { ok: false, errorCode: 'SESSION_NOT_FOUND' };
    }
    if (activeList.length > 1) {
      activeList.sort((a, b) => b.registeredAt - a.registeredAt);
      return {
        ok: false,
        errorCode: 'AMBIGUOUS_SESSION',
        activeSessions: activeList.map((s) => ({
          sessionId: s.sessionId,
          label: makeSessionLabel(s),
          status: 'ACTIVE',
        })),
      };
    }
    return { ok: true, session: activeList[0] };
  }

  function acquireExecSlot(session) {
    if (!session.execBusy) {
      session.execBusy = true;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      session.execQueue.push({ resolve, reject });
    });
  }

  function releaseExecSlot(session) {
    const next = session.execQueue.shift();
    if (next) {
      next.resolve();
    } else {
      session.execBusy = false;
    }
  }

  async function executeCommandOnSession(session, { command, target, timeoutMs = 30000, startTimeoutMs = 8000 }) {
    if (getEffectiveStatus(session) !== 'ACTIVE') {
      return {
        ok: false,
        errorCode: 'SESSION_NOT_ACTIVE',
        message: `Session is ${getEffectiveStatus(session)} (${session.closeReason ?? 'stale heartbeat'})`,
      };
    }

    const policy = classifyCommand(command, policyOptions);
    let approvalStatus = policy.risk === 'READ_ONLY' ? 'AUTO_ALLOWED_READONLY' : 'AUTO_ALLOWED_LOW_RISK';
    let aiReview = null;
    const aiStatus = aiReviewer.getStatus();
    const effectiveReviewMode = aiStatus.reviewMode || (aiStatus.enabled ? 'ai' : 'manual');

    if (effectiveReviewMode === 'full') {
      approvalStatus = 'FULL_PERMISSION_BYPASS';
    } else if (policy.decision !== 'AUTO_ALLOW') {
      if (effectiveReviewMode === 'ai' && aiStatus.configured) {
        aiReview = await aiReviewer.review({
          sessionLabel: makeSessionLabel(session),
          reason: policy.reason,
          kind: 'exec', target,
          command,
          policy,
        });
        if (aiReview.decision === 'allow') {
          approvalStatus = 'AI_REVIEW_ALLOWED';
        }
      }
      if (approvalStatus !== 'AI_REVIEW_ALLOWED') {
        const approvalReason = formatApprovalReason({
          policyReason: policy.reason,
          aiReview,
        });
        const approval = await approvalFn({
          sessionLabel: makeSessionLabel(session),
          reason: approvalReason,
          command,
          timeoutSeconds: 60,
        });
        approvalStatus = approval.status;
        if (!approval.approved) {
          return {
            ok: false,
            errorCode: approval.status === 'TIMED_OUT' ? 'APPROVAL_TIMED_OUT' : 'USER_DENIED',
            message:
              approval.status === 'TIMED_OUT'
                ? 'Approval dialog timed out; write command was NOT executed.'
                : 'User denied write command; command was NOT executed.',
            policy,
            approvalStatus,
            aiReview,
          };
        }
        // TOCTOU guard: re-verify session is still ACTIVE & same generation after human approval
        if (getEffectiveStatus(session) !== 'ACTIVE') {
          return {
            ok: false,
            errorCode: 'SESSION_CHANGED_DURING_APPROVAL',
            message: 'Session became inactive while waiting for approval; command aborted without replay.',
            policy,
            approvalStatus,
            aiReview,
          };
        }
      }
    }

    await acquireExecSlot(session);
    try {
      if (getEffectiveStatus(session) !== 'ACTIVE') {
        return {
          ok: false,
          errorCode: 'SESSION_NOT_ACTIVE',
          message: 'Session became inactive before execution.',
          policy,
          approvalStatus,
          aiReview,
        };
      }

      // Catch up any pending log bytes before issuing command
      tailSessionLog(session);

      const nonce = createNonce();
      const { wrapped } = buildWrappedCommand(command, nonce);
      const itemId = `exec-${nonce}`;
      const startedAt = Date.now();
      const effectiveTimeoutMs = Math.max(2000, Math.min(300000, Number(timeoutMs) || 30000));
      const effectiveStartTimeoutMs = Math.max(1500, Math.min(30000, Number(startTimeoutMs) || 8000));

      return await new Promise((resolve) => {
        let settled = false;
        let seenStart = false;
        let seenSource = null;

        const beginMarker = `__DSH_B_${nonce}__`;
        const endRe = new RegExp(`__DSH_E_${nonce}__(\\d+)__`);
        let preStartTail = '';
        let stripLeadingNewline = false;
        let endSearchTail = '';
        let headBuf = '';
        let tailBuf = '';
        let truncated = false;
        let totalOutputChars = 0;

        function appendCaptured(text) {
          if (!text) return;
          totalOutputChars += text.length;
          if (!truncated) {
            if (headBuf.length + text.length <= EXEC_HEAD_CAPTURE_CHARS + EXEC_TAIL_CAPTURE_CHARS) {
              headBuf += text;
            } else {
              const combined = headBuf + text;
              headBuf = combined.slice(0, EXEC_HEAD_CAPTURE_CHARS);
              tailBuf = combined.slice(combined.length - EXEC_TAIL_CAPTURE_CHARS);
              truncated = true;
            }
          } else {
            tailBuf += text;
            if (tailBuf.length > EXEC_TAIL_CAPTURE_CHARS) {
              tailBuf = tailBuf.slice(tailBuf.length - EXEC_TAIL_CAPTURE_CHARS);
            }
          }
        }

        function trimCapturedTail(count) {
          if (count <= 0) return;
          totalOutputChars = Math.max(0, totalOutputChars - count);
          if (!truncated) {
            headBuf = headBuf.slice(0, Math.max(0, headBuf.length - count));
          } else {
            tailBuf = tailBuf.slice(0, Math.max(0, tailBuf.length - count));
          }
        }

        function buildCapturedOutput(stripEndNewlines) {
          let out;
          if (!truncated) {
            out = headBuf;
          } else {
            const omitted = Math.max(0, totalOutputChars - headBuf.length - tailBuf.length);
            out = `${headBuf}\n... [输出过大，已省略中间 ${omitted} 字符] ...\n${tailBuf}`;
          }
          if (stripEndNewlines) {
            if (out.endsWith('\n')) out = out.slice(0, -1);
            if (out.endsWith('\n')) out = out.slice(0, -1);
          }
          return out;
        }

        const startTimer = setTimeout(() => {
          if (settled || seenStart) return;
          settled = true;
          clearTimeout(totalTimer);
          session.activeExec = null;
          resolve({
            ok: false,
            errorCode: 'SESSION_UNRESPONSIVE',
            message:
              'Did not observe sentinel start marker from remote shell; session may be blocked by an interactive prompt, disconnected, or log not flushing. Command was NOT retried.',
            policy,
            approvalStatus,
            aiReview,
            durationMs: Date.now() - startedAt,
          });
        }, effectiveStartTimeoutMs);

        const totalTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          clearTimeout(startTimer);
          session.activeExec = null;
          resolve({
            ok: false,
            errorCode: 'EXEC_TIMEOUT',
            timedOut: true,
            message: `Command did not finish within ${effectiveTimeoutMs}ms. You can read output or send Ctrl+C to interrupt.`,
            partialOutput: buildCapturedOutput(false),
            truncated,
            totalOutputChars,
            policy,
            approvalStatus,
            aiReview,
            durationMs: Date.now() - startedAt,
          });
        }, effectiveTimeoutMs);

        const active = {
          itemId,
          nonce,
          markStarted(src) {
            if (!seenStart) {
              seenStart = true;
              seenSource = src;
              clearTimeout(startTimer);
            }
          },
          feedLogChunk(cleanChunk) {
            if (settled || !cleanChunk) return;
            let rest = cleanChunk;
            if (!seenStart) {
              const combined = preStartTail + cleanChunk;
              const idx = combined.indexOf(beginMarker);
              if (idx === -1) {
                preStartTail = combined.slice(-128);
                return;
              }
              active.markStarted('session-log');
              preStartTail = '';
              rest = combined.slice(idx + beginMarker.length);
              if (rest.length === 0) {
                stripLeadingNewline = true;
                return;
              }
              if (rest.startsWith('\n')) {
                rest = rest.slice(1);
              }
            } else if (stripLeadingNewline && rest.length > 0) {
              if (rest.startsWith('\n')) rest = rest.slice(1);
              stripLeadingNewline = false;
            }

            if (!rest) return;
            const tailCheck = endSearchTail + rest;
            const endMatch = endRe.exec(tailCheck);
            if (endMatch) {
              const cutInRest = endMatch.index - endSearchTail.length;
              if (cutInRest > 0) {
                appendCaptured(rest.slice(0, cutInRest));
              } else if (cutInRest < 0) {
                trimCapturedTail(-cutInRest);
              }
              session.activeExec = null;
              const exitCode = Number.parseInt(endMatch[1], 10);
              active.complete({
                exitCode: Number.isNaN(exitCode) ? null : exitCode,
                output: buildCapturedOutput(true),
                truncated,
                totalOutputChars,
                outputSource: 'session-log',
              });
              return;
            }

            appendCaptured(rest);
            endSearchTail = tailCheck.slice(-128);
          },
          complete({ exitCode, output, truncated: isTruncated = false, totalOutputChars: totalChars, outputSource }) {
            if (settled) return;
            settled = true;
            clearTimeout(startTimer);
            clearTimeout(totalTimer);
            resolve({
              ok: true,
              sessionId: session.sessionId,
              label: makeSessionLabel(session),
              policy,
              approvalStatus,
              aiReview,
              exitCode,
              output,
              truncated: isTruncated,
              totalOutputChars: totalChars ?? output.length,
              outputSource: outputSource ?? seenSource ?? 'session-log',
              durationMs: Date.now() - startedAt,
            });
          },
          fail(errorCode, message) {
            if (settled) return;
            settled = true;
            clearTimeout(startTimer);
            clearTimeout(totalTimer);
            resolve({
              ok: false,
              errorCode,
              message,
              policy,
              approvalStatus,
              aiReview,
              durationMs: Date.now() - startedAt,
            });
          },
        };

        session.activeExec = active;
        // Prepend Ctrl+U (\x15) to discard any partial uncommitted text on the current prompt line.
        session.outbox.push({
          itemId,
          kind: 'exec',
          payload: '\x15' + wrapped + '\r',
          createdAt: Date.now(),
        });
      });
    } finally {
      releaseExecSlot(session);
    }
  }

  async function sendKeysToSession(session, { keys, specialKey, target, source = 'agent' }) {
    if (getEffectiveStatus(session) !== 'ACTIVE') {
      return {
        ok: false,
        errorCode: 'SESSION_NOT_ACTIVE',
        message: `Session is ${getEffectiveStatus(session)}`,
      };
    }

    const SPECIAL_MAP = {
      ctrl_c: '\x03',
      ctrl_d: '\x04',
      ctrl_z: '\x1a',
      ctrl_l: '\x0c',
      enter: '\r',
      tab: '\t',
      esc: '\x1b',
      q: 'q',
      space: ' ',
    };

    let payload = '';
    let displayDesc = '';
    if (specialKey) {
      const mapped = SPECIAL_MAP[String(specialKey).toLowerCase()];
      if (!mapped) {
        return { ok: false, errorCode: 'UNKNOWN_SPECIAL_KEY', message: `Unsupported specialKey: ${specialKey}` };
      }
      payload = mapped;
      displayDesc = `[SPECIAL KEY: ${specialKey}]`;
    } else if (typeof keys === 'string' && keys.length > 0) {
      payload = keys;
      displayDesc = keys;
    } else {
      return { ok: false, errorCode: 'EMPTY_KEYS', message: 'Either keys or specialKey is required.' };
    }

    const SAFE_AGENT_SPECIAL_KEYS = new Set(['ctrl_c', 'q']);
    const normalizedSpecialKey = specialKey ? String(specialKey).toLowerCase() : '';
    const isSafeAgentKey = Boolean(normalizedSpecialKey && !keys && SAFE_AGENT_SPECIAL_KEYS.has(normalizedSpecialKey));

    let approvalStatus = 'HUMAN_TTY_DIRECT';
    let aiReview = null;
    if (source !== 'human-tty') {
      const aiStatus = aiReviewer.getStatus();
      const effectiveReviewMode = aiStatus.reviewMode || (aiStatus.enabled ? 'ai' : 'manual');
      if (effectiveReviewMode === 'full') {
        approvalStatus = 'FULL_PERMISSION_BYPASS';
      } else if (isSafeAgentKey) {
        approvalStatus = 'AUTO_ALLOWED_SAFE_KEY';
      } else {
        if (effectiveReviewMode === 'ai' && aiStatus.configured) {
          aiReview = await aiReviewer.review({
            sessionLabel: makeSessionLabel(session),
            reason: 'AGENT_RAW_KEYSTROKE_INJECTION',
            kind: 'send_keys', target,
            command: displayDesc,
          });
          if (aiReview.decision === 'allow') {
            approvalStatus = 'AI_REVIEW_ALLOWED';
          }
        }
        if (approvalStatus !== 'AI_REVIEW_ALLOWED') {
          const approvalReason = formatApprovalReason({
            policyReason: 'AGENT_RAW_KEYSTROKE_INJECTION',
            aiReview,
          });
          const approval = await approvalFn({
            sessionLabel: makeSessionLabel(session),
            reason: approvalReason,
            command: displayDesc,
            timeoutSeconds: 60,
          });
          approvalStatus = approval.status;
          if (!approval.approved) {
            return {
              ok: false,
              errorCode: approval.status === 'TIMED_OUT' ? 'APPROVAL_TIMED_OUT' : 'USER_DENIED',
              message: 'Raw keystroke injection denied by user.',
              approvalStatus,
              aiReview,
            };
          }
          if (getEffectiveStatus(session) !== 'ACTIVE') {
            return {
              ok: false,
              errorCode: 'SESSION_CHANGED_DURING_APPROVAL',
              message: 'Session became inactive during approval.',
              approvalStatus,
              aiReview,
            };
          }
        }
      }
    }

    const itemId = `keys-${createNonce()}`;
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        session.keyWaiters.delete(itemId);
        resolve({
          ok: false,
          errorCode: 'KEY_ACK_TIMEOUT',
          message: 'Xshell script did not acknowledge keystroke within 5 seconds.',
          approvalStatus,
          aiReview,
        });
      }, 5000);

      session.keyWaiters.set(itemId, (ack) => {
        clearTimeout(timer);
        if (ack.ok) {
          resolve({ ok: true, sessionId: session.sessionId, itemId, approvalStatus, aiReview });
        } else {
          resolve({
            ok: false,
            errorCode: 'XSHELL_SEND_FAILED',
            message: ack.error || 'Xshell Send failed',
            approvalStatus,
            aiReview,
          });
        }
      });

      session.outbox.push({
        itemId,
        kind: 'keys',
        payload,
        createdAt: Date.now(),
      });
    });
  }

  async function handleRequest(req, res) {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    // Require local bearer token on all endpoints
    const reqToken = req.headers['x-dsh-bridge-token'] || reqUrl.searchParams.get('token') || '';
    if (!timingSafeEqualsStr(String(reqToken), token)) {
      sendJson(res, 401, { ok: false, errorCode: 'UNAUTHORIZED' });
      return;
    }

    // Health check
    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        port: boundPort,
        activeSessions: [...sessions.values()].filter((s) => getEffectiveStatus(s) === 'ACTIVE').length,
        dingtalk: dingtalkManager.getStatus(),
        aiReview: aiReviewer.getStatus(),
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/dingtalk/reload') {
      dingtalkManager.stop();
      dingtalkManager.reloadConfig();
      dingtalkManager.start();
      await new Promise((r) => setTimeout(r, 300));
      sendJson(res, 200, { ok: true, dingtalk: dingtalkManager.getStatus() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/dingtalk/callback') {
      const body = await readJsonBody(req);
      const outcome = typeof dingtalkManager.handleExternalCallback === 'function'
        ? dingtalkManager.handleExternalCallback(String(body.topic || ''), body.payload)
        : { handled: false, reason: 'UNSUPPORTED' };
      sendJson(res, 200, { ok: true, outcome });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/dingtalk/bind/start') {
      const body = await readJsonBody(req);
      const bind = await dingtalkManager.startBindCapture({
        clientId: body.clientId,
        clientSecret: body.clientSecret,
        timeoutSeconds: body.timeoutSeconds,
      });
      sendJson(res, bind.status === 'ERROR' ? 400 : 200, { ok: bind.status !== 'ERROR', bind });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/dingtalk/bind/status') {
      sendJson(res, 200, { ok: true, bind: dingtalkManager.getBindStatus() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/dingtalk/bind/cancel') {
      sendJson(res, 200, { ok: true, bind: dingtalkManager.cancelBindCapture() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/ai-review/reload') {
      aiReviewer.reloadConfig();
      sendJson(res, 200, { ok: true, aiReview: aiReviewer.getStatus() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/ai-review/test') {
      const body = await readJsonBody(req);
      const review = await aiReviewer.review({
        sessionLabel: String(body.sessionLabel || '测试预览 | AI 安全审查'),
        reason: String(body.reason || 'PREVIEW_AI_REVIEW'),
        command: String(body.command || 'systemctl restart nginx'),
      });
      sendJson(res, 200, { ok: true, review, aiReview: aiReviewer.getStatus() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/approval/test') {
      const body = await readJsonBody(req);
      const result = await approvalFn({
        sessionLabel: String(body.sessionLabel || '测试预览 | 钉钉+本机双通道审批'),
        reason: String(body.reason || '重启 Nginx 服务会导致短暂连接中断，需人工确认后执行（审批预览，不会执行任何远端命令）。'),
        command: String(body.command || 'systemctl restart nginx'),
        timeoutSeconds: Number(body.timeoutSeconds) || 60,
      });
      sendJson(res, 200, { ok: true, result, dingtalk: dingtalkManager.getStatus() });
      return;
    }

    // ---- Xshell Agent Endpoints ----
    if (req.method === 'POST' && pathname === '/agent/register') {
      const body = await readJsonBody(req);
      const sessionId = String(body.sessionId || `xshell-${createNonce()}`);
      const generation = String(body.generation || createNonce());
      const identity = normalizeIdentity(body.identity);
      const logFilePath = typeof body.logFilePath === 'string' && body.logFilePath.trim() ? body.logFilePath.trim() : null;

      let initialOffset = 0;
      if (logFilePath) {
        try {
          const st = fs.statSync(logFilePath);
          if (st.isFile()) initialOffset = st.size;
        } catch {
          initialOffset = 0;
        }
      }

      const initialScreenClean = stripAnsi(body.screenText ?? '');
      const record = {
        sessionId,
        generation,
        identity,
        logFilePath,
        logEncoding: null,
        loggingActive: Boolean(body.loggingActive),
        logOffset: initialOffset,
        logBytesObserved: 0,
        rawBytesTotal: 0,
        rawBuffer: Buffer.alloc(0),
        cleanTotalChars: 0,
        cleanBuffer: '',
        lastScreenClean: initialScreenClean,
        currentRow: Number.isInteger(body.currentRow) ? body.currentRow : 1,
        currentCol: Number.isInteger(body.currentCol) ? body.currentCol : 1,
        currentLine: typeof body.currentLine === 'string' ? stripAnsi(body.currentLine) : '',
        status: 'ACTIVE',
        closeReason: null,
        stopRequestedReason: null,
        registeredAt: Date.now(),
        lastHeartbeatAt: Date.now(),
        closedAt: null,
        outbox: [],
        activeExec: null,
        execBusy: false,
        execQueue: [],
        keyWaiters: new Map(),
        sseClients: new Set(),
      };
      sessions.set(sessionId, record);
      sendJson(res, 200, { ok: true, sessionId, generation, label: makeSessionLabel(record) });
      return;
    }

    if (req.method === 'POST' && pathname === '/agent/poll') {
      const body = await readJsonBody(req);
      const session = sessions.get(String(body.sessionId || ''));
      const plainMode = String(req.headers['x-dsh-agent-format'] || '') === 'plain';

      if (!session || session.generation !== String(body.generation || '')) {
        if (plainMode) sendPlain(res, 200, 'STOP|UNKNOWN_SESSION');
        else sendJson(res, 200, { action: 'stop', reason: 'UNKNOWN_SESSION' });
        return;
      }

      if (session.status === 'CLOSED' || session.stopRequestedReason) {
        const reason = session.stopRequestedReason || session.closeReason || 'CLOSED';
        if (plainMode) sendPlain(res, 200, `STOP|${reason}`);
        else sendJson(res, 200, { action: 'stop', reason });
        return;
      }

      const connected = body.connected === true || body.connected === 1;
      const currentIdentity = normalizeIdentity(body.identity);
      if (!connected) {
        closeSession(session, 'DISCONNECTED');
        if (plainMode) sendPlain(res, 200, 'STOP|DISCONNECTED');
        else sendJson(res, 200, { action: 'stop', reason: 'DISCONNECTED' });
        return;
      }
      if (!identitiesMatch(session.identity, currentIdentity)) {
        closeSession(session, 'IDENTITY_CHANGED');
        if (plainMode) sendPlain(res, 200, 'STOP|IDENTITY_CHANGED');
        else sendJson(res, 200, { action: 'stop', reason: 'IDENTITY_CHANGED' });
        return;
      }

      session.lastHeartbeatAt = Date.now();
      if (typeof body.loggingActive === 'boolean') session.loggingActive = body.loggingActive;
      if (typeof body.logFilePath === 'string' && body.logFilePath.trim() && !session.logFilePath) {
        session.logFilePath = body.logFilePath.trim();
      }
      if (typeof body.screenText === 'string' && body.screenText.length > 0) {
        const nextClean = stripAnsi(body.screenText);
        if (nextClean !== session.lastScreenClean) {
          session.lastScreenClean = nextClean;
          // Only do full-screen redraw fallback if Xshell Session Log itself is disabled/unavailable
          if (!session.loggingActive && session.logBytesObserved === 0 && session.sseClients.size > 0) {
            const redraw = Buffer.from('\x1b[2J\x1b[H' + nextClean.replace(/\n/g, '\r\n') + '\r\n', 'utf8');
            const msg = `event: data\ndata: ${redraw.toString('base64')}\n\n`;
            for (const client of session.sseClients) {
              try {
                client.write(msg);
              } catch {
                session.sseClients.delete(client);
              }
            }
          }
        }
      }

      tailSessionLog(session);
      checkPendingExecScreenFallback(session);

      // Track live uncommitted terminal line + cursor column (Xshell 8 Session Log is line-buffered,
      // so live typing echo and current prompt cursor position come from xsh.Screen.CurrentRow/Col).
      if (typeof body.currentLine === 'string') {
        const nextLine = stripAnsi(body.currentLine);
        const nextCol = Number.isInteger(body.currentCol) && body.currentCol >= 1 ? body.currentCol : nextLine.length + 1;
        const nextRow = Number.isInteger(body.currentRow) && body.currentRow >= 1 ? body.currentRow : session.currentRow;
        if (nextLine !== session.currentLine || nextCol !== session.currentCol || nextRow !== session.currentRow) {
          session.currentLine = nextLine;
          session.currentCol = nextCol;
          session.currentRow = nextRow;
          if (session.sseClients.size > 0) {
            const promptMsg = `event: prompt\ndata: ${JSON.stringify({ line: nextLine, col: nextCol, row: nextRow })}\n\n`;
            for (const client of session.sseClients) {
              try {
                client.write(promptMsg);
              } catch {
                session.sseClients.delete(client);
              }
            }
          }
        }
      }

      const nextItem = session.outbox.shift();
      if (nextItem) {
        if (plainMode) {
          sendPlain(res, 200, `SEND|${nextItem.itemId}|${encodeURIComponent(nextItem.payload)}`);
        } else {
          sendJson(res, 200, { action: 'send', itemId: nextItem.itemId, payload: nextItem.payload });
        }
        return;
      }

      if (plainMode) sendPlain(res, 200, 'NOOP');
      else sendJson(res, 200, { action: 'noop' });
      return;
    }

    if (req.method === 'POST' && pathname === '/agent/ack') {
      const body = await readJsonBody(req);
      const session = sessions.get(String(body.sessionId || ''));
      if (!session || session.generation !== String(body.generation || '')) {
        sendJson(res, 200, { ok: false });
        return;
      }
      const itemId = String(body.itemId || '');
      const ok = body.ok === true;
      const error = String(body.error || '');

      if (!ok) {
        if (session.activeExec && session.activeExec.itemId === itemId) {
          const active = session.activeExec;
          session.activeExec = null;
          active.fail('XSHELL_SEND_ABORTED', error || 'Xshell aborted Send (identity/connection mismatch)');
        }
        const kw = session.keyWaiters.get(itemId);
        if (kw) {
          session.keyWaiters.delete(itemId);
          kw({ ok: false, error });
        }
        if (error === 'DISCONNECTED' || error === 'IDENTITY_CHANGED') {
          closeSession(session, error);
        }
      } else {
        const kw = session.keyWaiters.get(itemId);
        if (kw) {
          session.keyWaiters.delete(itemId);
          kw({ ok: true });
        }
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && pathname === '/agent/unregister') {
      const body = await readJsonBody(req);
      const session = sessions.get(String(body.sessionId || ''));
      if (session && session.generation === String(body.generation || '')) {
        closeSession(session, String(body.reason || 'AGENT_UNREGISTERED'));
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // ---- Client / MCP / DSH Attach Endpoints ----
    if (req.method === 'GET' && pathname === '/api/sessions') {
      const list = [...sessions.values()].map(serializeSessionSummary);
      sendJson(res, 200, { ok: true, sessions: list });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/sessions/detach-all') {
      const detachedSessionIds = [];
      for (const s of sessions.values()) {
        if (s.status !== 'CLOSED') {
          closeSession(s, 'DETACHED_BY_USER');
          detachedSessionIds.push(s.sessionId);
        }
      }
      sendJson(res, 200, {
        ok: true,
        detachedCount: detachedSessionIds.length,
        detachedSessionIds,
      });
      return;
    }

    const sessionRoute = /^\/api\/sessions\/([^/]+)(?:\/(output|stream|exec|keys|detach))?$/.exec(pathname);
    if (sessionRoute) {
      const idParam = decodeURIComponent(sessionRoute[1]);
      const action = sessionRoute[2] || '';
      const resolved = resolveSession(idParam);
      if (!resolved.ok) {
        if (resolved.errorCode === 'AMBIGUOUS_SESSION') {
          sendJson(res, 409, {
            ok: false,
            errorCode: 'AMBIGUOUS_SESSION',
            message:
              'Multiple active Xshell sessions are mounted. For safety, you MUST pass an explicit sessionId (call xshell_list_sessions or pick from activeSessions below).',
            activeSessions: resolved.activeSessions,
          });
          return;
        }
        sendJson(res, 404, {
          ok: false,
          errorCode: 'SESSION_NOT_FOUND',
          message: 'No matching active Xshell session. Please run dsh-xshell-agent.js in your logged-in Xshell tab first.',
        });
        return;
      }
      const session = resolved.session;

      if (req.method === 'GET' && action === '') {
        sendJson(res, 200, { ok: true, session: serializeSessionSummary(session) });
        return;
      }

      if (req.method === 'GET' && action === 'output') {
        tailSessionLog(session);
        const lines = Math.max(1, Math.min(2000, Number(reqUrl.searchParams.get('lines')) || 120));
        const useRaw = reqUrl.searchParams.get('raw') === 'true';
        const sourceText =
          session.logBytesObserved > 0
            ? useRaw
              ? session.rawBuffer.toString('utf8')
              : session.cleanBuffer
            : session.lastScreenClean;
        const split = sourceText.split('\n');
        const sliced = split.slice(-lines).join('\n');
        sendJson(res, 200, {
          ok: true,
          sessionId: session.sessionId,
          label: makeSessionLabel(session),
          status: getEffectiveStatus(session),
          outputSource: session.logBytesObserved > 0 ? 'session-log' : 'screen-fallback',
          output: sliced,
        });
        return;
      }

      if (req.method === 'GET' && action === 'stream') {
        tailSessionLog(session);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: meta\ndata: ${JSON.stringify(serializeSessionSummary(session))}\n\n`);
        // Send recent raw buffer or screen fallback snapshot on initial attach
        if (session.rawBuffer.length > 0) {
          const recent = session.rawBuffer.subarray(Math.max(0, session.rawBuffer.length - 32768));
          res.write(`event: data\ndata: ${recent.toString('base64')}\n\n`);
        } else if (session.lastScreenClean) {
          const histLines = session.lastScreenClean.split('\n');
          if (session.currentLine && histLines.length > 0 && histLines[histLines.length - 1].trimEnd() === session.currentLine.trimEnd()) {
            histLines.pop();
          }
          if (histLines.length > 0) {
            res.write(`event: data\ndata: ${Buffer.from(histLines.join('\r\n') + '\r\n', 'utf8').toString('base64')}\n\n`);
          }
        }
        // Immediately render live prompt line and exact cursor column
        if (session.currentLine || session.currentCol > 1) {
          res.write(
            `event: prompt\ndata: ${JSON.stringify({
              line: session.currentLine,
              col: session.currentCol,
              row: session.currentRow,
            })}\n\n`
          );
        }
        session.sseClients.add(res);
        req.on('close', () => {
          session.sseClients.delete(res);
        });
        return;
      }

      if (req.method === 'POST' && action === 'exec') {
        const body = await readJsonBody(req);
        const result = await executeCommandOnSession(session, {
          target: body.fromMcp === true ? idParam : undefined,
          command: String(body.command ?? ''),
          timeoutMs: body.timeoutMs,
          startTimeoutMs: body.startTimeoutMs,
        });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && action === 'keys') {
        const body = await readJsonBody(req);
        const result = await sendKeysToSession(session, {
          target: body.fromMcp === true ? idParam : undefined,
          keys: body.keys,
          specialKey: body.specialKey,
          source: body.source === 'human-tty' ? 'human-tty' : 'agent',
        });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && action === 'detach') {
        closeSession(session, 'DETACHED_BY_USER');
        sendJson(res, 200, { ok: true, sessionId: session.sessionId });
        return;
      }
    }

    if (req.method === 'POST' && pathname === '/api/policy/check') {
      const body = await readJsonBody(req);
      const policy = classifyCommand(String(body.command ?? ''), policyOptions);
      sendJson(res, 200, { ok: true, policy });
      return;
    }

    sendJson(res, 404, { ok: false, errorCode: 'NOT_FOUND' });
  }

  function start() {
    return new Promise((resolve, reject) => {
      server = http.createServer((req, res) => {
        handleRequest(req, res).catch((err) => {
          if (!res.headersSent) {
            sendJson(res, 500, { ok: false, errorCode: 'INTERNAL_ERROR', message: err.message });
          }
        });
      });

      const listenOn = (portToTry) => {
        server.once('error', (err) => {
          if (err.code === 'EADDRINUSE' && portToTry !== 0) {
            listenOn(0);
            return;
          }
          reject(err);
        });
        server.listen(portToTry, '127.0.0.1', () => {
          boundPort = server.address().port;
          if (writeRuntimeFile) {
            writeJsonAtomic(getRuntimeFile(runtimeDir), {
              port: boundPort,
              token,
              pid: process.pid,
              startedAt: new Date().toISOString(),
            });
          }
          pollTimer = setInterval(() => {
            for (const s of sessions.values()) {
              if (getEffectiveStatus(s) === 'ACTIVE') {
                tailSessionLog(s);
              }
            }
          }, 60);
          pollTimer.unref?.();
          dingtalkManager.start();
          resolve({ port: boundPort, token, runtimeDir });
        });
      };

      listenOn(preferredPort);
    });
  }

  function stop() {
    return new Promise((resolve) => {
      dingtalkManager.stop();
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      for (const s of sessions.values()) {
        closeSession(s, 'BRIDGE_SHUTDOWN');
      }
      if (writeRuntimeFile) {
        try {
          const rf = getRuntimeFile(runtimeDir);
          if (fs.existsSync(rf)) {
            const cur = JSON.parse(fs.readFileSync(rf, 'utf8'));
            if (cur && cur.pid === process.pid) fs.unlinkSync(rf);
          }
        } catch {
          // ignore
        }
      }
      if (!server) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
  }

  return {
    start,
    stop,
    get port() {
      return boundPort;
    },
    get token() {
      return token;
    },
    sessions,
  };
}

if (require.main === module) {
  const bridge = createBridgeServer();
  bridge
    .start()
    .then(({ port, runtimeDir }) => {
      const logPath = path.join(runtimeDir, 'daemon.log');
      fs.appendFileSync(logPath, `${new Date().toISOString()} Bridge started on 127.0.0.1:${port} (pid=${process.pid})\n`);
    })
    .catch((err) => {
      process.stderr.write(`Bridge failed to start: ${err.message}\n`);
      process.exit(1);
    });

  const shutdown = () => {
    bridge.stop().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  createBridgeServer,
};
