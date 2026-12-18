// DSH-Xshell 8 Official Scripting Bridge Agent (Pure ES3 JScript - Zero external dependencies)
// Usage: In an already logged-in Xshell 8 tab (from bastion), run this script via Tools -> Script -> Run
//        or bind it to an Xshell Quick Button / Toolbar button for one-click attach.
// Security:
//   - Only controls the single tab where the user explicitly started this script.
//   - Snapshots session identity on start; immediately stops (fail-closed) if disconnected or identity changes.
//   - Uses Xshell official Session Log for complete output capture (plus Screen fallback).

// Pure ASCII + \uXXXX escapes so Xshell 8 WSH JScript parses identically under UTF-8 or GBK/CP936.
// Auto-resolved from %LOCALAPPDATA%\dsh-xshell-bridge\bridge-root.txt at runtime; optional fallback hint below.
var BRIDGE_ROOT_HINT = "";
var POLL_INTERVAL_MS = 45;
var FAST_POLL_INTERVAL_MS = 25;
var SCREEN_SYNC_TICKS = 10;

function jsonEscape(s) {
    var str = String(s === null || s === undefined ? "" : s);
    var out = '"';
    for (var i = 0; i < str.length; i++) {
        var ch = str.charAt(i);
        var code = str.charCodeAt(i);
        if (ch === '"') out += '\\"';
        else if (ch === '\\') out += '\\\\';
        else if (code === 8) out += '\\b';
        else if (code === 12) out += '\\f';
        else if (code === 10) out += '\\n';
        else if (code === 13) out += '\\r';
        else if (code === 9) out += '\\t';
        else if (code < 32) {
            var hex = code.toString(16);
            while (hex.length < 4) hex = "0" + hex;
            out += "\\u" + hex;
        } else {
            out += ch;
        }
    }
    return out + '"';
}

function jsonStringify(val) {
    if (val === null || val === undefined) return "null";
    var t = typeof val;
    if (t === "boolean") return val ? "true" : "false";
    if (t === "number") return isFinite(val) ? String(val) : "null";
    if (t === "string") return jsonEscape(val);
    if (val instanceof Array) {
        var arr = [];
        for (var i = 0; i < val.length; i++) {
            arr.push(jsonStringify(val[i]));
        }
        return "[" + arr.join(",") + "]";
    }
    var pairs = [];
    for (var k in val) {
        if (val.hasOwnProperty(k)) {
            pairs.push(jsonEscape(k) + ":" + jsonStringify(val[k]));
        }
    }
    return "{" + pairs.join(",") + "}";
}

function safeProp(obj, propName) {
    try {
        var v = obj[propName];
        if (v === null || v === undefined) return "";
        return String(v);
    } catch (e) {
        return "";
    }
}

function isSessionConnected() {
    try {
        var c = xsh.Session.Connected;
        return c === true || c === 1;
    } catch (e) {
        return false;
    }
}

function isSessionLogging() {
    try {
        var v = xsh.Session.Logging;
        return v === true || v === 1;
    } catch (e) {
        return false;
    }
}

function readIdentitySnapshot() {
    return {
        remoteAddress: safeProp(xsh.Session, "RemoteAddress"),
        remotePort: safeProp(xsh.Session, "RemotePort"),
        sessionName: safeProp(xsh.Session, "SessionName"),
        path: safeProp(xsh.Session, "Path"),
        tabText: safeProp(xsh.Session, "TabText")
    };
}

function identitiesEqual(a, b) {
    return a.remoteAddress === b.remoteAddress &&
        a.remotePort === b.remotePort &&
        a.sessionName === b.sessionName &&
        a.path === b.path &&
        a.tabText === b.tabText;
}

function readCurrentLineState() {
    try {
        var row = xsh.Screen.CurrentRow;
        var col = xsh.Screen.CurrentColumn;
        var cols = xsh.Screen.Columns;
        if (!row || row < 1) row = 1;
        if (!cols || cols < 1) cols = 80;
        var text = "";
        try {
            text = String(xsh.Screen.Get(row, 1, row, cols)).replace(/\s+$/, "");
        } catch (e) {
            text = "";
        }
        if (!col || col < 1) col = text.length + 1;
        return { row: row, col: col, text: text };
    } catch (e) {
        return { row: 1, col: 1, text: "" };
    }
}

