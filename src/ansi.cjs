'use strict';

const crypto = require('node:crypto');

// Strip ANSI/VT100 CSI, OSC, DCS, single-char escapes, and normalize CR/LF.
function stripAnsi(input) {
  if (!input) return '';
  let text = String(input);
  // Strip UTF BOM if present
  text = text.replace(/\uFEFF/g, '');
  // OSC sequences: ESC ] ... BEL or ESC \
  text = text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
  // DCS / SOS / PM / APC sequences: ESC P/X/^/_ ... ESC \
  text = text.replace(/\x1b[PX^_][\s\S]*?\x1b\\/g, '');
  // CSI sequences: ESC [ ... final byte
  text = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  // Other 2-byte ESC sequences
  text = text.replace(/\x1b[@-Z\\-_]/g, '');
  // Normalize CRLF -> LF
  text = text.replace(/\r\n/g, '\n');
  // Resolve simple carriage returns within a line (e.g., progress bars)
  text = text
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) return line;
      const parts = line.split('\r');
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i].length > 0) return parts[i];
      }
      return '';
    })
    .join('\n');
  // Remove remaining non-printable control chars except \n and \t
  text = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  return text;
}

function createNonce() {
  return crypto.randomBytes(6).toString('hex');
}

// Wrap a Linux POSIX shell command with split-literal sentinels so terminal local echo
// NEVER false-matches the actual begin/end markers.
function buildWrappedCommand(command, nonce) {
  const cleanCmd = String(command ?? '').trim();
  const beginPrefix = '__DSH_B_';
  const endPrefix = '__DSH_E_';
  const beginMarker = `${beginPrefix}${nonce}__`;
  const endMarkerPrefix = `${endPrefix}${nonce}__`;
  const wrapped =
    `printf '\\n%s%s__\\n' '${beginPrefix}' '${nonce}'; ` +
    `${cleanCmd}; ` +
    `printf '\\n%s%s__%d__\\n' '${endPrefix}' '${nonce}' $?`;

  return {
    nonce,
    wrapped,
    beginMarker,
    endMarkerPrefix,
  };
}

// Extract structured command output & exit code from clean (ANSI-stripped) text.
function extractSentinelOutput(cleanText, nonce) {
  const beginMarker = `__DSH_B_${nonce}__`;
  const endRe = new RegExp(`__DSH_E_${nonce}__(\\d+)__`);

  const beginIdx = cleanText.indexOf(beginMarker);
  if (beginIdx === -1) {
    return {
      started: false,
      completed: false,
      exitCode: null,
      output: '',
    };
  }

  let afterBegin = cleanText.slice(beginIdx + beginMarker.length);
  if (afterBegin.startsWith('\n')) {
    afterBegin = afterBegin.slice(1);
  }

  const endMatch = endRe.exec(afterBegin);
  if (!endMatch) {
    return {
      started: true,
      completed: false,
      exitCode: null,
      output: afterBegin,
    };
  }

  let output = afterBegin.slice(0, endMatch.index);
  // Strip the leading newline added by the end-sentinel printf, plus one standard trailing newline from command output.
  if (output.endsWith('\n')) {
    output = output.slice(0, -1);
  }
  if (output.endsWith('\n')) {
    output = output.slice(0, -1);
  }
  const exitCode = Number.parseInt(endMatch[1], 10);

  return {
    started: true,
    completed: true,
    exitCode: Number.isNaN(exitCode) ? null : exitCode,
    output,
  };
}

module.exports = {
  stripAnsi,
  createNonce,
  buildWrappedCommand,
  extractSentinelOutput,
};
