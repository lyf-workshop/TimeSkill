# LifePilot 验收记录

## 可复现实测

执行 `npm test` 可复现 54 项通过的自动化测试。文件测试使用真实的 PDF、扫描 PDF、PNG 和文字输入。外部服务测试使用可控协议响应与本机 HTTP，审批、权限、重复请求、冲突和撤销均走应用代码。

| 能力 | 实测范围 | 可复查用例 |
| --- | --- | --- |
| 课表与通知解析 | 示例 PDF 的 4 门课全部提取，分别覆盖单周、双周、连续周和指定周。另测文字层、坐标表格、扫描 PDF 和 PNG OCR，通知夹具核对截止时间、地点及准备材料。 | `test/planning/intake.test.mjs` |
| 学期与日程 | 指定周次、假期、停／调／补课、一次考试、跨午夜和夏令时。重放同一课表记录保持已导入课程数量；新课时触发空闲时间重算。 | `test/planning/schedule.test.mjs`、`test/workbench/lifepilot-web.test.mjs` |
| 排程约束 | 前置任务预测完成前禁止安排依赖项，依赖缺失、循环与截止冲突有各自原因；已发布承诺仍阻塞真实时段。 | `test/planning/planner-dependencies.test.mjs`、`test/planning/planner-commitments.test.mjs` |
| iCloud 与 Google | 验证发现、循环日程读取、写入读回、地点和备注、原生提醒、版本保护及跨日历校验；课程写入和撤销经过实际 HTTP 工作台路由。 | `test/calendar/icloud-calendar.test.mjs`、`test/calendar/course-publication.test.mjs`、`test/calendar/calendar-adapter.test.mjs` |
| 持久化与隔离 | SQLite 事务写入、回滚、重开；演示会话相互隔离，重置只影响当前浏览器；个人工作台须认证。 | `test/workbench/workspace.test.mjs`、`test/workbench/lifepilot-web.test.mjs` |
| 技能与工具 | 作用域检查、提案幂等；真实下载 ZIP 后在空目录启动 CLI，真实 stdio MCP 握手、发现、调用与审批共用同一记录。 | `test/agents/skill-api.test.mjs`、`test/agents/skill-transport.test.mjs` |
| 学习与报告 | 在固定学习夹具的后留样本上，平均绝对误差从基准 60 分钟降至候选 30 分钟，才启用该倍率。替换后留样本使效果退化，系数恢复为 1。观察范围为测试构造的样本。 | `test/workbench/workspace.test.mjs` |

Playwright 验证了桌面与 412 像素移动视口。实测包含 PDF 上传、核对和导入，移动端 PNG OCR，通知转待办，单双周课程，全天日程增删，三个日历视图，模式隔离和重置，明暗主题，Skill 下载和启停，7/30 天负载，以及勿扰设置持久化。

连续演示在同一隔离工作区完成。示例 PDF 实际导入 4 门课，重复导入跳过 4 门。通知入库 1 条。月底论文目标经审批创建 3 个相互衔接的里程碑。临时组会试算识别 8 条安排变化，确认后专注时段避开组会。另验证自然语言重复日程提案获批、以及新增任务推演与实际待办隔离。

Codex 原生 app-server 与 OpenClaw 2026.11.10 均实际发现全部 10 个 LifePilot 项目技能。OpenClaw 的发现命令以状态码 0 退出，退出阶段出现后台刷新工作线程关闭提示。客户端模型运行待使用授权账号验证。Node.js 24.22.3 上的三项 HTTP 回归验证通过，覆盖演示隔离、个人认证与课表去重重排。

## 当前交付边界

- P0 提供本地 Web、隔离演示、个人实例认证、真实文件导入、规则课表、自然语言提案和可配置的模型工具循环、确定性重排、页面提醒及真实日历适配器。外部课程发布窗口为未来两周，每次可审批 1 至 16 节。
- P1 提供个人记忆、早晚及周度简报、可验证估时学习、沙盘与技能目录。策略反馈目前以耗时为主，时间段偏好、推送效果评估、策略历史回放及 Skill 自主演化仍有后续工作。
- iCloud 支持读取单次及重复日程、创建计划或课程实例和版本校验撤销。通用外部系列的原地编辑、周期待办、全渠道推送、教务系统适配和多用户服务属于后续交付。
- 真实 iCloud／Google 账号、已授权现场模型和 Qoder Sites 公网实例属于凭据及平台验证项。真实服务的长期成功率、OCR 泛化准确率和长期策略收益需要相应数据集或使用记录。