function readVisibleScreen() {
    try {
        var rows = xsh.Screen.Rows;
        var cols = xsh.Screen.Columns;
        if (!rows || rows < 1) rows = 24;
        if (!cols || cols < 1) cols = 80;
        var lines = [];
        for (var r = 1; r <= rows; r++) {
            var line = "";
            try {
                line = String(xsh.Screen.Get(r, 1, r, cols));
            } catch (e) {
                line = "";
            }
            lines.push(line.replace(/\s+$/, ""));
        }
        while (lines.length > 0 && lines[lines.length - 1] === "") {
            lines.pop();
        }
        return lines.join("\n");
    } catch (e) {
        return "";
    }
}

function createHttp() {
    var progIds = [
        "MSXML2.ServerXMLHTTP.6.0",
        "MSXML2.ServerXMLHTTP.3.0",
        "MSXML2.ServerXMLHTTP",
        "WinHttp.WinHttpRequest.5.1"
    ];
    for (var i = 0; i < progIds.length; i++) {
        try {
            return new ActiveXObject(progIds[i]);
        } catch (e) {
            // try next
        }
    }
    throw new Error("No Windows HTTP ActiveX component available");
}

function httpRequest(runtime, method, reqPath, bodyObj, plainMode) {
    var http = createHttp();
    var url = "http://127.0.0.1:" + runtime.port + reqPath;
    try {
        // resolveTimeout, connectTimeout, sendTimeout, receiveTimeout (ms)
        http.setTimeouts(1000, 1000, 2000, 3000);
    } catch (e) {
        // ignore if unsupported
    }
    http.open(method, url, false);
    http.setRequestHeader("X-DSH-Bridge-Token", runtime.token);
    if (plainMode) {
        http.setRequestHeader("X-DSH-Agent-Format", "plain");
    }
    if (bodyObj !== null && bodyObj !== undefined) {
        http.setRequestHeader("Content-Type", "application/json; charset=utf-8");
        http.send(jsonStringify(bodyObj));
    } else {
        http.send();
    }
    return {
        status: http.status,
        text: String(http.responseText || "")
    };
}

function parseRuntimeJson(text) {
    var portMatch = /"port"\s*:\s*(\d+)/.exec(text);
    var tokenMatch = /"token"\s*:\s*"([^"]+)"/.exec(text);
    if (!portMatch || !tokenMatch) return null;
    return {
        port: parseInt(portMatch[1], 10),
        token: tokenMatch[1]
    };
}

function readRuntimeInfo(fso, runtimeDir) {
    var filePath = fso.BuildPath(runtimeDir, "runtime.json");
    if (!fso.FileExists(filePath)) return null;
    try {
        var f = fso.OpenTextFile(filePath, 1, false);
        var text = "";
        try {
            text = f.ReadAll();
        } finally {
            f.Close();
        }
        return parseRuntimeJson(text);
    } catch (e) {
        return null;
    }
}

function checkBridgeHealth(runtime) {
    if (!runtime) return false;
    try {
        var res = httpRequest(runtime, "GET", "/api/health", null, false);
        return res.status === 200 && res.text.indexOf('"ok":true') !== -1;
    } catch (e) {
        return false;
    }
}

function readBridgeRootFromRuntime(fso, runtimeDir) {
    var rootFile = fso.BuildPath(runtimeDir, "bridge-root.txt");
    if (!fso.FileExists(rootFile)) return "";
    try {
        var f = fso.OpenTextFile(rootFile, 1, false);
        var text = "";
        try {
            text = f.ReadAll();
        } finally {
            f.Close();
        }
        return String(text || "").replace(/^\s+|\s+$/g, "");
    } catch (e) {
        return "";
    }
}

function resolveBridgeRoot(fso, runtimeDir) {
    var fromRuntime = readBridgeRootFromRuntime(fso, runtimeDir);
    if (fromRuntime && fso.FileExists(fso.BuildPath(fromRuntime, "bin\\start-bridge-hidden.vbs"))) {
        return fromRuntime;
    }
    if (BRIDGE_ROOT_HINT && fso.FileExists(fso.BuildPath(BRIDGE_ROOT_HINT, "bin\\start-bridge-hidden.vbs"))) {
        return BRIDGE_ROOT_HINT;
    }
    return fromRuntime || BRIDGE_ROOT_HINT || "";
}

function ensureBridgeAvailable(fso, shell, runtimeDir) {
    var runtime = readRuntimeInfo(fso, runtimeDir);
    if (checkBridgeHealth(runtime)) return runtime;

    var bridgeRoot = resolveBridgeRoot(fso, runtimeDir);
    if (bridgeRoot) {
        var vbsPath = fso.BuildPath(bridgeRoot, "bin\\start-bridge-hidden.vbs");
        if (fso.FileExists(vbsPath)) {
            try {
                shell.Run('wscript.exe //B "' + vbsPath + '"', 0, false);
            } catch (e) {
                // continue polling anyway
            }
            for (var attempt = 0; attempt < 25; attempt++) {
                xsh.Session.Sleep(200);
                runtime = readRuntimeInfo(fso, runtimeDir);
                if (checkBridgeHealth(runtime)) return runtime;
            }
        }
    }
    return null;
}

