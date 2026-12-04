# TimeSkill 工具与数据接口

## 打开当前工作区

在本人私聊里调用 `open_workbench({})` 会获取个人工作台首页的登录链接。直达日历传 `{"page":"calendar"}`。该工具由个人服务提供，MCP 名称为 `open_workbench`，需要客户端单独获得同名授权。

明确知道浏览器和服务同机时传 `browserLocation: "same-device"`。远程聊天或设备位置未知时使用默认的 `auto`。返回 `status: "preparing"` 时，等待 `retryAfterSeconds` 秒，使用相同参数继续调用。就绪后向本人显示完整的 `url`，用 `linkExpiresAt` 说明领取后最迟要在何时打开；临时连接还会返回 `expiresAt`。每次签发使用新的登录票据，工作区审计只记录签发状态。[访问方式与权限](hosted.md)

## 同一组工具，两种运行环境

`src/shared/timeagent.mjs` 提供工具定义和确定性执行入口。公开沙盒将工作区保存在浏览器，个人服务在 SQLite 事务中执行同一个工具。客户端读回结果后再报告执行状态。在外部 MCP/REST 中，下面的工具名均增加 `timeagent_` 前缀。授权工具及每个参数的 JSON Schema 可通过 `list_tools` 读取。

日期范围包含起点，终点取所查日期的次日。查询个人日程时可检查返回的 `coverage.scope`。`calendar-snapshot` 表示已保存的常用日历快照覆盖所选范围，`syncedAt` 是同步时间；`workspace-only` 表示仅能核对工作台记录；`unknown` 表示缺少判断依据。遇到 `unknown` 时，Agent 使用的 MCP 和 CLI 返回空的 `slots` 并说明原因。使用原始 REST 计算接口时也应先看覆盖状态，再解释空闲时段。

| 工作 | 工具 |
| --- | --- |
| 自建工作台日历本 | `list_calendars` 列出当前日历本，`create_calendar({name:"社团"})` 新建或复用同名工作台日历本。使用返回的 `calendar.id` 作为 `create_event` 或 `update_event` 的 `calendarId`，可将工作台日程归入指定的本。 |
| 日历查询、课程与冲突 | `list_events`、`get_timetable`、`check_conflicts`、`find_free_time` |
| 增加、修改、移除日程 | `create_event`、`update_event`、`delete_event` |
| 任务、截止日期和完成度 | `list_tasks`、`list_deadlines`、`create_task`、`update_task` |
| 任务拆解与安排 | `save_subtasks`、`plan_tasks` |
| 日历文件 | `import_ics`、`export_ics` |
| 追踪操作与撤销 | `list_audit`、`undo_action` |

## 个人排程规则

`list_planning_rules({})` 返回工作区规则（含停用项）。调用 `save_planning_rule` 保存规则，返回 `rule.id` 供后续修改。两种示例参数如下。

```json
{"name":"周三晚排练","kind":"weekly_block","weekdays":[3],"startTime":"18:00","endTime":"21:00"}
```

```json
{"name":"代码专注","kind":"focus_preference","keywords":["代码","编程"],"minutes":90}
```

用原 ID 和修改字段更新规则。传 `{"id":"原规则ID","enabled":false}` 停用，改为 `true` 恢复。每周留空按北京时间计算，星期一至日对应 1–7。`find_free_time` 和 `plan_tasks` 会使用启用的固定留空规则。`plan_tasks` 和包含排程步骤的 `run_shortcut` 会按任务、未完成子任务的名称匹配专注关键词。查看结果的 `ruleNotes`（快捷功能位于 `plan.ruleNotes`）即可了解实际采用的规则和未满足原因。更新或停用规则后，已生成的时间块在下次重新规划时调整。

## 工作区类型和可复用的快捷功能

| 用途 | 工具 | 可执行的操作 |
| --- | --- | --- |
| 日程类型 | `list_categories`、`create_category`、`update_category` | 创建、改名、换色、设置默认分钟数、归档及恢复 |
| 快捷功能 | `list_shortcuts`、`save_shortcut` | 查看已保存的定义、示例模板和已运行场次，编辑或停用自己的快捷功能 |
| 运行场次 | `run_shortcut` | 预览、执行、改期，读回日程、任务、排程与变更明细 |

先用 `create_category` 创建“辩论”（`color:"ochre"`）。从 `list_shortcuts` 返回的 `templates` 取出 `debate-prep`，给主日程步骤附上 `categoryId`，再以 `save_shortcut({name:"准备模辩",templateId:"debate-prep",steps})` 保存。将返回的快捷功能 ID 传给 `run_shortcut`：

```json
{"id":"替换为保存的快捷功能ID","date":"2027-03-12","time":"19:00","title":"校队春季模辩","occurrenceKey":"spring-debate-01","preview":true}
```

将 `preview` 改为 `false` 才会应用到工作区。改期时保留 `occurrenceKey`，更改日期或时间；新比赛使用新标识。省略标识时默认以日期区分场次。预览和提交之间如果日历发生变化，提交会按最新空档排程。可选的 `plan` 步骤重算整个工作区未完成任务的学习时间块。

创建日程时传 `categoryId`。如果类型有默认时长，可只传 `start`；显式指定的 `end` 优先。原有基础类型继续用于课表识别。导出的 ICS 附带类别 ID 和名称。导入先匹配可用 ID，再尝试同名类型。目标工作区缺少该类型时，导入结果列出未匹配名称，可创建同名类型后再次导入更新分类。

## 外部 Agent

