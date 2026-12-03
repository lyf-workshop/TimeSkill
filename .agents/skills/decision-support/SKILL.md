---
name: decision-support
description: "Use LifePilot for 规划沙盘. 比较变动前后时间负载、冲突与目标风险。"
---

# LifePilot 规划沙盘

先读基准负载，再模拟具体的临时日程或待办变化。比较时间缺口、被推迟的任务及关联目标。

## 调用

通过首次引导接入后，优先调用 LifePilot MCP 中的同名工具。OpenClaw 使用 `lifepilot__<工具名>`。

独立运行下方脚本时，在能访问 LifePilot 实例的进程中注入 `LIFEPILOT_SKILL_TOKEN`。默认访问 `http://127.0.0.1:4310`，可通过 `LIFEPILOT_URL` 选择端口。

从本技能目录运行 `node scripts/lifepilot.mjs list_tools`，读取当前授权的参数和可写状态。此技能涉及 `get_workload`、`get_plan`、`simulate_change`。结构化参数通过 `--stdin` 提交。解析文件时通过 `--file` 传入用户提供的路径，可用 `--kind schedule` 或 `--kind notice` 指定用途。

写入使用 `--request-id` 携带唯一请求号。传输未返回时使用同一请求号和参数查回原提案。`pending` 表示待用户确认，使用 `get_proposal_status` 查询状态。外部写入的撤销由工作台执行。请依据实际工具返回说明结果。

常驻提醒和外部同步由 LifePilot 服务运行。服务不可用或凭据权限不足时，说明具体阻塞。
