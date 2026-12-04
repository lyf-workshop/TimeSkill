---
name: calendar
description: "Use LifePilot for 统一日历. 管理个人工作台的网页日历，回答“明天有什么安排”“下周哪天有空”，可选同步已连接的手机日历。"
---

# LifePilot 统一日历

个人工作台日历支持直接记事、查课表与排程，Agent 与网页共用数据。查这本日历的安排、课程和可排时段时，在相应 timeagent 工具中传 `calendarScope:"workspace"`，说明依据工作台记录。用户说“打开工作台”或“打开网页日历”时，在用户与 Agent 的私聊中通过当前 MCP 调用 `open_workbench` 并原样返回其私密登录链接，日历传 `page:"calendar"`。浏览器与服务明确同机时可传 `browserLocation:"same-device"`，其他情况用默认位置。详见 timeskill 的打开工作台流程。需要查本人实际行程时，用 `calendarScope:"personal"`，并可静默运行 `node scripts/lifepilot-connect.mjs --calendar auto --status --json` 核验已有来源；命令加 `--client <当前客户端标识>`，对应 codex、openclaw、claude、gemini 或 qoder。可从本技能 `references/local-install.json` 的 `projectRoot` 定位项目。缺少外部连接时，工作台继续可用。根据 coverage 说明数据范围，明确要求核对或写入手机日历时再引导授权。 已选“全部 iCloud 日历”时，使用 timeagent_list_events 的 personal 范围汇总查询；用户要求对外发布时核对具体可写的目标日历。按用户时区确定日期，核对所有占用时间的安排。查询连续空档时优先使用已授权的 timeagent_find_free_time。查询只返回结果。对外写入须有执行请求，并按工具要求确认。普通工作台活动用 timeagent_create_event。用户需要写入 iCloud 时，通过 icloud_calendar_discover 确认可写日历，新建按本次指定或明确保存的偏好提议；改期用原日历中读到的 resourceId、uid 和 etag。删除普通日程时，按最新回执或原日历的资源标识、UID 和版本提交 icloud_calendar_delete_event。在对话中展示日历、标题、时间和具体操作。用户明确同意后，用 confirm_icloud_event_proposal 确认自己的这项提案，再以 get_proposal_status 的 readback 核实结果。用户可在工作台处理待确认事项，也可从执行记录撤回已完成的操作。详见 timeskill 的多日历流程。 主动整理一批任务时，先在聊天里问用户是否要分类，并确认这批任务的范围和分类方式。可以举类别名称作选项，等用户明确同意后再把具体任务分组。用户已在本次对话确认过的范围和方式可直接沿用。

## 调用

通过首次引导接入后，优先调用 LifePilot MCP 中的同名工具。OpenClaw 使用 `lifepilot__<工具名>`。

独立运行下方脚本时，在能访问 LifePilot 实例的进程中注入 `LIFEPILOT_SKILL_TOKEN`。默认访问 `http://127.0.0.1:4310`，可通过 `LIFEPILOT_URL` 选择端口。

从本技能目录运行 `node scripts/lifepilot.mjs list_tools`，读取当前授权的参数和可写状态。此技能涉及 `get_agenda`、`sync_calendar`、`sync_google_calendar`、`icloud_calendar_list`、`icloud_calendar_discover`、`icloud_calendar_create`、`icloud_calendar_update`、`icloud_calendar_shift`、`icloud_calendar_delete_event`、`confirm_icloud_event_proposal`、`icloud_calendar_list_preferences`、`icloud_calendar_save_preference`、`icloud_calendar_remove_preference`、`google_calendar_list`、`create_event`、`create_recurring_event`、`google_calendar_create`、`publish_calendar_plan`、`publish_course_calendar`。结构化参数通过 `--stdin` 提交。解析文件时通过 `--file` 传入用户提供的路径，可用 `--kind schedule` 或 `--kind notice` 指定用途。

写入使用 `--request-id` 携带唯一请求号。传输未返回时使用同一请求号和参数查回原提案。`pending` 表示待用户确认，使用 `get_proposal_status` 查询状态。外部写入的撤销由工作台执行。请依据实际工具返回说明结果。

常驻提醒和外部同步由 LifePilot 服务运行。服务不可用或凭据权限不足时，说明具体阻塞。
