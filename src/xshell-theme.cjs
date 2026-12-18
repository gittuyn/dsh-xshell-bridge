'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ANSI_KEY_ORDER = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'black(bold)',
  'red(bold)',
  'green(bold)',
  'yellow(bold)',
  'blue(bold)',
  'magenta(bold)',
  'cyan(bold)',
  'white(bold)',
];

function readTextAutoEncoding(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

function normalizeHexColor(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return '#' + cleaned.toLowerCase();
}

function colorRefToHex(rawNumber) {
  const n = Number.parseInt(String(rawNumber ?? '').trim(), 10);
  if (!Number.isInteger(n) || n < 0 || n > 0xffffff) return null;
  // Windows COLORREF is 0x00BBGGRR
  const r = n & 0xff;
  const g = (n >> 8) & 0xff;
  const b = (n >> 16) & 0xff;
  return (
    '#' +
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    b.toString(16).padStart(2, '0')
  );
}

function parseScsContent(content) {
  const map = new Map();
  for (const rawLine of String(content ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('[') || line.startsWith(';') || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = normalizeHexColor(line.slice(eq + 1));
    if (val) map.set(key, val);
  }

  const palette = {};
  for (let i = 0; i < ANSI_KEY_ORDER.length; i++) {
    const c = map.get(ANSI_KEY_ORDER[i]);
    if (c) palette[i] = c;
  }

  return {
    foreground: map.get('text') ?? null,
    background: map.get('background') ?? null,
    palette,
  };
}

function findXshellDocsDirs() {
  const candidates = [];
  const home = os.homedir();
  const userProfile = process.env.USERPROFILE || '';
  // Also infer real Windows user profile when running inside nested app home (e.g. C:\Users\<name>\.dsh\...)
  const usersMatch = /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(home) || /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(userProfile);

  for (const base of [home, userProfile, usersMatch ? usersMatch[1] : '']) {
    if (!base) continue;
    const dir = path.join(base, 'Documents', 'NetSarang Computer', '8', 'Xshell');
    if (!candidates.includes(dir) && fs.existsSync(dir)) {
      candidates.push(dir);
    }
  }
  return candidates;
}

function loadActiveXshellTheme(options = {}) {
  const docsDirs = options.xshellDocsDirs ?? findXshellDocsDirs();
  const builtinSchemesDir = options.builtinSchemesDir ?? 'C:\\Program Files (x86)\\NetSarang\\Xshell 8\\ColorSchemes';

  let schemeName = null;
  let cursorColor = null;
  let termCodeLogging = null;
  let matchedDocsDir = null;

  for (const docsDir of docsDirs) {
    const defaultSession = path.join(docsDir, 'Sessions', 'default.xshf');
    if (!fs.existsSync(defaultSession)) continue;
    try {
      const content = readTextAutoEncoding(defaultSession);
      const mScheme = /^ColorScheme=(.+)$/m.exec(content);
      if (mScheme) schemeName = mScheme[1].trim();
      const mCursor = /^CursorColor=(\d+)$/m.exec(content);
      if (mCursor) cursorColor = colorRefToHex(mCursor[1]);
      const mTermCode = /^TermCode=(\d+)$/m.exec(content);
      if (mTermCode) termCodeLogging = mTermCode[1] === '1';
      matchedDocsDir = docsDir;
      break;
    } catch {
      // try next
    }
  }

  if (!schemeName) return null;

  const scsCandidates = [];
  if (matchedDocsDir) {
    scsCandidates.push(path.join(matchedDocsDir, 'ColorScheme Files', `${schemeName}.scs`));
  }
  scsCandidates.push(path.join(builtinSchemesDir, `${schemeName}.scs`));

  for (const scsPath of scsCandidates) {
    if (!fs.existsSync(scsPath)) continue;
    try {
      const parsed = parseScsContent(readTextAutoEncoding(scsPath));
      return {
        name: schemeName,
        sourcePath: scsPath,
        foreground: parsed.foreground,
        background: parsed.background,
        cursor: cursorColor,
        palette: parsed.palette,
        termCodeLogging,
      };
    } catch {
      // ignore
    }
  }
  return null;
}

function buildOscPaletteApplySequence(theme) {
  if (!theme) return '';
  let seq = '';
  if (theme.foreground) seq += `\x1b]10;${theme.foreground}\x07`;
  if (theme.background) seq += `\x1b]11;${theme.background}\x07`;
  if (theme.cursor) seq += `\x1b]12;${theme.cursor}\x07`;
  if (theme.palette) {
    for (let i = 0; i < 16; i++) {
      if (theme.palette[i]) {
        seq += `\x1b]4;${i};${theme.palette[i]}\x07`;
      }
    }
  }
  return seq;
}

function buildOscPaletteResetSequence() {
  return '\x1b]104\x07\x1b]110\x07\x1b]111\x07\x1b]112\x07';
}

module.exports = {
  parseScsContent,
  colorRefToHex,
  loadActiveXshellTheme,
  buildOscPaletteApplySequence,
  buildOscPaletteResetSequence,
};
