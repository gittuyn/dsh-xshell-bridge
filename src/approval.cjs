'use strict';

const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { getRuntimeDir } = require('./runtime.cjs');

const PREBUILT_DIALOG_EXE = path.join(__dirname, '..', 'bin', 'approval-dialog.exe');
const DIALOG_SOURCE_CS = path.join(__dirname, '..', 'native', 'ApprovalDialog.cs');

let cachedDialogExe = null;

function findWindowsCscExe() {
  if (process.platform !== 'win32') return null;
  const winDir = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function ensureApprovalDialogBinary(options = {}) {
  const prebuiltPath = options.prebuiltPath ?? PREBUILT_DIALOG_EXE;
  if (prebuiltPath && fs.existsSync(prebuiltPath)) {
    return { ok: true, exePath: prebuiltPath, source: 'prebuilt' };
  }

  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  const sourcePath = options.sourcePath ?? DIALOG_SOURCE_CS;

  if (cachedDialogExe && fs.existsSync(cachedDialogExe) && !options.runtimeDir && !options.sourcePath) {
    return { ok: true, exePath: cachedDialogExe, source: 'cached' };
  }

  if (process.platform !== 'win32') {
    return {
      ok: false,
      errorCode: 'UNSUPPORTED_PLATFORM',
      message: 'Windows approval dialog is only available on win32.',
    };
  }

  if (!fs.existsSync(sourcePath)) {
    return {
      ok: false,
      errorCode: 'DIALOG_SOURCE_MISSING',
      message: 'Approval dialog C# source file not found; failing closed.',
    };
  }

  try {
    const srcContent = fs.readFileSync(sourcePath, 'utf8');
    const hash = crypto.createHash('sha256').update(srcContent, 'utf8').digest('hex').slice(0, 12);
    const binDir = path.join(runtimeDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const targetExe = path.join(binDir, `approval-dialog-${hash}.exe`);

    if (fs.existsSync(targetExe)) {
      if (!options.runtimeDir && !options.sourcePath) cachedDialogExe = targetExe;
      return { ok: true, exePath: targetExe, source: 'cached' };
    }

    const cscExe = findWindowsCscExe();
    if (!cscExe) {
      return {
        ok: false,
        errorCode: 'DIALOG_COMPILER_MISSING',
        message: 'Windows .NET Framework csc.exe not found; failing closed.',
      };
    }

    const tmpExe = path.join(binDir, `approval-dialog-${hash}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.exe`);
    const res = spawnSync(
      cscExe,
      [
        '/nologo',
        '/target:winexe',
        '/optimize+',
        '/utf8output',
        '/r:System.Windows.Forms.dll',
        '/r:System.Drawing.dll',
        `/out:${tmpExe}`,
        sourcePath,
      ],
      { windowsHide: true, encoding: 'utf8', timeout: 30000 }
    );

    if (res.status !== 0 || !fs.existsSync(tmpExe)) {
      try { if (fs.existsSync(tmpExe)) fs.unlinkSync(tmpExe); } catch { /* ignore */ }
      return {
        ok: false,
        errorCode: 'DIALOG_COMPILE_FAILED',
        message: `Failed to compile ApprovalDialog.cs: ${String(res.stderr || res.stdout || res.error?.message || '').trim().slice(0, 300)}`,
      };
    }

    try {
      fs.renameSync(tmpExe, targetExe);
    } catch {
      // Another process may have compiled the exact same hash concurrently
      try { if (fs.existsSync(tmpExe)) fs.unlinkSync(tmpExe); } catch { /* ignore */ }
      if (!fs.existsSync(targetExe)) {
        return {
          ok: false,
          errorCode: 'DIALOG_CACHE_ERROR',
          message: 'Failed to finalize compiled approval dialog binary.',
        };
      }
    }

    if (!options.runtimeDir && !options.sourcePath) cachedDialogExe = targetExe;
    return { ok: true, exePath: targetExe, source: 'compiled' };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'DIALOG_COMPILE_ERROR',
      message: err?.message || String(err),
    };
  }
}

function requestHumanApproval({ sessionLabel, reason, command, timeoutSeconds = 60, signal } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ approved: false, status: 'ABORTED', channel: 'local-popup' });
      return;
    }
    const bin = ensureApprovalDialogBinary();
    if (!bin.ok) {
      resolve({
        approved: false,
        status: bin.errorCode || 'DIALOG_MISSING',
        channel: 'local-popup',
        message: bin.message || 'Approval dialog binary unavailable; failing closed.',
      });
      return;
    }

    const timeout = Math.max(5, Math.min(300, Number(timeoutSeconds) || 60));
    const proc = spawn(bin.exePath, [], {
      windowsHide: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      finish({ approved: false, status: 'ABORTED', channel: 'local-popup' });
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const killTimer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      finish({ approved: false, status: 'TIMED_OUT', channel: 'local-popup' });
    }, (timeout + 10) * 1000);

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });

    proc.on('error', () => {
      finish({ approved: false, status: 'DIALOG_SPAWN_ERROR', channel: 'local-popup' });
    });

    proc.on('close', (code) => {
      const token = stdout.trim();
      if (code === 0 && token === 'APPROVED') {
        finish({ approved: true, status: 'APPROVED', channel: 'local-popup' });
      } else if (token === 'TIMED_OUT') {
        finish({ approved: false, status: 'TIMED_OUT', channel: 'local-popup' });
      } else {
        finish({ approved: false, status: 'DENIED', channel: 'local-popup' });
      }
    });

    const lines = [
      Buffer.from(String(sessionLabel ?? ''), 'utf8').toString('base64'),
      Buffer.from(String(reason ?? ''), 'utf8').toString('base64'),
      Buffer.from(String(command ?? ''), 'utf8').toString('base64'),
      String(timeout),
    ];
    try {
      proc.stdin.end(lines.join('\n') + '\n', 'utf8');
    } catch {
      // ignore if exited early
    }
  });
}

