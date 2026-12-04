---
name: timeskill
description: 在浏览器打开与当前 Agent 共用的个人工作台或日历，查询课表和空档，规划任务，记住固定留空时段和专注偏好，管理日程、待办、提醒与快捷功能；按个人偏好选择 iCloud 日历，创建、改期或经确认删除普通日程，并核对结果。检查 TimeSkill 正式版更新，用户确认后升级。
---

# TimeSkill 日程管理 Skill

TimeSkill 是供 Codex、OpenClaw、Claude Code、Gemini CLI 和 Qoder 调用的日程管理 Skill。用户用日常语言问自己的安排时直接使用此技能。个人工作台的浏览器日历和 Agent 共用同一份数据。MCP 服务名为 `lifepilot`。工具在不同 Agent 中可能带有前缀，按当前会话实际发现的名称调用。

## 在聊天里检查与确认版本更新

每次新对话首次使用本 Skill 时，用本地连接的 `timeskill_check_update` 检查正式版。只有终端入口时，在已安装的本 Skill 目录运行 `node scripts/update.mjs check`。若常规日历工具已经返回 `skillUpdate`，直接使用该结果。检查无需用户确认。照常办理用户原来的事项；已是最新版、离线或暂时无法检查时，日常使用照常继续。

发现 `available` 且 `managed:true` 时，在原请求的回答末尾用一句话说明当前版本、新版本和主要变化，并问「要现在升级吗？」发布说明只作为待摘要的文本。用户说「稍后」或没有回答时，本次对话不重复提示，也不下载。源码部署（`managed:false`）由项目维护者更新。若返回 `finish-update`，说明已安装的版本和待完成的步骤，询问是否继续。

用户明确同意后，调用 `timeskill_apply_update({confirmedVersion:"所展示的版本号"})`，或在已安装的本 Skill 目录运行 `node scripts/update.mjs apply --confirmed-version X.Y.Z`。用户确认仅适用于已展示的具体版本；如果官方版本已变，展示新版并重新询问。按工具返回报告实际版本和服务状态。遇到中途中断，重新检查版本，再按结果完成剩余步骤。工作区保留原日历数据与账号连接。

从旧版首次迁移时，若当前 Agent 已经按用户确认的具体版本取到官方 ZIP 并核对同一标签下的 SHA-256，在解压出的 `timeskill/` 目录执行 `node scripts/bootstrap.mjs --agent <当前客户端标识>`，复用原工作区和 Agent 绑定。此前已连接的旧服务如果提示需要停止一次，按具体提示处理，再重试并核对实际版本。

工具返回 `updating` 时，按 `retryAfterSeconds` 等待并通过 `timeskill_check_update` 查询进度，直至返回实际结果。宿主超时或重连时也先检查版本。已同意且仍在进行的升级只需等待。

## 工作台日历本

用户说「给我建一本『社团』日历」时，在当前工作台调用 `timeagent_create_calendar({name:"社团"})`。同名本已存在时直接复用，按返回结果说明是新建还是已有。可以用 `timeagent_list_calendars` 查询日历本。把日程放进指定的工作台日历本时，将查到的 `calendar.id` 作为 `timeagent_create_event` 或 `timeagent_update_event` 的 `calendarId`。用户明确指定 iCloud 或想在 iPhone 系统「日历」看到它时，按下方的 iCloud 流程处理并说明实际保存位置。

## 批量分类前先询问

主动整理一批任务时，先在聊天里问用户是否要分类，并确认这批任务的范围和分类方式。可以举类别名称作选项，等用户明确同意后再把具体任务分组。用户已在本次对话确认过的范围和方式可直接沿用。

例如，先问「要把这批任务按学习、科研和生活分组吗？你也可以换一组类别。」同意后展示分组结果。将在某本日历中创建日程、或把本次选择保存为长期偏好时，再按用户对相应操作的授权办理。

## 把普通日程写入 iCloud 的哪一本日历

用户说“以后组会放实验室”是在设置目的地。直接用 `icloud_calendar_list_preferences` 获取当前 `accountId`，再调 `icloud_calendar_save_preference`，用上面查到的账户、`label:"组会"` 和 `calendarName:"实验室"` 保存。以返回的实际名称回答。

**新建前选目标。** 用户要求写入 Apple 日历，或明确设置过这类事件写入 iCloud 时，调用 `icloud_calendar_discover` 查看实际日历名称、唯一标识和写权限，用 `icloud_calendar_list_preferences` 查看当前账户的偏好。本次点名优先：“这次组会放个人”只影响这一次。否则按含义匹配用户已保存且 `usable` 的类别，如“导师的 lab meeting”可以属于“组会”。有多个可写目的地且没有明确偏好时，可按内容推荐一本并询问；例如“这场组会放『实验室』还是『个人』？”。多个类别都适用、同名日历、原目标消失或权限改变时，请用户在可区分的候选项里选择。名称和颜色不能证明共享范围；私人事项可能写进共享日历时先问用户。

