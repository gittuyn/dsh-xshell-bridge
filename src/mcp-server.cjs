'use strict';

const readline = require('node:readline');
const { ensureBridgeRunning, requestBridge, getRuntimeDir } = require('./runtime.cjs');

const SERVER_INFO = {
  name: 'dsh-xshell-bridge',
  version: '1.0.0',
};

const TOOLS = [
  {
    name: 'xshell_list_sessions',
    description:
      '列出当前已挂载到本机 Bridge 的 Xshell 8 堡垒机 SSH 会话（只读，自动放行）。执行其他命令前建议先调用此工具确认 sessionId 与在线状态。',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'xshell_read_output',
    description:
      '读取已挂载 Xshell 8 会话的近期终端输出（优先从完整 Session Log 读取，无可视区截断；只读，自动放行）。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: '目标会话 ID。仅挂载 1 个会话时可留空自动选择；当同时挂载 ≥2 个会话时必须显式传入 sessionId（先调用 xshell_list_sessions 获取），否则会被安全拦截。',
        },
        lines: {
          type: 'integer',
          minimum: 1,
          maximum: 2000,
          default: 120,
          description: '返回末尾行数，默认 120 行。',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'xshell_exec',
    description:
      '在已登录的 Linux Shell（Xshell 8 堡垒机会话）中执行单行命令并返回完整输出与退出码。安全策略（默认高危拦截模式）：只读查询、常规诊断（如 cd/awk/sed 过滤/curl GET/ping/jps）与非破坏性低风险操作（如 mkdir/cp 备份/touch/tar 打包/写普通文件）自动放行；高危操作（删除 rm/dd、重启/停服 systemctl/kill/reboot、K8s/Docker 变更、权限/网络/防火墙/提权/包管理/sed -i/mv 等）先交给配置的 AI（会话模型、指定 DSH 模型或 Ollama） 自动安全审查：AI 判断无需用户介入（低风险/可逆）则自动放行，AI 判断需要用户介入或审查失败则强制弹出本机审批窗口/钉钉审批卡片由用户确认，拒绝或超时绝不执行。',
    inputSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: '要在远端 Linux Shell 中执行的单行命令。',
        },
        sessionId: {
          type: 'string',
          description: '目标会话 ID。仅挂载 1 个会话时可留空自动选择；当同时挂载 ≥2 个会话时必须显式传入 sessionId（先调用 xshell_list_sessions 获取），否则会被安全拦截。',
        },
        timeoutMs: {
          type: 'integer',
          minimum: 2000,
          maximum: 300000,
          default: 30000,
          description: '命令执行超时时间（毫秒），默认 30000。',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
  {
    name: 'xshell_send_keys',
    description:
      '向已挂载 Xshell 8 会话发送原始按键或控制键。安全中断按键 ctrl_c 与退出分页键 q 自动放行；其余按键（如 enter、ctrl_d 或任意文本输入）先经配置的 AI（会话模型、指定 DSH 模型或 Ollama） 自动安全审查，AI 判断需要用户介入或审查失败时触发本机确认弹窗/钉钉审批卡片。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: '目标会话 ID。仅挂载 1 个会话时可留空；当同时挂载 ≥2 个会话时必须显式指定 sessionId，否则会被安全拦截。',
        },
        specialKey: {
          type: 'string',
          enum: ['ctrl_c', 'ctrl_d', 'ctrl_z', 'ctrl_l', 'enter', 'tab', 'esc', 'q', 'space'],
          description: '命名控制键（与 keys 二选一）。',
        },
        keys: {
          type: 'string',
          description: '要发送的原始按键文本（与 specialKey 二选一）。',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'xshell_policy_check',
    description:
      '预检一条 Linux 命令会被安全策略判定为 AUTO_ALLOW（非风险自动放行）还是 REQUIRES_APPROVAL（高危，先经配置的 AI（会话模型、指定 DSH 模型或 Ollama） 自动审查，AI 判断需要用户介入或审查失败时再弹窗确认），不实际执行。',
    inputSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: '待预检的命令字符串。',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
];

function createMcpHandler(options = {}) {
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();

  async function getBridge() {
    if (options.runtimeInfo) return options.runtimeInfo;
    return await ensureBridgeRunning({ runtimeDir });
  }

  async function callTool(name, args = {}) {
    const info = await getBridge();
    const sid = encodeURIComponent(args.sessionId && String(args.sessionId).trim() ? String(args.sessionId).trim() : 'active');

    if (name === 'xshell_list_sessions') {
      const res = await requestBridge(info, 'GET', '/api/sessions', null, 5000);
      return { ok: res.status === 200 && res.data?.ok, payload: res.data };
    }

    if (name === 'xshell_read_output') {
      const lines = Number.isInteger(args.lines) ? args.lines : 120;
      const res = await requestBridge(info, 'GET', `/api/sessions/${sid}/output?lines=${lines}`, null, 10000);
      return { ok: res.status === 200 && res.data?.ok, payload: res.data };
    }

    if (name === 'xshell_exec') {
      const timeoutMs = Number(args.timeoutMs) || 30000;
      // HTTP timeout accounts for up to 300s DingTalk/local approval + command timeout
      const httpTimeout = Math.min(620000, timeoutMs + 315000);
      const res = await requestBridge(
        info,
        'POST',
        `/api/sessions/${sid}/exec`,
        { command: String(args.command ?? ''), timeoutMs, fromMcp: true },
        httpTimeout
      );
      return { ok: res.status === 200 && res.data?.ok, payload: res.data };
    }

    if (name === 'xshell_send_keys') {
      const res = await requestBridge(
        info,
        'POST',
        `/api/sessions/${sid}/keys`,
        {
          specialKey: args.specialKey,
          keys: args.keys,
          source: 'agent',
          fromMcp: true,
        },
        315000
      );
      return { ok: res.status === 200 && res.data?.ok, payload: res.data };
    }

    if (name === 'xshell_policy_check') {
      const res = await requestBridge(
        info,
        'POST',
        '/api/policy/check',
        { command: String(args.command ?? '') },
        5000
      );
      return { ok: res.status === 200 && res.data?.ok, payload: res.data };
    }

    return {
      ok: false,
      payload: { ok: false, errorCode: 'UNKNOWN_TOOL', message: `Unknown tool: ${name}` },
    };
  }

  async function handleJsonRpc(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    if (method === 'ping') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'initialize') {
      const clientProto = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientProto,
          capabilities: {
            tools: {},
          },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: TOOLS,
        },
      };
    }

    if (method === 'resources/list') {
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    }
    if (method === 'resources/templates/list') {
      return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
    }
    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    }

    if (method === 'tools/call') {
      try {
        const toolName = String(params?.name ?? '');
        const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const { ok, payload } = await callTool(toolName, toolArgs);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(payload, null, 2),
              },
            ],
            isError: !ok,
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    ok: false,
                    errorCode: 'MCP_TOOL_EXCEPTION',
                    message: err?.message ?? 'Unexpected error',
                  },
                  null,
                  2
                ),
              },
            ],
            isError: true,
          },
        };
      }
    }

    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  }

  return { handleJsonRpc, callTool };
}

function startStdioServer(options = {}) {
  const { handleJsonRpc } = createMcpHandler(options);
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        }) + '\n'
      );
      return;
    }

    handleJsonRpc(parsed)
      .then((response) => {
        if (response !== null) {
          process.stdout.write(JSON.stringify(response) + '\n');
        }
      })
      .catch((err) => {
        if (parsed.id !== undefined && parsed.id !== null) {
          process.stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: parsed.id,
              error: { code: -32603, message: err?.message ?? 'Internal error' },
            }) + '\n'
          );
        }
      });
  });
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  TOOLS,
  createMcpHandler,
  startStdioServer,
};
