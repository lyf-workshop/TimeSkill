import { calendarCategory, dayName, esc, hm, ico, md, monday, pretty, priorities, shift } from '../components/ui.mjs';
import { listEvents } from '../shared/timeagent.mjs';
import { campusDay, conflictReport, ZONE } from '../shared/timeagent-model.mjs';
import { toolTitle } from '../components/tool-results.mjs';
import { workspaceAgentPanel } from '../components/workspace-agent.mjs';

const eventTones = {
  course: 'indigo', meeting: 'violet', sport: 'mint', exam: 'coral', personal: 'gold', focus: 'teal', task: 'teal',
};

const callTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function panelHead(icon, title, page, label) {
  return `<header class="dash-head"><h2>${ico(icon, 18)}${title}</h2><a href="#${page}" class="dash-link">${label}${ico('right', 13)}</a></header>`;
}

function metric(icon, label, count, tone, attrs, element = 'a') {
  return `<${element} ${attrs} class="dash-metric dash-${tone}" aria-label="${label}，${count} 项">
    <span class="dash-metric-label"><span class="dash-metric-icon">${ico(icon, 17)}</span>${label}</span>
    <strong>${count}</strong>
    <span class="dash-metric-arrow">${ico('arrowUp', 13)}</span>
  </${element}>`;
}

function agendaCard(agenda, today, state) {
  const rows = agenda.map((event) => {
    const startsEarlier = event.start.slice(0, 10) < today;
    const endsLater = event.end.slice(0, 10) > today;
    const start = event.allDay ? '全天' : startsEarlier ? '00:00' : hm(event.start);
    const end = event.allDay ? '' : endsLater ? '24:00' : hm(event.end);
    const category = calendarCategory(state, event);
    const tone = category.key === event.type ? eventTones[event.type] || 'violet' :
      ({blue:'indigo',purple:'violet',green:'mint',ochre:'gold',rose:'coral',cyan:'teal'}[category.color] || 'violet');
    return `<li><button class="dash-agenda-row dash-${tone}" data-act="event" data-id="${esc(event.seriesId || event.id)}" data-occ="${esc(event.start)}">
      <span class="dash-time"><strong>${esc(start)}</strong>${end ? `<small>${esc(end)}</small>` : ''}</span>
      <span class="dash-event-mark" aria-hidden="true"></span>
      <span class="dash-event-copy"><span class="dash-event-title"><strong>${esc(event.title)}</strong>${event.allDay ? '' : `<span class="dash-event-status" data-start="${esc(event.start)}" data-end="${esc(event.end)}"></span>`}</span>${event.location ? `<small>${ico('pin', 12)}${esc(event.location)}</small>` : ''}</span>
      <span class="dash-kind">${esc(category.label)}</span>${ico('right', 13)}
    </button></li>`;
  }).join('');
  return `<section class="dash-panel dash-agenda" data-agenda-day="${esc(today)}">
    ${panelHead('clock', '今日安排', 'calendar', '完整日历')}
    ${rows ? `<ol class="dash-agenda-list">${rows}</ol>` : '<div class="dash-empty">今天暂无日程。</div>'}
    <button class="dash-add" data-act="new-event">${ico('plus', 15)}添加日程</button>
  </section>`;
}

export function updateAgendaStatus(root, now = new Date()) {
  const agenda = root.matches?.('[data-agenda-day]') ? root : root.querySelector('[data-agenda-day]');
  if (!agenda) return;
  const day = campusDay(now);
  const clock = day + 'T' + callTime.format(now);
  const badges = [...agenda.querySelectorAll('.dash-event-status')];
  const today = agenda.dataset.agendaDay === day;
  const active = new Set(today ? badges.filter(({dataset}) => dataset.start <= clock && clock < dataset.end) : []);
  const next = today && !active.size ? badges.find(({dataset}) => dataset.start > clock) : null;
  for (const badge of badges) {
    const label = active.has(badge) ? '进行中' : badge === next ? '下一项' : '';
    if (badge.textContent !== label) badge.textContent = label;
  }
}

