'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SAFE_ENV_VARS = new Set([
  'LC_ALL',
  'LC_CTYPE',
  'LC_MESSAGES',
  'LC_TIME',
  'LANG',
  'TZ',
  'COLUMNS',
  'LINES',
  'NO_COLOR',
  'PAGER',
]);

// Pure stateless read-only / diagnostic commands (allowed in BOTH strict-readonly and high-risk-only modes).
const ALWAYS_READONLY_CMDS = new Set([
  'ls', 'll', 'la', 'dir', 'vdir', 'tree',
  'pwd', 'whoami', 'id', 'groups', 'logname',
  'uname', 'hostname', 'uptime', 'date', 'cal', 'arch',
  'df', 'du', 'free', 'lsblk', 'blkid', 'findmnt', 'lscpu', 'lsmem', 'lspci', 'lsusb', 'nproc', 'lsmod',
  'ps', 'pgrep', 'pstree', 'vmstat', 'iostat', 'mpstat', 'sar', 'pidstat', 'slabtop',
  'ss', 'netstat', 'lsof', 'arp', 'nslookup', 'dig', 'host', 'getent',
  'cat', 'tac', 'nl', 'head', 'tail', 'wc', 'cut', 'tr', 'uniq', 'fold', 'fmt', 'column',
  'diff', 'cmp', 'comm', 'grep', 'egrep', 'fgrep', 'rg', 'zcat', 'zgrep', 'bzcat', 'xzcat',
  'stat', 'file', 'readlink', 'realpath', 'which', 'whereis', 'type', 'dirname', 'basename',
  'md5sum', 'sha1sum', 'sha256sum', 'sha512sum', 'cksum', 'sum',
  'last', 'lastlog', 'who', 'w', 'users',
  'echo', 'printf', 'true', 'false', 'test', '[',
  'strings', 'hexdump', 'od', 'xxd', 'jq', 'env', 'printenv',
  'sestatus', 'getenforce', 'lsattr', 'getfacl', 'jps', 'jstat', 'jinfo', 'jstack',
  'traceroute', 'tracepath',
]);

// Safe pure-value command substitutions allowed inside low-risk commands (e.g., backup timestamps).
const SAFE_SUBSHELL_CMDS = new Set([
  'date', 'hostname', 'pwd', 'whoami', 'id', 'uname', 'dirname', 'basename', 'realpath', 'readlink',
]);

// Sensitive system paths that must ALWAYS trigger approval on write/copy/redirect/extract.
const SENSITIVE_PATH_PATTERNS = [
  /^\/etc\/(?:passwd|shadow|gshadow|group|sudoers|fstab|hosts|resolv\.conf|crontab|profile|environment|rc\.local)/i,
  /^\/etc\/(?:sudoers\.d|ssh|pam\.d|systemd|init\.d|cron\.|sysctl\.|security|selinux|firewalld|sysconfig\/network)/i,
  /^\/(?:boot|proc|sys)(?:\/|$)/i,
  /^\/dev\/(?!null$)/i,
  /^\/(?:bin|sbin|lib|lib64|usr\/bin|usr\/sbin|usr\/lib|usr\/lib64)(?:\/|$)/i,
  /(?:^|\/)\.ssh(?:\/|$)/i,
  /^\/$/,
];

function isSensitiveTargetPath(p) {
  if (typeof p !== 'string') return false;
  const cleaned = p.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return false;
  return SENSITIVE_PATH_PATTERNS.some((re) => re.test(cleaned));
}

// High-risk commands that ALWAYS require human popup approval regardless of mode.
const ALWAYS_HIGH_RISK_CMDS = new Set([
  // Deletion & disk/data destruction
  'rm', 'rmdir', 'shred', 'unlink', 'dd', 'truncate', 'wipefs',
  'mkfs', 'mkfs.ext4', 'mkfs.ext3', 'mkfs.xfs', 'mkfs.vfat', 'mkfs.btrfs',
  'fdisk', 'gdisk', 'sfdisk', 'parted', 'cfdisk', 'fsck', 'e2fsck', 'xfs_repair',
  'lvremove', 'vgremove', 'pvremove', 'lvreduce', 'mdadm', 'umount', 'swapoff', 'swapon',
  // System power & process termination
  'reboot', 'shutdown', 'poweroff', 'halt', 'init', 'telinit',
  'kill', 'pkill', 'killall', 'fuser',
  // Privilege escalation, accounts & permissions
  'sudo', 'su', 'doas', 'passwd', 'chpasswd', 'visudo',
  'useradd', 'userdel', 'usermod', 'groupadd', 'groupdel', 'groupmod', 'gpasswd',
  'chmod', 'chown', 'chgrp', 'setfacl', 'chattr', 'setenforce', 'chcon', 'semanage',
  // File overwrite / relocation / links
  'mv', 'ln', 'install',
  // Dynamic code / arbitrary command executors
  'eval', 'exec', 'source', '.', 'bash', 'sh', 'zsh', 'dash', 'ksh', 'csh', 'tcsh',
  'xargs', 'nohup', 'setsid', 'at', 'batch', 'screen', 'tmux',
  'python', 'python3', 'python2', 'perl', 'ruby', 'node', 'php', 'lua',
  // Database & state-mutating CLI clients
  'mysql', 'mariadb', 'psql', 'mongo', 'mongosh', 'redis-cli', 'etcdctl', 'zkcli',
  // Network transfer / remote shells
  'scp', 'sftp', 'rsync', 'ssh', 'ftp', 'telnet', 'socat',
  // Interactive editors
  'vi', 'vim', 'nvim', 'nano', 'emacs', 'ed',
]);