function randomId(prefix) {
    var chars = "0123456789abcdef";
    var out = prefix + "-";
    var now = new Date().getTime().toString(16);
    out += now.slice(-6);
    for (var i = 0; i < 6; i++) {
        out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
}

function ensureFolder(fso, folderPath) {
    if (!fso.FolderExists(folderPath)) {
        fso.CreateFolder(folderPath);
    }
}

function Main() {
    if (!isSessionConnected()) {
        xsh.Dialog.MsgBox("DSH Bridge: \u5f53\u524d Xshell \u6807\u7b7e\u9875\u5c1a\u672a\u8fde\u63a5\uff0c\u8bf7\u5148\u901a\u8fc7\u5821\u5792\u673a\u6216 SSH \u767b\u5f55\u5230\u76ee\u6807 Linux Shell \u540e\u518d\u542f\u52a8\u6302\u8f7d\u811a\u672c\u3002");
        return;
    }

    var fso = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var localAppData = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%");
    var runtimeDir = fso.BuildPath(localAppData, "dsh-xshell-bridge");
    var logsDir = fso.BuildPath(runtimeDir, "logs");

    ensureFolder(fso, runtimeDir);
    ensureFolder(fso, logsDir);

    var runtime = ensureBridgeAvailable(fso, shell, runtimeDir);
    if (!runtime) {
        var detectedRoot = resolveBridgeRoot(fso, runtimeDir);
        var hintCmd = detectedRoot
            ? (detectedRoot + "\\bin\\dsh-xshell.cmd start-bridge")
            : "dsh-xshell start-bridge";
        xsh.Dialog.MsgBox(
            "DSH Bridge: \u65e0\u6cd5\u8fde\u63a5\u672c\u673a Bridge \u670d\u52a1\u3002\n" +
            "\u8bf7\u786e\u8ba4\u5df2\u542f\u52a8 DSH \u63d2\u4ef6\uff0c\u6216\u624b\u52a8\u8fd0\u884c\uff1a\n" +
            hintCmd
        );
        return;
    }

    var sessionId = randomId("xsh");
    var generation = randomId("gen");
    var initialIdentity = readIdentitySnapshot();

    // Start or reuse Xshell official Session Log for complete ANSI output capture.
    var startedLogByUs = false;
    var logFilePath = "";
    var loggingActive = false;
    try {
        if (isSessionLogging()) {
            logFilePath = safeProp(xsh.Session, "LogFilePath");
            loggingActive = true;
        } else {
            logFilePath = fso.BuildPath(logsDir, sessionId + ".log");
            xsh.Session.LogFilePath = logFilePath;
            xsh.Session.StartLog();
            loggingActive = isSessionLogging();
            var actualLogPath = safeProp(xsh.Session, "LogFilePath");
            if (actualLogPath) {
                logFilePath = actualLogPath;
            }
            startedLogByUs = loggingActive;
        }
    } catch (e) {
        loggingActive = false;
    }

    var curLineInit = readCurrentLineState();
    var regPayload = {
        sessionId: sessionId,
        generation: generation,
        identity: initialIdentity,
        logFilePath: logFilePath,
        loggingActive: loggingActive,
        screenText: readVisibleScreen(),
        currentRow: curLineInit.row,
        currentCol: curLineInit.col,
        currentLine: curLineInit.text
    };

    try {
        var regRes = httpRequest(runtime, "POST", "/agent/register", regPayload, false);
        if (regRes.status !== 200) {
            throw new Error("Register HTTP " + regRes.status);
        }
    } catch (e) {
        if (startedLogByUs) {
            try { xsh.Session.StopLog(); } catch (ignore) {}
        }
        xsh.Dialog.MsgBox("DSH Bridge: \u6ce8\u518c\u5f53\u524d\u6807\u7b7e\u9875\u5931\u8d25 (" + e.message + ")\u3002");
        return;
    }

    var stopReason = "NORMAL_EXIT";
    var tick = 0;
    var fastSyncTicksLeft = 0;
    var consecutiveErrors = 0;

    try {
        while (true) {
            // Fail closed on disconnect or tab identity change before polling.
            if (!isSessionConnected()) {
                stopReason = "DISCONNECTED";
                break;
            }
            var curIdentity = readIdentitySnapshot();
            if (!identitiesEqual(initialIdentity, curIdentity)) {
                stopReason = "IDENTITY_CHANGED";
                break;
            }

            var wantScreen = (fastSyncTicksLeft > 0) ? (tick % 4 === 0) : (tick % SCREEN_SYNC_TICKS === 0);
            if (fastSyncTicksLeft > 0) fastSyncTicksLeft--;
            var curLineState = readCurrentLineState();

            var pollBody = {
                sessionId: sessionId,
                generation: generation,
                connected: true,
                identity: curIdentity,
                loggingActive: isSessionLogging(),
                logFilePath: logFilePath,
                screenText: wantScreen ? readVisibleScreen() : "",
                currentRow: curLineState.row,
                currentCol: curLineState.col,
                currentLine: curLineState.text
            };

            var resp = null;
            try {
                resp = httpRequest(runtime, "POST", "/agent/poll", pollBody, true);
                consecutiveErrors = 0;
            } catch (err) {
                consecutiveErrors++;
                if (consecutiveErrors >= 25) {
                    stopReason = "BRIDGE_LOST";
                    break;
                }
                xsh.Session.Sleep(250);
                continue;
            }

            if (resp.status === 401 || resp.status >= 500) {
                consecutiveErrors++;
                if (consecutiveErrors >= 10) {
                    stopReason = "BRIDGE_HTTP_" + resp.status;
                    break;
                }
                xsh.Session.Sleep(250);
                continue;
            }

            var line = resp.text.replace(/^\s+|\s+$/g, "");
            if (line.indexOf("STOP|") === 0) {
                stopReason = line.slice(5) || "STOPPED_BY_BRIDGE";
                break;
            }

            if (line.indexOf("SEND|") === 0) {
                var rest = line.slice(5);
                var bar = rest.indexOf("|");
                if (bar !== -1) {
                    var itemId = rest.slice(0, bar);
                    var encoded = rest.slice(bar + 1);
                    var textToSend = "";
                    try {
                        textToSend = decodeURIComponent(encoded);
                    } catch (decErr) {
                        httpRequest(runtime, "POST", "/agent/ack", {
                            sessionId: sessionId,
                            generation: generation,
                            itemId: itemId,
                            ok: false,
                            error: "DECODE_ERROR"
                        }, false);
                        xsh.Session.Sleep(POLL_INTERVAL_MS);
                        continue;
                    }

                    // Final fail-closed verification immediately prior to Screen.Send
                    if (!isSessionConnected()) {
                        try {
                            httpRequest(runtime, "POST", "/agent/ack", {
                                sessionId: sessionId,
                                generation: generation,
                                itemId: itemId,
                                ok: false,
                                error: "DISCONNECTED"
                            }, false);
                        } catch (ignore) {}
                        stopReason = "DISCONNECTED";
                        break;
                    }
                    var sendIdentity = readIdentitySnapshot();
                    if (!identitiesEqual(initialIdentity, sendIdentity)) {
                        try {
                            httpRequest(runtime, "POST", "/agent/ack", {
                                sessionId: sessionId,
                                generation: generation,
                                itemId: itemId,
                                ok: false,
                                error: "IDENTITY_CHANGED"
                            }, false);
                        } catch (ignore) {}
                        stopReason = "IDENTITY_CHANGED";
                        break;
                    }

                    var sendOk = true;
                    var sendErr = "";
                    try {
                        xsh.Screen.Send(textToSend);
                    } catch (se) {
                        sendOk = false;
                        sendErr = String(se.message || "SEND_FAILED");
                    }

                    try {
                        httpRequest(runtime, "POST", "/agent/ack", {
                            sessionId: sessionId,
                            generation: generation,
                            itemId: itemId,
                            ok: sendOk,
                            error: sendErr
                        }, false);
                    } catch (ignore) {}

                    // Capture fresh screen & live line frequently for the next second
                    fastSyncTicksLeft = 30;
                    tick = 1;
                }
            }

            tick++;
            xsh.Session.Sleep(fastSyncTicksLeft > 0 ? FAST_POLL_INTERVAL_MS : POLL_INTERVAL_MS);
        }
    } finally {
        try {
            httpRequest(runtime, "POST", "/agent/unregister", {
                sessionId: sessionId,
                generation: generation,
                reason: stopReason
            }, false);
        } catch (ignore) {}

        if (startedLogByUs) {
            try {
                if (isSessionLogging()) {
                    xsh.Session.StopLog();
                }
            } catch (ignore) {}
        }
    }
}