function weekCard(events, week, today) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = shift(week, index);
    const start = date + 'T00:00';
    const end = shift(date, 1) + 'T00:00';
    const items = events.filter((event) => event.start < end && event.end > start);
    const courses = items.filter((event) => event.type === 'course').length;
    const study = items.filter((event) => event.type === 'focus' || event.type === 'task').length;
    return { date, courses, study, others: items.length - courses - study, count: items.length };
  });
  const max = Math.max(1, ...days.map((day) => day.count));
  const bars = days.map(({ date, courses, study, others, count }) => {
    const label = `${md(date)}，${count} 项日程，${courses} 节课程，${study} 段学习，${others} 项其他安排`;
    return `<button class="dash-day${today === date ? ' is-today' : ''}" ${today === date ? 'aria-current="date"' : ''} data-act="pick-day" data-date="${date}" title="${esc(label)}" aria-label="${esc(dayName(date) + '，' + label)}">
      <span class="dash-weekday">${dayName(date).slice(1)}</span><strong>${Number(date.slice(8))}</strong>
      <span class="dash-day-chart" aria-hidden="true"><span class="dash-bars" style="height:${100 * count / max}%">
        ${others ? `<i class="dash-bar-other" style="flex:${others}"></i>` : ''}${study ? `<i class="dash-bar-study" style="flex:${study}"></i>` : ''}${courses ? `<i class="dash-bar-course" style="flex:${courses}"></i>` : ''}
      </span></span>
    </button>`;
  }).join('');
  return `<section class="dash-panel dash-week"><header class="dash-head"><h2>${ico('calendar', 18)}本周概览</h2><span class="dash-week-range">${md(week, true)} – ${md(shift(week, 6), true)}</span></header>
    <div class="dash-week-grid">${bars}</div><div class="dash-legend"><span>课程</span><span class="dash-study-key">学习</span><span class="dash-other-key">其他</span></div>
  </section>`;
}

function taskCard(tasks, today) {
  const rows = tasks.slice(0, 3).map((task) => {
    const date = task.dueAt.slice(0, 10);
    const when = (date === today ? '今天 ' + hm(task.dueAt) : pretty(task.dueAt)) + ' 截止';
    const tone = { high: 'coral', medium: 'gold', low: 'indigo' }[task.priority] || 'indigo';
    return `<li><button class="dash-task-row dash-${tone}" data-act="task" data-id="${esc(task.id)}">
      <span class="dash-task-check" aria-hidden="true"></span><span class="dash-task-copy">
      <strong>${esc(task.title)}</strong><small>${esc(when)}</small></span><span class="dash-priority">${esc(priorities[task.priority] || '待办')}</span>
    </button></li>`;
  }).join('');
  return `<section class="dash-panel dash-tasks">${panelHead('tasks', '待办任务', 'tasks', '全部任务')}
    ${rows ? `<ul class="dash-task-list">${rows}</ul>` : '<div class="dash-empty">当前没有待完成的任务。</div>'}
  </section>`;
}