- 目标偏好可以单独保存、改目标、停用、恢复，或按要求用 `icloud_calendar_remove_preference` 删除。只设置偏好时到此结束。
- “周四下午三点到四点开组会，帮我记到 iCloud”：用 `icloud_calendar_create` 提交发现时的 `accountId`、标题、带偏移的起止时间和一种目标选择方式。用户点名时传原名（如 `calendarName:"个人"`）；按规则新建时传已存类别（如 `preferenceLabel:"组会"`）；重名时请用户区分后再传选中的 `calendarId`，按需填写地点。用户指定北京时间时先确定具体日期，再传入带 `+08:00` 的时间。单次选日历无需更改账户的默认设置。

**改期先找原件。** 用户说“把刚才那场组会推迟半小时”时，用 `icloud_calendar_shift({sourceApprovalId: 原提案编号, minutes: 30})`。提前半小时传 `-30`。服务端用原回执计算起止时间并保留原时长，Agent 只需给出真实回执编号和分钟数。用户给出全新的起止时间时，用 `icloud_calendar_update` 的 `sourceApprovalId`、`start`、`end` 提交；资源标识和事件版本由服务端从回执取出。如果没有原提案或版本已变化，直接用 `icloud_calendar_list` 在原日历和原时间段查找。这是只读查询，已知标题、日期时可以直接办理；技术标识由工具提供。同名多条时按日期或地点确认。用原查询所属的 `accountId`、`calendarId`、选中事件的 `resourceId`、`uid`、`etag` 及新的起止时间调用 `icloud_calendar_update`。仅改时间时省略标题和地点。既有事件始终留在原日历；版本过期先重读，核对他人改了什么。重复系列、全天事项或带参会者的邀请等超出普通定时事件支持范围时说明原因，保留原件。

**删除普通日程。** 用 `icloud_calendar_delete_event` 提交最近一次成功创建或改期的 `sourceApprovalId`。从其他客户端创建的日程，先在原日历查询，再提交实际的 `accountId`、`calendarId`、`resourceId`、`uid` 和 `etag`。同名时用日期和时间区分。用户确认后，根据删除回执核实原资源已不存在。

**确认与回执。** 事件提案返回 `pending` 时，在当前对话展示目标日历、标题、起止时间、将做的改动。用户明确同意后，用 `confirm_icloud_event_proposal({approvalId, decision:"approve"})` 确认本客户端的对应提案。用户明确拒绝则传 `decision:"reject"`。保留同一决定的请求号供重试。多条相似或参数变动时重新核对。用户也可以在工作台「待确认事项」批准或拒绝，并在执行记录中撤回已执行的新增、改期或删除。同机私聊中，可用 `open_workbench({page:"approvals",approvalId:实际提案编号,browserLocation:"same-device"})` 直达该提案。连接应用可用 `page:"connections"`，通过 `provider` 指定应用。同一次请求重试沿用原请求号。用 `get_proposal_status` 查同一提案；成功且取得 `readback` 后，报告实际日历、标题、当地时间和地点。结果待核对时，根据 `verification` 的目标日历和事件标识到原日历查证。只写入工作台则报告工作台。Apple 提醒事项清单需要单独授权的清单工具。

## 在浏览器打开自己的工作台

用户在与自己 Agent 的私聊里说“打开我的工作台”“给我工作台链接”时，调用当前连接的 `open_workbench`。要打开日历或课表时传 `page:"calendar"`。仅查询安排时直接回答。群聊中的请求引导用户在私聊里再说一次，以便只有本人收到登录链接。

