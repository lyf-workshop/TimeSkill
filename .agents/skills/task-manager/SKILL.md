---
name: task-manager
description: "Use LifePilot for 待办管理. 管理待办、优先级、依赖、预计耗时和完成反馈。"
---

# LifePilot 待办管理

先读取已有任务获取真实 ID 和依赖关系。记录完成反馈时区分估时与实际用时。 主动整理一批任务时，先在聊天里问用户是否要分类，并确认这批任务的范围和分类方式。可以举类别名称作选项，等用户明确同意后再把具体任务分组。用户已在本次对话确认过的范围和方式可直接沿用。

## 调用

通过首次引导接入后，优先调用 LifePilot MCP 中的同名工具。OpenClaw 使用 `lifepilot__<工具名>`。

独立运行下方脚本时，在能访问 LifePilot 实例的进程中注入 `LIFEPILOT_SKILL_TOKEN`。默认访问 `http://127.0.0.1:4310`，可通过 `LIFEPILOT_URL` 选择端口。

从本技能目录运行 `node scripts/lifepilot.mjs list_tools`，读取当前授权的参数和可写状态。此技能涉及 `list_tasks`、`create_task`、`update_task`。结构化参数通过 `--stdin` 提交。解析文件时通过 `--file` 传入用户提供的路径，可用 `--kind schedule` 或 `--kind notice` 指定用途。

写入使用 `--request-id` 携带唯一请求号。传输未返回时使用同一请求号和参数查回原提案。`pending` 表示待用户确认，使用 `get_proposal_status` 查询状态。外部写入的撤销由工作台执行。请依据实际工具返回说明结果。

常驻提醒和外部同步由 LifePilot 服务运行。服务不可用或凭据权限不足时，说明具体阻塞。