`POST /api/skill/v1` 接收 `Content-Type: application/json` 和 `Authorization: Bearer <客户端令牌>`。读操作例子如下，响应包含调用者的 `clientId` 和实际 `result`。

```json
{"tool":"timeagent_list_events","arguments":{"start":"2026-12-01","end":"2026-12-08"}}
```

写操作提供唯一 `requestId`。同一客户端重试同一参数时使用原请求号。幂等收据在 30 天内最多保留最近 1,000 条。变更通知时先查询原事件并更新其 ID，以便保留日程历史。工作区以北京时间墙上时间处理日期，常用格式为 `YYYY-MM-DDTHH:mm`，日历查询的结束边界不包含在内。

```json
{"tool":"timeagent_create_event","requestId":"lab-notice-001","arguments":{"title":"材料实验组会","start":"2026-12-03T15:00","end":"2026-12-03T16:00","location":"材料楼 302"}}
```

stdio 传输入口为 `node scripts/lifepilot-mcp.mjs`。客户端从 `LIFEPILOT_URL` 和 `LIFEPILOT_SKILL_TOKEN` 获取连接信息。MCP 写入可用 `lifepilotRequestId` 指定幂等键。工具名单由服务端验证。个人工作台可查看调用详情；通过外部审计工具只能读取本客户端产生的记录，撤销同样检查来源和数据版本。来历不明的凭据不会取得工作区数据。最近 100 条审计记录用于工作台回看，系统未提供永久合规归档。

## 个人工作台浏览器接口

- `POST /api/workbench/session`，JSON 含 `token`，成功后签发专用于工作台的 HttpOnly Cookie。
- `GET /api/timeagent/state`，返回 `state`、`mode` 和配置的客户端及其授权工具。工作台轮询同一数据源以跟进外部修改。
- `POST /api/timeagent/tool`，传 `tool`、`arguments` 和可选 `requestId`，工具名省略 `timeagent_`，成功返回 `{state,result}`。非法参数、冲突、过时撤销或权限不足均返回错误。
- 个人 SQLite 与公开浏览器沙盒独立。经典工作台的课程、调课和外部日历占用在个人时间轴只读呈现；编辑这些记录请回到原数据来源。新工作台的原生日程可直接编辑与撤销。

## OpenClaw 读写 iCloud 普通日程

个人服务连接 iCloud 后，在客户端的 `list_tools` 中核对下列授权。这里的 `calendarId` 是服务发现的日历标识；工作台自定义的“辩论”“学习”等类型与它分别保存。

| 用户意图 | 调用与结果 |
| --- | --- |
| 查看我的日历和偏好 | `icloud_calendar_discover` 列出实际日历与写权限。`icloud_calendar_list_preferences` 返回当前账户与规则；`usable` 表示规则的目标仍可使用。 |
| 记住、停用或忘记某个分类 | `icloud_calendar_save_preference` 保存当前账户、用户标签和目标日历，也可以按标签修改或停用。`icloud_calendar_remove_preference` 删除当前账户的规则。 |
| 新建到一本日历 | `icloud_calendar_create` 提交账户、标题、含偏移的起止时间和可选地点。单次指定用 `calendarName`，按已保存的类别用 `preferenceLabel`，用户已区分重名日历时传其 `calendarId`。提案固定到具体日历，后续改偏好不会改变该提案。 |
| 删除普通活动 | 调用 `icloud_calendar_delete_event`，传入最近一次成功创建或改期的 `sourceApprovalId`，或提交在原日历查询到的账户、日历、资源标识、UID 和 ETag。用户在聊天或工作台核对标题和时间后批准，工具验证原资源已消失并返回删除回执。 |
| 改期已有活动 | “刚才的组会推迟半小时”可用 `icloud_calendar_shift` 传原提案编号和 `minutes:30`，系统从原回执计算时间。已给出新起止时间时，可向 `icloud_calendar_update` 提交 `sourceApprovalId` 和新时间。对于从别处创建的事件，先用 `icloud_calendar_list` 在原日历和原时间段查回，再提交原账户、日历、资源标识、UID、ETag 和新时间。重复、全天和邀请事件请在原日历应用处理。 |
| 核对结果 | Agent 在聊天里展示具体改动，用户明确同意后由该 Agent 调用 `confirm_icloud_event_proposal`。也可在个人工作台「待确认事项」确认或拒绝。已执行的新增、改期和删除可在对应的执行记录中撤回。随后用 `get_proposal_status` 查看同一提案里的 `readback`。回执可与日历名称、事件标识和时间交叉核对。结果待核对时，用 `verification` 查询原目标。 |

## Skill 与演示的分工

真实客户端先理解自然语言并选择工具；可编辑场景提供固定的决策规则。两者使用同一工具定义、冲突检测、排程与写入逻辑。每个场景的执行记录可查看实际输入、返回值、操作前后数据与缺口。安装页的真实调用记录由受控个人实例和外部 Agent 联调产生，可使用源码中的 `scripts/verify-openclaw.mjs` 在本机重新采集。

## 计算范围

校园可安排时间为每天 08:00–22:00，倒排最多向后查看 180 天。起止范围查询最多 370 天。日程与课表列表默认每页 500 项，可传 limit（上限 1,000），后续请求将返回的 nextCursor 作为 cursor。冲突摘要最多 500 项，截断时返回 truncated。日历支持整组编辑每天或每周重复的安排。ICS 以 UID 去重，支持简单 DAILY/WEEKLY、COUNT/UNTIL、全天、UTC 与上海本地时间；遇到复杂规则、例外或无法确定的时区时拒绝整次导入并说明原因。