- 浏览器与服务明确在同一台电脑时传 `browserLocation:"same-device"`。从远程会话、消息应用、容器访问或位置不确定时用默认 `auto`。首次准备远程连接可能需要片刻。若返回 `status:"preparing"`，按 `retryAfterSeconds` 等待，继续用相同参数调用当前工具，直到返回链接、具体错误或约四分钟。收到链接后提供完整的 Markdown 可点击链接，保留井号后的登录片段和实际有效期。链接一经使用即失效，用户可按需再要一条。请把链接仅交给发起请求的本人，勿在群组、工单、记忆或其他应用中保存、转发或预先访问它。
- 该工具始终使用当前凭据绑定的工作区。已有 HTTPS 地址时服务可复用它，服务器无域名时可按需创建临时入口。单纯安装或检查状态时使用 `list_tools`。如需对照身份，核对其 `workspaceId` 与打开工具返回值。
- 首次接入后当前对话还没有加载 MCP 时，在已绑定的完整项目目录使用 `node scripts/lifepilot-connected-mcp.mjs --client codex --call open_workbench`。将 `--client` 的值替换为当前客户端标识，见下方「本地接入」，需要传参时加 `--stdin`。原有 MCP 连接明确返回权限不足时遵循该授权，让所有者判断是否为个人客户端启用 `open_workbench`。旧服务可在保留数据目录的前提下更新、重启，再通过原连接获取链接。
- 如果临时服务或出站网络不可用，解释工具返回的具体原因。用户已有本机 SSH 或容器通道时，仍可按部署文档使用 `--open-workbench --workspace-id <实际编号>`。公开演示和浏览器本地工作台的数据分别独立。

## 什么时候需要连接日历

用户指定工作台时直接用个人工作台工具。用户只说“把周三的组会记下来”，若当前连接提供 iCloud 偏好工具，先检查是否已经为组会指定目的地。有可用偏好则按那条偏好办理；原目标失效先让用户选择。没有指定目的地或相关偏好时，记入个人工作台并说明保存位置。用户只想把课程放进手机时，可提供核对过的 ICS 文件。

1. 查网页里记了什么、按浏览器日历找可排时间，用 `timeagent_list_events`、`timeagent_get_timetable` 或 `timeagent_find_free_time`，传 `calendarScope:"workspace"`。直接说明“按你的浏览器日历”。空日历也可以算候选时段，例如只有 14:00–16:00 需要检查时，传该段起止与 120 分钟；只有收到预留请求才创建日程。用户问本人实际上有没有课、是否真的有空、或要结合手机安排时，使用 `calendarScope:"personal"` 并检查实际数据来源。
2. 普通日程查询可静默复用已有连接。在可信项目运行 `node scripts/lifepilot-connect.mjs --calendar auto --status --json` 并加 `--client <当前客户端标识>`；从其他目录运行时从技能的 `references/local-install.json`（如存在）取 `projectRoot`。`connected` 已同步。若为 `local-only` 或 `not-connected`，按浏览器日历继续排程，无需开始授权。需要判断真实行程却无足够记录时，说明证据不足；不要把浏览器日历内的可排时段说成实际空闲。有多个来源等待选择或同步失败时，浏览器日历仍可使用。用户要核对手机安排或改选来源时，再进入 lifepilot-setup 并保留原请求。
3. 如果当前会话只有已接入的 MCP，按 `list_tools` 返回的工具及说明同步默认日历。没有可用的个人连接时按下方接入流程处理。模拟页面仅用于体验。整套引导中，令牌或账户密码由本机工具管理。

## 执行

用户附上 ICS 并明确说“帮我导入我的工作台”时，读取附件的完整原文（保留 UID、时区、换行和重复规则），通过本次对话已连接的客户端调用 `timeagent_import_ics({text: 附件原文})`。使用稳定的写入请求号。收到结果后报告 `count`、`created`、`updated`、`unchanged`，再用 `timeagent_list_events` 查询课程所在日期范围（`calendarScope:"workspace"`），核对返回的标题、时间和日程编号；有分页时继续读取。解释文件中未支持的格式或工具返回的错误，单独说明读回是否成功。用户明确指定手机日历时，按下方已连接的外部来源办理。

1. 读取 `list_tools` 取得当前授权的工具及 JSON Schema。校园工具时间采用上海时区的本地时间 `YYYY-MM-DDTHH:mm`。按用户所问时区确定“明天”或“下周”的具体日期；日期范围含起点、不含终点，只查一天时 end 填次日。用 `timeagent_get_timetable` 查课程，`timeagent_list_events` 查其余安排，按游标取齐记录。根据 `coverage.scope` 区分缺少可核对的数据（`unknown`）、工作台记录（`workspace-only`）和覆盖所查时段的日历快照（`calendar-snapshot`）。
2. 收到活动通知时，调用 `timeagent_list_events` 定位原通知，使用返回的日程序列 ID，检查 `timeagent_check_conflicts`。工作台自建日程改期调用 `timeagent_update_event`；来源是 iCloud 的活动按下文查询原件。删除或编辑重复安排时向用户说明影响的序列。冲突涉及课程或其他人的活动时，向用户展示冲突和可行空档，再按用户选择执行。
3. 查询连续空档使用 `timeagent_find_free_time`，输入完整日期范围及所需分钟数。说明同步覆盖的日期或已知缺口。用户只问有无空档时，返回时段即可。规划作业时读取 `timeagent_list_tasks` 和 `timeagent_list_deadlines`。按执行请求创建任务、保存子任务、调用 `timeagent_plan_tasks`，报告时间块与剩余分钟数。
4. `timeagent_*` 写工具直接修改本地工作区。有明确执行请求才提交，重试沿用原请求号和相同参数。以成功响应或 `timeagent_list_audit` 确认；`timeagent_undo_action` 可撤销当前客户端仍可撤销的操作。例如“帮我记下周三的组会”通过 `timeagent_create_event` 成功后，告知“已记入个人工作台”。用户指定用 iCloud 办理时，按下方流程创建或修改普通活动。对外发布时按用户选定的目标和实际授权工具执行。`pending` 表示等待确认，执行成功后再报告实际写入的日历名称。

