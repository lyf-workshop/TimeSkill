import { readFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { toolDefinitions } from '../shared/timeagent.mjs';

const usePersonalCalendar = '个人工作台日历支持直接记事、查课表与排程，Agent 与网页共用数据。查这本日历的安排、课程和可排时段时，在相应 timeagent 工具中传 `calendarScope:"workspace"`，说明依据工作台记录。用户说“打开工作台”或“打开网页日历”时，在用户与 Agent 的私聊中通过当前 MCP 调用 `open_workbench` 并原样返回其私密登录链接，日历传 `page:"calendar"`。浏览器与服务明确同机时可传 `browserLocation:"same-device"`，其他情况用默认位置。详见 timeskill 的打开工作台流程。需要查本人实际行程时，用 `calendarScope:"personal"`，并可静默运行 `node scripts/lifepilot-connect.mjs --calendar auto --status --json` 核验已有来源；命令加 `--client <当前客户端标识>`，对应 codex、openclaw、claude、gemini 或 qoder。可从本技能 `references/local-install.json` 的 `projectRoot` 定位项目。缺少外部连接时，工作台继续可用。根据 coverage 说明数据范围，明确要求核对或写入手机日历时再引导授权。';

const confirmTaskGrouping = '主动整理一批任务时，先在聊天里问用户是否要分类，并确认这批任务的范围和分类方式。可以举类别名称作选项，等用户明确同意后再把具体任务分组。用户已在本次对话确认过的范围和方式可直接沿用。';

const entries = [
  ['timeskill', 'TimeSkill 日程管理 Skill', '查课表和空档、处理改期、运行自定义快捷功能，或按固定留空和连续专注偏好安排任务。', ['open_workbench', ...toolDefinitions.map(tool => 'timeagent_' + tool.name)], '根据用户的日常表达读取个人安排、核对冲突并执行已授权的操作。 ' + confirmTaskGrouping],
  ['schedule-import', '学期与课表', '收到“把这份课表加进去”等请求时，识别 PDF、图片与文本，按教学周导入课程和考试。', ['get_timetable', 'parse_intake', 'apply_intake', 'get_agenda', 'publish_course_calendar'], '先核对节次、星期、首周日期和单双周。只求一次性放进手机时，提供现有已核对的 ICS 或在课表导入页导出，由用户在自己的日历导入。明确要求 Agent 代写或读回核对时，按 timeskill 流程核验已有目标，取得必要的授权。单次发布近期课程先查实际事件 ID。整学期写入 iCloud 使用 timeskill 的本机 ICS 导入流程。'],
  ['calendar', '统一日历', '管理个人工作台的网页日历，回答“明天有什么安排”“下周哪天有空”，可选同步已连接的手机日历。', ['get_agenda', 'sync_calendar', 'sync_google_calendar', 'icloud_calendar_list', 'icloud_calendar_discover', 'icloud_calendar_create', 'icloud_calendar_update', 'icloud_calendar_shift', 'icloud_calendar_delete_event', 'confirm_icloud_event_proposal', 'icloud_calendar_list_preferences', 'icloud_calendar_save_preference', 'icloud_calendar_remove_preference', 'google_calendar_list', 'create_event', 'create_recurring_event', 'google_calendar_create', 'publish_calendar_plan', 'publish_course_calendar'], usePersonalCalendar + ' 已选“全部 iCloud 日历”时，使用 timeagent_list_events 的 personal 范围汇总查询；用户要求对外发布时核对具体可写的目标日历。按用户时区确定日期，核对所有占用时间的安排。查询连续空档时优先使用已授权的 timeagent_find_free_time。查询只返回结果。对外写入须有执行请求，并按工具要求确认。普通工作台活动用 timeagent_create_event。用户需要写入 iCloud 时，通过 icloud_calendar_discover 确认可写日历，新建按本次指定或明确保存的偏好提议；改期用原日历中读到的 resourceId、uid 和 etag。删除普通日程时，按最新回执或原日历的资源标识、UID 和版本提交 icloud_calendar_delete_event。在对话中展示日历、标题、时间和具体操作。用户明确同意后，用 confirm_icloud_event_proposal 确认自己的这项提案，再以 get_proposal_status 的 readback 核实结果。用户可在工作台处理待确认事项，也可从执行记录撤回已完成的操作。详见 timeskill 的多日历流程。 ' + confirmTaskGrouping],
  ['notice-parser', '通知解析', '把群通知、截图或 PDF 中的截止日期、地点和材料提取为待办。', ['parse_intake', 'apply_intake', 'list_tasks'], '使用解析器提取待办及准备清单。遇到相对日期和缺少时间时保留待核对字段。用户确认内容后再提交待办提案。'],
  ['task-manager', '待办管理', '管理待办、优先级、依赖、预计耗时和完成反馈。', ['list_tasks', 'create_task', 'update_task'], '先读取已有任务获取真实 ID 和依赖关系。记录完成反馈时区分估时与实际用时。 ' + confirmTaskGrouping],
  ['planner', '目标与排程', '根据本人已有安排规划复习、分配作业时间，或在临时有事时重排未完成的任务。', ['list_goals', 'list_tasks', 'create_goal_plan', 'get_plan', 'simulate_change', 'publish_calendar_plan'], usePersonalCalendar + ' 把目标拆成可核对的里程碑，指定预计用时和截止日期。用目标提案的一基编号填写前置步骤。读取未排入原因和时间缺口，提出可行的取舍。用户只问建议时给出方案；要求预留时间时才提交发布。 ' + confirmTaskGrouping],
  ['reminder', '主动提醒', '读取消息中心的提醒、截止日期与冲突预警。', ['list_notices', 'get_agenda', 'list_tasks'], '从后台已生成的消息中找出需要用户处理的事项和时间。保留通知生成时间和来源。'],
  ['memory', '长期记忆', '读取按权限共享的个人偏好并提出保存长期记忆。', ['list_memories', 'save_memory'], '只读取完成当前任务需要的记忆。用户要求保存时，记录清晰适用的偏好或事实。'],
  ['reflection', '反馈学习', '读取经验和估时变化，将真实完成情况反馈给排程器。', ['get_learning', 'list_tasks', 'update_task'], '记录用户实际耗时，再核对策略记录。报告实际样本数与估时变化，说明当前验证范围。'],
  ['daily-briefing', '每日简报', '回应“今天有哪些要紧事”，汇总当天日程、待办、风险与目标进展。', ['get_briefing', 'get_agenda', 'list_notices'], usePersonalCalendar + ' 以用户时区说明日期，优先展示最近的安排、截止日期与需要用户决定的问题。'],
  ['decision-support', '规划沙盘', '比较变动前后时间负载、冲突与目标风险。', ['get_workload', 'get_plan', 'simulate_change'], '先读基准负载，再模拟具体的临时日程或待办变化。比较时间缺口、被推迟的任务及关联目标。'],
];

export const skillCatalog = entries.map(([id, name, description, tools, workflow]) => ({ id, name, description, tools, workflow }));
const catalogById = new Map(skillCatalog.map(item => [item.id, item]));

const canonicalId = id => id === 'timeagent' ? 'timeskill' : id;
function isDisabled(state, id) {
  return state.disabledSkills?.some(disabled => canonicalId(disabled) === id);
}

export function skillListings(state) {
  return skillCatalog.map(({ workflow, ...item }) => ({ ...item, enabled: !isDisabled(state, item.id), download: `/api/skills/${item.id}/download` }));
}

export function toolEnabled(state, name) {
  const owners = skillCatalog.filter(skill => skill.tools.includes(name));
  return !owners.length || owners.some(skill => !isDisabled(state, skill.id));
}

export function setSkillEnabled(state, id, enabled) {
  id = canonicalId(id);
  if (!catalogById.has(id) || typeof enabled !== 'boolean') return false;
  const disabled = new Set((state.disabledSkills ?? []).map(canonicalId));
  if (enabled) disabled.delete(id);
  else disabled.add(id);
  state.disabledSkills = [...disabled];
  return true;
}

// Use STORE for portable, reproducible archives. Names are UTF-8 and the timestamp is 1980-01-01.
export function zipFiles(files) {
  const local = [];
  const central = [];
  let position = 0;
  for (const [path, bytes] of files) {
    const name = Buffer.from(path);
    const sum = crc32(bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); header.writeUInt16LE(0x0021, 12); header.writeUInt32LE(sum, 14);
    header.writeUInt32LE(bytes.length, 18); header.writeUInt32LE(bytes.length, 22); header.writeUInt16LE(name.length, 26);
    local.push(header, name, bytes);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50); index.writeUInt16LE(20, 4); index.writeUInt16LE(20, 6);
    index.writeUInt16LE(0x0800, 8); index.writeUInt16LE(0x0021, 14); index.writeUInt32LE(sum, 16);
    index.writeUInt32LE(bytes.length, 20); index.writeUInt32LE(bytes.length, 24); index.writeUInt16LE(name.length, 28);
    index.writeUInt32LE(position, 42); central.push(index, name);
    position += header.length + name.length + bytes.length;
  }
  const index = Buffer.concat(central);
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50); tail.writeUInt16LE(files.length, 8); tail.writeUInt16LE(files.length, 10);
  tail.writeUInt32LE(index.length, 12); tail.writeUInt32LE(position, 16);
  return Buffer.concat([...local, index, tail]);
}

export async function skillDownload(id) {
  if (!catalogById.has(id)) return null;
  const root = new URL(`../../.agents/skills/${id}/`, import.meta.url);
  const paths = ['SKILL.md', 'scripts/lifepilot.mjs'];
  const files = await Promise.all(paths.map(async path => [`${id}/${path}`, await readFile(new URL(path, root))]));
  return zipFiles(files);
}