function hasAnyFlag(args, forbidden) {
  for (const a of args) {
    if (forbidden.has(a)) return true;
    for (const f of forbidden) {
      if (f.startsWith('--') && a.startsWith(f + '=')) return true;
    }
  }
  return false;
}

function normalizeCommandName(rawName) {
  if (rawName.startsWith('./') || rawName.startsWith('../') || rawName.includes('..')) {
    return null;
  }
  if (rawName.includes('/')) {
    if (!/^\/(?:usr\/)?(?:local\/)?(?:s?bin)\/[A-Za-z0-9._+-]+$/.test(rawName)) {
      return null;
    }
    return rawName.slice(rawName.lastIndexOf('/') + 1);
  }
  if (!/^[A-Za-z0-9._+\[-]+$/.test(rawName)) {
    return null;
  }
  return rawName;
}

// Validate a simple $(...) expression when mode === 'high-risk-only'
function isSafeCommandSubstitution(innerExpr) {
  const trimmed = String(innerExpr ?? '').trim();
  if (!trimmed || /[\r\n\0`$|&;<>()]/.test(trimmed)) return false;
  const parts = trimmed.split(/\s+/);
  const cmd = normalizeCommandName(parts[0] || '');
  return Boolean(cmd && SAFE_SUBSHELL_CMDS.has(cmd));
}

// Tokenize a single-line POSIX shell command while tracking redirections and metacharacters.
function tokenizeShellCommand(rawCommand, mode = 'high-risk-only') {
  if (typeof rawCommand !== 'string') {
    return { ok: false, reason: 'EMPTY_COMMAND' };
  }
  const cmd = rawCommand.trim();
  if (!cmd) {
    return { ok: false, reason: 'EMPTY_COMMAND' };
  }
  if (/[\r\n\0]/.test(cmd)) {
    return { ok: false, reason: 'MULTILINE_OR_CONTROL_CHAR' };
  }

  const allowLowRiskSyntax = mode === 'high-risk-only';
  const tokens = [];
  const outputRedirectTargets = [];
  let current = '';
  let inToken = false;
  let quote = null; // null | "'" | '"'

  function pushCurrent() {
    if (inToken) {
      tokens.push({ type: 'word', value: current });
      current = '';
      inToken = false;
    }
  }

  function consumeCommandSubst(startIdx) {
    // cmd[startIdx] === '$' and cmd[startIdx + 1] === '('
    if (!allowLowRiskSyntax) {
      return { ok: false, reason: 'COMMAND_SUBSTITUTION' };
    }
    let depth = 1;
    let j = startIdx + 2;
    let inner = '';
    while (j < cmd.length && depth > 0) {
      const c = cmd[j];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      if (depth > 0) inner += c;
      j++;
    }
    if (depth !== 0) {
      return { ok: false, reason: 'UNCLOSED_COMMAND_SUBSTITUTION' };
    }
    if (!isSafeCommandSubstitution(inner)) {
      return { ok: false, reason: 'COMMAND_SUBSTITUTION' };
    }
    return { ok: true, nextIndex: j - 1, text: `$(${inner})` };
  }

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const next = cmd[i + 1] ?? '';

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '\\' && i + 1 < cmd.length) {
        current += cmd[++i];
        continue;
      }
      if (ch === '"') {
        quote = null;
        continue;
      }
      if (ch === '`') {
        return { ok: false, reason: 'COMMAND_SUBSTITUTION' };
      }
      if (ch === '$' && next === '(') {
        const sub = consumeCommandSubst(i);
        if (!sub.ok) return sub;
        current += sub.text;
        i = sub.nextIndex;
        continue;
      }
      current += ch;
      continue;
    }

    // Outside quotes
    if (ch === '\\') {
      if (i + 1 >= cmd.length) {
        return { ok: false, reason: 'TRAILING_BACKSLASH' };
      }
      inToken = true;
      current += cmd[++i];
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }

    if (ch === '`') {
      return { ok: false, reason: 'COMMAND_SUBSTITUTION' };
    }

    if (ch === '$' && next === '(') {
      const sub = consumeCommandSubst(i);
      if (!sub.ok) return sub;
      inToken = true;
      current += sub.text;
      i = sub.nextIndex;
      continue;
    }

    if ((ch === '<' || ch === '>') && next === '(') {
      return { ok: false, reason: 'PROCESS_SUBSTITUTION' };
    }

    if (/\s/.test(ch)) {
      pushCurrent();
      continue;
    }

    // Harmless stderr redirections: 2>&1 and 2>/dev/null
    if (!inToken && ch === '2' && cmd.slice(i).startsWith('2>&1')) {
      const after = cmd[i + 4] ?? '';
      if (after === '' || /\s|\||&|;/.test(after)) {
        i += 3;
        continue;
      }
    }
    if (!inToken && ch === '2' && cmd.slice(i).startsWith('2>')) {
      const rest = cmd.slice(i + 2);
      const m = /^\s*\/dev\/null(?=$|\s|\||&|;)/.exec(rest);
      if (m) {
        i += 1 + m[0].length;
        continue;
      }
      if (!allowLowRiskSyntax) {
        return { ok: false, reason: 'OUTPUT_REDIRECTION' };
      }
    }

    // Output redirections (>, >>, 1>, 2>, &>)
    if (
      ch === '>' ||
      (!inToken && (ch === '1' || ch === '2' || ch === '&') && next === '>')
    ) {
      if (!allowLowRiskSyntax) {
        return { ok: false, reason: 'OUTPUT_REDIRECTION' };
      }
      pushCurrent();
      // Advance past fd prefix and > / >>
      if (ch !== '>') i++;
      if (cmd[i + 1] === '>') i++;
      // Parse target path immediately after redirect operator
      let k = i + 1;
      while (k < cmd.length && /\s/.test(cmd[k])) k++;
      let target = '';
      let tq = null;
      while (k < cmd.length) {
        const tc = cmd[k];
        if (tq) {
          if (tc === tq) {
            tq = null;
            k++;
            continue;
          }
          target += tc;
          k++;
          continue;
        }
        if (tc === "'" || tc === '"') {
          tq = tc;
          k++;
          continue;
        }
        if (/[\s|&;<>()]/.test(tc)) break;
        target += tc;
        k++;
      }
      if (!target || tq !== null) {
        return { ok: false, reason: 'INVALID_OUTPUT_REDIRECTION' };
      }
      if (target !== '/dev/null' && isSensitiveTargetPath(target)) {
        return { ok: false, reason: `SENSITIVE_REDIRECT_TARGET:${target}` };
      }
      outputRedirectTargets.push(target);
      i = k - 1;
      continue;
    }

    // Reject heredocs (<<, <<<) and input redirections in strict mode; allow simple `< file` in high-risk-only
    if (ch === '<') {
      if (next === '<' || !allowLowRiskSyntax) {
        return { ok: false, reason: 'INPUT_REDIRECTION' };
      }
      pushCurrent();
      let k = i + 1;
      while (k < cmd.length && /\s/.test(cmd[k])) k++;
      while (k < cmd.length && !/[\s|&;<>()]/.test(cmd[k])) k++;
      i = k - 1;
      continue;
    }

    // Subshell grouping always requires approval
    if (ch === '(' || ch === ')' || ch === '{' || ch === '}') {
      return { ok: false, reason: 'SHELL_CONTROL_OPERATOR' };
    }

    // Semicolon chaining: allowed in high-risk-only (every segment still validated!), blocked in strict-readonly
    if (ch === ';') {
      if (!allowLowRiskSyntax) {
        return { ok: false, reason: 'SHELL_CONTROL_OPERATOR' };
      }
      pushCurrent();
      tokens.push({ type: 'op', value: ';' });
      continue;
    }

    // Pipeline / boolean chains
    if (ch === '|' && next === '|') {
      pushCurrent();
      tokens.push({ type: 'op', value: '||' });
      i++;
      continue;
    }
    if (ch === '|') {
      pushCurrent();
      tokens.push({ type: 'op', value: '|' });
      continue;
    }
    if (ch === '&' && next === '&') {
      pushCurrent();
      tokens.push({ type: 'op', value: '&&' });
      i++;
      continue;
    }
    if (ch === '&') {
      return { ok: false, reason: 'BACKGROUND_OPERATOR' };
    }

    inToken = true;
    current += ch;
  }

  if (quote !== null) {
    return { ok: false, reason: 'UNCLOSED_QUOTE' };
  }
  pushCurrent();

  // Split tokens into command segments separated by |, &&, ||, ;
  const segments = [];
  let seg = [];
  for (const t of tokens) {
    if (t.type === 'op') {
      if (seg.length === 0) {
        return { ok: false, reason: 'EMPTY_PIPELINE_SEGMENT' };
      }
      segments.push(seg);
      seg = [];
    } else {
      seg.push(t.value);
    }
  }
  if (seg.length === 0) {
    return { ok: false, reason: 'TRAILING_OPERATOR' };
  }
  segments.push(seg);

  return { ok: true, segments, outputRedirectTargets };
}

