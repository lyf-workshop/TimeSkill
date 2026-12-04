import { esc, ico, json, pretty } from './ui.mjs';

const toolLabels = {
  create_calendar: '新建日历本',
  list_calendars: '查询日历本',
  create_category: '创建日程类型',
  list_categories: '查询日程类型',
  update_category: '更新日程类型',
  list_shortcuts: '查询快捷功能',
  save_shortcut: '保存快捷功能',
  list_planning_rules: '查询排程规则',
  save_planning_rule: '保存排程规则',
  run_shortcut: '运行快捷功能',
  create_event: '创建日程',
  update_event: '更新日程',
  delete_event: '删除日程',
  check_conflicts: '检测冲突',
  find_free_time: '查询空闲',
  create_task: '创建任务',
  update_task: '更新任务',
  save_subtasks: '保存任务拆解',
  plan_tasks: '安排学习时间',
  import_ics: '导入日历',
  export_ics: '导出日历',
  undo_action: '撤销操作',
  list_events: '查询日程',
  list_tasks: '查询任务',
  list_deadlines: '查询截止日期',
  get_timetable: '查询课程表',
  list_audit: '查询执行记录',
};
export const toolTitle = (t) => toolLabels[String(t).replace(/^timeagent_/, '')] || t;

export function changes(diff = []) {
  if (!diff.length) return '<p class="hint">工作区数据未发生变化。</p>';
  return `<div class="diff-list">${diff.map((d) => `<div><small>${esc(d.collection)} · ${esc(d.id)}</small><div class="diff-grid"><span><i>执行前</i>${describe(d.before)}</span>${ico('arrow', 16)}<span><i>执行后</i>${describe(d.after)}</span></div></div>`).join('')}<details class="result-json"><summary>原始字段差异</summary><pre>${json(diff)}</pre></details></div>`;
}
function describe(x) {
  if (x == null) return '<em>无记录</em>';
  return `<strong>${esc(x.title || x.name || x.id || '记录')}</strong><small>${esc(x.start ? pretty(x.start) + ' – ' + pretty(x.end) : x.dueAt ? pretty(x.dueAt) + ' 截止 · ' + x.progress + '%' : x.minutes ? x.minutes + ' 分钟' : '')}</small>`;
}