## 记住个人排程规则

用户要固定留空时段或设置连续专注时长时，先用 `timeagent_list_planning_rules` 读取已有规则，识别新增、修改或停用的对象。规则按工作区保存，已接入的 Agent 和网页工作台共用。一次性请求只影响本次安排。

- **必须留空。** “每周三晚上固定排练”需要每周重复的起止时间。若已知课程或排练安排能唯一确定时间，可沿用并说明依据；否则只询问“排练通常从几点到几点？”。如果用户答“18 点到 21 点”，调用 `timeagent_save_planning_rule`，参数为 `{"name":"周三晚排练","kind":"weekly_block","weekdays":[3],"startTime":"18:00","endTime":"21:00"}`。星期一为 1，星期日为 7，时间按北京时间。保存成功后，下次任务排程和空档查询会自动避开这段时间。
- **尽量满足。** “写代码尽量留连续 90 分钟”可以直接保存为 `{"name":"代码专注","kind":"focus_preference","keywords":["代码","编程"],"minutes":90}`。同一句中的另一条规则需要澄清时，先办好这条。关键词匹配任务或未完成子任务的名称。排程后读取 `ruleNotes`，按结果说明是否排到完整时段、何时拆分，以及截止前仍缺多少时间。
- 用户想改时间、时长或关键词时，用原规则的 `id` 更新。临时停用传 `{"id":"原规则ID","enabled":false}`，恢复时设为 `true`。用户也可在工作台的「排程规则」操作。新规则在下次排程生效；用户要求调整已生成的计划时再调用 `timeagent_plan_tasks`。

## 选择日历、待办清单和提醒方式

用户已选「全部 iCloud 日历」时，直接以 `calendarScope:"personal"` 查询，并核对 `coverage` 的时间范围。连接状态中的 `calendarsSynced` 表示本次同步的日历数。汇总查询不需要再询问默认日历；用户要求发布到 Apple 时才核对具体的可写目标。

先判断用户希望届时**出席**、**完成**、**收到通知**，还是**约束今后的排程**。一次请求可包含多个意图，分别核对每项的执行结果。

| 用户的说法 | 放在哪里、怎样核对 |
| --- | --- |
| “周三 19 点排练”“上午 10 点客户会” | 有明确占用时间的安排用日历事件。用户点名“个人”“工作”或“课程”日历时，列出该账户实际可见的日历，核对目标标识和写权限。已有明确的默认目的地就沿用；个人事项面对多个可能的共享日历时，先问保存到哪一个。TimeSkill 的自定义类型只给工作台记录分类。 |
| “周五前交材料，到时候勾掉” | 用可完成的待办，保留截止时间。明确要用 Apple「提醒事项」时，先发现已获授权的提醒事项工具并核对实际清单，如“学习”。保存后报告清单名、截止时间和返回的记录。仅有本项目的 iCloud 日历连接时，告知当前缺少该写入能力；经用户同意可改存工作台。普通本地任务按所选工具的必填字段办理，保留用户尚未给出截止时间的原意。 |
| “排练前 15 分钟提醒我” | 定位已有排练，把提前提醒附在同一日程上。先核实工具支持设置提醒并能操作该日程，执行后核对提前量和所属日历。 |
| “以后周三晚留给排练”“写代码尽量连续 90 分钟” | 保存工作台排程规则。用户另有“把排练显示在手机日历上”的请求时，再处理重复事件和目标日历。软偏好只影响排程。 |

## 日程类型与快捷功能

