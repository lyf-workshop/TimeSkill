---
name: lifepilot-setup
description: 首次使用时在浏览器打开个人工作台，初始化或修复个人日程助手，接通当前个人 Agent、选择常用日历或授权其他应用。
---

# 首次接入个人日程

保留用户原先要做的事。个人服务就绪后，即可在浏览器日历和 Agent 中共用日程、课表、待办与排程。使用内置日历无需登记外部账户或另设默认来源。单次课表文件可从课表导出页获得。用户要核对手机行程、持续同步或代写手机日历时，再检查对应连接。

在一对一私聊中，用户说“打开我的工作台”时通过当前 MCP 调用 `open_workbench`，说“打开我的网页日历”时传 `page:"calendar"`。若返回 `preparing`，按 `retryAfterSeconds` 等待后自动重调相同工具，直至拿到链接、遇到具体错误或约四分钟。在本人当前私聊给出工具返回的完整可点击链接及有效期。群聊用户请移到私聊再请求。该链接可直接登录个人工作区，仅向请求的本人提供。

## 准备当前客户端

明确浏览器和个人服务在同一台设备时传 `browserLocation:"same-device"`，其余情况沿用 `auto`。服务可使用已配置的 HTTPS 地址，或自动创建临时入口。首次安装完整项目时先接通当前客户端，再继续原来的打开请求。只想在浏览器独立记事时可进入站点的 `?workspace=browser#home`，该工作台的数据保存在当前浏览器。

- 使用已安装技能的 `references/local-install.json` 中的 `projectRoot` 或用户已有项目。核对目录内有 `package.json`、锁文件与 `scripts/lifepilot-connect.mjs`。发布的 timeskill.zip 自带个人服务。确认是全新安装时，按 timeskill 技能的首次使用说明从包内启动。保留原工作区及其数据目录。
- 已注册的 MCP 可以直接使用。首次安装时检查 Node.js 22.16 或更高版本，在缺少依赖时运行 `npm ci`，然后在完整项目目录运行 `node scripts/lifepilot-connect.mjs --agent codex --json`。将 `--agent` 设为当前客户端的标识：Codex 为 `codex`、OpenClaw 为 `openclaw`、Claude Code 为 `claude`、Gemini CLI 为 `gemini`、Qoder CLI 为 `qoder`。安装器启动私人服务、保存客户端自身的授权并安装技能；用户无需手动填写地址或令牌。便携客户端可加 `--cli <现有客户端入口>`。显式安装到某个已有工作区可加 `--workspace <目录>`。

## 选择一次，继续原来的请求

需要根据本人已有安排办事时运行 `node scripts/lifepilot-connect.mjs --calendar auto --status --json`。在本节的日历命令中附加 `--client <当前客户端标识>`，以当前客户端身份同步。只读检查不弹窗，依据结果处理。

- `connected`：本次已同步。使用返回的来源直接查课表、安排与空档；按需告知用户正在使用的日历。
- `local-only`：用户已选择本机工作台，直接按工作台数据办理。
- `not-connected`：内置浏览器日历可以直接使用。查日历或空档时传 `calendarScope:"workspace"`，说明依据浏览器中的记录。若用户问自己实际有没有空，使用 `calendarScope:"personal"` 并核对 `coverage`。用户明确要求接入手机时，再询问未说明的来源。只想要课表文件可以直接提供 ICS。用户明确要求以后只用本机时，运行 `--calendar local --set-default --json` 记住选择。
- `choose-default`：一次列出本机已连接的来源，让用户选常用的那一个，运行 `--calendar icloud|google --set-default --json` 验证并保存。后续使用默认项；有明确的单次目标时尊重该次指定。
- `needs-selection`：引导用户完成指定来源的日历选择。`sync-failed`：告知同步失败及实际可查询的数据范围，排查当前连接。需要重新授权或更换账户时再打开对应窗口。

上面的选择命令均接在 `node scripts/lifepilot-connect.mjs` 后。首次连接 iPhone 自带日历执行 `--calendar icloud --open --wait --json`，Google 日历执行 `--calendar google --open --json`。Apple 引导优先打开本机浏览器授权页，无须先解锁工作台；按返回结果使用本机链接或终端后备路径。`needs-terminal` 时让用户在自己的终端执行返回的命令。Apple 需要账户邮箱和 App 专用密码，有多个日历时用户选一次。Google 当前需要已获日历授权的 OAuth 凭据。让用户在本机窗口输入凭据。明确更换 Apple 账户或日历才用 `--reconnect`。使用 --wait 时让当前命令在后台等待页面完成，返回 connected 后继续原请求。浏览器选「这次先跳过」返回 skipped，保留默认设置，按本机记录继续并说明数据范围。超时或终端后备时用 --status 核对结果。明确从本地或其他默认项改选时，授权完成后对所选来源执行 `--set-default`。

授权或选本地完成后，在本次会话继续原请求，按原问题给出实际结果。当前会话还看不到刚注册的 MCP 时，在相同项目目录运行 `node scripts/lifepilot-connected-mcp.mjs --client codex --call list_tools`，再用同一入口调用具体工具。将 `--client` 设为当前客户端标识。参数以 `--stdin` 传入 JSON，写入按工具要求带唯一 `--request-id`。执行和核验遵循 timeskill 技能。

用户明确要求汇总同一 Apple 账户中全部 iCloud 日历时，在已有授权的项目目录运行 `node scripts/lifepilot-connect.mjs --calendar icloud --all --set-default --client openclaw --json`（将 `openclaw` 换成当前客户端标识）。首次授权也可在选择列表中点「全部日历」。`connected` 的 `calendarsSynced` 是本次成功读取的日历数，`eventsSynced` 是同步窗口内的日程数。汇总范围用于读取，向 Apple 发布时需明确具体可写日历。

## 其他应用与工作台

按用户指定运行 `node scripts/lifepilot-connect.mjs --app <id> --json`。飞书任务用 `feishu`，其他支持 `gmail`、`google-tasks`、`notion`、`github`。把本机授权页链接交给用户；`awaiting-authorization` 表示仍待授权，之后用对应读取工具核验。工作台打开命令返回 `needs-browser` 时，将普通书签地址交给用户；需要手动解锁时，用户可在自己的本机终端运行 `npm run connect -- --copy-workbench-key` 后粘贴密钥。