function validateReadOnlySegment(cmd, args, extraAllowedCommands) {
  if (ALWAYS_READONLY_CMDS.has(cmd) || extraAllowedCommands.has(cmd)) {
    return { ok: true, cmd, tier: 'READ_ONLY' };
  }

  switch (cmd) {
    case 'sort': {
      if (hasAnyFlag(args, new Set(['-o', '--output'])) || args.some((a) => /^-.*o/.test(a) && !a.startsWith('--'))) {
        return { ok: false, reason: 'SORT_OUTPUT_FLAG' };
      }
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'yq': {
      if (hasAnyFlag(args, new Set(['-i', '--inplace']))) {
        return { ok: false, reason: 'YQ_INPLACE_WRITE' };
      }
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'find': {
      for (const a of args) {
        if (/^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(a)) {
          return { ok: false, reason: `FIND_FORBIDDEN_ACTION:${a}` };
        }
      }
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'dmesg': {
      const bad = new Set(['-c', '-C', '--clear', '--read-clear', '-n', '--console-level', '-D', '-E', '--console-off', '--console-on']);
      if (hasAnyFlag(args, bad) || args.some((a) => /^-[^-]*[cCnDE]/.test(a))) {
        return { ok: false, reason: 'DMESG_MUTATING_FLAG' };
      }
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'top': {
      const hasBatch = args.some((a) => a === '-b' || /^-[^-]*b/.test(a));
      const hasIterations = args.some((a) => a === '-n' || /^-[^-]*n/.test(a));
      if (!hasBatch || !hasIterations) {
        return { ok: false, reason: 'TOP_REQUIRES_BATCH_MODE' };
      }
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'mount': {
      if (args.length === 0) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'MOUNT_WITH_ARGS' };
    }

    case 'crontab': {
      if (args.includes('-l') && !args.some((a) => /^-[eri]$/.test(a))) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: 'CRONTAB_NOT_LIST' };
    }

    case 'hostnamectl':
    case 'timedatectl':
    case 'localectl': {
      if (args.length === 0 || args[0] === 'status') return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: `${cmd.toUpperCase()}_NOT_STATUS` };
    }

    case 'sysctl': {
      if (hasAnyFlag(args, new Set(['-w', '--write', '-p', '--load', '--system']))) {
        return { ok: false, reason: 'SYSCTL_WRITE' };
      }
      if (args.some((a) => a.includes('='))) {
        return { ok: false, reason: 'SYSCTL_ASSIGN' };
      }
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'systemctl': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      const sub = nonFlag[0];
      const allowed = new Set([
        'status', 'is-active', 'is-enabled', 'is-failed',
        'list-units', 'list-unit-files', 'list-timers', 'list-sockets',
        'list-dependencies', 'show', 'cat', 'get-default',
      ]);
      if (sub && allowed.has(sub)) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: `SYSTEMCTL_WRITE_OR_UNKNOWN:${sub ?? 'none'}` };
    }

    case 'journalctl': {
      const badPrefixes = ['--vacuum-', '--flush', '--rotate', '--sync', '--relinquish-var', '--setup-keys', '--update-catalog'];
      if (args.some((a) => badPrefixes.some((p) => a.startsWith(p)))) {
        return { ok: false, reason: 'JOURNALCTL_MUTATING_FLAG' };
      }
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'service': {
      if (args.includes('--status-all') || (args.length === 2 && args[1] === 'status')) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: 'SERVICE_NOT_STATUS' };
    }

    case 'supervisorctl': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      if (nonFlag[0] === 'status') return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: `SUPERVISORCTL_NOT_STATUS:${nonFlag[0] ?? 'none'}` };
    }

    case 'pm2': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      if (new Set(['list', 'ls', 'status', 'logs', 'show', 'describe', 'info']).has(nonFlag[0])) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: `PM2_NOT_READONLY:${nonFlag[0] ?? 'none'}` };
    }

    case 'ip': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      const obj = nonFlag[0];
      const verb = nonFlag[1];
      const allowedObj = new Set(['a', 'addr', 'address', 'r', 'route', 'l', 'link', 'n', 'neigh', 'neighbour', 'rule', 'netns', 'maddr', 'mroute']);
      const forbiddenVerbs = new Set(['add', 'del', 'delete', 'set', 'change', 'replace', 'flush', 'exec', 'attach', 'detach', 'save', 'restore', 'append', 'prepend']);
      if (!obj || !allowedObj.has(obj)) return { ok: false, reason: `IP_OBJECT_NOT_ALLOWED:${obj ?? 'none'}` };
      if (verb && forbiddenVerbs.has(verb)) return { ok: false, reason: `IP_MUTATING_VERB:${verb}` };
      return { ok: true, cmd, tier: 'READ_ONLY' };
    }

    case 'ifconfig': {
      if (args.length === 0 || (args.length === 1 && !['up', 'down'].includes(args[0]))) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: 'IFCONFIG_MUTATING_ARGS' };
    }

    case 'route': {
      if (args.every((a) => a === '-n' || a === '-e' || a === '-ee' || a === '-4' || a === '-6' || a === '-v')) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: 'ROUTE_MUTATING_ARGS' };
    }

    case 'iptables':
    case 'ip6tables': {
      const hasList = args.some((a) => a === '-L' || a === '-S' || a === '--list' || a === '--list-rules');
      const hasMutate = args.some((a) => /^-[ADIFNXZPE]$/.test(a) || /^--(append|delete|insert|replace|flush|zero|new|delete-chain|policy|rename-chain)/.test(a));
      if (hasList && !hasMutate) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'IPTABLES_MUTATING' };
    }

    case 'firewall-cmd': {
      const allowedPrefixes = ['--state', '--list-', '--get-', '--info-', '--query-', '--version'];
      const hasMutate = args.some((a) => /^--(add-|remove-|change-|set-|reload|complete-reload|permanent|panic-)/.test(a));
      const allAllowed = args.length > 0 && args.every((a) => allowedPrefixes.some((p) => a.startsWith(p)) || a.startsWith('--zone='));
      if (allAllowed && !hasMutate) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'FIREWALL_CMD_MUTATING' };
    }

    case 'ufw': {
      if (args[0] === 'status') return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'UFW_NOT_STATUS' };
    }

    case 'docker':
    case 'podman':
    case 'nerdctl': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      const sub = nonFlag[0];
      const sub2 = nonFlag[1];
      const simple = new Set(['ps', 'images', 'logs', 'inspect', 'version', 'info', 'top', 'port', 'diff', 'history']);
      if (sub && simple.has(sub)) return { ok: true, cmd, tier: 'READ_ONLY' };
      if (sub === 'stats' && args.includes('--no-stream')) return { ok: true, cmd, tier: 'READ_ONLY' };
      if ((sub === 'network' || sub === 'volume') && (sub2 === 'ls' || sub2 === 'list' || sub2 === 'inspect')) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      if (sub === 'compose' && new Set(['ps', 'logs', 'config', 'images', 'ls']).has(sub2)) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: `${cmd.toUpperCase()}_NOT_READONLY:${sub ?? 'none'}` };
    }

    case 'crictl': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      const sub = nonFlag[0];
      const allowed = new Set(['ps', 'pods', 'images', 'logs', 'inspect', 'inspectp', 'inspecti', 'stats', 'info', 'version']);
      if (sub && allowed.has(sub)) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: `CRICTL_NOT_READONLY:${sub ?? 'none'}` };
    }

    case 'kubectl': {
      const positional = [];
      const valueFlags = new Set(['-n', '--namespace', '--context', '--kubeconfig', '-o', '--output', '-l', '--selector', '-c', '--container', '--tail', '--since']);
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (valueFlags.has(a)) {
          i++;
          continue;
        }
        if (a.startsWith('-')) continue;
        positional.push(a);
      }
      const sub = positional[0];
      const sub2 = positional[1];
      const simple = new Set(['get', 'describe', 'logs', 'top', 'version', 'cluster-info', 'api-resources', 'api-versions', 'explain']);
      if (sub && simple.has(sub)) return { ok: true, cmd, tier: 'READ_ONLY' };
      if (sub === 'auth' && sub2 === 'can-i') return { ok: true, cmd, tier: 'READ_ONLY' };
      if (sub === 'config' && new Set(['view', 'current-context', 'get-contexts', 'get-clusters']).has(sub2)) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: `KUBECTL_NOT_READONLY:${sub ?? 'none'}` };
    }

    case 'helm': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      const sub = nonFlag[0];
      const sub2 = nonFlag[1];
      if (new Set(['list', 'ls', 'status', 'history', 'get', 'show', 'version']).has(sub)) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      if (sub === 'repo' && sub2 === 'list') return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: `HELM_NOT_READONLY:${sub ?? 'none'}` };
    }

    case 'git': {
      if (hasAnyFlag(args, new Set(['-c', '--config-env', '--exec-path', '--upload-pack']))) {
        return { ok: false, reason: 'GIT_CONFIG_OVERRIDE' };
      }
      const positional = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '-C' || args[i] === '--git-dir' || args[i] === '--work-tree') {
          i++;
          continue;
        }
        if (args[i].startsWith('-')) continue;
        positional.push(args[i]);
      }
      const sub = positional[0];
      if (new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'describe', 'ls-files', 'ls-tree', 'cat-file']).has(sub)) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      if (sub === 'branch') {
        const mutating = new Set(['-d', '-D', '-m', '-M', '-c', '-C', '-f', '--delete', '--move', '--copy', '--set-upstream-to', '--unset-upstream']);
        if (!hasAnyFlag(args, mutating) && positional.length === 1) return { ok: true, cmd, tier: 'READ_ONLY' };
        return { ok: false, reason: 'GIT_BRANCH_MUTATING' };
      }
      if (sub === 'tag' && (positional.length === 1 || args.includes('-l') || args.includes('--list')) && !args.includes('-d')) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      if (sub === 'remote' && (positional.length === 1 || positional[1] === 'show')) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: `GIT_NOT_READONLY:${sub ?? 'none'}` };
    }

    case 'rpm': {
      if (args.some((a) => /^-[^-]*q/.test(a) || a === '--query') && !args.some((a) => /^-[^-]*[ieUF]/.test(a))) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: 'RPM_NOT_QUERY' };
    }

    case 'dpkg': {
      if (args.some((a) => /^-[lLsS]$/.test(a) || a === '--list' || a === '--status')) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'DPKG_NOT_QUERY' };
    }

    case 'yum':
    case 'dnf':
    case 'apt':
    case 'apt-get':
    case 'apt-cache': {
      const nonFlag = args.filter((a) => !a.startsWith('-'));
      const sub = nonFlag[0];
      const allowed = new Set(['list', 'info', 'show', 'search', 'repolist', 'policy', 'madison', 'check-update']);
      if (sub && allowed.has(sub)) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: `${cmd.toUpperCase()}_NOT_READONLY:${sub ?? 'none'}` };
    }

    case 'nginx':
    case 'httpd':
    case 'apachectl':
    case 'sshd': {
      if (args.length > 0 && args.every((a) => new Set(['-t', '-T', '-v', '-V']).has(a))) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: `${cmd.toUpperCase()}_NOT_TEST_OR_VERSION` };
    }

    case 'ulimit': {
      if (args.length === 1 && /^-[a-zA-Z]$/.test(args[0])) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'ULIMIT_SET' };
    }

    case 'ping':
    case 'ping6': {
      const hasCount = args.some((a) => a === '-c' || /^-c\d+$/.test(a));
      if (hasCount) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'PING_REQUIRES_COUNT_FLAG' };
    }

    case 'nc':
    case 'ncat': {
      const isScanOnly = args.some((a) => a === '-z' || /^-[^-]*z/.test(a));
      const hasExec = hasAnyFlag(args, new Set(['-e', '-c', '--exec', '--sh-exec', '-l', '--listen']));
      if (isScanOnly && !hasExec) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: 'NC_NOT_SCAN_ONLY' };
    }

    case 'openssl': {
      const sub = args[0];
      const readonlySubs = new Set(['x509', 's_client', 'verify', 'version', 'ciphers', 'dgst', 'asn1parse', 'crl', 'pkcs12']);
      const hasOut = hasAnyFlag(args, new Set(['-out', '-keyout']));
      if (sub && readonlySubs.has(sub) && !hasOut) return { ok: true, cmd, tier: 'READ_ONLY' };
      return { ok: false, reason: `OPENSSL_NOT_READONLY:${sub ?? 'none'}` };
    }

    case 'java':
    case 'go':
    case 'mvn':
    case 'gradle': {
      if (args.length === 1 && new Set(['-version', '--version', 'version', '-v', '-V']).has(args[0])) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: `${cmd.toUpperCase()}_NOT_VERSION` };
    }

    default:
      return null; // Not handled by read-only validator
  }
}