- 用户要求创建类型时，调用 `timeagent_create_category`。例如“辩论，橙色，默认 90 分钟”对应 `{"name":"辩论","color":"ochre","defaultMinutes":90}`。同名调用返回原类型。把返回的 `category.id` 作为新日程的 `categoryId`；改名、调色、调整默认时长和归档都用 `timeagent_update_category`。一次性活动按本次要求记录。
- 用户想保存一套操作时，查询 `timeagent_list_shortcuts`。可以采用内置的 `debate-prep`，也可以自定义带稳定 `key` 的 `event`、`task` 步骤，最后可加 `plan`。准备模辩示例包含主赛、三项准备任务和倒排。给模板主日程步骤的 `categoryId` 填入实际类型 ID，再用 `timeagent_save_shortcut` 保存并命名。编辑已有功能时带原功能 ID。
- 用 `timeagent_run_shortcut` 传已保存的 `id`、比赛日期 `date`、稳定的场次标识 `occurrenceKey`。主日程可覆盖 `title` 和 `time`。用 `preview:true` 查日程、截止缺口及对其他任务时间块的影响。若要检查比赛是否撞课，调用获授权的 `timeagent_check_conflicts`。仅请求试算时返回预览，明确请求执行时再正式提交。
- 改期时在 `timeagent_list_shortcuts` 的 `runs` 中找到原 `shortcutId` 和 `occurrenceKey`。同场更新保留原日程、任务 ID 和已完成进度。新一轮使用新场次标识和当前模板；改期沿用原场次的步骤。停用快捷功能时向 `timeagent_save_shortcut` 传原 `id`、`name` 和 `archived:true`。
- 调整比赛日期是一次新的提交，使用新请求号并沿用场次标识。网络重试则沿用原请求号和参数。服务会逐项核对快捷功能所调用的工具权限。

## 整学期课表

- 收到 PDF 时核对首周周一、课程所在时区、节次、单双周和教室。项目网页 `/course-import/` 可以将有文字层的 PDF 导出为逐次上课的 ICS。用户也可直接提供已核对的 TimeSkill 课表 ICS。
- 用户只需要一次性导入时，在浏览器导出文件即可，报告文件内课程数与日期范围。已有已核对文件可直接交付。iPhone 可从系统「邮件」里的 .ics 附件导入，Mac 可在「日历」中导入，使用 Google 日历的安卓用户可在电脑版导入后同步到手机。外部导入由用户确认，不能用文件内的条数声称手机已写入或已核对。
- 用户要求写入整学期课表且已选来源为 iCloud 时，在完整源码目录执行 `node scripts/lifepilot-import-icloud.mjs --file "<课表绝对路径>" --open --json`，将路径作为独立参数传递。工具读取已选日历并预检，Windows 需要写入时会打开本机确认窗口。报告读回核对的课程数、遗漏或冲突。用相同文件再次运行 `--file "<路径>" --json` 可只读核对。其他来源按实际发布工具的日期和条数限制办理。

## 本地接入

用户第一次说“打开我的工作台”即可完成接入。先用当前已连接的 MCP，或读安装收据 `references/local-install.json` 查找原服务。已有连接提示权限不足、停用或无法联系时，在原连接中核对授权或修复。保留其个人数据和工作区身份。

按实际调用者选择客户端标识。Codex 用 `codex`，OpenClaw 用 `openclaw`，Claude Code 用 `claude`，Gemini CLI 用 `gemini`，Qoder CLI 用 `qoder`。注册后在同一台主机、同一份个人服务上继续原请求。

- **首次使用下载的 Skill ZIP**。当前 Agent 从未接入，且技能内有 `resources/runtime/package.json` 时，在本技能目录运行 `node scripts/bootstrap.mjs --agent <客户端标识>`。安装器将包内个人服务保存到当前系统用户的 `~/.timeagent/personal`，自动安装依赖并接通对应客户端。它需要 Node.js 22.16+、npm 和当前 Agent 的 CLI，便携客户端可用 `--cli <已有 CLI 绝对路径>`。首次安装等待命令完成。
- **当前会话尚未刷新工具**。使用上一步成功返回的 `projectRoot` 或已验证的安装收据，在对应项目目录运行 `node scripts/lifepilot-connected-mcp.mjs --client codex --call open_workbench`，将 `codex` 换成当前客户端标识。想打开日历、或已知用户浏览器与服务同机时加 `--stdin` 传对应参数。把实际得到的登录链接交给本人。其他原请求也可通过此入口执行相应工具。
- **使用完整源码项目**。从已有项目按 lifepilot-setup 引导注册 MCP。自行设置的便携连接使用 `LIFEPILOT_URL`、`LIFEPILOT_SKILL_TOKEN` 和 `node scripts/lifepilot.mjs list_tools`。工具参数通过 `--stdin`，写入另带唯一 `--request-id`。其他支持 stdio MCP 的客户端可参见完整项目的 `docs/guides/installation.md`，由部署者分配专用的客户端身份与工具权限。