function waitBestEffort(promise, maxWaitMs = 5000) {
  return Promise.race([
    Promise.resolve(promise).catch(() => null),
    new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), maxWaitMs);
      t.unref?.();
    }),
  ]);
}

function createDualChannelApprover({ dingtalkManager, localPopupFn = requestHumanApproval } = {}) {
  return async function approve({ sessionLabel, reason, command, timeoutSeconds = 60 } = {}) {
    const dtStatus = dingtalkManager ? dingtalkManager.getStatus() : null;
    const useDingTalk = Boolean(dtStatus && dtStatus.enabled && dtStatus.configured);

    if (!useDingTalk) {
      return await localPopupFn({ sessionLabel, reason, command, timeoutSeconds });
    }

    const useLocalPopup = dtStatus.localPopup !== false;
    const effTimeout = Math.max(timeoutSeconds, Number(dtStatus.timeoutSeconds) || 90);
    const approvalId = `dsh-appr-${crypto.randomBytes(6).toString('hex')}`;

    const localAbort = new AbortController();
    const dtAbort = new AbortController();

    let dingtalkError = null;
    let dingtalkCardSent = false;

    const dtPromise = dingtalkManager
      .requestDingTalkApproval({
        approvalId,
        sessionLabel,
        reason,
        command,
        timeoutSeconds: effTimeout,
        signal: dtAbort.signal,
      })
      .then((res) => {
        if (!res.ok) {
          dingtalkError = res.error || 'DINGTALK_SEND_FAILED';
          return { channel: 'dingtalk', failed: true, error: dingtalkError };
        }
        dingtalkCardSent = true;
        return { channel: 'dingtalk', failed: false, ...res.result };
      })
      .catch((err) => {
        dingtalkError = err?.message || 'DINGTALK_EXCEPTION';
        return { channel: 'dingtalk', failed: true, error: dingtalkError };
      });

    if (!useLocalPopup) {
      const dtRes = await dtPromise;
      if (dtRes.failed) {
        return {
          approved: false,
          status: 'DINGTALK_ERROR',
          channel: 'dingtalk',
          approvalId,
          dingtalkError: dtRes.error,
          message: `DingTalk approval failed (${dtRes.error}) and localPopup is disabled; failing closed.`,
        };
      }
      const cardStatus =
        dtRes.status === 'APPROVED'
          ? '✅ 已允许执行（钉钉审批）'
          : dtRes.status === 'TIMED_OUT'
            ? '⏱️ 已超时自动拒绝'
            : '❌ 已拒绝（钉钉审批）';
      await waitBestEffort(dingtalkManager.updateApprovalCard(approvalId, cardStatus));
      return { ...dtRes, approvalId };
    }

    // Parallel race: both Local Windows Popup and DingTalk Interactive Card
    const localPromise = localPopupFn({
      sessionLabel,
      reason,
      command,
      timeoutSeconds: effTimeout,
      signal: localAbort.signal,
    }).then((res) => ({ channel: 'local-popup', failed: false, ...res }));

    const winner = await new Promise((resolve) => {
      let resolved = false;
      let dtFailed = false;

      dtPromise.then((res) => {
        if (resolved) return;
        if (res.failed) {
          dtFailed = true;
          // Do not resolve yet — fall back smoothly to local Windows popup
          return;
        }
        if (res.status === 'ABORTED') return;
        resolved = true;
        localAbort.abort();
        resolve(res);
      });

      localPromise.then((res) => {
        if (resolved) return;
        if (res.status === 'ABORTED') return;
        resolved = true;
        dtAbort.abort();
        resolve({ ...res, dingtalkError: dtFailed ? dingtalkError : null });
      });
    });

    // Update DingTalk card state to reflect final decision (best effort)
    if (!dingtalkError || dingtalkCardSent) {
      let statusText;
      if (winner.status === 'APPROVED') {
        statusText = winner.channel === 'dingtalk' ? '✅ 已允许执行（钉钉审批）' : '✅ 已在电脑端允许执行';
      } else if (winner.status === 'TIMED_OUT') {
        statusText = '⏱️ 已超时自动拒绝';
      } else {
        statusText = winner.channel === 'dingtalk' ? '❌ 已拒绝（钉钉审批）' : '❌ 已在电脑端拒绝';
      }
      await waitBestEffort(dingtalkManager.updateApprovalCard(approvalId, statusText));
    }

    return {
      approved: Boolean(winner.approved),
      status: winner.status,
      channel: winner.channel,
      approvalId,
      dingtalkError: dingtalkError || undefined,
    };
  };
}

module.exports = {
  DIALOG_EXE: PREBUILT_DIALOG_EXE,
  DIALOG_SOURCE_CS,
  findWindowsCscExe,
  ensureApprovalDialogBinary,
  requestHumanApproval,
  createDualChannelApprover,
};