// Additional low-risk routine ops allowed in 'high-risk-only' mode.
function validateLowRiskSegment(cmd, args) {
  if (ALWAYS_HIGH_RISK_CMDS.has(cmd)) {
    return { ok: false, reason: `HIGH_RISK_COMMAND:${cmd}` };
  }

  switch (cmd) {
    case 'cd':
    case 'clear':
    case 'sleep':
    case 'base64':
    case 'iconv':
    case 'dos2unix':
    case 'unix2dos':
      return { ok: true, cmd, tier: 'LOW_RISK' };

    case 'mkdir':
    case 'touch': {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.some((t) => isSensitiveTargetPath(t))) {
        return { ok: false, reason: `SENSITIVE_PATH_TARGET:${cmd}` };
      }
      return { ok: true, cmd, tier: 'LOW_RISK' };
    }

    case 'cp': {
      const positional = args.filter((a) => !a.startsWith('-'));
      const dest = positional[positional.length - 1];
      if (!dest || isSensitiveTargetPath(dest)) {
        return { ok: false, reason: 'CP_SENSITIVE_DESTINATION' };
      }
      return { ok: true, cmd, tier: 'LOW_RISK' };
    }

    case 'tee': {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.some((t) => isSensitiveTargetPath(t))) {
        return { ok: false, reason: 'TEE_SENSITIVE_TARGET' };
      }
      return { ok: true, cmd, tier: 'LOW_RISK' };
    }

    case 'sed': {
      // Allow read-only stdout filtering; block in-place edit (-i) and GNU sed write/exec commands
      const hasInPlace = args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place' || a.startsWith('--in-place='));
      if (hasInPlace) return { ok: false, reason: 'SED_INPLACE_WRITE' };
      const joined = args.join(' ');
      if (/(?:^|[;\s])(?:w|W)\s+\S/.test(joined) || /\/e\b/.test(joined)) {
        return { ok: false, reason: 'SED_WRITE_OR_EXEC_ACTION' };
      }
      return { ok: true, cmd, tier: 'LOW_RISK' };
    }

    case 'awk':
    case 'gawk':
    case 'mawk': {
      const joined = args.join(' ');
      if (/\bsystem\s*\(|\bgetline\b|\bclose\s*\(|>>?\s*["'/]|\|\s*["']/.test(joined)) {
        return { ok: false, reason: 'AWK_SIDE_EFFECT_EXPRESSION' };
      }
      return { ok: true, cmd, tier: 'LOW_RISK' };
    }

    case 'curl': {
      // Allow read-only GET/HEAD probes; block mutating HTTP methods & file uploads
      const mutatingFlags = new Set(['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode', '-F', '--form', '-T', '--upload-file']);
      if (hasAnyFlag(args, mutatingFlags)) {
        return { ok: false, reason: 'CURL_MUTATING_PAYLOAD' };
      }
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === '-X' || a === '--request') && i + 1 < args.length) {
          const method = args[i + 1].toUpperCase();
          if (method !== 'GET' && method !== 'HEAD') {
            return { ok: false, reason: `CURL_MUTATING_METHOD:${method}` };
          }
        }
        if ((a === '-o' || a === '--output') && i + 1 < args.length) {
          if (isSensitiveTargetPath(args[i + 1])) {
            return { ok: false, reason: 'CURL_SENSITIVE_OUTPUT_PATH' };
          }
        }
      }
      return { ok: true, cmd, tier: 'LOW_RISK' };
    }

    case 'tar': {
      // Allow listing (-t), creating backup archives (-c), or extracting into non-sensitive paths; block --overwrite / -C /
      const joinedFlags = args.filter((a) => a.startsWith('-') || /^[ctxzjvJf]+$/.test(a)).join(' ');
      if (args.includes('--delete') || args.includes('--remove-files')) {
        return { ok: false, reason: 'TAR_DELETE_FLAG' };
      }
      for (let i = 0; i < args.length; i++) {
        if ((args[i] === '-C' || args[i] === '--directory') && i + 1 < args.length) {
          if (isSensitiveTargetPath(args[i + 1])) {
            return { ok: false, reason: 'TAR_SENSITIVE_DIRECTORY' };
          }
        }
        if ((args[i] === '-f' || /^-[^-]*f$/.test(args[i])) && i + 1 < args.length) {
          if (isSensitiveTargetPath(args[i + 1])) {
            return { ok: false, reason: 'TAR_SENSITIVE_ARCHIVE_PATH' };
          }
        }
      }
      if (/t/.test(joinedFlags) || /c/.test(joinedFlags)) {
        return { ok: true, cmd, tier: 'LOW_RISK' };
      }
      return { ok: false, reason: 'TAR_EXTRACT_REQUIRES_APPROVAL' };
    }

    case 'zip': {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.length > 0 && !isSensitiveTargetPath(targets[0])) {
        return { ok: true, cmd, tier: 'LOW_RISK' };
      }
      return { ok: false, reason: 'ZIP_SENSITIVE_OR_INVALID' };
    }

    case 'unzip': {
      if (args.includes('-l') || args.includes('-Z') || args.includes('-t')) {
        return { ok: true, cmd, tier: 'READ_ONLY' };
      }
      return { ok: false, reason: 'UNZIP_EXTRACT_REQUIRES_APPROVAL' };
    }

    case 'gzip':
    case 'bzip2':
    case 'xz': {
      // Only allow stdout-only (-c / -t / -l) without deleting source file
      if (args.some((a) => a === '-c' || a === '--stdout' || a === '-t' || a === '-l' || a === '-k' || a === '--keep')) {
        return { ok: true, cmd, tier: 'LOW_RISK' };
      }
      return { ok: false, reason: `${cmd.toUpperCase()}_INPLACE_REQUIRES_APPROVAL` };
    }

    default:
      return { ok: false, reason: `COMMAND_REQUIRES_APPROVAL:${cmd}` };
  }
}

