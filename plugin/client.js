/**
 * dsh-xshell-bridge — DSH tabbed control panel client.
 *
 * Tabs:
 *   1. overview  — Version, Bridge / Review Host / DingTalk status, Xshell sessions, quick actions
 *   2. ai-review — Security review mode (AI / Manual / Full), DSH model & reasoning picker, live test
 *   3. dingtalk  — DingTalk approval (card button vs text-reply minimal mode), auto-detect, bind userId by message, live test
 *   4. xshell    — Exact dsh-xshell-agent.js path, Xshell 8 quick command bar guide, embedded terminal command
 *
 * Zero build step: pure ES5/React.createElement wrapped in DSH's `__ModuleLoader__`.
 */
window.__ModuleLoader__.load({
  id: "dsh-xshell-bridge",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;

    var React = require("react");
    var h = React.createElement;

    var PACKAGE_ID = "dsh-xshell-bridge";
    var STYLE_ID = PACKAGE_ID + "-panel-styles-v6";
    var STATE_PATH = "/dsh-xshell-bridge/state";
    var AI_REVIEW_PATH = "/dsh-xshell-bridge/ai-review";
    var AI_REVIEW_TEST_PATH = "/dsh-xshell-bridge/ai-review/test";
    var BRIDGE_ACTION_PATH = "/dsh-xshell-bridge/bridge/action";
    var DINGTALK_PATH = "/dsh-xshell-bridge/dingtalk";
    var DINGTALK_DETECT_PATH = "/dsh-xshell-bridge/dingtalk/detect";
    var DINGTALK_BIND_PATH = "/dsh-xshell-bridge/dingtalk/bind";
    var DINGTALK_TEST_PATH = "/dsh-xshell-bridge/dingtalk/test";
    var DINGTALK_TEMPLATE_PATH = "/dsh-xshell-bridge/dingtalk/template";

    var SIDEBAR_PANEL_SLOT = "sidebar.panellist";
    var MAIN_SLOT = "main";
    var MAIN_PANEL_ID = "xshell-bridge-panel";
    var MAIN_PANEL_ORDER = 72;

    var SETTINGS_SLOT = "settings.section";
    var SETTINGS_NAV_ICON_SLOT = "settings.section.icon";
    var SETTINGS_ENTRY_ID = "xshell-bridge-settings";
    var SETTINGS_ORDER = 64;

    var inject = ["slots"];

    var TABS = [
      { id: "overview", label: "概览与会话" },
      { id: "ai-review", label: "安全审查" },
      { id: "dingtalk", label: "钉钉审批" },
      { id: "xshell", label: "Xshell 挂载指引" },
    ];

    var REVIEW_MODE_OPTIONS = [
      {
        value: "ai",
        title: "AI 自动审查",
        badge: "推荐",
        desc: "高危命令先由 AI 审查：低风险自动放行，高风险转人工并在「触发原因」显示 AI 简要判断说明。",
        danger: false,
      },
      {
        value: "manual",
        title: "手动审查",
        badge: "严格",
        desc: "高危命令不经 AI 放行，直接弹出本机审批窗口 / 钉钉审批卡片，等待人工点击确认。",
        danger: false,
      },
      {
        value: "full",
        title: "完全权限",
        badge: "高危",
        desc: "不需要 AI 与人工审查，所有 SSH 命令与按键直接执行（仅保留多标签页防发错会话校验）。",
        danger: true,
      },
    ];

    var MODE_OPTIONS = [
      { value: "session", label: "session — 跟随当前发起调用的 DSH 会话模型" },
      { value: "fixed", label: "fixed — 指定 DSH 可用模型与推理强度" },
      { value: "ollama", label: "ollama — 本机 Ollama 模型（不出内网）" },
    ];

    var DINGTALK_DELIVERY_OPTIONS = [
      { value: "card", label: "互动卡片按钮模式（推荐 · 一键点击允许/拒绝，需卡片模板）" },
      { value: "text", label: "纯文本回复极简模式（免建卡片模板 · 直接回复 y/n + 验证码）" },
    ];

    var DINGTALK_TARGET_OPTIONS = [
      { value: "user", label: "私聊机器人（发给指定审批人 userId）" },
      { value: "group", label: "钉钉群聊（发到群 openConversationId，仅白名单人员可批）" },
    ];

    var CSS = [
      ".dxb-main-scroll{flex:1 1 auto;width:100%;height:100%;min-height:0;overflow-y:auto;overflow-x:hidden;box-sizing:border-box}",
      ".dxb-wrap{max-width:880px;margin:0 auto;padding:20px 24px 64px;display:flex;flex-direction:column;gap:14px;",
      "color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55}",
      ".dxb-wrap--compact{padding:8px 0;max-width:none}",
      ".dxb-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}",
      ".dxb-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}",
      ".dxb-title{margin:0;font-size:18px;font-weight:600;color:var(--dsw-alias-label-primary)}",
      ".dxb-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:500;",
      "background:rgba(37,99,235,.14);color:#2563eb}",
      ".dxb-badge--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 16%,transparent);",
      "color:var(--dsw-alias-state-success-primary,#16a34a)}",
      ".dxb-badge--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 16%,transparent);",
      "color:var(--dsw-alias-state-warn-primary,#d97706)}",
      ".dxb-badge--danger{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 16%,transparent);",
      "color:var(--dsw-alias-state-error-primary,#dc2626)}",
      ".dxb-badge--off{background:color-mix(in srgb,var(--dsw-alias-label-secondary,#6b7280) 14%,transparent);",
      "color:var(--dsw-alias-label-secondary,#6b7280)}",
      /* Tab bar */
      ".dxb-tabs{display:flex;align-items:center;gap:4px;padding:4px;border-radius:10px;overflow-x:auto;",
      "background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1));",
      "border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2))}",
      ".dxb-tab{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:7px;",
      "border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;font-weight:500;",
      "cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}",
      ".dxb-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}",
      ".dxb-tab--active{background:var(--dsw-alias-bg-base,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);",
      "box-shadow:0 1px 3px rgba(0,0,0,.12)}",
      ".dxb-tab__dot{width:7px;height:7px;border-radius:999px;background:var(--dsw-alias-state-idle-primary,#9ca3af)}",
      ".dxb-tab__dot--ok{background:var(--dsw-alias-state-success-primary,#16a34a)}",
      ".dxb-tab__dot--warn{background:var(--dsw-alias-state-warn-primary,#d97706)}",
      ".dxb-tab__dot--danger{background:var(--dsw-alias-state-error-primary,#dc2626)}",
      /* Cards */
      ".dxb-card{border-radius:var(--dsw-radius-sm,12px);padding:16px 18px;display:flex;flex-direction:column;gap:12px;",
      "background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));",
      "border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.22))}",
      ".dxb-card__title{margin:0;font-size:14px;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}",
      ".dxb-desc{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}",
      ".dxb-grid{display:grid;grid-template-columns:130px minmax(0,1fr);gap:6px 12px;margin:0;align-items:baseline}",
      ".dxb-grid dt{color:var(--dsw-alias-label-secondary);font-size:12px}",
      ".dxb-grid dd{margin:0;min-width:0;overflow-wrap:anywhere}",
      ".dxb-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}",
      ".dxb-codebox{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;",
      "background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));",
      "border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.22))}",
      ".dxb-codebox code{flex:1;min-width:0;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}",
      ".dxb-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}",
      ".dxb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 13px;",
      "border-radius:8px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;",
      "border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1,rgba(127,127,127,.3)));",
      "background:var(--dsw-alias-bg-layer-2,transparent);",
      "color:var(--dsw-alias-label-primary);transition:background-color .12s ease,opacity .12s ease,border-color .12s ease}",
      ".dxb-btn:hover:not([disabled]){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}",
      ".dxb-btn--primary{background:#2563eb;color:#ffffff;border-color:#2563eb}",
      ".dxb-btn--primary:hover:not([disabled]){background:#1d4ed8;border-color:#1d4ed8;color:#ffffff}",
      ".dxb-btn--danger{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 40%,transparent)}",
      ".dxb-btn--danger:hover:not([disabled]){background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 12%,transparent)}",
      ".dxb-btn--sm{height:26px;padding:0 10px;font-size:12px}",
      ".dxb-btn[disabled]{opacity:.55;cursor:not-allowed}",
      ".dxb-link-btn{background:none;border:none;padding:0;font:inherit;font-size:12px;color:#2563eb;cursor:pointer;text-decoration:underline}",
      ".dxb-link-btn:hover{opacity:.85}",
      ".dxb-form{display:flex;flex-direction:column;gap:12px}",
      ".dxb-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}",
      ".dxb-field{display:flex;flex-direction:column;gap:5px;position:relative}",
      ".dxb-field-head{display:flex;align-items:center;justify-content:space-between;gap:8px}",
      ".dxb-field label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}",
      ".dxb-input,.dxb-textarea{width:100%;box-sizing:border-box;padding:7px 10px;border-radius:8px;font:inherit;font-size:13px;",
      "background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary);",
      "border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1,rgba(127,127,127,.3)))}",
      ".dxb-input:focus,.dxb-textarea:focus{outline:none;border-color:#2563eb}",
      ".dxb-textarea{min-height:96px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}",
      ".dxb-switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer;user-select:none;font-weight:500}",
      ".dxb-notice{padding:8px 12px;border-radius:8px;font-size:12px;color:var(--dsw-alias-label-primary);",
      "background:var(--dsw-alias-bg-layer-2,rgba(37,99,235,.08));border:1px solid var(--dsw-alias-border-l1,rgba(37,99,235,.28))}",
      ".dxb-notice--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 13%,transparent);",
      "border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 30%,transparent)}",
      ".dxb-notice--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 13%,transparent);",
      "border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 30%,transparent)}",
      ".dxb-notice--err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 13%,transparent);",
      "border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 30%,transparent)}",
      ".dxb-steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:13px}",
      ".dxb-sessions{display:flex;flex-direction:column;gap:6px}",
      ".dxb-session-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 10px;border-radius:8px;flex-wrap:wrap;",
      "background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2))}",
      ".dxb-session-label{flex:1;min-width:180px;overflow-wrap:anywhere}",
      ".dxb-session-right{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}",
      ".dxb-test-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}",
      ".dxb-test-row .dxb-input{flex:1;min-width:220px}",
      ".dxb-pre{margin:0;padding:8px 10px;border-radius:8px;overflow:auto;max-height:180px;font-size:12px;",
      "background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2));",
      "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}",
      /* Custom themed dropdowns */
      ".dxb-dd{position:relative;width:100%}",
      ".dxb-dd__trigger{width:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:8px;",
      "min-height:34px;padding:6px 10px;border-radius:8px;font:inherit;font-size:13px;text-align:left;cursor:pointer;",
      "background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary);",
      "border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1,rgba(127,127,127,.3)));transition:border-color .12s ease,background-color .12s ease}",
      ".dxb-dd__trigger:hover:not([disabled]){border-color:var(--dsw-alias-label-secondary)}",
      ".dxb-dd__trigger[disabled]{opacity:.6;cursor:not-allowed}",
      ".dxb-dd__value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".dxb-dd__placeholder{color:var(--dsw-alias-label-secondary)}",
      ".dxb-dd__sub{margin-left:6px;font-size:11px;color:var(--dsw-alias-label-secondary)}",
      ".dxb-dd__chev{flex:none;opacity:.7;transition:transform .14s ease}",
      ".dxb-dd__chev--open{transform:rotate(180deg)}",
      ".dxb-dd__menu{position:absolute;top:calc(100% + 6px);left:0;right:0;z-index:200;border-radius:10px;padding:6px;",
      "background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));",
      "border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1,rgba(127,127,127,.28)));",
      "box-shadow:0 10px 28px rgba(0,0,0,.18);display:flex;flex-direction:column;gap:4px}",
      ".dxb-dd__search{width:100%;box-sizing:border-box;padding:6px 9px;border-radius:7px;font:inherit;font-size:12px;margin-bottom:4px;",
      "background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary);",
      "border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1,rgba(127,127,127,.28)))}",
      ".dxb-dd__search:focus{outline:none;border-color:#2563eb}",
      ".dxb-dd__list{max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:2px}",
      ".dxb-dd__group{padding:6px 8px 3px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary);user-select:none}",
      ".dxb-dd__item{width:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:8px;",
      "padding:7px 9px;border:none;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);",
      "font:inherit;font-size:13px;text-align:left;cursor:pointer;transition:background-color .1s ease}",
      ".dxb-dd__item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}",
      ".dxb-dd__item--active{background:rgba(37,99,235,.14);font-weight:500}",
      ".dxb-dd__check{flex:none;color:#2563eb;font-size:13px;font-weight:700}",
      ".dxb-dd__empty{padding:12px 8px;text-align:center;font-size:12px;color:var(--dsw-alias-label-secondary)}",
      ".dxb-subbox{padding:12px 14px;border-radius:10px;display:flex;flex-direction:column;gap:12px;",
      "background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2))}",
      ".dxb-step-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}",
      ".dxb-stat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}",
      ".dxb-stat-tile{padding:10px 12px;border-radius:10px;display:flex;flex-direction:column;gap:4px;",
      "background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18))}",
      ".dxb-stat-tile__k{font-size:11px;color:var(--dsw-alias-label-secondary)}",
      ".dxb-stat-tile__v{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}",
      ".dxb-mode-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}",
      ".dxb-mode-card{display:flex;flex-direction:column;gap:6px;padding:12px 13px;border-radius:10px;text-align:left;cursor:pointer;",
      "font:inherit;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);",
      "border:1.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.22));transition:border-color .12s ease,background-color .12s ease}",
      ".dxb-mode-card:hover{border-color:var(--dsw-alias-label-secondary)}",
      ".dxb-mode-card--active{border-color:#2563eb;background:rgba(37,99,235,.09)}",
      ".dxb-mode-card--danger.dxb-mode-card--active{border-color:var(--dsw-alias-state-error-primary,#dc2626);",
      "background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 11%,transparent)}",
      ".dxb-mode-card__head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:600;font-size:13px}",
      ".dxb-mode-card__desc{font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary)}",
    ].join("");

    function installStyles() {
      if (typeof document === "undefined") return;
      if (document.getElementById(STYLE_ID)) return;
      var style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function apiFetch(path, options) {
      return fetch(path, options).then(function (res) {
        return res.json().catch(function () {
          return { ok: false, error: "HTTP " + res.status };
        });
      });
    }

    function copyText(text, onDone) {
      if (!text) return;
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        navigator.clipboard.writeText(text).then(function () {
          if (onDone) onDone(true);
        }, function () {
          fallbackCopy(text, onDone);
        });
        return;
      }
      fallbackCopy(text, onDone);
    }

    function fallbackCopy(text, onDone) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        if (onDone) onDone(true);
      } catch (e) {
        if (onDone) onDone(false);
      }
    }

    function ChevronIcon(props) {
      return h(
        "svg",
        {
          className: "dxb-dd__chev" + (props && props.open ? " dxb-dd__chev--open" : ""),
          xmlns: "http://www.w3.org/2000/svg",
          viewBox: "0 0 16 16",
          width: 14,
          height: 14,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.8,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
        },
        h("path", { d: "M4 6l4 4 4-4" })
      );
    }

    function PanelIcon(props) {
      var size = props && typeof props.size === "number" ? props.size : 16;
      return h(
        "svg",
        {
          xmlns: "http://www.w3.org/2000/svg",
          viewBox: "0 0 24 24",
          width: size,
          height: size,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 2,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
        },
        h("rect", { x: 2, y: 3, width: 20, height: 18, rx: 3 }),
        h("path", { d: "M6 9l3.5 3L6 15" }),
        h("path", { d: "M12 15h5" })
      );
    }

    function useOutsideClose(ref, open, onClose) {
      React.useEffect(function () {
        if (!open || typeof document === "undefined") return;
        function handleClick(e) {
          if (ref.current && !ref.current.contains(e.target)) {
            onClose();
          }
        }
        function handleKey(e) {
          if (e.key === "Escape") onClose();
        }
        document.addEventListener("mousedown", handleClick);
        document.addEventListener("keydown", handleKey);
        return function () {
          document.removeEventListener("mousedown", handleClick);
          document.removeEventListener("keydown", handleKey);
        };
      }, [open]);
    }

    function ThemedDropdown(props) {
      var options = props.options || [];
      var value = props.value;
      var onChange = props.onChange;
      var placeholder = props.placeholder || "请选择...";
      var disabled = Boolean(props.disabled);

      var _open = React.useState(false);
      var open = _open[0];
      var setOpen = _open[1];
      var rootRef = React.useRef(null);

      useOutsideClose(rootRef, open, function () { setOpen(false); });

      var current = null;
      for (var i = 0; i < options.length; i += 1) {
        if (options[i].value === value) {
          current = options[i];
          break;
        }
      }

      return h(
        "div",
        { className: "dxb-dd", ref: rootRef },
        h(
          "button",
          {
            type: "button",
            className: "dxb-dd__trigger",
            disabled: disabled,
            onClick: function () { if (!disabled) setOpen(!open); },
          },
          h(
            "span",
            { className: "dxb-dd__value" + (current ? "" : " dxb-dd__placeholder") },
            current ? current.label : placeholder
          ),
          h(ChevronIcon, { open: open })
        ),
        open
          ? h(
              "div",
              { className: "dxb-dd__menu" },
              h(
                "div",
                { className: "dxb-dd__list" },
                options.map(function (opt) {
                  var active = opt.value === value;
                  return h(
                    "button",
                    {
                      key: String(opt.value),
                      type: "button",
                      className: "dxb-dd__item" + (active ? " dxb-dd__item--active" : ""),
                      onClick: function () {
                        setOpen(false);
                        if (onChange) onChange(opt.value);
                      },
                    },
                    h("span", null, opt.label),
                    active ? h("span", { className: "dxb-dd__check" }, "✓") : null
                  );
                })
              )
            )
          : null
      );
    }

    function findModelInCatalog(catalog, provider, modelId) {
      if (!Array.isArray(catalog) || !provider || !modelId) return null;
      for (var i = 0; i < catalog.length; i += 1) {
        var group = catalog[i];
        if (group.provider !== provider) continue;
        for (var j = 0; j < group.models.length; j += 1) {
          if (group.models[j].id === modelId) {
            return { group: group, model: group.models[j] };
          }
        }
      }
      return null;
    }

    function ModelPicker(props) {
      var catalog = props.catalog || [];
      var provider = props.provider || "";
      var model = props.model || "";
      var onSelect = props.onSelect;

      var _open = React.useState(false);
      var open = _open[0];
      var setOpen = _open[1];

      var _query = React.useState("");
      var query = _query[0];
      var setQuery = _query[1];

      var rootRef = React.useRef(null);
      useOutsideClose(rootRef, open, function () { setOpen(false); });

      var selectedInfo = findModelInCatalog(catalog, provider, model);
      var triggerLabel = selectedInfo
        ? selectedInfo.model.name
        : (provider && model ? model : "");
      var triggerSub = selectedInfo
        ? selectedInfo.group.name
        : (provider && model ? provider : "");

      var q = query.trim().toLowerCase();
      var filteredGroups = [];
      for (var i = 0; i < catalog.length; i += 1) {
        var g = catalog[i];
        var matchedModels = [];
        for (var j = 0; j < g.models.length; j += 1) {
          var m = g.models[j];
          if (!q ||
              m.name.toLowerCase().indexOf(q) !== -1 ||
              m.id.toLowerCase().indexOf(q) !== -1 ||
              g.name.toLowerCase().indexOf(q) !== -1 ||
              g.provider.toLowerCase().indexOf(q) !== -1) {
            matchedModels.push(m);
          }
        }
        if (matchedModels.length > 0) {
          filteredGroups.push({ provider: g.provider, name: g.name, models: matchedModels });
        }
      }

      return h(
        "div",
        { className: "dxb-dd", ref: rootRef },
        h(
          "button",
          {
            type: "button",
            className: "dxb-dd__trigger",
            onClick: function () {
              setOpen(!open);
              if (!open) setQuery("");
            },
          },
          triggerLabel
            ? h(
                "span",
                { className: "dxb-dd__value" },
                triggerLabel,
                triggerSub ? h("span", { className: "dxb-dd__sub" }, "· " + triggerSub) : null
              )
            : h("span", { className: "dxb-dd__value dxb-dd__placeholder" }, "请选择 DSH 可用模型..."),
          h(ChevronIcon, { open: open })
        ),
        open
          ? h(
              "div",
              { className: "dxb-dd__menu" },
              h("input", {
                type: "text",
                className: "dxb-dd__search",
                placeholder: "搜索模型...",
                value: query,
                autoFocus: true,
                onChange: function (e) { setQuery(e.target.value); },
              }),
              h(
                "div",
                { className: "dxb-dd__list" },
                filteredGroups.length > 0
                  ? filteredGroups.map(function (group) {
                      return h(
                        React.Fragment,
                        { key: group.provider },
                        h("div", { className: "dxb-dd__group" }, group.name),
                        group.models.map(function (item) {
                          var active = group.provider === provider && item.id === model;
                          return h(
                            "button",
                            {
                              key: group.provider + "::" + item.id,
                              type: "button",
                              className: "dxb-dd__item" + (active ? " dxb-dd__item--active" : ""),
                              onClick: function () {
                                setOpen(false);
                                if (onSelect) onSelect(group, item);
                              },
                            },
                            h("span", null, item.name),
                            active ? h("span", { className: "dxb-dd__check" }, "✓") : null
                          );
                        })
                      );
                    })
                  : h(
                      "div",
                      { className: "dxb-dd__empty" },
                      catalog.length === 0
                        ? "未从 DSH 获取到已启用模型，请点右上角「刷新状态」或切换为手动输入。"
                        : "没有匹配的模型"
                    )
              )
            )
          : null
      );
    }

    function XshellBastionPanel(props) {
      var compact = Boolean(props && props.compact);

      var _tab = React.useState("overview");
      var activeTab = _tab[0];
      var setActiveTab = _tab[1];

      var _state = React.useState(null);
      var state = _state[0];
      var setState = _state[1];

      var _loading = React.useState(true);
      var loading = _loading[0];
      var setLoading = _loading[1];

      var _busy = React.useState("");
      var busy = _busy[0];
      var setBusy = _busy[1];

      var _notice = React.useState(null);
      var notice = _notice[0];
      var setNotice = _notice[1];

      // Security Review & AI Review form
      var _form = React.useState({
        reviewMode: "manual",
        enabled: false,
        mode: "session",
        provider: "",
        model: "",
        reasoningEffort: "",
        endpoint: "http://127.0.0.1:11434",
        timeoutMs: 60000,
        maxTokens: 2048,
        temperature: 0,
        think: false,
        systemPrompt: "",
      });
      var form = _form[0];
      var setForm = _form[1];

      var _manualModel = React.useState(false);
      var manualModel = _manualModel[0];
      var setManualModel = _manualModel[1];

      var _showPrompt = React.useState(false);
      var showPrompt = _showPrompt[0];
      var setShowPrompt = _showPrompt[1];

      var _testCmd = React.useState("systemctl restart nginx");
      var testCmd = _testCmd[0];
      var setTestCmd = _testCmd[1];

      var _testResult = React.useState(null);
      var testResult = _testResult[0];
      var setTestResult = _testResult[1];

      // DingTalk form
      var _dtForm = React.useState({
        enabled: false,
        deliveryMode: "card",
        clientId: "",
        clientSecret: "",
        hasSecret: false,
        clientSecretMask: "",
        cardTemplateId: "",
        targetType: "user",
        userId: "",
        openConversationId: "",
        allowedUserIdsText: "",
        localPopup: true,
        timeoutSeconds: 90,
      });
      var dtForm = _dtForm[0];
      var setDtForm = _dtForm[1];

      var _bindStatus = React.useState({ active: false, status: "IDLE", captured: null, error: null });
      var bindStatus = _bindStatus[0];
      var setBindStatus = _bindStatus[1];
      var bindPollRef = React.useRef(null);

      var _dtTestResult = React.useState(null);
      var dtTestResult = _dtTestResult[0];
      var setDtTestResult = _dtTestResult[1];

      var _showTplGuide = React.useState(false);
      var showTplGuide = _showTplGuide[0];
      var setShowTplGuide = _showTplGuide[1];

      var _copied = React.useState("");
      var copied = _copied[0];
      var setCopied = _copied[1];

      function flashCopied(key) {
        setCopied(key);
        setTimeout(function () {
          setCopied(function (prev) { return prev === key ? "" : prev; });
        }, 1800);
      }

      function syncFormsFromState(data) {
        if (data && data.aiReview) {
          var cfg = data.aiReview;
          var resolvedReviewMode = (cfg.reviewMode === "ai" || cfg.reviewMode === "manual" || cfg.reviewMode === "full")
            ? cfg.reviewMode
            : (cfg.enabled ? "ai" : "manual");
          setForm({
            reviewMode: resolvedReviewMode,
            enabled: resolvedReviewMode === "ai",
            mode: cfg.mode || "session",
            provider: cfg.provider || "",
            model: cfg.model || (cfg.mode === "ollama" ? (cfg.ollamaModel || "qwen3.8:27b") : ""),
            reasoningEffort: cfg.reasoningEffort || "",
            endpoint: cfg.endpoint || "http://127.0.0.1:11434",
            timeoutMs: Number(cfg.timeoutMs) || 60000,
            maxTokens: Number(cfg.maxTokens) || (cfg.mode === "ollama" ? 200 : 2048),
            temperature: typeof cfg.temperature === "number" ? cfg.temperature : 0,
            think: Boolean(cfg.think),
            systemPrompt: cfg.systemPrompt || "",
          });
        }
        if (data && data.dingtalk) {
          var dt = data.dingtalk;
          setDtForm({
            enabled: Boolean(dt.enabled),
            deliveryMode: dt.deliveryMode === "text" ? "text" : "card",
            clientId: dt.clientId || "",
            clientSecret: "",
            hasSecret: Boolean(dt.hasSecret),
            clientSecretMask: dt.clientSecretMask || "",
            cardTemplateId: dt.cardTemplateId || "",
            targetType: dt.targetType === "group" ? "group" : "user",
            userId: dt.userId || "",
            openConversationId: dt.openConversationId || "",
            allowedUserIdsText: Array.isArray(dt.allowedUserIds) ? dt.allowedUserIds.join(", ") : "",
            localPopup: dt.localPopup !== false,
            timeoutSeconds: Number(dt.timeoutSeconds) || 90,
          });
        }
      }

      function loadState(keepForms) {
        setLoading(true);
        apiFetch(STATE_PATH, { method: "GET" })
          .then(function (data) {
            if (data && data.ok) {
              setState(data);
              if (!keepForms) syncFormsFromState(data);
            } else {
              setNotice({ tone: "err", text: "读取插件状态失败：" + (data && data.error ? data.error : "未知错误") });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "请求插件后端失败：" + String(err) });
          })
          .finally(function () {
            setLoading(false);
          });
      }

      React.useEffect(function () {
        loadState(false);
        return function () {
          if (bindPollRef.current) clearInterval(bindPollRef.current);
        };
      }, []);

      function updateField(key, value) {
        setForm(function (prev) {
          var next = Object.assign({}, prev);
          next[key] = value;
          if (key === "reviewMode") {
            next.enabled = value === "ai";
          }
          if (key === "enabled") {
            next.reviewMode = value ? "ai" : (prev.reviewMode === "full" ? "full" : "manual");
          }
          if (key === "mode") {
            if (value === "ollama" && !next.model) next.model = "qwen3.8:27b";
            if (value === "ollama" && !next.endpoint) next.endpoint = "http://127.0.0.1:11434";
            if ((value === "session" || value === "fixed") && Number(next.maxTokens) <= 200) next.maxTokens = 2048;
          }
          return next;
        });
      }

      function updateDtField(key, value) {
        setDtForm(function (prev) {
          var next = Object.assign({}, prev);
          next[key] = value;
          return next;
        });
      }

      function handleSelectModel(group, item) {
        setForm(function (prev) {
          var next = Object.assign({}, prev);
          next.provider = group.provider;
          next.model = item.id;
          var efforts = item.reasoning && Array.isArray(item.reasoning.efforts) ? item.reasoning.efforts : [];
          if (efforts.length === 0) {
            next.reasoningEffort = "";
          } else {
            var stillValid = false;
            for (var i = 0; i < efforts.length; i += 1) {
              if (efforts[i].id === prev.reasoningEffort) {
                stillValid = true;
                break;
              }
            }
            if (!stillValid) {
              next.reasoningEffort = (item.reasoning && item.reasoning.defaultEffort) || efforts[0].id || "";
            }
          }
          return next;
        });
      }

      function saveAiReview(e) {
        if (e && e.preventDefault) e.preventDefault();
        setBusy("save-ai");
        setNotice(null);
        apiFetch(AI_REVIEW_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(Object.assign({}, form, { enabled: form.reviewMode === "ai" })),
        })
          .then(function (res) {
            if (res && res.ok) {
              var modeLabel = form.reviewMode === "full"
                ? "完全权限（免审查直接执行）"
                : form.reviewMode === "ai"
                  ? "AI 自动审查（" + form.mode + "）"
                  : "手动审查（高危命令人工确认）";
              setNotice({
                tone: form.reviewMode === "full" ? "warn" : "ok",
                text: res.reloaded
                  ? "审查模式已切换为「" + modeLabel + "」并热加载到 Bridge（立即生效，无需重启 DSH）。"
                  : "审查配置「" + modeLabel + "」已保存到 ai-review.json（Bridge 启动后将自动生效）。",
              });
              loadState(false);
            } else {
              setNotice({ tone: "err", text: "保存失败：" + (res && res.error ? res.error : "未知错误") });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "保存请求异常：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function runAiReviewTest() {
        setBusy("test-ai");
        setTestResult(null);
        setNotice(null);
        apiFetch(AI_REVIEW_TEST_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ command: testCmd }),
        })
          .then(function (res) {
            setTestResult(res);
          })
          .catch(function (err) {
            setTestResult({ ok: false, error: String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function detectDingTalkFromDsh() {
        setBusy("dt-detect");
        setNotice(null);
        apiFetch(DINGTALK_DETECT_PATH, { method: "GET" })
          .then(function (res) {
            if (!res || !res.ok) {
              var errMsg = (res && res.error) ? String(res.error) : "UNKNOWN_ERROR";
              var is404 = errMsg.indexOf("404") !== -1;
              setNotice({
                tone: "err",
                text: is404
                  ? "读取 DSH 钉钉配置失败（" + errMsg + "）：后端插件路由尚未加载，请重启 DeepSeek Harness 后再试。"
                  : "读取 DSH 钉钉配置失败：" + errMsg,
              });
              return;
            }
            var d = res.detected;
            if (d && d.found) {
              setDtForm(function (prev) {
                var next = Object.assign({}, prev);
                if (d.clientId) next.clientId = d.clientId;
                if (d.userId) {
                  next.userId = d.userId;
                  if (!next.allowedUserIdsText) next.allowedUserIdsText = d.userId;
                }
                return next;
              });
              var parts = [];
              parts.push("AppKey " + (d.clientId ? "✓" : "未找到"));
              parts.push("userId " + (d.userId ? "✓" : "未找到（可用下方自动绑定）"));
              parts.push("AppSecret 出于安全边界不自动读取，请手动填入");
              setNotice({
                tone: d.clientId ? "ok" : "warn",
                text: "已从本机 DSH（" + (d.source || "dsh-dingtalk") + "）读取非敏感提示：" + parts.join(" · ") + "。补填 AppSecret 后点击「保存并热加载」。",
              });
            } else {
              var searched = (d && Array.isArray(d.searchedPaths) && d.searchedPaths.length > 0)
                ? "（已检查：" + d.searchedPaths.join(" / ") + "）"
                : "";
              setNotice({
                tone: "warn",
                text: "未在本机 DSH 中探测到已绑定的钉钉机器人配置" + searched + "，请手动填写 AppKey / AppSecret，并使用下方「发消息自动绑定 userId」。",
              });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "读取 DSH 钉钉配置失败：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function stopBindPolling() {
        if (bindPollRef.current) {
          clearInterval(bindPollRef.current);
          bindPollRef.current = null;
        }
      }

      function startBindUserId() {
        setBusy("dt-bind");
        setNotice(null);
        stopBindPolling();
        apiFetch(DINGTALK_BIND_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "start",
            clientId: dtForm.clientId,
            clientSecret: dtForm.clientSecret || undefined,
            timeoutSeconds: 90,
          }),
        })
          .then(function (res) {
            if (res && res.ok && res.bind) {
              setBindStatus(res.bind);
              setNotice({
                tone: "ok",
                text: "已开启绑定监听（90秒）：请立即在钉钉中向该机器人发送任意一句话（如「绑定」），系统将自动捕获你的 userId。",
              });
              bindPollRef.current = setInterval(function () {
                apiFetch(DINGTALK_BIND_PATH, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ action: "status" }),
                }).then(function (stRes) {
                  if (!stRes || !stRes.bind) return;
                  var b = stRes.bind;
                  setBindStatus(b);
                  if (b.status === "CAPTURED" && b.captured) {
                    stopBindPolling();
                    setDtForm(function (prev) {
                      var next = Object.assign({}, prev);
                      next.userId = b.captured.userId || prev.userId;
                      if (b.captured.targetType === "group" && b.captured.openConversationId) {
                        next.targetType = "group";
                        next.openConversationId = b.captured.openConversationId;
                      }
                      var existingIds = prev.allowedUserIdsText
                        ? prev.allowedUserIdsText.split(/[\s,;，；]+/).filter(Boolean)
                        : [];
                      if (b.captured.userId && existingIds.indexOf(b.captured.userId) === -1) {
                        existingIds.push(b.captured.userId);
                      }
                      next.allowedUserIdsText = existingIds.join(", ");
                      return next;
                    });
                    setNotice({
                      tone: "ok",
                      text: "已自动捕获审批人账号：" + (b.captured.senderNick ? b.captured.senderNick + " (" + b.captured.userId + ")" : b.captured.userId) + "，请点击「保存并热加载」生效！",
                    });
                  } else if (b.status === "TIMED_OUT" || b.status === "ERROR" || (!b.active && b.status === "IDLE")) {
                    stopBindPolling();
                    if (b.error) setNotice({ tone: "warn", text: b.error });
                  }
                }).catch(function () {});
              }, 1500);
            } else {
              setNotice({
                tone: "err",
                text: "启动绑定监听失败：" + (res && (res.error || (res.bind && res.bind.error)) ? (res.error || res.bind.error) : "请先填写 AppKey 和 AppSecret"),
              });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "启动绑定异常：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function cancelBindUserId() {
        stopBindPolling();
        apiFetch(DINGTALK_BIND_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "cancel" }),
        }).then(function (res) {
          setBindStatus((res && res.bind) || { active: false, status: "IDLE", captured: null, error: null });
        }).catch(function () {});
      }

      function saveDingTalk(e) {
        if (e && e.preventDefault) e.preventDefault();
        setBusy("save-dt");
        setNotice(null);
        apiFetch(DINGTALK_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            enabled: dtForm.enabled,
            deliveryMode: dtForm.deliveryMode,
            clientId: dtForm.clientId,
            clientSecret: dtForm.clientSecret,
            cardTemplateId: dtForm.cardTemplateId,
            targetType: dtForm.targetType,
            userId: dtForm.userId,
            openConversationId: dtForm.openConversationId,
            allowedUserIds: dtForm.allowedUserIdsText,
            localPopup: dtForm.localPopup,
            timeoutSeconds: dtForm.timeoutSeconds,
          }),
        })
          .then(function (res) {
            if (res && res.ok) {
              var dtSt = res.dingtalkStatus;
              var stateText = !dtForm.enabled
                ? "已关闭钉钉审批并热加载。"
                : (dtSt && dtSt.streamConnected
                    ? "钉钉审批配置已保存并热加载，Stream 长连接已就绪（STREAM_CONNECTED）！"
                    : "钉钉审批配置已保存并热加载，Bridge 正在建立 Stream 连接，可稍候点击「刷新状态」或直接「发送测试审批」。");
              setNotice({ tone: "ok", text: stateText });
              loadState(false);
            } else {
              setNotice({ tone: "err", text: "保存失败：" + (res && res.error ? res.error : "未知错误") });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "保存钉钉配置异常：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function exportDingTalkTemplate() {
        setBusy("dt-tpl-export");
        setNotice(null);
        fetch(DINGTALK_TEMPLATE_PATH, { method: "GET" })
          .then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.text();
          })
          .then(function (text) {
            var blob = new Blob([text], { type: "application/json;charset=utf-8" });
            var url = URL.createObjectURL(blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = "dingtalk-card-template-scroll3.json";
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            setNotice({ tone: "ok", text: "已导出标准钉钉审批卡片模板：dingtalk-card-template-scroll3.json" });
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "导出卡片模板失败：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function copyDingTalkTemplate() {
        setBusy("dt-tpl-copy");
        fetch(DINGTALK_TEMPLATE_PATH, { method: "GET" })
          .then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.text();
          })
          .then(function (text) {
            copyText(text, function (ok) {
              if (ok) {
                flashCopied("dt-tpl");
                setNotice({ tone: "ok", text: "已复制标准卡片模板 JSON 到剪贴板。" });
              }
            });
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "读取卡片模板失败：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function buildDingTalkEditorUrl(templateId) {
        var tid = String(templateId || "").trim();
        if (!tid) return "https://open-dev.dingtalk.com/fe/card";
        return "https://card.dingtalk.com/editor?scene=open_platform&templateId=" + encodeURIComponent(tid);
      }

      function openDingTalkEditor() {
        var url = buildDingTalkEditorUrl(dtForm.cardTemplateId);
        try {
          window.open(url, "_blank", "noopener,noreferrer");
        } catch (e) {
          copyText(url, function () {});
        }
      }

      function runDingTalkTest() {
        setBusy("test-dt");
        setDtTestResult(null);
        setNotice(null);
        apiFetch(DINGTALK_TEST_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ command: "systemctl restart nginx" }),
        })
          .then(function (res) {
            setDtTestResult(res);
          })
          .catch(function (err) {
            setDtTestResult({ ok: false, error: String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function runBridgeAction(action, label) {
        setBusy(action);
        setNotice(null);
        apiFetch(BRIDGE_ACTION_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: action }),
        })
          .then(function (res) {
            if (res && res.ok) {
              var extra = res.stdout ? " — " + res.stdout.split(/\r?\n/).slice(-1)[0] : "";
              setNotice({ tone: "ok", text: label + "成功" + extra });
              loadState(true);
            } else {
              setNotice({ tone: "err", text: label + "失败：" + (res && (res.error || res.stderr) ? (res.error || res.stderr) : "未知错误") });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: label + "异常：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function detachSession(sessionId, sessionLabel) {
        var busyKey = "detach:" + sessionId;
        setBusy(busyKey);
        setNotice(null);
        apiFetch(BRIDGE_ACTION_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "detach-session", sessionId: sessionId }),
        })
          .then(function (res) {
            if (res && res.ok) {
              setNotice({
                tone: "ok",
                text: "已解除挂载：" + (sessionLabel || sessionId) + "（脚本将在约 45ms 内退出，对应 Xshell 标签页现可正常关闭）。",
              });
              loadState(true);
            } else {
              setNotice({
                tone: "err",
                text: "解除挂载失败：" + (res && res.error ? res.error : "未知错误"),
              });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "解除挂载异常：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      function detachAllSessions() {
        setBusy("detach-all");
        setNotice(null);
        apiFetch(BRIDGE_ACTION_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "detach-all" }),
        })
          .then(function (res) {
            if (res && res.ok) {
              var count = Number(res.detachedCount || 0);
              setNotice({
                tone: "ok",
                text:
                  count > 0
                    ? "已解除全部 " + String(count) + " 个活跃会话挂载（脚本将在约 45ms 内退出，现在可在 Xshell 中正常关闭标签页或退出窗口）。"
                    : "当前没有需要解除挂载的活跃会话。",
              });
              loadState(true);
            } else {
              setNotice({
                tone: "err",
                text: "全部解除挂载失败：" + (res && res.error ? res.error : "未知错误"),
              });
            }
          })
          .catch(function (err) {
            setNotice({ tone: "err", text: "全部解除挂载异常：" + String(err) });
          })
          .finally(function () {
            setBusy("");
          });
      }

      var plugin = (state && state.plugin) || {};
      var bridge = (state && state.bridge) || {};
      var reviewHost = (state && state.reviewHost) || {};
      var dingtalkRelay = (state && state.dingtalkRelay) || {};
      var sessions = (state && state.sessions) || [];
      var catalog = (state && state.catalog) || [];
      var dtLive = bridge.dingtalk || null;

      var selectedCatalogModel = findModelInCatalog(catalog, form.provider, form.model);
      var reasoningInfo = selectedCatalogModel && selectedCatalogModel.model ? selectedCatalogModel.model.reasoning : null;
      var effortOptions = [{ value: "", label: "默认（跟随模型默认）" }];
      if (reasoningInfo && Array.isArray(reasoningInfo.efforts)) {
        for (var k = 0; k < reasoningInfo.efforts.length; k += 1) {
          effortOptions.push({
            value: reasoningInfo.efforts[k].id,
            label: reasoningInfo.efforts[k].label || reasoningInfo.efforts[k].id,
          });
        }
      }

      var dtConnected = Boolean(dtLive && dtLive.enabled && dtLive.streamConnected);
      var dtBadge = !dtForm.enabled
        ? h("span", { className: "dxb-badge dxb-badge--off" }, "未启用")
        : dtConnected
          ? h("span", { className: "dxb-badge dxb-badge--ok" }, "已连接 · " + (dtForm.deliveryMode === "text" ? "纯文本回复" : "互动卡片"))
          : h("span", { className: "dxb-badge dxb-badge--warn" }, (dtLive && dtLive.lastError) ? ("未连接 (" + dtLive.lastError + ")") : "等待连接");

      function renderOverviewTab() {
        return h(
          React.Fragment,
          null,
          h(
            "section",
            { className: "dxb-card" },
            h(
              "h3",
              { className: "dxb-card__title" },
              h("span", null, "运行状态总览"),
              h(
                "div",
                { className: "dxb-actions" },
                h(
                  "button",
                  {
                    type: "button",
                    className: "dxb-btn",
                    disabled: Boolean(busy),
                    onClick: function () { runBridgeAction(bridge.alive ? "restart" : "start", bridge.alive ? "重启 Bridge" : "启动 Bridge"); },
                  },
                  busy === "restart" || busy === "start" ? "处理中..." : (bridge.alive ? "重启 Bridge" : "启动 Bridge")
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "dxb-btn",
                    disabled: Boolean(busy),
                    onClick: function () { runBridgeAction("test-popup", "测试审批弹窗"); },
                  },
                  busy === "test-popup" ? "等待弹窗..." : "测试审批弹窗"
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "dxb-btn",
                    disabled: Boolean(busy),
                    onClick: function () { runBridgeAction("sync-antigravity", "同步 Antigravity MCP"); },
                  },
                  busy === "sync-antigravity" ? "同步中..." : "同步 Antigravity"
                )
              )
            ),
            h(
              "div",
              { className: "dxb-stat-grid" },
              h(
                "div",
                { className: "dxb-stat-tile" },
                h("span", { className: "dxb-stat-tile__k" }, "Bridge 守护进程"),
                h(
                  "span",
                  { className: "dxb-stat-tile__v" },
                  bridge.alive ? ("运行中 (PID " + (bridge.pid || "-") + " / :" + (bridge.port || "-") + ")") : "未启动"
                )
              ),
              h(
                "div",
                { className: "dxb-stat-tile" },
                h("span", { className: "dxb-stat-tile__k" }, "命令安全审查模式"),
                h(
                  "span",
                  { className: "dxb-stat-tile__v" },
                  form.reviewMode === "full"
                    ? "⚠️ 完全权限（免审查直接执行）"
                    : form.reviewMode === "ai"
                      ? ("AI 自动审查 · " + form.mode + (reviewHost.running ? " (宿主在线)" : ""))
                      : "手动审查（高危命令人工审批）"
                )
              ),
              h(
                "div",
                { className: "dxb-stat-tile" },
                h("span", { className: "dxb-stat-tile__k" }, "钉钉远程审批"),
                h(
                  "span",
                  { className: "dxb-stat-tile__v" },
                  !dtForm.enabled
                    ? "未启用"
                    : dtConnected
                      ? ("在线 · " + (dtForm.deliveryMode === "text" ? "纯文本回复" : "互动卡片"))
                      : "已启用（等待连接）"
                )
              )
            ),
            h(
              "dl",
              { className: "dxb-grid" },
              h("dt", null, "插件包名 / 版本"),
              h("dd", { className: "dxb-mono" }, (plugin.name || PACKAGE_ID) + " @ v" + (plugin.version || "1.2.0")),
              h("dt", null, "插件安装目录"),
              h("dd", { className: "dxb-mono" }, plugin.installDir || "-"),
              h("dt", null, "本机运行目录"),
              h("dd", { className: "dxb-mono" }, plugin.runtimeDir || "-")
            )
          ),

          h(
            "section",
            { className: "dxb-card" },
            h(
              "h3",
              { className: "dxb-card__title" },
              h("span", null, "已挂载 Xshell 8 会话"),
              h(
                "span",
                { className: "dxb-session-right" },
                h(
                  "span",
                  { className: "dxb-badge " + ((bridge.activeSessions || 0) > 0 ? "dxb-badge--ok" : "dxb-badge--off") },
                  String(bridge.activeSessions || 0) + " 个活跃 / 共 " + String(sessions.length) + " 个"
                ),
                (bridge.activeSessions || 0) > 0
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "dxb-btn dxb-btn--sm dxb-btn--danger",
                        disabled: Boolean(busy),
                        onClick: detachAllSessions,
                      },
                      busy === "detach-all" ? "解除中..." : "全部解除挂载"
                    )
                  : null
              )
            ),
            sessions.length > 0
              ? h(
                  "div",
                  { className: "dxb-sessions" },
                  sessions.map(function (s) {
                    var isActive = s.status === "ACTIVE";
                    var busyKey = "detach:" + s.sessionId;
                    return h(
                      "div",
                      { key: s.sessionId, className: "dxb-session-item" },
                      h("span", { className: "dxb-mono dxb-session-label" }, (s.label || s.sessionId) + " (" + s.sessionId + ")"),
                      h(
                        "span",
                        { className: "dxb-session-right" },
                        h(
                          "span",
                          { className: "dxb-badge " + (isActive ? "dxb-badge--ok" : "dxb-badge--off") },
                          s.status || "UNKNOWN"
                        ),
                        isActive
                          ? h(
                              "button",
                              {
                                type: "button",
                                className: "dxb-btn dxb-btn--sm dxb-btn--danger",
                                disabled: Boolean(busy),
                                onClick: function () { detachSession(s.sessionId, s.label || s.sessionId); },
                              },
                              busy === busyKey ? "解除中..." : "解除挂载"
                            )
                          : null
                      )
                    );
                  })
                )
              : h(
                  "p",
                  { className: "dxb-desc" },
                  "当前暂无已挂载的 Xshell 8 会话。可切换到「Xshell 挂载指引」标签页复制脚本路径并绑定一键按钮。"
                ),
            h(
              "p",
              { className: "dxb-desc" },
              "提示：Xshell 8 运行挂载脚本期间会锁定对应标签页与主窗口关闭。关闭前请点上方「解除挂载 / 全部解除挂载」，或在 Xshell 中断开 SSH（输入 exit / Ctrl+D），或点击菜单「工具 → 脚本 → 取消」。"
            )
          )
        );
      }

      function renderAiReviewTab() {
        var reviewBadgeClass = form.reviewMode === "full"
          ? "dxb-badge dxb-badge--danger"
          : form.reviewMode === "ai"
            ? "dxb-badge dxb-badge--ok"
            : "dxb-badge dxb-badge--off";
        var reviewBadgeText = form.reviewMode === "full"
          ? "完全权限 · 免审查直接执行"
          : form.reviewMode === "ai"
            ? ("AI 自动审查 · " + form.mode)
            : "手动审查 · 高危命令人工确认";

        return h(
          "section",
          { className: "dxb-card" },
          h(
            "h3",
            { className: "dxb-card__title" },
            h("span", null, "命令安全审查模式设置"),
            h("span", { className: reviewBadgeClass }, reviewBadgeText)
          ),
          h(
            "p",
            { className: "dxb-desc" },
            "可在「AI 自动审查」、「手动审查」、「完全权限」三种模式间自由切换，保存后热加载到 Bridge 立即生效（配置文件：%LOCALAPPDATA%\\dsh-xshell-bridge\\ai-review.json）。"
          ),
          h(
            "form",
            { className: "dxb-form", onSubmit: saveAiReview },
            h(
              "div",
              { className: "dxb-field" },
              h("label", null, "审查模式 (reviewMode)"),
              h(
                "div",
                { className: "dxb-mode-grid", role: "radiogroup", "aria-label": "审查模式" },
                REVIEW_MODE_OPTIONS.map(function (opt) {
                  var selected = form.reviewMode === opt.value;
                  var cardClass = "dxb-mode-card" +
                    (selected ? " dxb-mode-card--active" : "") +
                    (opt.danger ? " dxb-mode-card--danger" : "");
                  var badgeCls = opt.danger
                    ? "dxb-badge dxb-badge--danger"
                    : (opt.value === "ai" ? "dxb-badge dxb-badge--ok" : "dxb-badge dxb-badge--off");
                  return h(
                    "button",
                    {
                      key: opt.value,
                      type: "button",
                      role: "radio",
                      "aria-checked": selected,
                      className: cardClass,
                      onClick: function () { updateField("reviewMode", opt.value); },
                    },
                    h(
                      "div",
                      { className: "dxb-mode-card__head" },
                      h("span", null, (selected ? "● " : "○ ") + opt.title),
                      h("span", { className: badgeCls }, opt.badge)
                    ),
                    h("div", { className: "dxb-mode-card__desc" }, opt.desc)
                  );
                })
              )
            ),

            form.reviewMode === "full"
              ? h(
                  "div",
                  { className: "dxb-notice dxb-notice--err" },
                  "⚠️ 已选择「完全权限」模式：保存后，所有通过 xshell_exec / xshell_send_keys 下发的命令与按键都将跳过 AI 审查与本机/钉钉人工审批直接执行！请仅在受信任的个人或测试环境开启，生产环境强烈建议切回「AI 自动审查」或「手动审查」。"
                )
              : null,

            form.reviewMode === "manual"
              ? h(
                  "div",
                  { className: "dxb-notice" },
                  "当前为「手动审查」模式：只读诊断与低风险操作自动放行；命中高危/变更策略的命令会直接弹出本机审批窗口和/或钉钉审批卡片等待人工确认，不会由 AI 自动放行。"
                )
              : null,

            form.reviewMode === "ai"
              ? h(
                  "div",
                  { className: "dxb-field" },
                  h("label", null, "AI 审查模型来源 (mode)"),
                  h(ThemedDropdown, {
                    options: MODE_OPTIONS,
                    value: form.mode,
                    onChange: function (val) { updateField("mode", val); },
                  })
                )
              : null,

            form.reviewMode === "ai" && form.mode === "session"
              ? h(
                  "div",
                  { className: "dxb-notice" },
                  "session 模式自动跟随当前发起 Xshell 工具调用的 DSH 会话模型，无需单独填密钥。注意：外部 MCP 客户端（如 Antigravity）或面板测试无 DSH 会话上下文，如需跨客户端生效请改选 fixed 或 ollama。"
                )
              : null,

            form.reviewMode === "ai" && form.mode === "fixed"
              ? h(
                  "div",
                  { className: "dxb-subbox" },
                  h(
                    "div",
                    { className: "dxb-field" },
                    h(
                      "div",
                      { className: "dxb-field-head" },
                      h("span", { className: "dxb-step-label" }, "第一步：选择 DSH 可用模型（仅显示已启用/勾选的模型）"),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "dxb-link-btn",
                          onClick: function () { setManualModel(!manualModel); },
                        },
                        manualModel ? "切换为列表选择" : "手动填写 ID"
                      )
                    ),
                    !manualModel
                      ? h(ModelPicker, {
                          catalog: catalog,
                          provider: form.provider,
                          model: form.model,
                          onSelect: handleSelectModel,
                        })
                      : h(
                          "div",
                          { className: "dxb-row" },
                          h(
                            "div",
                            { className: "dxb-field" },
                            h("label", null, "DSH 服务商 ID (provider)"),
                            h("input", {
                              type: "text",
                              className: "dxb-input dxb-mono",
                              placeholder: "例如：antigravity / workbuddy / ollama",
                              value: form.provider,
                              onChange: function (e) { updateField("provider", e.target.value); },
                            })
                          ),
                          h(
                            "div",
                            { className: "dxb-field" },
                            h("label", null, "DSH 模型 ID (model)"),
                            h("input", {
                              type: "text",
                              className: "dxb-input dxb-mono",
                              placeholder: "例如：gemini-4-neon / deepseek-flash",
                              value: form.model,
                              onChange: function (e) { updateField("model", e.target.value); },
                            })
                          )
                        )
                  ),

                  h(
                    "div",
                    { className: "dxb-field" },
                    h("span", { className: "dxb-step-label" }, "第二步：模型推理强度与审查细则"),
                    h(
                      "div",
                      { className: "dxb-row" },
                      h(
                        "div",
                        { className: "dxb-field" },
                        h("label", null, "推理强度 (reasoningEffort)"),
                        reasoningInfo && reasoningInfo.supported
                          ? h(ThemedDropdown, {
                              options: effortOptions,
                              value: form.reasoningEffort || "",
                              onChange: function (val) { updateField("reasoningEffort", val); },
                            })
                          : manualModel
                            ? h("input", {
                                type: "text",
                                className: "dxb-input dxb-mono",
                                placeholder: "可选：low / medium / high（留空默认）",
                                value: form.reasoningEffort,
                                onChange: function (e) { updateField("reasoningEffort", e.target.value); },
                              })
                            : h(
                                "div",
                                { className: "dxb-dd__trigger", style: { opacity: 0.65, cursor: "default" } },
                                h(
                                  "span",
                                  { className: "dxb-dd__placeholder" },
                                  form.model ? "当前模型不支持推理强度调节" : "请先在上方选择模型"
                                )
                              )
                      ),
                      h(
                        "div",
                        { className: "dxb-field" },
                        h("label", null, "超时时间 (timeoutMs)"),
                        h("input", {
                          type: "number",
                          className: "dxb-input",
                          min: 5000,
                          max: 300000,
                          step: 1000,
                          value: form.timeoutMs,
                          onChange: function (e) { updateField("timeoutMs", Number(e.target.value) || 60000); },
                        })
                      ),
                      h(
                        "div",
                        { className: "dxb-field" },
                        h("label", null, "最大输出 Token (maxTokens)"),
                        h("input", {
                          type: "number",
                          className: "dxb-input",
                          min: 32,
                          max: 8192,
                          step: 64,
                          value: form.maxTokens,
                          onChange: function (e) { updateField("maxTokens", Number(e.target.value) || 2048); },
                        })
                      )
                    )
                  )
                )
              : null,

            form.reviewMode === "ai" && form.mode === "ollama"
              ? h(
                  "div",
                  { className: "dxb-subbox" },
                  h(
                    "div",
                    { className: "dxb-row" },
                    h(
                      "div",
                      { className: "dxb-field" },
                      h("label", null, "Ollama 地址 (endpoint)"),
                      h("input", {
                        type: "text",
                        className: "dxb-input dxb-mono",
                        placeholder: "http://127.0.0.1:11434",
                        value: form.endpoint,
                        onChange: function (e) { updateField("endpoint", e.target.value); },
                      })
                    ),
                    h(
                      "div",
                      { className: "dxb-field" },
                      h("label", null, "Ollama 模型名 (model)"),
                      h("input", {
                        type: "text",
                        className: "dxb-input dxb-mono",
                        placeholder: "qwen3.8:27b",
                        value: form.model,
                        onChange: function (e) { updateField("model", e.target.value); },
                      })
                    ),
                    h(
                      "div",
                      { className: "dxb-field" },
                      h("label", null, "思考模式 (think)"),
                      h(
                        "label",
                        { className: "dxb-switch", style: { height: "34px" } },
                        h("input", {
                          type: "checkbox",
                          checked: Boolean(form.think),
                          onChange: function (e) { updateField("think", e.target.checked); },
                        }),
                        h("span", null, "启用思考输出")
                      )
                    )
                  ),
                  h(
                    "div",
                    { className: "dxb-row" },
                    h(
                      "div",
                      { className: "dxb-field" },
                      h("label", null, "超时时间 (timeoutMs)"),
                      h("input", {
                        type: "number",
                        className: "dxb-input",
                        min: 5000,
                        max: 300000,
                        step: 1000,
                        value: form.timeoutMs,
                        onChange: function (e) { updateField("timeoutMs", Number(e.target.value) || 60000); },
                      })
                    ),
                    h(
                      "div",
                      { className: "dxb-field" },
                      h("label", null, "最大输出 Token (maxTokens)"),
                      h("input", {
                        type: "number",
                        className: "dxb-input",
                        min: 32,
                        max: 8192,
                        step: 64,
                        value: form.maxTokens,
                        onChange: function (e) { updateField("maxTokens", Number(e.target.value) || 200); },
                      })
                    )
                  )
                )
              : null,

            form.reviewMode === "ai" && form.mode === "session"
              ? h(
                  "div",
                  { className: "dxb-row" },
                  h(
                    "div",
                    { className: "dxb-field" },
                    h("label", null, "超时时间 (timeoutMs)"),
                    h("input", {
                      type: "number",
                      className: "dxb-input",
                      min: 5000,
                      max: 300000,
                      step: 1000,
                      value: form.timeoutMs,
                      onChange: function (e) { updateField("timeoutMs", Number(e.target.value) || 60000); },
                    })
                  ),
                  h(
                    "div",
                    { className: "dxb-field" },
                    h("label", null, "最大输出 Token (maxTokens)"),
                    h("input", {
                      type: "number",
                      className: "dxb-input",
                      min: 32,
                      max: 8192,
                      step: 64,
                      value: form.maxTokens,
                      onChange: function (e) { updateField("maxTokens", Number(e.target.value) || 2048); },
                    })
                  )
                )
              : null,

            h(
              "div",
              { className: "dxb-actions" },
              h(
                "button",
                {
                  type: "submit",
                  className: "dxb-btn dxb-btn--primary",
                  disabled: Boolean(busy),
                },
                busy === "save-ai" ? "保存中..." : "保存并热加载"
              ),
              form.reviewMode === "ai"
                ? h(
                    "button",
                    {
                      type: "button",
                      className: "dxb-btn",
                      onClick: function () { setShowPrompt(!showPrompt); },
                    },
                    showPrompt ? "收起审查提示词" : "自定义审查提示词 (可选)"
                  )
                : null
            ),

            form.reviewMode === "ai" && showPrompt
              ? h(
                  "div",
                  { className: "dxb-field" },
                  h("label", null, "自定义 systemPrompt（留空则使用内置默认安全审查规则）"),
                  h("textarea", {
                    className: "dxb-textarea",
                    placeholder: (state && state.aiReview && state.aiReview.defaultSystemPrompt) || "",
                    value: form.systemPrompt,
                    onChange: function (e) { updateField("systemPrompt", e.target.value); },
                  })
                )
              : null
          ),

          h(
            "div",
            { className: "dxb-field", style: { marginTop: "4px" } },
            h("label", null, "在线演练测试（不会执行任何远端 SSH 命令）"),
            h(
              "div",
              { className: "dxb-test-row" },
              h("input", {
                type: "text",
                className: "dxb-input dxb-mono",
                value: testCmd,
                onChange: function (e) { setTestCmd(e.target.value); },
                placeholder: "输入要测试的 Linux 命令，例如 systemctl restart nginx",
              }),
              h(
                "button",
                {
                  type: "button",
                  className: "dxb-btn",
                  disabled: Boolean(busy) || !testCmd.trim(),
                  onClick: runAiReviewTest,
                },
                busy === "test-ai" ? "测试中..." : "测试策略与 AI 审查"
              )
            ),
            testResult
              ? h("pre", { className: "dxb-pre" }, JSON.stringify(testResult, null, 2))
              : null
          )
        );
      }

      function renderDingTalkTab() {
        return h(
          "section",
          { className: "dxb-card" },
          h(
            "h3",
            { className: "dxb-card__title" },
            h("span", null, "钉钉远程审批配置"),
            h(
              "div",
              { className: "dxb-actions" },
              dtBadge,
              h(
                "button",
                {
                  type: "button",
                  className: "dxb-btn",
                  disabled: Boolean(busy),
                  onClick: detectDingTalkFromDsh,
                },
                busy === "dt-detect" ? "探测中..." : "自动读取 DSH 钉钉配置"
              )
            )
          ),
          h(
            "p",
            { className: "dxb-desc" },
            "基于钉钉 Stream 模式（无需公网 IP），可选择「互动卡片按钮」或「纯文本回复极简模式（免建卡片模板）」。配置仅保存在本机 %LOCALAPPDATA%\\dsh-xshell-bridge\\dingtalk-approval.json。"
          ),

          h(
            "form",
            { className: "dxb-form", onSubmit: saveDingTalk },
            h(
              "label",
              { className: "dxb-switch" },
              h("input", {
                type: "checkbox",
                checked: Boolean(dtForm.enabled),
                onChange: function (e) { updateDtField("enabled", e.target.checked); },
              }),
              h("span", null, "启用钉钉远程审批")
            ),

            // Delivery Mode Selector (Scheme 3)
            h(
              "div",
              { className: "dxb-field" },
              h("label", null, "审批消息方式 (deliveryMode)"),
              h(ThemedDropdown, {
                options: DINGTALK_DELIVERY_OPTIONS,
                value: dtForm.deliveryMode,
                onChange: function (val) { updateDtField("deliveryMode", val); },
              })
            ),

            dtForm.deliveryMode === "text"
              ? h(
                  "div",
                  { className: "dxb-notice" },
                  "纯文本回复极简模式：无需在钉钉卡片平台建模板，也无需开通 Card.Instance.Write 权限。触发审批时机器人会发送 Markdown 消息和 4 位验证码，直接回复 y 验证码（或 允许）即可放行，回复 n 验证码（或 拒绝）即可拒绝。"
                )
              : h(
                  "div",
                  { className: "dxb-notice" },
                  "互动卡片按钮模式：钉钉内直接点击「允许 / 拒绝」按钮，审批后自动隐藏按钮。需要机器人开通 Card.Instance.Write 权限并填写已发布的 cardTemplateId。"
                ),

            // Bot credentials
            h(
              "div",
              { className: "dxb-subbox" },
              h("span", { className: "dxb-step-label" }, "第一步：钉钉应用机器人凭据（Stream 模式）"),
              h(
                "div",
                { className: "dxb-row" },
                h(
                  "div",
                  { className: "dxb-field" },
                  h("label", null, "AppKey / ClientId"),
                  h("input", {
                    type: "text",
                    className: "dxb-input dxb-mono",
                    placeholder: "dingxxxxxxxxxxxxxxxx",
                    value: dtForm.clientId,
                    onChange: function (e) { updateDtField("clientId", e.target.value); },
                  })
                ),
                h(
                  "div",
                  { className: "dxb-field" },
                  h("label", null, "AppSecret / ClientSecret" + (dtForm.hasSecret ? "（已保存：" + dtForm.clientSecretMask + "，留空保持不变）" : "")),
                  h("input", {
                    type: "password",
                    className: "dxb-input dxb-mono",
                    placeholder: dtForm.hasSecret ? "留空则保留已保存的 AppSecret" : "填入钉钉应用 AppSecret",
                    value: dtForm.clientSecret,
                    onChange: function (e) { updateDtField("clientSecret", e.target.value); },
                  })
                )
              ),
              dtForm.deliveryMode === "card"
                ? h(
                    "div",
                    { className: "dxb-field" },
                    h(
                      "div",
                      { className: "dxb-field-head" },
                      h("label", null, "互动卡片模板 ID (cardTemplateId)"),
                      h(
                        "div",
                        { className: "dxb-actions" },
                        h(
                          "button",
                          {
                            type: "button",
                            className: "dxb-link-btn",
                            onClick: function () { setShowTplGuide(!showTplGuide); },
                          },
                          showTplGuide ? "收起模板更新与搭建指引" : "模板更新与搭建指引"
                        )
                      )
                    ),
                    h("input", {
                      type: "text",
                      className: "dxb-input dxb-mono",
                      placeholder: "例如：xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.schema",
                      value: dtForm.cardTemplateId,
                      onChange: function (e) { updateDtField("cardTemplateId", e.target.value); },
                    }),
                    h(
                      "div",
                      { className: "dxb-actions", style: { marginTop: "4px" } },
                      h(
                        "button",
                        {
                          type: "button",
                          className: "dxb-btn",
                          onClick: openDingTalkEditor,
                        },
                        dtForm.cardTemplateId ? "打开当前模板编辑器" : "打开钉钉卡片平台"
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "dxb-btn",
                          onClick: function () {
                            copyText(buildDingTalkEditorUrl(dtForm.cardTemplateId), function (ok) {
                              if (ok) flashCopied("dt-editor-url");
                            });
                          },
                        },
                        copied === "dt-editor-url" ? "已复制编辑地址" : "复制编辑地址"
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "dxb-btn",
                          disabled: Boolean(busy),
                          onClick: exportDingTalkTemplate,
                        },
                        busy === "dt-tpl-export" ? "导出中..." : "导出标准模板 (.json)"
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "dxb-btn",
                          disabled: Boolean(busy),
                          onClick: copyDingTalkTemplate,
                        },
                        copied === "dt-tpl" ? "已复制模板 JSON" : "复制模板 JSON"
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "dxb-btn",
                          onClick: function () { setShowTplGuide(!showTplGuide); },
                        },
                        showTplGuide ? "隐藏更新指引" : "卡片模板更新指引"
                      )
                    ),
                    showTplGuide
                      ? h(
                          "div",
                          { className: "dxb-notice", style: { marginTop: "6px" }, "data-section": "dingtalk-template-guide" },
                          h("div", { className: "dxb-step-label", style: { marginBottom: "6px" } }, "一、更新已有审批卡片模板（就地修改，保留原模板 ID）"),
                          h(
                            "div",
                            { className: "dxb-codebox", style: { marginBottom: "8px" } },
                            h("code", null, buildDingTalkEditorUrl(dtForm.cardTemplateId)),
                            h(
                              "button",
                              {
                                type: "button",
                                className: "dxb-btn dxb-btn--sm",
                                onClick: function () {
                                  copyText(buildDingTalkEditorUrl(dtForm.cardTemplateId), function (ok) {
                                    if (ok) flashCopied("dt-editor-url-box");
                                  });
                                },
                              },
                              copied === "dt-editor-url-box" ? "已复制" : "复制直达链接"
                            )
                          ),
                          h(
                            "ol",
                            { className: "dxb-steps" },
                            h("li", null, "在已登录钉钉开发者账号的浏览器中点击上方「打开当前模板编辑器」（或打开卡片列表 https://open-dev.dingtalk.com/fe/card 找到目标模板点「编辑」）。注意：https://card.dingtalk.com 根域名不会自动跳转编辑页，请务必使用带 /editor?scene=open_platform&templateId=... 的直达链接。"),
                            h("li", null, "修复命令滚动框顶部空白：在左侧大纲树选中「滚动容器」（node_appr_command_scroller）→ 将「滚动区域高度」改为绑定变量 commandHeight，将「容器高度」设为自适应且默认数值清为 0（原 100 会导致顶部留白），「最大高度」设为 72，上下左右外边距设为 0。"),
                            h("li", null, "选中滚动容器内的命令「基础文本」（node_appr_command）→ 确认最大行数为 200、上下左右外边距均为 0。"),
                            h("li", null, "完整显示 AI 简要判断说明：选中触发原因「基础文本」（node_appr_reason_val）→ 将最大行数调为 4（确保 15~55 字中文判断说明不被截断）。"),
                            h("li", null, "点击右上角「保存」→「发布」（模板 ID 不变，无需修改插件配置）；返回本页点击「发送测试钉钉审批」即可验收效果。")
                          ),
                          h("div", { className: "dxb-step-label", style: { marginTop: "10px", marginBottom: "6px" } }, "二、首次从零新建审批卡片模板"),
                          h(
                            "ol",
                            { className: "dxb-steps" },
                            h("li", null, "在钉钉开放平台为机器人应用开通「Card.Instance.Write」权限，并确认接收模式为「Stream 模式」。"),
                            h("li", null, "打开 https://open-dev.dingtalk.com/fe/card （或 https://card.dingtalk.com/card-builder）→ 新建「消息卡片 / 互动卡片」模板，可导入导出的 dingtalk-card-template-scroll3.json 或按以下变量搭建："),
                            h("li", null, "必填变量：字符串 title、sessionLabel、reason、command、status、approvalId、flowStatus；数字 commandHeight（Bridge 按 1/2/3+ 行自动传 28/50/72）；字符串或布尔 showButtons（审批后自动隐藏按钮）。"),
                            h("li", null, "按钮回传参数（事件选「回传请求 Request」）：允许按钮传 {\"action\":\"approve\",\"approvalId\":\"${approvalId}\"}；拒绝按钮传 {\"action\":\"deny\",\"approvalId\":\"${approvalId}\"}。"),
                            h("li", null, "点击「保存并发布」，将生成的 cardTemplateId（形如 xxxx.schema）粘贴到上方输入框并「保存并热加载」。同一企业内模板只需发布一次，全员共用。")
                          ),
                          h("p", { className: "dxb-desc", style: { marginTop: "6px" } }, "提示：钉钉官方未开放修改卡片模板布局的 REST API，模板样式更新需在卡片平台页面点击发布；若不想维护模板，可将上方「审批消息方式」切换为「纯文本回复极简模式」。")
                        )
                      : null
                  )
                : null
            ),

            // Target & Auto-bind userId (Scheme 2)
            h(
              "div",
              { className: "dxb-subbox" },
              h(
                "div",
                { className: "dxb-field-head" },
                h("span", { className: "dxb-step-label" }, "第二步：审批接收对象与白名单（支持发消息自动绑定）"),
                bindStatus.active
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "dxb-btn",
                        onClick: cancelBindUserId,
                      },
                      "取消绑定监听"
                    )
                  : h(
                      "button",
                      {
                        type: "button",
                        className: "dxb-btn",
                        disabled: Boolean(busy),
                        onClick: startBindUserId,
                      },
                      busy === "dt-bind" ? "启动监听中..." : "发消息自动绑定 userId"
                    )
              ),
              bindStatus.active
                ? h(
                    "div",
                    { className: "dxb-notice dxb-notice--warn" },
                    "⏳ 正在等待你在钉钉中向机器人发送任意消息（如「绑定」）… 收到后会自动填入你的 userId 和审批白名单。"
                  )
                : null,
              h(
                "div",
                { className: "dxb-row" },
                h(
                  "div",
                  { className: "dxb-field" },
                  h("label", null, "推送方式 (targetType)"),
                  h(ThemedDropdown, {
                    options: DINGTALK_TARGET_OPTIONS,
                    value: dtForm.targetType,
                    onChange: function (val) { updateDtField("targetType", val); },
                  })
                ),
                dtForm.targetType === "user"
                  ? h(
                      "div",
                      { className: "dxb-field" },
                      h("label", null, "接收审批人钉钉 userId (staffId)"),
                      h("input", {
                        type: "text",
                        className: "dxb-input dxb-mono",
                        placeholder: "可点击右上角「发消息自动绑定 userId」自动获取",
                        value: dtForm.userId,
                        onChange: function (e) { updateDtField("userId", e.target.value); },
                      })
                    )
                  : h(
                      "div",
                      { className: "dxb-field" },
                      h("label", null, "钉钉群 openConversationId"),
                      h("input", {
                        type: "text",
                        className: "dxb-input dxb-mono",
                        placeholder: "cidxxxxxxxxxxxxxxxx==",
                        value: dtForm.openConversationId,
                        onChange: function (e) { updateDtField("openConversationId", e.target.value); },
                      })
                    )
              ),
              h(
                "div",
                { className: "dxb-field" },
                h("label", null, "审批人白名单 allowedUserIds（逗号分隔；留空默认等同上方 userId，非白名单成员回复/点击一律忽略）"),
                h("input", {
                  type: "text",
                  className: "dxb-input dxb-mono",
                  placeholder: "staffId1, staffId2",
                  value: dtForm.allowedUserIdsText,
                  onChange: function (e) { updateDtField("allowedUserIdsText", e.target.value); },
                })
              )
            ),

            // Approval options
            h(
              "div",
              { className: "dxb-row" },
              h(
                "div",
                { className: "dxb-field" },
                h("label", null, "双通道本机弹窗 (localPopup)"),
                h(
                  "label",
                  { className: "dxb-switch", style: { height: "34px" } },
                  h("input", {
                    type: "checkbox",
                    checked: Boolean(dtForm.localPopup),
                    onChange: function (e) { updateDtField("localPopup", e.target.checked); },
                  }),
                  h("span", null, "同时弹出电脑端审批窗（哪边先点算哪边）")
                )
              ),
              h(
                "div",
                { className: "dxb-field" },
                h("label", null, "审批超时秒数 (timeoutSeconds)"),
                h("input", {
                  type: "number",
                  className: "dxb-input",
                  min: 15,
                  max: 300,
                  step: 5,
                  value: dtForm.timeoutSeconds,
                  onChange: function (e) { updateDtField("timeoutSeconds", Number(e.target.value) || 90); },
                })
              )
            ),

            h(
              "div",
              { className: "dxb-actions" },
              h(
                "button",
                {
                  type: "submit",
                  className: "dxb-btn dxb-btn--primary",
                  disabled: Boolean(busy),
                },
                busy === "save-dt" ? "保存并重连中..." : "保存并热加载"
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "dxb-btn",
                  disabled: Boolean(busy) || !dtForm.enabled,
                  onClick: runDingTalkTest,
                },
                busy === "test-dt" ? "等待钉钉审批结果..." : "发送测试钉钉审批"
              )
            ),

            dtTestResult
              ? h("pre", { className: "dxb-pre" }, JSON.stringify(dtTestResult, null, 2))
              : null,

            dingtalkRelay.hooked
              ? h(
                  "div",
                  { className: "dxb-notice dxb-notice--ok" },
                  "✓ 已启用 DSH-IM 回调协同转发" +
                    (dingtalkRelay.forwardedCount > 0 ? ("（本次已协同转发 " + String(dingtalkRelay.forwardedCount) + " 次点击）") : "") +
                    "：与 DSH 钉钉机器人共用同一个 AppKey 时，无论钉钉网关将按钮回调分发到哪条连接，都会在首次点击立即生效，不再需要多次点击。"
                )
              : null,

            h(
              "div",
              { className: "dxb-notice dxb-notice--warn" },
              "多主机提示：钉钉 Stream 对同一个 AppKey (clientId) 会轮询分发回调。本机与 DSH-IM 共用已通过内置协同转发解决；如果多台不同电脑同时开启钉钉审批，请每台电脑使用各自独立的钉钉机器人 AppKey（卡片模板 cardTemplateId 可以全员共用）。"
            )
          )
        );
      }

      function renderXshellTab() {
        return h(
          "section",
          { className: "dxb-card" },
          h(
            "h3",
            { className: "dxb-card__title" },
            h("span", null, "Xshell 8 挂载脚本配置说明"),
            h(
              "button",
              {
                type: "button",
                className: "dxb-btn",
                disabled: Boolean(busy),
                onClick: function () { runBridgeAction("sync-agent-hint", "刷新脚本路径绑定"); },
              },
              "刷新脚本内路径绑定"
            )
          ),
          h(
            "p",
            { className: "dxb-desc" },
            "请将下方稳定路径中的 Xshell 8 脚本绑定到 Xshell 8 快速命令栏（插件升级时自动同步，无需重绑），每次通过堡垒机或直连 SSH 打开 Linux 标签页后一键点击即可挂载到 DSH："
          ),
          h(
            "div",
            { className: "dxb-field" },
            h("label", null, "Xshell 8 挂载脚本路径（dsh-xshell-agent.js）"),
            h(
              "div",
              { className: "dxb-codebox" },
              h("code", null, plugin.agentScriptPath || "%LOCALAPPDATA%\\dsh-xshell-bridge\\dsh-xshell-agent.js"),
              h(
                "button",
                {
                  type: "button",
                  className: "dxb-btn",
                  onClick: function () {
                    copyText(plugin.agentScriptPath || "", function (ok) {
                      if (ok) flashCopied("agent");
                    });
                  },
                },
                copied === "agent" ? "已复制" : "复制路径"
              )
            )
          ),
          h(
            "ol",
            { className: "dxb-steps" },
            h("li", null, "打开官方 Xshell 8，勾选菜单「查看(V) → 快速命令栏(Q)」。"),
            h("li", null, "在快速命令栏空白处右键 → 点击「添加」→ 操作类型选择「运行脚本」。"),
            h("li", null, "将上方复制的 dsh-xshell-agent.js 完整路径粘贴到脚本路径框，名称填「挂载到DSH」并保存。"),
            h("li", null, "通过堡垒机（如明御、JumpServer、齐治等）或直连 SSH 打开目标 Linux 服务器会话后，点击「挂载到DSH」按钮；Bridge 未启动时会自动静默拉起，支持同时挂载多个标签页。")
          ),
          h(
            "div",
            { className: "dxb-subbox" },
            h("div", { className: "dxb-step-label" }, "如何正常关闭标签页与退出 Xshell（重要）"),
            h(
              "p",
              { className: "dxb-desc" },
              "Xshell 8 在任意标签页运行内置脚本期间，会拦截直接点击标签页或窗口右上角 × 的关闭操作。关闭前任选其一即可在 45ms 内安全释放："
            ),
            h(
              "ol",
              { className: "dxb-steps" },
              h("li", null, "在本面板「概览与状态」的会话列表点击「解除挂载」或「全部解除挂载」（不断开 SSH 连接）。"),
              h("li", null, "在 Xshell 标签页直接断开 SSH（输入 exit / 按 Ctrl+D / 点工具栏「断开」），脚本检测到断连会自动退出；或在菜单点「工具(T) → 脚本(S) → 取消(C)」。"),
              h("li", null, "可选：在 Xshell 快速命令栏再添加一个「解除全部挂载」按钮（操作类型选「启动应用程序」，程序填 wscript.exe，参数填下方静默脚本路径），即使标签页正在跑脚本也能一键全部停止。")
            ),
            h(
              "div",
              { className: "dxb-field" },
              h("label", null, "静默一键解除全部挂载脚本（供 Xshell 快速命令栏「启动应用程序」参数使用）"),
              h(
                "div",
                { className: "dxb-codebox" },
                h("code", null, "\"" + (plugin.detachAllVbsPath || "<插件安装目录>\\bin\\detach-all-hidden.vbs") + "\""),
                h(
                  "button",
                  {
                    type: "button",
                    className: "dxb-btn",
                    onClick: function () {
                      var vbsArg = "\"" + (plugin.detachAllVbsPath || "") + "\"";
                      copyText(vbsArg, function (ok) {
                        if (ok) flashCopied("detach-vbs");
                      });
                    },
                  },
                  copied === "detach-vbs" ? "已复制" : "复制参数"
                )
              )
            ),
            h(
              "div",
              { className: "dxb-field" },
              h("label", null, "命令行一键解除全部挂载"),
              h(
                "div",
                { className: "dxb-codebox" },
                h("code", null, plugin.detachAllCommand || "\"<插件安装目录>\\bin\\dsh-xshell.cmd\" detach --all"),
                h(
                  "button",
                  {
                    type: "button",
                    className: "dxb-btn",
                    onClick: function () {
                      copyText(plugin.detachAllCommand || "", function (ok) {
                        if (ok) flashCopied("detach-cmd");
                      });
                    },
                  },
                  copied === "detach-cmd" ? "已复制" : "复制命令"
                )
              )
            )
          ),
          h(
            "div",
            { className: "dxb-field" },
            h("label", null, "可选：在 DSH 终端面板中嵌入查看与手动接管（按 Ctrl+] 仅退出视图不断连）"),
            h(
              "div",
              { className: "dxb-codebox" },
              h("code", null, plugin.attachCommand || "\"<插件安装目录>\\bin\\dsh-xshell.cmd\" attach"),
              h(
                "button",
                {
                  type: "button",
                  className: "dxb-btn",
                  onClick: function () {
                    copyText(plugin.attachCommand || "", function (ok) {
                      if (ok) flashCopied("attach");
                    });
                  },
                },
                copied === "attach" ? "已复制" : "复制命令"
              )
            )
          )
        );
      }

      return h(
        "div",
        { className: compact ? "dxb-wrap dxb-wrap--compact" : "dxb-wrap" },
        // Top header
        h(
          "div",
          { className: "dxb-head" },
          h(
            "div",
            { className: "dxb-title-row" },
            h(PanelIcon, { size: 20 }),
            h("h2", { className: "dxb-title" }, "Xshell 堡垒机桥接面板"),
            h("span", { className: "dxb-badge" }, "v" + (plugin.version || "1.2.0"))
          ),
          h(
            "div",
            { className: "dxb-actions" },
            h(
              "button",
              {
                type: "button",
                className: "dxb-btn",
                disabled: loading || Boolean(busy),
                onClick: function () { loadState(false); },
              },
              loading ? "刷新中..." : "刷新状态"
            )
          )
        ),

        // Tabs navigation bar
        h(
          "div",
          { className: "dxb-tabs", role: "tablist" },
          TABS.map(function (tab) {
            var isActive = activeTab === tab.id;
            var dotClass = "";
            if (tab.id === "overview") dotClass = bridge.alive ? "dxb-tab__dot dxb-tab__dot--ok" : "dxb-tab__dot";
            if (tab.id === "ai-review") {
              dotClass = form.reviewMode === "full"
                ? "dxb-tab__dot dxb-tab__dot--danger"
                : form.reviewMode === "ai"
                  ? "dxb-tab__dot dxb-tab__dot--ok"
                  : "dxb-tab__dot";
            }
            if (tab.id === "dingtalk") dotClass = dtConnected ? "dxb-tab__dot dxb-tab__dot--ok" : (dtForm.enabled ? "dxb-tab__dot dxb-tab__dot--warn" : "dxb-tab__dot");
            return h(
              "button",
              {
                key: tab.id,
                type: "button",
                role: "tab",
                "aria-selected": isActive,
                className: "dxb-tab" + (isActive ? " dxb-tab--active" : ""),
                onClick: function () { setActiveTab(tab.id); },
              },
              dotClass ? h("span", { className: dotClass }) : null,
              h("span", null, tab.label)
            );
          })
        ),

        notice
          ? h(
              "div",
              {
                className: "dxb-notice " + (
                  notice.tone === "ok"
                    ? "dxb-notice--ok"
                    : notice.tone === "warn"
                      ? "dxb-notice--warn"
                      : notice.tone === "err"
                        ? "dxb-notice--err"
                        : ""
                ),
              },
              notice.text
            )
          : null,

        activeTab === "overview" ? renderOverviewTab() : null,
        activeTab === "ai-review" ? renderAiReviewTab() : null,
        activeTab === "dingtalk" ? renderDingTalkTab() : null,
        activeTab === "xshell" ? renderXshellTab() : null
      );
    }

    function registerSidebarAndMain(ctx) {
      try {
        ctx.slots.inject(SIDEBAR_PANEL_SLOT, function () {
          return ctx.slots.register(
            {
              name: SIDEBAR_PANEL_SLOT,
              id: MAIN_PANEL_ID,
              order: MAIN_PANEL_ORDER,
              label: function () { return "Xshell 堡垒机"; },
            },
            PanelIcon
          );
        });
      } catch (err) {
        try { console.error("[" + PACKAGE_ID + "] sidebar registration failed:", err); } catch (e) {}
      }

      try {
        ctx.slots.inject(MAIN_SLOT, function () {
          return ctx.slots.register(
            {
              name: MAIN_SLOT,
              key: MAIN_PANEL_ID,
            },
            function MainPanel() {
              return h("div", { className: "dxb-main-scroll" }, h(XshellBastionPanel, { compact: false }));
            }
          );
        });
      } catch (err) {
        try { console.error("[" + PACKAGE_ID + "] main panel registration failed:", err); } catch (e) {}
      }
    }

    function registerSettingsSlots(ctx) {
      try {
        ctx.slots.inject(SETTINGS_NAV_ICON_SLOT, function () {
          return ctx.slots.register(
            {
              name: SETTINGS_NAV_ICON_SLOT,
              id: SETTINGS_ENTRY_ID,
              order: SETTINGS_ORDER,
              label: function () { return "Xshell 堡垒机"; },
            },
            PanelIcon
          );
        });
      } catch (err) {
        try { console.error("[" + PACKAGE_ID + "] settings icon registration failed:", err); } catch (e) {}
      }

      try {
        ctx.slots.inject(SETTINGS_SLOT, function () {
          return ctx.slots.register(
            {
              name: SETTINGS_SLOT,
              id: SETTINGS_ENTRY_ID,
              order: SETTINGS_ORDER,
              label: function () { return "Xshell 堡垒机"; },
            },
            function SettingsSection() {
              return h(XshellBastionPanel, { compact: false });
            }
          );
        });
      } catch (err) {
        try { console.error("[" + PACKAGE_ID + "] settings section registration failed:", err); } catch (e) {}
      }
    }

    function registerBundleConfigSlot(ctx) {
      try {
        ctx.slots.inject("plugins.bundle.config", function () {
          return ctx.slots.register(
            {
              name: "plugins.bundle.config",
              key: PACKAGE_ID,
              label: function () { return "Xshell 堡垒机"; },
            },
            function BundleConfigPanel() {
              return h(XshellBastionPanel, { compact: true });
            }
          );
        });
      } catch (err) {
        try { console.error("[" + PACKAGE_ID + "] bundle config registration failed:", err); } catch (e) {}
      }
    }

    function apply(ctx) {
      installStyles();
      registerSidebarAndMain(ctx);
      registerSettingsSlots(ctx);
      registerBundleConfigSlot(ctx);
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.__internals = {
      PACKAGE_ID: PACKAGE_ID,
      TABS: TABS,
      STATE_PATH: STATE_PATH,
      AI_REVIEW_PATH: AI_REVIEW_PATH,
      AI_REVIEW_TEST_PATH: AI_REVIEW_TEST_PATH,
      BRIDGE_ACTION_PATH: BRIDGE_ACTION_PATH,
      DINGTALK_PATH: DINGTALK_PATH,
      DINGTALK_DETECT_PATH: DINGTALK_DETECT_PATH,
      DINGTALK_BIND_PATH: DINGTALK_BIND_PATH,
      DINGTALK_TEST_PATH: DINGTALK_TEST_PATH,
      MAIN_PANEL_ID: MAIN_PANEL_ID,
      SETTINGS_ENTRY_ID: SETTINGS_ENTRY_ID,
      XshellBastionPanel: XshellBastionPanel,
      ModelPicker: ModelPicker,
      ThemedDropdown: ThemedDropdown,
    };

    return module.exports;
  },
});
