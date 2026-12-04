---
name: planner
description: "Use LifePilot for 目标与排程. 根据本人已有安排规划复习、分配作业时间，或在临时有事时重排未完成的任务。"
---

# LifePilot 目标与排程

个人工作台日历支持直接记事、查课表与排程，Agent 与网页共用数据。查这本日历的安排、课程和可排时段时，在相应 timeagent 工具中传 `calendarScope:"workspace"`，说明依据工作台记录。用户说“打开工作台”或“打开网页日历”时，在用户与 Agent 的私聊中通过当前 MCP 调用 `open_workbench` 并原样返回其私密登录链接，日历传 `page:"calendar"`。浏览器与服务明确同机时可传 `browserLocation:"same-device"`，其他情况用默认位置。详见 timeskill 的打开工作台流程。需要查本人实际行程时，用 `calendarScope:"personal"`，并可静默运行 `node scripts/lifepilot-connect.mjs --calendar auto --status --json` 核验已有来源；命令加 `--client <当前客户端标识>`，对应 codex、openclaw、claude、gemini 或 qoder。可从本技能 `references/local-install.json` 的 `projectRoot` 定位项目。缺少外部连接时，工作台继续可用。根据 coverage 说明数据范围，明确要求核对或写入手机日历时再引导授权。 把目标拆成可核对的里程碑，指定预计用时和截止日期。用目标提案的一基编号填写前置步骤。读取未排入原因和时间缺口，提出可行的取舍。用户只问建议时给出方案；要求预留时间时才提交发布。 主动整理一批任务时，先在聊天里问用户是否要分类，并确认这批任务的范围和分类方式。可以举类别名称作选项，等用户明确同意后再把具体任务分组。用户已在本次对话确认过的范围和方式可直接沿用。

## 调用

通过首次引导接入后，优先调用 LifePilot MCP 中的同名工具。OpenClaw 使用 `lifepilot__<工具名>`。

独立运行下方脚本时，在能访问 LifePilot 实例的进程中注入 `LIFEPILOT_SKILL_TOKEN`。默认访问 `http://127.0.0.1:4310`，可通过 `LIFEPILOT_URL` 选择端口。

从本技能目录运行 `node scripts/lifepilot.mjs list_tools`，读取当前授权的参数和可写状态。此技能涉及 `list_goals`、`list_tasks`、`create_goal_plan`、`get_plan`、`simulate_change`、`publish_calendar_plan`。结构化参数通过 `--stdin` 提交。解析文件时通过 `--file` 传入用户提供的路径，可用 `--kind schedule` 或 `--kind notice` 指定用途。

写入使用 `--request-id` 携带唯一请求号。传输未返回时使用同一请求号和参数查回原提案。`pending` 表示待用户确认，使用 `get_proposal_status` 查询状态。外部写入的撤销由工作台执行。请依据实际工具返回说明结果。

常驻提醒和外部同步由 LifePilot 服务运行。服务不可用或凭据权限不足时，说明具体阻塞。