function validateSegment(rawTokens, mode, extraAllowedCommands) {
  let idx = 0;
  while (idx < rawTokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTokens[idx])) {
    const varName = rawTokens[idx].slice(0, rawTokens[idx].indexOf('='));
    if (!SAFE_ENV_VARS.has(varName)) {
      return { ok: false, reason: `UNSAFE_ENV_ASSIGNMENT:${varName}` };
    }
    idx++;
  }

  if (idx >= rawTokens.length) {
    return { ok: false, reason: 'ASSIGNMENT_ONLY' };
  }

  const cmd = normalizeCommandName(rawTokens[idx]);
  if (!cmd) {
    return { ok: false, reason: 'CUSTOM_EXECUTABLE_PATH' };
  }
  const args = rawTokens.slice(idx + 1);

  if (ALWAYS_HIGH_RISK_CMDS.has(cmd)) {
    return { ok: false, reason: `HIGH_RISK_COMMAND:${cmd}` };
  }

  const roCheck = validateReadOnlySegment(cmd, args, extraAllowedCommands);
  if (roCheck !== null) {
    return roCheck;
  }

  if (mode === 'high-risk-only') {
    return validateLowRiskSegment(cmd, args);
  }

  return { ok: false, reason: `COMMAND_NOT_IN_READONLY_ALLOWLIST:${cmd}` };
}

