# AI Agent Runbook: Configure DingTalk Interactive Card Remote Approval for `dsh-xshell-bridge`

> **Target audience**: An AI Agent (with browser automation and local shell/file tools) executing this configuration on behalf of the user on a Windows PC where `dsh-xshell-bridge` is installed.
> **Human-in-the-loop rule**: Whenever DingTalk web login / QR code scan / MFA is required, pause and ask the user to log in manually. Never bypass login/CAPTCHA and never print `clientSecret` in plain text in chat output.

---

## 0. Objective & Acceptance Criteria

Configure `dsh-xshell-bridge` so that when an AI agent triggers a high-risk SSH command via `xshell-bastion`, the bridge:
1. Opens a DingTalk Stream WebSocket connection subscribed **only** to `/v1.0/card/instances/callback` (zero conflict with DSH's `dsh-dingtalk` chat message subscription `/v1.0/im/bot/messages/get`).
2. Sends a DingTalk Interactive Card with clickable **「允许执行本次」** and **「拒绝」** buttons in parallel with the local Windows approval popup.
3. Accepts the first decision from either DingTalk (restricted to `allowedUserIds`) or the local Windows popup, closes the local popup if decided in DingTalk, and updates the DingTalk card to show the final status and hide the buttons.

### Done Condition (all must pass)
- `dsh-xshell.cmd status` prints `DingTalk: STREAM_CONNECTED`.
- `dsh-xshell.cmd test-dingtalk` delivers an interactive card to the user's DingTalk chat; after the user clicks a button in DingTalk, the command exits with JSON containing `"channel": "dingtalk"` and `"status": "APPROVED"` or `"DENIED"`, the local Windows popup auto-closes, and the DingTalk card buttons disappear.

---

## 1. Local Environment & File Locations

Resolve `<BRIDGE_ROOT>` as the folder containing this file (e.g., `C:\soft\dsh-xshell-bridge` or your DSH profile's `node_modules\dsh-xshell-bridge`).

| Purpose | Path |
| :--- | :--- |
| Bridge CLI | `<BRIDGE_ROOT>\bin\dsh-xshell.cmd` |
| Local DingTalk Approval Config (**MUST stay local, NEVER sync to cloud drive**) | `%LOCALAPPDATA%\dsh-xshell-bridge\dingtalk-approval.json` |
| Bridge Diagnostic Log | `%LOCALAPPDATA%\dsh-xshell-bridge\daemon.log` |
| Existing DSH DingTalk Integration (read-only hints for `clientId` / `userId`) | `%USERPROFILE%\.dsh\integrations\dsh-dingtalk\config.json` and `bots\*\state.json` |

### Step 1.1 — Initialize local config template (idempotent)
Run:
```powershell
& "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" dingtalk-init
```
This creates `%LOCALAPPDATA%\dsh-xshell-bridge\dingtalk-approval.json` (if absent) and automatically pre-fills non-secret `clientId` and `userId` / `allowedUserIds` from `dsh-dingtalk` when present.

Inspect ONLY non-secret fields (`enabled`, `clientId`, `cardTemplateId`, `targetType`, `userId`, `allowedUserIds`) to determine which values are still missing.

---

## 2. DingTalk Open Platform Configuration (`https://open-dev.dingtalk.com`)

1. Open `https://open-dev.dingtalk.com` in the browser. If not logged in, ask the user to scan QR / sign in and wait.
2. Go to **应用开发 → 企业内部开发 → 钉钉应用**, and open the Enterprise Internal App whose `Client ID` (`AppKey`) matches the `clientId` in `dingtalk-approval.json` (or create a new internal app if the user wants a dedicated approval bot).
3. **Collect Credentials** (**基础信息 → 凭证与基础信息**):
   - Read `Client ID` (`AppKey`) → maps to JSON key `clientId`.
   - Read `Client Secret` (`AppSecret`) → maps to JSON key `clientSecret` (**write directly to the local config file; do NOT echo the secret value in chat**).
4. **Verify Robot & Stream Mode** (**应用能力 → 添加应用能力 / 机器人**):
   - Confirm **机器人 (Robot)** capability is enabled and published.
   - Confirm **消息接收模式** is **Stream 模式**.
   - Do **not** alter existing robot chat settings used by DSH.
5. **Grant Interactive Card Permission** (**开发配置 → 权限管理**):
   - Search for **`Card.Instance.Write`** (Chinese UI: **互动卡片实例写权限** / 卡片实例创建与更新权限).
   - If not already enabled, click **申请权限 / 开通权限**.
   - Check **版本管理与发布**: if the app has unpublished changes (or newly added robot/permissions requiring release), publish a new version so the permission takes effect immediately.

---

## 3. DingTalk Card Platform Template Setup (`https://card.dingtalk.com`)

Open `https://card.dingtalk.com` (using the same DingTalk enterprise account/organization).

### Step 3.1 — Create Template
- Click **新建模板** (Create Template).
- Choose **消息卡片** (Message Card / Interactive Card), scenario: **普通消息卡片 / 互动卡片**.
- Name: `DSH-SSH高危操作审批` (or similar).

### Step 3.2 — Create Exact 7 Variables (Case-Sensitive)

Create the following **7 variables** in the template's variable panel. Follow the exact names and types below:

| Variable Name (exact) | Variable Type in Designer | Preview / Default Value | Notes |
| :--- | :--- | :--- | :--- |
| `title` | **文本 (String)** | `DSH 安全审批 - 堡垒机高危操作确认` | Card header title |
| `sessionLabel` | **文本 (String)** *(or 富文本)* | `prod-web-01 \| 198.51.100.10:22` | Target Xshell tab label |
| `reason` | **文本 (String)** *(or 富文本)* | `SYSTEMCTL_WRITE_OR_UNKNOWN:restart` | Policy trigger reason |
| `command` | **文本 (String)** *(or 富文本)* | `systemctl restart nginx` | Full command text |
| `status` | **文本 (String)** *(or 富文本)* | `待审批（90秒内有效）` | Updated dynamically after decision |
| `approvalId` | **文本 (String)** — **MUST NOT be Rich Text** | `dsh-appr-preview01` | Bound into button callback payload |
| `showButtons` | **布尔 (Boolean)** — **MUST NOT be Rich Text** | `true` | Controls button container visibility |

> If the designer UI does not offer a Boolean type for `showButtons`, use **文本 (String)** with default `"true"` and bind the visibility condition as `showButtons == "true"`.

### Step 3.3 — Build Card Components

1. **Header / Title Component**:
   - Bind title text to variable `${title}`.
2. **Body Markdown / Text Component**:
   - Set content to:
     ```markdown
     **目标会话**：${sessionLabel}
     **触发原因**：${reason}
     **待执行命令**：
     ```
     (followed by a code block or inline text `${command}` and `**当前状态**：${status}`)
   - Ensure `${sessionLabel}`, `${reason}`, `${command}`, `${status}` are all visibly rendered so the approver sees the exact target host and full command before clicking.
3. **Action Button Container**:
   - Place a **竖排/横排按钮组 (Button Group)** inside a container/column.
   - Bind the container's **显示条件 (Visibility Condition)** to:
     - `showButtons` (when `showButtons` is Boolean), OR
     - `showButtons == "true"` (when `showButtons` is String).
   - Configure **2 buttons**:
     - **Button 1 (Approve)**:
       - Label: `允许执行本次`
       - Style: Primary / Danger (warning color)
       - Click Event (点击事件): **回传请求 (Request / Callback)** — **NOT** Open URL!
       - Callback Parameters (回传参数):
         - Key `action` → static string `approve`
         - Key `approvalId` → bound to variable `${approvalId}`
         *(Equivalent JSON: `{"action":"approve","approvalId":"${approvalId}"}`)*
     - **Button 2 (Deny)**:
       - Label: `拒绝`
       - Style: Default / Secondary
       - Click Event (点击事件): **回传请求 (Request / Callback)**
       - Callback Parameters (回传参数):
         - Key `action` → static string `deny`
         - Key `approvalId` → bound to variable `${approvalId}`
         *(Equivalent JSON: `{"action":"deny","approvalId":"${approvalId}"}`)*

### Step 3.4 — Save & Publish
1. Click **保存** (Save) and then **发布** (Publish).
2. Copy the **published Template ID** (`cardTemplateId`, e.g., `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.schema`). Verify it is the published template ID and not an unpublished draft.

---

## 4. Write Local Bridge Configuration

Write UTF-8 (no BOM) JSON to `%LOCALAPPDATA%\dsh-xshell-bridge\dingtalk-approval.json`:

```json
{
  "enabled": true,
  "clientId": "<AppKey>",
  "clientSecret": "<AppSecret>",
  "cardTemplateId": "<Published Card Template ID>",
  "targetType": "user",
  "userId": "<DingTalk staffId>",
  "openConversationId": "",
  "allowedUserIds": [
    "<DingTalk staffId>"
  ],
  "localPopup": true,
  "timeoutSeconds": 90
}
```

### Field Reference
- `enabled`: Must be boolean `true`.
- `targetType`: `"user"` for direct 1:1 robot chat (`IM_ROBOT`), or `"group"` for group chat (`IM_GROUP`, requires `openConversationId`).
- `userId`: DingTalk enterprise employee `userId` (`staffId`), e.g. from `dsh-dingtalk` `p2p:<userId>` or DingTalk Admin Console. **Not** `unionId` or phone number.
- `allowedUserIds`: Array of `userId`s permitted to approve/deny. Callbacks from any other user are silently ignored.
- `localPopup`: `true` enables parallel Windows popup + DingTalk card (first click wins); set `false` for DingTalk-only approval.
- `timeoutSeconds`: Approval timeout in seconds (`15`–`300`, recommended `90`).

---

## 5. Reload, Verify & Test

Run these commands in sequence:

```powershell
# 1. Hot-reload DingTalk config inside running Bridge (does NOT drop active Xshell tabs)
& "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" dingtalk-reload

# 2. Verify Stream connection state
& "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" status
```

### Expected Output for `status`
Must contain:
```text
DingTalk: STREAM_CONNECTED | config=...\dsh-xshell-bridge\dingtalk-approval.json
```

### Step 5.1 — Live Interactive End-to-End Test (No SSH command executed)
Run:
```powershell
& "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" test-dingtalk
```
1. Ask the user to check their DingTalk robot chat and click either **「允许执行本次」** or **「拒绝」**.
2. Confirm the command returns JSON with:
   - `"ok": true`
   - `"result.channel": "dingtalk"`
   - `"result.status": "APPROVED"` or `"DENIED"`
3. Confirm the local Windows popup closed automatically and the DingTalk card status updated with buttons hidden.

---

## 6. Troubleshooting Matrix (For Self-Recovery)

Check `%LOCALAPPDATA%\dsh-xshell-bridge\daemon.log` (lines tagged `[dingtalk]`) whenever an error occurs:

| Symptom / Error Code | Root Cause | Action |
| :--- | :--- | :--- |
| `DINGTALK_TOKEN_ERROR:400/401` | Invalid `clientId` or `clientSecret` | Re-verify AppKey & AppSecret in Open Platform |
| `STREAM_OPEN_ERROR` | Robot capability or Stream mode not enabled on this app | Open Platform → 机器人 → enable Stream Mode & publish |
| `CARD_DELIVER_ERROR:403` | Missing `Card.Instance.Write` permission or app version unpublished | Grant `Card.Instance.Write` in 权限管理 and publish app version |
| `CARD_DELIVER_ERROR:400` | Wrong/unpublished `cardTemplateId`, invalid `userId`, or missing `robotCode` | Ensure template is **Published** (`.schema` ID) and `userId` is enterprise `staffId` |
| Card received, clicking button does nothing | Button event is not **回传请求 (Request)**, or callback params missing `action`/`approvalId`, or `userId` not in `allowedUserIds` | Check `daemon.log` for `[dingtalk]` callback logs; verify button click event & params and `allowedUserIds` |
| `DingTalk: INCOMPLETE_CONFIG` | One of `clientId`, `clientSecret`, `cardTemplateId`, or `userId` is empty or still contains placeholder text `请填入` | Fill all required fields in `dingtalk-approval.json` and run `dingtalk-reload` |
| Local popup opens, card never arrives, `dingtalkError` present | Network/API issue on card delivery (bridge safely fell back to local popup) | Inspect `dingtalkError` and `daemon.log` |
