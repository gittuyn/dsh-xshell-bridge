# 钉钉互动卡片远程审批配置指南

本功能基于 **钉钉 Stream 模式 + 互动卡片回调（`/v1.0/card/instances/callback`）** 实现：
- **无需公网 IP / 内网穿透**；
- **与 DSH 现有 `dsh-dingtalk` 零冲突**：仅订阅卡片按钮回调主题，不订阅普通聊天消息主题；
- **本机弹窗 + 钉钉卡片双通道并行**：谁先点击立即生效，另一端自动关闭弹窗或自动刷新卡片状态并隐藏按钮；
- **严格审批人白名单**：仅 `allowedUserIds` 中的钉钉账号点击有效，其他人点击会被自动忽略。

---

## 第 1 步：在钉钉开放平台开通权限

登录 [钉钉开放平台](https://open-dev.dingtalk.com) → 进入你已绑定 DSH 的那个企业内部应用（或新建一个专门的审批应用）：
1. 在 **权限管理** 中搜索并开通：**`Card.Instance.Write`**（互动卡片实例写权限 / 创建并更新互动卡片）；
2. 在 **应用凭证** 页面复制 **`ClientSecret`（AppSecret）**；
3. 确认机器人接收模式为 **Stream 模式**（已绑定 DSH 的机器人默认已是）。

---

## 第 2 步：在钉钉卡片平台建一张或更新审批卡片模板（约 2 分钟）

> 仓库已在 [`templates/dingtalk-card-template-scroll3.json`](./templates/dingtalk-card-template-scroll3.json) 提供现成的精简滑动卡片模板（关键标签加粗 + 命令区 3 行动态滑动，无顶部空白，支持 4 行 AI 简要判断说明）。可在钉钉卡片平台导入该 JSON 并发布，将生成的 `cardTemplateId`（形如 `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.schema`）填入插件面板或 `%LOCALAPPDATA%\dsh-xshell-bridge\dingtalk-approval.json`。
>
> - **模板列表入口**：`https://open-dev.dingtalk.com/fe/card`（或 `https://card.dingtalk.com/card-builder`）
> - **直达已有模板编辑器**：`https://card.dingtalk.com/editor?scene=open_platform&templateId=<你的cardTemplateId>`
> - 注意：`https://card.dingtalk.com` 根域名无法直接进入编辑页；更新已有模板布局时，打开直达编辑器按下方参数保存并发布即可（模板 ID 不变）。

### 0. 更新已有模板（修复滚动框顶部空白 + AI 简要说明 4 行展示）

1. 在已登录钉钉的浏览器打开上方直达编辑器链接（或在插件「钉钉审批」页点击「打开当前模板编辑器」）；
2. 选中左侧大纲树的 **滚动容器（`node_appr_command_scroller`）**：
   - **滚动区域高度**：改为「绑定变量」→ `commandHeight`
   - **容器高度**：保持「自适应」，并将默认数值清为 `0`（避免 100px 顶部空白）
   - **最大高度**：`72`；上下左右外边距全部设为 `0`
3. 选中滚动容器内部的 **基础文本（`node_appr_command`）**：确认最大行数 `200`，上下左右外边距为 `0`；
4. 选中触发原因 **基础文本（`node_appr_reason_val`）**：最大行数调为 `4`（完整显示 AI 简要中文判断说明）；
5. 点击右上角 **保存 → 发布**，然后在插件中点击「发送测试钉钉审批」验收。

打开 [钉钉卡片模板列表](https://open-dev.dingtalk.com/fe/card) → **新建模板**（场景选「消息卡片 / 互动卡片」）：

### 1. 添加以下变量（`showButtons` 必须为布尔类型，其余为字符串；`flowStatus` 为 AICardContainer 流式状态变量）

| 变量名 | 说明 | 示例值 |
| :--- | :--- | :--- |
| `title` | 标题 | `DSH 安全审批 - 堡垒机高危操作确认` |
| `sessionLabel` | 目标 Xshell 会话名 | `prod-web-01 \| 198.51.100.10:22` |
| `reason` | 触发高危审批的原因 | `SYSTEMCTL_WRITE_OR_UNKNOWN:restart` |
| `command` | 待执行的完整命令（已自动清除首尾空行与多余空白） | `systemctl restart nginx` |
| `commandHeight` | 命令滚动区高度（**数字类型**，Bridge 自动计算：1 行=`28`、2 行=`50`、≥3 行=`72`） | `72` |
| `status` | 审批状态（审批后自动刷新） | `待审批（90秒内有效）` |
| `approvalId` | 本次审批唯一 ID | `dsh-appr-123456` |
| `showButtons` | 是否显示操作按钮（**布尔类型** `true` / `false`） | `true` |
| `flowStatus` | AI 卡片流式状态（固定 `"3"`） | `3` |

### 2. 搭建卡片界面（推荐：命令区 3 行上下滑动 + 短命令零空白）

> 仓库已附带完整编辑器 Schema：`templates/dingtalk-card-template-scroll3.json`（含 `ScrollerLayout` 滚动容器与修复后的按钮图标）。

1. **标题组件**：基础文本，绑定 `${title}`（加粗，最大行数 `2`）
2. **会话与原因**：基础文本，分别绑定 `目标会话：${sessionLabel}`、`触发原因：${reason}`（最大行数 `2`）
3. **命令标题**：基础文本，填 `待执行命令：`（加粗，最大行数 `1`）
4. **命令滑动区（关键）**：
   - 从左侧 **布局** 拖入 **滚动容器（`ScrollerLayout`）**：
     - 滚动方向：**上下滚动**（`vertical`）
     - 容器宽度：**铺满容器**（`full`）
     - 滚动区域高度：**绑定变量** → 选择数字变量 **`commandHeight`**（Bridge 会按命令实际行数动态传入 `28` / `50` / `72`，短命令不留空白，超过 3 行固定 3 行高度并可上下滑动查看完整命令；如果不绑变量也可填固定值 `72`）
   - 在滚动容器内部拖入一个 **基础文本（`BaseText`）**：
     - 内容绑定 `${command}`
     - 最大行数设为 `200`（不要截断为 2 或 3 行，否则无法滑出后续内容）
     - 外边距全部设为 `0`
5. **当前状态**：基础文本，绑定 `当前状态：${status}`（最大行数 `2`）
6. **按钮组组件**（放到一个容器或横排按钮组里，「显示条件」绑定为 `showButtons == "true"`，审批完成后会自动隐藏）：
   - **按钮 1**：文案 `允许执行本次`（主按钮/蓝色，图标选勾选 `icon_accept`）
     - 点击事件选 **回传请求（Request）**
     - 回传参数：
       ```json
       {
         "action": "approve",
         "approvalId": "${approvalId}"
       }
       ```
   - **按钮 2**：文案 `拒绝`（次按钮/灰色，图标选叉号 `icon_refused`）
     - 点击事件选 **回传请求（Request）**
     - 回传参数：
       ```json
       {
         "action": "deny",
         "approvalId": "${approvalId}"
       }
       ```

7. 点击 **保存并发布**，复制生成的 **`cardTemplateId`**（模板 ID）。

---

## 第 3 步：填写本机配置文件并测试

配置文件保存在本机用户目录（**不放进网盘同步，保护 AppSecret**）：
```text
%LOCALAPPDATA%\dsh-xshell-bridge\dingtalk-approval.json
```

1. 如尚未生成，先运行一次初始化（会自动预填 DSH 绑定机器人的 `clientId` 和你的 `userId`）：
   ```bat
   "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" dingtalk-init
   ```
2. 用记事本/编辑器打开 `%LOCALAPPDATA%\dsh-xshell-bridge\dingtalk-approval.json`，补填 `clientSecret` 和 `cardTemplateId`，并把 `"enabled"` 改为 `true`：
   ```json
   {
     "enabled": true,
     "clientId": "你的AppKey",
     "clientSecret": "你的AppSecret",
     "cardTemplateId": "你的卡片模板ID",
     "targetType": "user",
     "userId": "你的钉钉staffId",
     "openConversationId": "",
     "allowedUserIds": ["你的钉钉staffId"],
     "localPopup": true,
     "timeoutSeconds": 90
   }
   ```
   - `localPopup: true`（推荐）：电脑端弹窗 + 钉钉卡片**同时弹出，哪边先点算哪边**，另一端自动关闭/更新；
   - `localPopup: false`：纯钉钉审批，电脑端不弹窗；
   - 如果想发到钉钉群：将 `targetType` 改为 `"group"` 并填 `openConversationId`（`allowedUserIds` 仍只放允许审批的员工 `userId`，群里其他人点按钮无效）。

3. **热加载配置并测试**（无需重启 Xshell 挂载）：
   ```bat
   "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" dingtalk-reload
   "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" status
   "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" test-dingtalk
   "<BRIDGE_ROOT>\bin\dsh-xshell.cmd" test-dingtalk --long
   ```
   - `status` 中显示 `DingTalk: STREAM_CONNECTED` 即说明长连接已就绪；
   - `test-dingtalk` 会发出一条短命令测试卡片，`test-dingtalk --long` 会发出一条 8 行多行脚本测试卡片（均不会执行任何 SSH 命令），便于直接验收「短命令无空白 + 长命令 3 行上下滑动」效果！