function loadPolicyOverrides(overridePath) {
  const result = {
    mode: 'high-risk-only',
    extraReadonlyCommands: new Set(),
    forceApprovalCommands: new Set(),
  };
  if (!overridePath || !fs.existsSync(overridePath)) return result;
  try {
    const raw = JSON.parse(fs.readFileSync(overridePath, 'utf8'));
    if (raw.mode === 'strict-readonly' || raw.mode === 'high-risk-only') {
      result.mode = raw.mode;
    }
    for (const key of ['extraReadonlyCommands', 'extraAllowedCommands']) {
      if (Array.isArray(raw[key])) {
        for (const c of raw[key]) {
          if (typeof c === 'string' && c.trim()) result.extraReadonlyCommands.add(c.trim());
        }
      }
    }
    if (Array.isArray(raw.forceApprovalCommands)) {
      for (const c of raw.forceApprovalCommands) {
        if (typeof c === 'string' && c.trim()) result.forceApprovalCommands.add(c.trim());
      }
    }
  } catch {
    // Fail-closed: keep defaults if override JSON is invalid
  }
  return result;
}

function classifyCommand(command, options = {}) {
  const overrides = options.overrides ?? loadPolicyOverrides(
    options.overridePath ?? path.join(__dirname, '..', 'policy-overrides.json')
  );
  const mode = options.mode ?? overrides.mode ?? 'high-risk-only';

  const tok = tokenizeShellCommand(command, mode);
  if (!tok.ok) {
    return {
      decision: 'REQUIRES_APPROVAL',
      risk: 'HIGH_RISK_OR_COMPLEX',
      mode,
      reason: tok.reason,
      commands: [],
    };
  }

  const detectedCommands = [];
  let hasLowRisk = (tok.outputRedirectTargets?.length ?? 0) > 0;

  for (const seg of tok.segments) {
    const check = validateSegment(seg, mode, overrides.extraReadonlyCommands);
    if (!check.ok) {
      return {
        decision: 'REQUIRES_APPROVAL',
        risk: 'HIGH_RISK_OR_UNTRUSTED',
        mode,
        reason: check.reason,
        commands: detectedCommands,
      };
    }
    if (overrides.forceApprovalCommands.has(check.cmd)) {
      return {
        decision: 'REQUIRES_APPROVAL',
        risk: 'FORCED_APPROVAL',
        mode,
        reason: `FORCE_APPROVAL_OVERRIDE:${check.cmd}`,
        commands: [...detectedCommands, check.cmd],
      };
    }
    if (check.tier === 'LOW_RISK') hasLowRisk = true;
    detectedCommands.push(check.cmd);
  }

  return {
    decision: 'AUTO_ALLOW',
    risk: hasLowRisk ? 'LOW_RISK' : 'READ_ONLY',
    mode,
    reason: hasLowRisk ? 'LOW_RISK_NON_DESTRUCTIVE_ALLOW' : 'READONLY_ALLOWLIST_MATCH',
    commands: detectedCommands,
  };
}

module.exports = {
  tokenizeShellCommand,
  classifyCommand,
  loadPolicyOverrides,
  isSensitiveTargetPath,
};