function sampleCall(evidence) {
  const timestamp = new Date(evidence.executedAt);
  const title = evidence.result?.event?.title || evidence.arguments?.title || '';
  const action = toolTitle(evidence.steps?.[0]?.tool || evidence.tool.split('__').at(-1));
  const time = Number.isFinite(timestamp.getTime()) ? timestamp.toLocaleString('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }) : '';
  return `<button type="button" class="dash-sample-call" data-act="real-trace">
    <span class="dash-call-state dash-mint">${ico('check', 14)}</span><span class="dash-sample-body">
    <span class="dash-sample-meta"><b>公开实测 · ${esc(evidence.platform)}</b>${time ? `<time datetime="${esc(evidence.executedAt)}">${esc(time)} 北京时间</time>` : ''}</span>
    <strong>${esc(action)}${title ? ' · ' + esc(title) : ''}</strong><code>${esc(evidence.tool)}</code>
    </span>${ico('right', 14)}</button>`;
}

function activityCard(history, evidence) {
  const rows = history.slice(0, 3).map((call) => {
    const failed = call.status === 'error';
    const timestamp = new Date(call.time);
    const time = Number.isFinite(timestamp.getTime()) ? callTime.format(timestamp) : '';
    return `<li><button class="dash-call" data-act="audit-detail" data-id="${esc(call.id)}">
      <span class="dash-call-state dash-${failed ? 'coral' : 'mint'}" aria-label="${failed ? '失败' : '成功'}">${ico(failed ? 'warn' : 'check', 13)}</span>
      <time>${esc(time)}</time><strong>${esc(toolTitle(call.tool))}</strong><small>${esc(call.source)}</small>${ico('right', 13)}
    </button></li>`;
  }).join('');
  const featured = !rows && evidence?.verified === true && typeof evidence.tool === 'string';
  const body = featured ? sampleCall(evidence) : rows ? `<ul class="dash-call-list">${rows}</ul>` : '<p class="dash-empty">当前工作区还没有工具调用记录。</p>';
  return `<section class="dash-panel dash-activity">${panelHead('history', 'Agent 最近执行记录', 'audit', '全部记录')}${body}</section>`;
}

function skillCard(connections, personal, workspaceId) {
  const connected = personal && connections.length > 0;
  const browser = new URLSearchParams(location.search).get('workspace') === 'browser';
  const status = personal ? (connected ? `已配置 ${connections.length} 个客户端` : '尚未配置客户端') : browser ? '浏览器工作台' : '示例工作区';
  const detail = personal ? '个人日历由网页和已授权的 Agent 共用' : browser ? '日程与任务保存在此浏览器' : '示例数据保存在此浏览器';
  return `<section class="dash-panel dash-skills">${panelHead('plug', 'Skill 连接状态', 'install', '安装与连接')}
    <div class="dash-connection"><span class="dash-status-light ${connected ? 'connected' : ''}"></span><span><strong>${status}</strong><small>${detail}</small></span></div>
    ${personal && workspaceId ? `<details class="dash-workspace-id"><summary>核对工作区编号</summary><code>${esc(workspaceId)}</code><small>应与 Agent 返回的工作区编号一致。</small></details>` : ''}
    ${personal ? '' : `<a class="dash-link" href="#install">${ico('plug',15)}找到与 Agent 共用的工作台${ico('right',13)}</a>`}
    <a class="dash-link" href="${personal || browser ? '#calendar' : './?workspace=browser#calendar'}">${ico('calendar', 15)}打开我的网页日历${ico('right', 13)}</a>
  </section>`;
}

function shortcutBar(shortcuts) {
  const active = (shortcuts || []).filter(item => !item.archived);
  const links = active.length
    ? active.slice(0, 3).map(item => `<button type="button" class="shortcut-pill" data-act="custom-run" data-id="${esc(item.id)}">${ico('play', 13)}${esc(item.name)}</button>`).join('')
    : '<a href="#customize" class="shortcut-pill">体验「准备模辩」</a>';
  return `<section class="dash-panel dash-shortcuts" aria-label="我的快捷功能">
    ${panelHead('bolt', '我的快捷功能', 'customize', '管理')}<div class="dash-shortcut-items">${links}</div></section>`;
}

export function dashboard(state, connections, personal, evidence, agentView, host) {
  const today = state.today;
  const week = monday(today);
  const range = { start: week, end: shift(week, 7) };
  const events = listEvents(state, range);
  const dayEnd = shift(today, 1) + 'T00:00';
  const agenda = events.filter((event) => event.start < dayEnd && event.end > today + 'T00:00');
  const pending = state.tasks.filter((task) => task.progress < 100).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const report = conflictReport(state, range);
  const conflicts = report.conflicts.length;
  return `<div class="ta-dashboard">
    <div class="stats dash-stats">
      ${metric('calendar', '今日安排', agenda.length, 'indigo', `type="button" data-act="pick-day" data-date="${esc(today)}"`, 'button')}
      ${metric('tasks', '待办任务', pending.length, 'violet', 'href="#tasks"')}
      ${metric('warn', '本周冲突', conflicts === 500 && report.truncated ? '500+' : conflicts, conflicts ? 'coral' : 'mint', 'type="button" data-act="conflicts"', 'button')}
    </div>
    <div class="dash-columns">
      <div class="dash-column">${agendaCard(agenda, today, state)}${workspaceAgentPanel(agentView,evidence,host)}${activityCard(state.history || [], personal || host.browser ? null : evidence)}</div>
      <div class="dash-column">${taskCard(pending, today)}${weekCard(events, week, today)}${shortcutBar(state.shortcuts)}${skillCard(connections, personal, state.workspaceId)}</div>
    </div>
  </div>`;
}
