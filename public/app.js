const app = document.querySelector('#app');
const dialog = document.querySelector('#form-dialog');
const toast = document.querySelector('#toast');

const paths = {
  orbit: '<ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-40 12 12)"/><circle cx="12" cy="12" r="5.4"/><path d="M19 3v4m-2-2h4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 9.5 9.5 0 0 1-3.1-.5L4 21l1.5-4.5A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8.5 11h7m-7 4h4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-13 4h2m4 0h2m-8 3h2"/>',
  tasks: '<path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8m-8 4 2 2 6-7"/><rect x="8" y="3" width="8" height="4" rx="1"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  brain: '<path d="M12 5a4 4 0 0 1 7.7 1.4 4.5 4.5 0 0 1 1 7.9 4 4 0 0 1-6 5.5A3.4 3.4 0 0 1 12 18m0-13a4 4 0 0 0-7.7 1.4 4.5 4.5 0 0 0-1 7.9 4 4 0 0 0 6 5.5A3.4 3.4 0 0 0 12 18V5m-4 6c-2 0-2.8-1.2-3-2m11 2c2 0 2.8-1.2 3-2M8 16c0-1.2-1-2-2-2m10 2c0-1.2 1-2 2-2"/>',
  chart: '<path d="M3 3v18h18M7 16l4-5 4 2 5-7m-4 0h4v4"/>',
  plug: '<path d="M9 7V3m6 4V3M7 7h10v3a5 5 0 0 1-10 0V7Zm5 8v6m-7-14h14"/>',
  shield: '<path d="M12 22s7-3 7-9V6l-7-3-7 3v7c0 6 7 9 7 9Z"/><path d="m9 12 2 2 4-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 4 1-2h4l1 2 2 1 2-.2 2 3-1 2v4l1 2-2 3-2-.2-2 1-1 2h-4l-1-2-2-1-2 .2-2-3 1-2v-4l-1-2 2-3 2 .2Z"/>',
  bell: '<path d="M18 8a6 6 0 1 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10m-8 13a2 2 0 0 0 4 0"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  sparkle: '<path d="M12 2 9.5 9.5 2 12l7.5 2.5L12 22l2.5-7.5L22 12l-7.5-2.5L12 2Zm6 1v4m-2-2h4"/>',
  rotate: '<path d="M20 11a8 8 0 1 1-2.3-5.7L21 9m0-5v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  send: '<path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-8l1-8Z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  warn: '<path d="m10.6 4-8 14a1.5 1.5 0 0 0 1.3 2h16.2a1.5 1.5 0 0 0 1.3-2l-8-14a1.6 1.6 0 0 0-2.8 0ZM12 9v4m0 3h.01"/>',
  history: '<path d="M3 11a9 9 0 1 1 3 7m-3-11v5h5m4-5v5l3 2"/>',
  note: '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9l-7-7Zm0 0v7h7M8 14h8m-8 3h6"/>',
  trash: '<path d="M4 7h16m-11-3h6l1 3M6 7l1 14h10l1-14m-8 4v6m4-6v6"/>',
  edit: '<path d="m4 20 4-1 11-11a2.1 2.1 0 0 0-3-3L5 16l-1 4ZM14 7l3 3"/>',
  flask: '<path d="M9 3h6m-5 0v7L4 19a1.2 1.2 0 0 0 1 2h14a1.2 1.2 0 0 0 1-2l-6-9V3m-7 13h10"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11 1.5 1.5M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20.5 15.3A9 9 0 0 1 8.7 3.5 9 9 0 1 0 20.5 15.3Z"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
  school: '<path d="m2 9 10-5 10 5-10 5-10-5Zm4 3v5c4 3 8 3 12 0v-5m4-3v6"/>',
};

function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.info}</svg>`;
}

const navigation = [
  ['工作区', [['overview', '今日概览', 'grid'], ['chat', 'AI 助理', 'chat'], ['intake', '资料导入', 'upload'], ['calendar', '智能日历', 'calendar'], ['schedule', '我的课表', 'school'], ['tasks', '任务中心', 'tasks'], ['goals', '长期目标', 'target'], ['sandbox', '规划沙盘', 'flask']]],
  ['助理设置', [['memory', '长期记忆', 'brain'], ['learning', '进化中心', 'chart'], ['skills', 'Skill 中心', 'note'], ['integrations', '应用连接', 'plug'], ['activity', '执行与授权', 'shield']]],
];
const routeLabels = Object.fromEntries([...navigation.flatMap(([, links]) => links.map(([key, label]) => [key, label])), ['settings', '个人设置'], ['notices', '通知中心']]);
const priorityLabels = { high: '高优先级', medium: '中优先级', low: '低优先级' };
const memoryLabels = { preference: '偏好', habit: '习惯', context: '背景', goal: '目标' };
const memorySources = [['user', '用户提供'], ['inferred', '助理推断']];
const noticeKinds = { briefing: ['简报', 'note', 'blue'], risk: ['风险', 'warn', 'orange'], plan: ['计划更新', 'calendar', ''], reminder: ['提醒', 'bell', 'green'] };
const calendarProviders = new Map([['google-calendar', 'Google 日历'], ['icloud-calendar', 'iCloud 日历']]);

let data;
let signature;
let route = currentRoute();
let drawerOpen = false;
let calendarDate;
let calendarView = 'week';
let calendarWindow;
let calendarPending;
let taskFilter = 'todo';
let draft = '';
let pendingChat = '';
let pendingSince;
let chatError = '';
let submitting = false;
let refreshing = false;
let stateVersion = 0;
let workbenchLocked = false;
let unlocking = false;
let dialogAction;
let dialogId;
let dialogTrigger;
let formSnapshot = {};
let simulation;
let scenarioMode = 'event';
let scenarioTaskId;
let toastTimeout;
let intakeDraft = { kind: 'auto', text: '' };
let intakeFile;
let intakePreview;
let intakeEdits = {};
let intakeReceipt;
let academicTermId;
let skillCatalog;
let skillCatalogLoading = false;
let workloadDays = 7;
let workloadResult;
let workloadPending;
let onboardingProviders;
let hasIcloudSetup = false;
let onboardingLoading = false;
let onboardingLoadError = false;
let onboardingMode = 'credential';
const weekdaysByIndex = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const parityOptions = [['all', '每周'], ['odd', '单周'], ['even', '双周']];
const courseTypes = [['major', '专业课'], ['public', '公共课'], ['elective', '选修课'], ['lab', '实验课'], ['exam', '考试'], ['other', '其他']];
const eventCategories = { general: '日常', study: '学习', work: '工作', health: '健康' };

const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
let themeChoice;
try { themeChoice = localStorage.getItem('lifepilot-theme'); } catch { /* A browser may disable storage. */ }
function activeTheme() { return themeChoice ?? (themeMedia.matches ? 'dark' : 'light'); }
function applyTheme() {
  document.documentElement.dataset.theme = activeTheme();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', activeTheme() === 'dark' ? '#141623' : '#f7f8fc');
}
applyTheme();
themeMedia.addEventListener('change', () => { if (!themeChoice) { applyTheme(); render(); } });

function currentRoute() {
  const candidate = location.hash.slice(1) || 'overview';
  return Object.hasOwn(routeLabels, candidate) ? candidate : 'overview';
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function zone() { return data?.profile?.timeZone || 'Asia/Shanghai'; }

const formatters = new Map();

function parts(value, timeZone = zone()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return {};
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  }
  const formatted = formatters.get(timeZone).formatToParts(date);
  return Object.fromEntries(formatted.map(({ type, value }) => [type, value]));
}

function dayKey(value = Date.now()) {
  const { year, month, day } = parts(value);
  return year ? `${year}-${month}-${day}` : '';
}

function dateKey(date) { return date.toISOString().slice(0, 10); }
function dayDate(key) { return new Date(`${key}T12:00:00Z`); }
function addDays(key, days) {
  const date = dayDate(key);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
}

function fmt(value, options) {
  const date = new Date(value);
  if (value == null || value === '' || !Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', { timeZone: zone(), ...options }).format(date);
}

function shortDate(value) { return fmt(value, { month: 'numeric', day: 'numeric' }); }
function longDate(value) { return fmt(value, { month: 'long', day: 'numeric', weekday: 'long' }); }
function time(value) { return fmt(value, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
function stamp(value) { return [shortDate(value), time(value)].filter(Boolean).join(' '); }
function minutes(value) {
  const amount = Math.max(0, Number(value) || 0);
  const hours = Math.floor(amount / 60);
  const remainder = amount % 60;
  return hours ? `${hours} 小时${remainder ? ` ${remainder} 分钟` : ''}` : `${remainder} 分钟`;
}

function localInput(value) {
  if (!value) return '';
  const { year, month, day, hour, minute } = parts(value);
  return year ? `${year}-${month}-${day}T${hour}:${minute}` : '';
}

function toInstant(value) {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('请输入有效的日期和时间。');
  const target = new Date(`${value}:00Z`).getTime();
  let candidate = target;
  for (let attempts = 0; attempts < 4; attempts++) {
    const local = localInput(candidate);
    if (local === value) return new Date(candidate).toISOString();
    if (!local) break;
    candidate += target - new Date(`${local}:00Z`).getTime();
  }
  throw new Error(`该时间在 ${zone()} 时区无效，请选择其他时间。`);
}

function duration(start, end) {
  return Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000)) || 0;
}

function dateEntries(key) {
  const events = calendarWindow && key >= calendarWindow.startDate && key <= calendarWindow.endDate
    ? calendarWindow.events : data.events ?? [];
  const eventSources = new Map(events.map(({ id, source }) => [id, source]));
  const planEntries = (data.plan?.blocks ?? []).map(block => ({ ...block, kind: 'focus', start: block.start ?? block.startAt,
    end: block.end ?? block.endAt, source: block.source ?? (block.committed ? eventSources.get(block.id) : undefined) }));
  const committedIds = new Set(planEntries.filter(block => block.committed === true).map(block => block.id));
  const realEntries = events.filter(event => !committedIds.has(event.id)).map(event => ({ ...event, kind: 'event', start: event.start ?? event.startAt, end: event.end ?? event.endAt }));
  return [...realEntries, ...planEntries].filter(entry => dayKey(entry.start) === key || (dayKey(entry.start) < key && dayKey(new Date(entry.end).getTime() - 1) >= key)).sort((a, b) => new Date(a.start) - new Date(b.start));
}

function newest(items = []) { return [...items].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); }
function pendingApprovals() { return (data.approvals ?? []).filter(item => item.status === 'pending'); }
function unreadNotices() { return (data.notices ?? []).filter(item => !item.read); }
function planStats() { return data.plan?.summary ?? {}; }

function button(label, action, options = {}) {
  const { kind = '', iconName, id, disabled, value } = options;
  return `<button type="button" class="button ${kind}" data-action="${action}"${id == null ? '' : ` data-id="${esc(id)}"`}${value == null ? '' : ` data-value="${esc(value)}"`}${disabled ? ' disabled' : ''}>${iconName ? icon(iconName) : ''}${esc(label)}</button>`;
}

function iconButton(label, name, action, id = '') {
  return `<button type="button" class="icon-button" data-action="${action}" data-id="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}">${icon(name)}</button>`;
}

function link(label, page, className = 'text-button') { return `<a href="#${page}" class="${className}">${esc(label)}</a>`; }
function chip(text, tone = '') { return `<span class="chip ${tone}">${esc(text)}</span>`; }
function toneIcon(name, tone = '') { return `<span class="tone-icon ${tone}">${icon(name)}</span>`; }
function empty(message, name = '', centered = false) { return `<div class="empty${centered ? ' centered' : ''}">${name ? icon(name) : ''}${esc(message)}</div>`; }

function pageHeader(title, description, actions = '') {
  return `<header class="page-header"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${actions ? `<div class="page-actions">${actions}</div>` : ''}</header>`;
}

function cardHeader(title, name, actions = '', description = '') {
  return `<header class="card-header"><div><h2 class="card-title">${name ? icon(name) : ''}${esc(title)}</h2>${description ? `<p>${esc(description)}</p>` : ''}</div>${actions}</header>`;
}

function progress(done, total, label) { return `<progress value="${Number(done) || 0}" max="${Number(total) || 1}" aria-label="${esc(label)}"></progress>`; }

function timelineRows(entries, key = dayKey()) {
  return entries.length ? `<ul class="list-body">${entries.map(item => {
    const isPlan = item.kind === 'focus';
    const committed = isPlan && item.committed === true;
    const source = item.source;
    const localSource = source === 'local' || source === 'demo';
    const isExternal = Boolean(source && !localSource);
    const provider = calendarProviders.get(source);
    const editable = route === 'calendar' && !isPlan && localSource;
    const start = dayKey(item.start) !== key ? '00:00' : time(item.start);
    const end = dayKey(item.end) !== key ? '24:00' : time(item.end);
    const timing = item.allDay ? '全天' : `${start}–${end}`;
    const label = committed ? '已发布' : isPlan ? '专注安排' : source === 'course' ? item.courseType === 'exam' ? '考试' : '课程'
      : source === 'recurring' ? '每周安排' : isExternal ? provider ?? '外部日历' : item.fixed === false ? '灵活日程' : '固定日程';
    const tone = committed || source === 'course' || provider ? 'green' : source === 'recurring' ? 'orange' : isPlan ? '' : 'blue';
    const dot = tone === 'green' ? ' external' : tone === 'blue' ? ' event' : tone === 'orange' ? ' routine' : '';
    const detail = [committed && provider, item.location, item.category && item.category !== 'general' && (eventCategories[item.category] ?? item.category)].filter(Boolean).join(' · ');
    return `<li class="list-row"><span class="timeline-time">${esc(timing)}</span><span class="timeline-dot${dot}"></span><div class="list-content"><h3>${esc(item.title)}</h3>${detail ? `<p>${esc(detail)}</p>` : ''}</div>${chip(label, tone)}${editable ? iconButton(`编辑日程 ${item.title}`, 'edit', 'edit-event', item.id) : ''}</li>`;
  }).join('')}</ul>` : empty('当天没有安排。');
}

function taskRows(tasks, compact = false) {
  return tasks.length ? `<ul class="list-body">${tasks.map(task => {
    const done = task.status === 'done';
    const goal = data.goals?.find(item => item.id === task.goalId);
    const details = [minutes(task.estimateMinutes), task.dueAt ? `${stamp(task.dueAt)} 截止` : '', goal?.title, task.location].filter(Boolean).join(' · ');
    const label = done ? `重新打开任务 ${task.title}` : `完成任务 ${task.title}`;
    const checklist = [...(task.requirements ?? []), ...(task.materials ?? [])];
    const prep = !compact && checklist.length ? `<details class="task-details"><summary>准备清单 · ${checklist.length} 项</summary><ul>${checklist.map(item => `<li>${esc(item)}</li>`).join('')}</ul></details>` : '';
    return `<li class="list-row"><button type="button" class="task-check" data-action="task-status" data-id="${esc(task.id)}" aria-pressed="${done}" aria-label="${esc(label)}" title="${esc(label)}">${done ? icon('check') : ''}</button><div class="list-content"><h3${done ? ' class="done-title"' : ''}>${esc(task.title)}</h3><p>${esc(details)}</p>${prep}</div>${chip(priorityLabels[task.priority] ?? '中优先级', task.priority === 'high' ? 'red' : task.priority === 'low' ? 'neutral' : 'orange')}${compact ? '' : iconButton(`编辑任务 ${task.title}`, 'edit', 'edit-task', task.id)}</li>`;
  }).join('')}</ul>` : empty('这里还没有任务。');
}

function noticeRows(notices, compact = false) {
  const items = newest(notices);
  return items.length ? `<ul class="list-body notice-list">${items.map(item => {
    const [label, name, tone] = noticeKinds[item.type] ?? ['提醒', 'bell', ''];
    return `<li class="list-row">${toneIcon(name, tone)}<div class="list-content"><h3>${esc(item.title)}${item.read ? '' : '<span class="notice-dot" title="未读" aria-label="未读"></span>'}</h3><p class="${compact ? 'notice-preview' : 'long'}">${esc(item.detail)}</p>${compact ? '' : `<p>${esc([label, stamp(item.createdAt)].filter(Boolean).join(' · '))}</p>`}</div>${compact || item.read ? '' : iconButton('标为已读', 'check', 'read-notice', item.id)}</li>`;
  }).join('')}</ul>` : empty('暂时没有新消息。');
}

function approvalRows(approvals, compact = false) {
  return approvals.length ? `<ul class="list-body">${newest(approvals).map(item => {
    const known = { pending: ['待确认', 'orange'], approved: ['已批准', 'green'], rejected: ['已拒绝', 'neutral'], failed: ['执行失败', 'red'], executing: ['执行中', 'blue'], partial: ['部分完成', 'orange'], uncertain: ['需核对', 'orange'] };
    const [label, tone] = known[item.status] ?? [item.status, 'neutral'];
    const buttons = item.status === 'pending' && !compact ? `<div class="button-row approval-actions">${button('拒绝', 'reject-approval', { id: item.id, kind: 'small' })}${button('批准执行', 'approve-approval', { id: item.id, kind: 'small primary' })}</div>` : '';
    return `<li class="list-row activity-row">${toneIcon('shield', 'orange')}<div class="list-content"><h3>${esc(item.title)}</h3><p class="long">${esc(item.detail)}</p>${item.requestedBy ? `<p>提交者 ${esc(item.requestedBy)}</p>` : ''}${buttons}</div>${chip(label, tone)}</li>`;
  }).join('')}</ul>` : empty('没有待确认的操作。');
}

function activityRows(items, compact = false) {
  const statuses = { failed: ['执行失败', 'red', 'warn'], partial: ['部分完成', 'orange', 'warn'], uncertain: ['需核对', 'orange', 'warn'], executing: ['执行中', 'blue', 'clock'], undoing: ['撤销中', 'blue', 'clock'] };
  return items.length ? `<ul class="list-body">${newest(items).map(item => {
    const [status, tone, symbol] = statuses[item.status] ?? ['', 'blue', 'history'];
    const action = item.undone ? chip('已撤销', 'neutral') : status ? chip(status, tone) : !compact && item.undoable ? button('撤销', 'undo', { id: item.id, iconName: 'rotate', kind: 'small' }) : '';
    return `<li class="list-row activity-row">${toneIcon(symbol, tone)}<div class="list-content"><h3>${esc(item.title)}</h3><p class="${compact ? 'notice-preview' : 'long'}">${esc(item.detail)}</p>${compact ? '' : `<p>${esc(stamp(item.createdAt))}</p>`}</div>${action}</li>`;
  }).join('')}</ul>` : empty('执行记录会在助理操作后显示。');
}

function metric(name, value, symbol, tone = '') {
  return `<div class="card metric">${toneIcon(symbol, tone)}<div><strong>${esc(value)}</strong><small>${esc(name)}</small></div></div>`;
}

function overview() {
  const now = Date.now();
  const hour = Number(parts(now).hour);
  const greeting = hour < 6 ? '晚上好' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const name = data.profile?.name === '我' ? '' : data.profile?.name;
  const todaysEntries = dateEntries(dayKey(now));
  const fixedCount = todaysEntries.filter(item => item.kind === 'event').length;
  const focusEntries = todaysEntries.filter(item => item.kind === 'focus');
  const focusMinutes = focusEntries.reduce((sum, item) => sum + (item.minutes ?? duration(item.start, item.end)), 0);
  const openTasks = (data.tasks ?? []).filter(task => task.status !== 'done');
  const priorities = { high: 0, medium: 1, low: 2 };
  const priorityTasks = [...openTasks].sort((a, b) => (priorities[a.priority] ?? 1) - (priorities[b.priority] ?? 1) || new Date(a.dueAt || '9999-01-01') - new Date(b.dueAt || '9999-01-01')).slice(0, 3);
  const counts = planStats();
  const approvals = pendingApprovals();
  const noticePreview = newest(data.notices).slice(0, 3);
  const summary = todaysEntries.length
    ? `今天有 ${fixedCount} 项固定日程，${focusMinutes ? `已安排 ${minutes(focusMinutes)}的专注时间` : '暂无专注安排'}。`
    : openTasks.length ? `还有 ${openTasks.length} 项待办。你可以让LifePilot检查本周计划和截止日期。` : '和LifePilot说说你的目标，或添加一项任务来开始规划。';
  return `${pageHeader('今日概览', '查看安排、跟进重点任务，并处理LifePilot发来的消息。', `${button('重新规划', 'rebuild', { iconName: 'rotate', disabled: submitting })}${button('新建任务', 'new-task', { iconName: 'plus', kind: 'primary' })}`)}
    <div class="dashboard-grid">
      <div class="dashboard-primary">
        <section class="hero" aria-labelledby="hero-heading"><div class="hero-content"><span class="hero-kicker">${icon('sparkle')} ${esc(longDate(now))}</span><h2 id="hero-heading">${esc(greeting)}${name ? `，${esc(name)}` : ''}</h2><p>${esc(summary)}</p><a class="button" href="#calendar">${icon('calendar')}查看智能日历</a></div><div class="hero-visual has-art" aria-hidden="true"><img src="/orbit.webp" alt="" width="720" height="480"></div></section>
        <form class="card quick-compose" data-form="chat"><div class="composer-symbol">${icon('sparkle')}</div><label class="sr-only" for="quick-message">告诉LifePilot你想做什么</label><input id="quick-message" name="message" value="${esc(draft)}" placeholder="让LifePilot安排时间、整理任务…" autocomplete="off" required maxlength="4000"${pendingChat ? ' disabled' : ''}><button class="button primary send-button" aria-label="发送消息" type="submit"${pendingChat ? ' disabled' : ''}>${icon('send')}</button></form>
        <div class="metric-grid" aria-label="今日数据">${metric('固定日程', `${fixedCount} 项`, 'calendar', 'blue')}${metric('专注安排', minutes(focusMinutes), 'bolt')}${metric('未完成任务', `${openTasks.length} 项`, 'tasks', 'green')}</div>
        <section class="card">${cardHeader('今日日程', 'calendar', link('打开日历', 'calendar'))}${timelineRows(todaysEntries.slice(0, 5))}</section>
        <section class="card">${cardHeader('优先任务', 'tasks', link('查看全部', 'tasks'))}${taskRows(priorityTasks, true)}</section>
      </div>
      <aside class="dashboard-aside" aria-label="助理动态">
        <section class="card agent-status"><div class="status-intro">${toneIcon('sparkle')}<div><h2>LifePilot助理</h2><p>${data.model?.configured ? esc(data.model.name || '已配置大模型') : '本地规划模式'}</p></div><span class="status-chip">${chip(pendingChat ? '执行中' : '可用', pendingChat ? 'orange' : 'green')}</span></div><hr class="fine-divider"><div class="progress-line"><span>已排入计划的任务</span><strong>${esc(counts.scheduledTasks ?? 0)} / ${esc(counts.totalTasks ?? 0)}</strong></div>${progress(counts.scheduledTasks, counts.totalTasks, '已排入计划的任务')}</section>
        <section class="card">${cardHeader('主动提醒', 'bell', link('全部通知', 'notices'))}${noticePreview.length ? noticeRows(noticePreview, true) : '<p class="aside-empty">简报和日程风险会显示在这里。</p>'}</section>
        <section class="card">${cardHeader('待确认操作', 'shield', link('查看记录', 'activity'))}${approvals.length ? approvalRows(approvals.slice(0, 2), true) : '<p class="aside-empty">当前没有待确认操作。</p>'}</section>
        ${data.activity?.length ? `<section class="card">${cardHeader('最近执行', 'history', link('查看全部', 'activity'))}${activityRows(newest(data.activity).slice(0, 2), true)}</section>` : ''}
      </aside>
    </div>`;
}

const prompts = ['梳理今天的日程和任务', '重新规划本周的任务', '查看长期目标的进展', '生成今日简报'];

function renderMessage(message) {
  const isUser = message.role === 'user';
  const content = isUser ? esc(message.content) : esc(message.content).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|\n)#{1,3} (.+)/g, '$1<strong>$2</strong>');
  return `<li class="message${isUser ? ' user' : ''}"><span class="avatar">${isUser ? esc((data.profile?.name ?? '我').slice(0, 1)) : icon('sparkle')}</span><div class="message-body"><span class="sr-only">${isUser ? '你' : 'LifePilot'}</span><div class="message-content">${content}</div>${message.createdAt ? `<time datetime="${esc(message.createdAt)}">${esc(stamp(message.createdAt))}</time>` : ''}</div></li>`;
}

function chat() {
  const messages = [...data.messages ?? []];
  if (pendingChat) {
    const confirmedIndex = messages.findIndex(item => item.role === 'user' && item.content === pendingChat && new Date(item.createdAt).getTime() >= pendingSince);
    if (confirmedIndex < 0) messages.push({ role: 'user', content: pendingChat });
    if (confirmedIndex < 0 || !messages.slice(confirmedIndex + 1).some(item => item.role === 'assistant')) {
      messages.push({ role: 'assistant', content: '正在理解目标并处理请求…' });
    }
  }
  const runningMode = data.model?.configured ? `${data.model.name || '大模型'} · 自主工具调用` : '本地规划模式 · 日程与任务';
  return `${pageHeader('AI 助理', '通过对话让 LifePilot 处理你的事项，查看执行结果。', link('导入 PDF、图片或通知', 'intake', 'button'))}
    <div class="split-view"><section class="card conversation">${cardHeader('与LifePilot对话', 'chat', chip(runningMode, 'neutral'))}
    ${messages.length ? `<ol class="conversation-log" aria-label="对话消息" aria-live="polite">${messages.map(renderMessage).join('')}</ol>` : `<div class="conversation-empty"><div class="brand-symbol">${icon('orbit')}</div><h2>今天想做什么？</h2><p>试着让LifePilot整理日程、规划任务，或记录你的偏好。</p></div>`}
    ${chatError ? `<p class="form-error chat-error" role="alert">${esc(chatError)}</p>` : ''}<form class="conversation-form" data-form="chat"><label class="sr-only" for="chat-message">给LifePilot发送消息</label><textarea id="chat-message" name="message" rows="1" placeholder="输入你的需求，Enter 发送…" maxlength="4000" required${pendingChat ? ' disabled' : ''}>${esc(draft)}</textarea><button class="button primary send-button" aria-label="发送消息" type="submit"${pendingChat ? ' disabled' : ''}>${icon('send')}</button></form></section>
    <aside class="view-stack"><section class="card">${cardHeader('从这里开始', 'sparkle')}<div class="suggestions">${prompts.map(prompt => button(prompt, 'prompt', { iconName: 'chat', value: prompt, disabled: Boolean(pendingChat) })).join('')}</div></section><section class="card">${cardHeader('最近执行', 'history', link('完整记录', 'activity'))}${activityRows(newest(data.activity).slice(0, 4), true)}</section></aside></div>`;
}

const intakeTypes = new Map([['pdf', 'application/pdf'], ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp']]);

function intake() {
  const kinds = [['auto', '自动识别'], ['schedule', '课表'], ['notice', '通知或待办']];
  const name = intakeFile?.name;
  const sample = data.mode === 'demo' ? `<div class="button-row"><a class="button small" href="/examples/course-schedule.pdf" download>下载示例课表 PDF</a>${button('填入示例通知', 'example-intake', { kind: 'small', iconName: 'note' })}</div>` : '';
  return `${pageHeader('资料导入', '上传课表 PDF 或图片，或粘贴群通知。核对识别结果后再写入工作区。')}
    <div class="view-stack"><section class="card">${cardHeader('选择资料', 'upload', sample)}<form data-form="intake-parse" class="intake-form">
      <div class="field-grid">${selectField('资料类型', 'kind', kinds, intakeDraft.kind)}<div class="field"><label class="intake-file"><span>${icon('upload')} 选择 PDF 或图片</span><input type="file" name="file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp"></label><small>${name ? `已选 ${esc(name)}` : 'PDF、PNG、JPEG 或 WebP，最大 8 MiB'}</small>${name ? button('移除文件', 'clear-intake-file', { kind: 'small' }) : ''}</div>
      ${textareaField('通知或课表文本', 'text', intakeDraft.text, { wide: true, placeholder: '粘贴群通知、学校课表或其他事项', maxlength: 25000 })}</div>
      <p class="form-error" role="alert" hidden></p><div class="form-actions"><button class="button primary" type="submit">${icon('sparkle')} 识别资料</button></div></form></section>
      ${intakeReceipt ? `<section class="card intake-receipt" role="status">${toneIcon('check', 'green')}<div><strong>已应用导入</strong><p>新增 ${esc(intakeReceipt.imported)} 项，跳过 ${esc(intakeReceipt.skipped)} 项。</p></div>${link(intakeReceipt.kind === 'schedule' ? '查看课表' : '查看任务', intakeReceipt.kind === 'schedule' ? 'schedule' : 'tasks')}</section>` : ''}
      ${intakePreview ? intakeResultView() : ''}</div>`;
}

function intakeResultView() {
  const preview = intakePreview;
  const isSchedule = preview.kind === 'schedule';
  const rows = isSchedule ? preview.courses ?? [] : preview.tasks ?? [];
  const terms = data.terms ?? [];
  const currentTerm = intakeEdits.termId ?? '';
  const warnings = preview.ambiguities ?? [];
  const methodLabels = { text: '粘贴文本', 'pdf-text': 'PDF 文本', ocr: '图像 OCR', vision: '视觉模型' };
  const source = preview.source ?? {};
  const method = methodLabels[source.method] ?? methodLabels[source.type] ?? '文件提取';
  const score = Number.isFinite(preview.confidence) ? chip(`整体置信度 ${Math.round(preview.confidence * 100)}%`, preview.confidence < 0.65 ? 'orange' : 'neutral') : '';
  const termField = isSchedule ? terms.length ? `${selectField('导入到学期', 'termId', [['', '选择匹配的学期'], ...terms.map(term => [term.id, `${term.name} · ${term.startDate} 至 ${term.endDate}`])], currentTerm)}<p class="list-meta">导入前请核对所选学期的起止日期和节次时间。</p>`
    : `<p class="calendar-feedback">确认导入前需要一个学期。 ${link('进入我的课表', 'schedule')}</p>` : '';
  return `<section class="card">${cardHeader(isSchedule ? '课表识别结果' : '通知识别结果', 'note', score, [source.name, method].filter(Boolean).join(' · '))}
    <div class="intake-form">${warnings.length ? `<div class="review-notes"><strong>请核对以下信息</strong><ul>${warnings.map(item => `<li>${esc(item.message ?? item)}</li>`).join('')}</ul></div>` : ''}
      ${preview.text ? `<details class="intake-source"><summary>查看提取原文</summary><pre>${esc(preview.text)}</pre></details>` : ''}
      ${rows.length ? `<form data-form="intake-apply">${termField}<div class="intake-items">${rows.map((row, index) => intakeRow(row, index, isSchedule)).join('')}</div>
        <p class="form-error" role="alert" hidden></p><div class="form-actions"><button class="button primary" type="submit"${isSchedule && !terms.length ? ' disabled' : ''}>${icon('check')} 确认所选并导入</button></div></form>` : empty('没有可导入的事项。可补充关键信息后再次识别。', 'note')}
    </div></section>`;
}

function intakeRow(row, index, isSchedule) {
  const key = fieldName => `row${index}-${fieldName}`;
  const value = (fieldName, original) => intakeEdits[key(fieldName)] ?? original ?? '';
  const picked = intakeEdits[key('included')] !== false;
  const weekdays = Array.from({ length: 7 }, (_, i) => [String(i + 1), weekdaysByIndex[(i + 1) % 7]]);
  const title = field(isSchedule ? '课程名称' : '任务名称', key('title'), value('title', row.title), { wide: true, maxlength: 240 });
  const fields = isSchedule ? `${selectField('星期', key('weekday'), [['', '请选择星期'], ...weekdays], String(value('weekday', row.weekday)))}${selectField('周期', key('parity'), parityOptions, value('parity', row.parity || 'all'))}
       ${field('起始节次', key('startSlot'), value('startSlot', row.startSlot), { type: 'number', min: 1, max: 30 })}${field('结束节次', key('endSlot'), value('endSlot', row.endSlot), { type: 'number', min: 1, max: 30 })}
       ${field('周次', key('weeks'), value('weeks', row.weeks?.join(', ')), { placeholder: '例如 1,3,5-7' })}${field('教师', key('teacher'), value('teacher', row.teacher))}${field('教室', key('location'), value('location', row.location))}${field('校区', key('campus'), value('campus', row.campus))}`
    : `${field('截止时间', key('dueAt'), value('dueAt', draftDateTime(row.dueAt)), { type: 'datetime-local' })}${selectField('优先级', key('priority'), Object.entries(priorityLabels), value('priority', row.priority ?? 'medium'))}${field('地点', key('location'), value('location', row.location), { wide: true })}
       ${textareaField('任务要求', key('requirements'), value('requirements', row.requirements?.join('\n')), { wide: true, placeholder: '每行一项' })}${textareaField('准备材料', key('materials'), value('materials', row.materials?.join('\n')), { wide: true, placeholder: '每行一项' })}`;
  return `<fieldset class="review-item"><legend><label class="check-field"><input type="checkbox" name="${key('included')}"${picked ? ' checked' : ''}> ${isSchedule ? '导入课程' : '导入任务'} ${index + 1}</label></legend><div class="field-grid">${title}${fields}</div></fieldset>`;
}

function draftDateTime(value) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T23:59`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return value.slice(0, 16);
  return localInput(value);
}

function parseWeekInput(textValue) {
  if (!textValue?.trim()) return [];
  const values = new Set();
  for (const group of textValue.trim().replace(/\s*[-–—]\s*/g, '-').split(/[\s,，、;；]+/)) {
    const match = /^(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?$/.exec(group);
    const start = Number(match?.[1]);
    const end = Number(match?.[2] ?? match?.[1]);
    if (!match || start < 1 || end > 60 || start > end) throw new Error('周次每项可填写数字或范围，范围应在 1 至 60 之间。');
    for (let week = start; week <= end; week += 1) values.add(week);
  }
  return [...values].sort((a, b) => a - b);
}

function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取所选文件，请重新选择。'));
    reader.readAsDataURL(file);
  });
}

function clearIntake() {
  intakeDraft = { kind: 'auto', text: '' };
  intakeFile = undefined;
  intakePreview = undefined;
  intakeEdits = {};
  intakeReceipt = undefined;
}

async function parseIntake(form, values) {
  if (submitting || pendingChat) return showToast('请等待当前操作完成。');
  const file = values.file?.size ? values.file : intakeFile;
  const text = values.text.trim();
  if (!text && !file) return showError(form, new Error('请选择文件或粘贴文本。'));
  const payload = { kind: values.kind, ...(text && { text }) };
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (file) {
      const mimeType = intakeTypes.get(file.name.split('.').at(-1).toLowerCase());
      if (!mimeType || file.type && mimeType !== file.type) throw new Error('请选择 PDF、PNG、JPEG 或 WebP 文件。');
      if (file.size > 8 * 1024 * 1024) throw new Error('文件不能超过 8 MiB。');
      payload.file = { name: file.name, mimeType, dataBase64: await fileBase64(file) };
    }
    await mutate('/api/intake/parse', 'POST', payload, { target: form, onSuccess: result => { intakePreview = result.preview ?? result; intakeEdits = {}; intakeReceipt = undefined; } });
  } catch (error) {
    showError(form, error);
  } finally { submit.disabled = false; }
}

function applyIntake(form, values) {
  const preview = intakePreview;
  const isSchedule = preview?.kind === 'schedule';
  const rows = isSchedule ? preview.courses : preview?.tasks;
  if (!rows?.length) return;
  if (isSchedule && !values.termId) throw new Error('请选择匹配的学期，再确认导入。');
  const lines = value => (value ?? '').split('\n').map(line => line.trim()).filter(Boolean);
  const selected = rows.flatMap((row, index) => {
    const value = name => (values[`row${index}-${name}`] ?? '').trim();
    if (!value('included')) return [];
    const title = value('title');
    if (!title) throw new Error(`第 ${index + 1} 项缺少名称。`);
    if (!isSchedule) return [{ ...row, title, dueAt: toInstant(value('dueAt')) ?? null, priority: value('priority'), location: value('location'), requirements: lines(value('requirements')), materials: lines(value('materials')) }];
    const weekday = Number(value('weekday'));
    const startSlot = Number(value('startSlot'));
    const endSlot = Number(value('endSlot'));
    if (!weekday || !startSlot || endSlot < startSlot) throw new Error(`请核对第 ${index + 1} 门课程的星期及起止节次。`);
    return [{ ...row, title, weekday, startSlot, endSlot, parity: value('parity'), weeks: parseWeekInput(value('weeks')), location: value('location'), campus: value('campus'), teacher: value('teacher') }];
  });
  if (!selected.length) throw new Error('请选择至少一项导入。');
  const payload = { kind: preview.kind, source: preview.source, ...(isSchedule ? { termId: values.termId, courses: selected } : { tasks: selected }) };
  return mutate('/api/intake/apply', 'POST', payload, { target: form, message: '已处理所选资料。', onSuccess: result => {
    clearIntake();
    intakeReceipt = { kind: preview.kind, imported: result.imported ?? 0, skipped: result.skipped ?? 0 };
  } });
}

function weekDates(key) {
  const weekday = dayDate(key).getUTCDay();
  const monday = addDays(key, -((weekday + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

function calendar() {
  calendarDate ??= dayKey();
  const selected = calendarDate;
  const dates = calendarDates();
  const entries = dateEntries(selected);
  const unscheduled = data.plan?.unscheduled ?? [];
  const conflicts = data.plan?.conflicts ?? [];
  const planChanges = data.plan?.changes ?? [];
  const period = calendarView === 'month' ? formatCalendarDay(selected, { year: 'numeric', month: 'long' })
    : calendarView === 'week' ? `${formatCalendarDay(dates[0])} – ${formatCalendarDay(dates.at(-1))}` : formatCalendarDay(selected, { month: 'long', day: 'numeric', weekday: 'long' });
  const controls = `<div class="calendar-header-actions">${iconButton('上一个日期范围', 'left', 'calendar-previous')}${button('今天', 'today', { kind: 'small' })}${iconButton('下一个日期范围', 'right', 'calendar-next')}</div>`;
  const toggle = `<div class="calendar-tabs" aria-label="日历视图">${[['day', '日'], ['week', '周'], ['month', '月']].map(([value, label]) => `<button type="button" class="segmented-button" data-action="calendar-view" data-value="${value}" aria-pressed="${calendarView === value}" aria-label="${label}视图">${label}</button>`).join('')}</div>`;
  return `${pageHeader('智能日历', '查看固定日程、专注安排和排期风险。', `${button('重新规划', 'rebuild', { iconName: 'rotate', disabled: submitting })}${button('每周固定', 'new-routine', { iconName: 'clock' })}${button('添加日程', 'new-event', { kind: 'primary', iconName: 'plus' })}`)}
    <div class="split-view calendar-layout"><section class="card">${cardHeader(period, 'calendar', `<div class="calendar-toolbar">${controls}${toggle}</div>`)}
    ${calendarView === 'day' ? '' : calendarMatrix(dates)}${calendarWindow?.error ? `<p class="calendar-feedback" role="status">${esc(calendarWindow.error)}</p>` : ''}<div class="calendar-day">${cardHeader(formatCalendarDay(selected), '', chip(`${entries.length} 项安排`, 'neutral'))}${timelineRows(entries, selected)}</div></section>
    <aside class="view-stack"><section class="card">${cardHeader('尚未排入计划', 'clock', chip(`${unscheduled.length} 项`, unscheduled.length ? 'orange' : 'neutral'))}${unscheduled.length ? `<ul class="list-body">${unscheduled.map(item => `<li class="list-row"><div class="list-content"><h3>${esc(item.title)}</h3><p>${esc(item.explanation ?? item.reason ?? '没有找到可用时段')}</p></div>${chip(minutes(item.remainingMinutes), 'orange')}</li>`).join('')}</ul>` : '<p class="aside-empty">当前没有待排期任务。</p>'}</section>
    <section class="card">${cardHeader('日程冲突', 'warn', chip(`${conflicts.length} 项`, conflicts.length ? 'red' : 'neutral'))}${conflicts.length ? `<ul class="list-body">${conflicts.map(item => `<li class="list-row"><div class="list-content"><h3>${esc(item.title ?? item.titles?.join(' / ') ?? '固定日程重叠')}</h3><p>${esc(item.detail ?? [stamp(item.start), time(item.end)].filter(Boolean).join('–'))}</p></div></li>`).join('')}</ul>` : '<p class="aside-empty">当前计划没有日程冲突。</p>'}</section>
    ${planChanges.length ? `<section class="card">${cardHeader('最近排期调整', 'history', chip(`${planChanges.length} 项`, 'blue'))}${changeRows(planChanges)}</section>` : ''}</aside></div>`;
}

function formatCalendarDay(key, options = { month: 'long', day: 'numeric' }) {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', ...options }).format(dayDate(key));
}

function calendarDates() {
  const selected = calendarDate || dayKey();
  if (calendarView === 'day') return [selected];
  if (calendarView === 'week') return weekDates(selected);
  const first = `${selected.slice(0, 7)}-01`;
  const next = dayDate(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const firstMonday = weekDates(first)[0];
  const lastSunday = weekDates(addDays(dateKey(next), -1)).at(-1);
  const count = 1 + Math.round((dayDate(lastSunday) - dayDate(firstMonday)) / 86_400_000);
  return Array.from({ length: count }, (_, index) => addDays(firstMonday, index));
}

function shiftCalendar(offset) {
  const selected = calendarDate ?? dayKey();
  if (calendarView !== 'month') return addDays(selected, offset * (calendarView === 'week' ? 7 : 1));
  const date = dayDate(`${selected.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return dateKey(date);
}

function calendarMatrix(dates) {
  const headings = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  return `<div class="calendar-matrix ${calendarView}" aria-label="日历日期">${headings.map(label => `<span class="calendar-weekday">${label}</span>`).join('')}${dates.map(key => {
    const items = dateEntries(key);
    const dim = calendarView === 'month' && key.slice(0, 7) !== calendarDate.slice(0, 7);
    return `<button type="button" class="calendar-cell${dim ? ' outside-month' : ''}" data-action="select-day" data-value="${key}" aria-pressed="${key === calendarDate}" aria-label="${formatCalendarDay(key)}，${items.length} 项安排"${key === dayKey() ? ' aria-current="date"' : ''}>
      <strong>${Number(key.slice(-2))}</strong><span class="calendar-cell-events" aria-hidden="true">${items.slice(0, 3).map(item => `<span class="calendar-event-preview ${calendarTone(item)}" title="${esc(item.title)}">${esc(item.title)}</span>`).join('')}${items.length > 3 ? `<small>另 ${items.length - 3} 项</small>` : ''}</span>${items.length ? `<span class="calendar-mobile-count" aria-hidden="true">${items.length}</span>` : ''}</button>`;
  }).join('')}</div>`;
}

function calendarTone(item) {
  if (item.kind === 'focus') return 'focus';
  if (item.source === 'course') return 'course';
  if (item.source === 'recurring') return 'routine';
  return 'event';
}

function activeTerm() {
  return (data.terms ?? []).find(term => term.id === academicTermId) ?? data.terms?.[0];
}

function schedule() {
  const term = activeTerm();
  const courses = (data.courses ?? []).filter(item => item.termId === term?.id);
  const exceptions = (data.courseExceptions ?? []).filter(item => courses.some(course => course.id === item.courseId));
  const routines = data.recurringEvents ?? [];
  const publish = term && courseCandidates(term).length && configuredCalendarChoices().length ? button('发布近期课程', 'publish-courses', { iconName: 'calendar', id: term.id }) : '';
  const actions = `${button('新建学期', 'new-term', { iconName: 'plus' })}${publish}${button('导入课表', 'go-intake', { value: 'schedule', kind: 'primary', iconName: 'upload' })}`;
  return `${pageHeader('我的课表', '管理教学周、课程节次、单双周和调补课记录。', actions)}
    <div class="split-view"><section class="card">${cardHeader('学期课程', 'school', term ? button('添加课程', 'new-course', { iconName: 'plus', kind: 'small primary' }) : '')}
      ${term ? `<div class="term-select">${selectField('当前学期', 'academicTerm', data.terms.map(item => [item.id, item.name]), term.id)}${button('编辑学期', 'edit-term', { id: term.id, iconName: 'edit', kind: 'small' })}<p>${esc(term.startDate)} 至 ${esc(term.endDate)} · ${esc(term.timeZone || zone())}</p></div>${academicCourseRows(courses, term)}` : empty('先新建一个学期，再添加课程或导入课表。', 'school', true)}</section>
      <aside class="view-stack"><section class="card">${cardHeader('停课与调补课', 'rotate', courses.length ? button('添加例外', 'new-exception', { iconName: 'plus', kind: 'small' }) : '')}${academicExceptions(exceptions, courses)}</section>
      <section class="card">${cardHeader('每周固定安排', 'clock', button('添加', 'new-routine', { iconName: 'plus', kind: 'small' }))}${routineRows(routines)}</section></aside></div>`;
}

function configuredCalendarChoices() {
  return (data.integrations ?? []).filter(item => item.configured && calendarProviders.has(item.id)).map(item => [item.id, calendarProviders.get(item.id)]);
}

function courseCandidates(term) {
  const last = addDays(dayKey(), 14);
  const now = Date.now();
  return (data.events ?? []).filter(event => event.source === 'course' && event.termId === term?.id && Date.parse(event.start) > now && dayKey(event.start) <= last)
    .sort((left, right) => left.start.localeCompare(right.start));
}

function publishCourseFields(term) {
  const choices = configuredCalendarChoices();
  const preferred = choices[0]?.[0];
  return `${selectField('目标日历', 'publishProvider', choices, preferred)}<p class="list-meta">选择接下来 14 天内的课程。每次最多 16 项，经确认后再写入所选日历。</p>
    <div class="publication-items" role="group" aria-label="待发布课程">${courseCandidates(term).map(event => {
      const published = event.publishedTo ?? [];
      return `<label class="list-row"><input type="checkbox" name="eventIds" value="${esc(event.id)}" data-published="${esc(published.join(','))}"${published.includes(preferred) ? ' disabled' : ''}><span class="list-content"><strong>${esc(event.title)}</strong><span class="publication-time">${esc(stamp(event.start))}–${esc(time(event.end))}</span></span></label>`;
    }).join('')}</div>`;
}

function academicCourseRows(courses, term) {
  if (!courses.length) return empty('学期中暂无课程。');
  const slots = new Map((term.slots ?? []).map(slot => [slot.id, slot]));
  const types = new Map(courseTypes);
  const parity = new Map(parityOptions);
  return `<ul class="list-body">${[...courses].sort((a, b) => (a.weekday || 7) - (b.weekday || 7) || a.title.localeCompare(b.title)).map(course => {
    const begin = slots.get(course.startSlotId);
    const finish = slots.get(course.endSlotId);
    const clock = begin && finish ? `${begin.start}–${finish.end}` : [course.startTime, course.endTime].filter(Boolean).join('–');
    const cadence = course.weeks?.length ? `第 ${course.weeks.join('、')} 周` : parity.get(course.parity) ?? '每周';
    return `<li class="list-row">${toneIcon('school', course.type === 'exam' ? 'orange' : 'blue')}<div class="list-content"><h3>${esc(course.title)}</h3><p>${esc([weekdaysByIndex[course.weekday], clock, cadence, course.location, course.instructor].filter(Boolean).join(' · '))}</p></div>${chip(types.get(course.type) ?? '课程', 'neutral')}${iconButton(`编辑课程 ${course.title}`, 'edit', 'edit-course', course.id)}</li>`;
  }).join('')}</ul>`;
}

function academicExceptions(items, courses) {
  if (!items.length) return empty('暂无日程例外。');
  return `<ul class="list-body">${items.map(item => `<li class="list-row"><div class="list-content"><h3>${esc(courses.find(course => course.id === item.courseId)?.title)}</h3><p>${esc(item.date)}${item.toDate ? ` → ${esc(item.toDate)}` : ''}</p></div>${chip({ cancel: '停课', move: '调课', add: '补课' }[item.type] ?? '例外', item.type === 'cancel' ? 'red' : 'blue')}</li>`).join('')}</ul>`;
}

function routineRows(items) {
  if (!items.length) return empty('暂无每周固定安排。');
  return `<ul class="list-body">${items.map(item => `<li class="list-row"><div class="list-content"><h3>${esc(item.title)}</h3><p>${esc([item.weekdays?.map(value => weekdaysByIndex[value]).join('、'), item.allDay ? '全天' : `${item.startTime}–${item.endTime}`, item.location].filter(Boolean).join(' · '))}</p></div></li>`).join('')}</ul>`;
}

async function loadCalendarWindow() {
  if (!data || route !== 'calendar') return;
  const dates = calendarDates();
  const startDate = dates[0];
  const endDate = dates.at(-1);
  const key = `${startDate}/${endDate}`;
  if (calendarWindow?.key === key || calendarPending?.key === key && calendarPending.signature === signature) return;
  const pending = { key, signature };
  calendarPending = pending;
  try {
    const { events } = await request(`/api/calendar?${new URLSearchParams({ startDate, endDate })}`);
    if (calendarPending === pending && pending.signature === signature) calendarWindow = { key, startDate, endDate, events: Array.isArray(events) ? events : data.events ?? [] };
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else if (calendarPending === pending && pending.signature === signature) {
      calendarWindow = { key, startDate, endDate, events: data?.events ?? [], error: `日历查询失败。${error.message}` };
    }
  } finally {
    if (calendarPending === pending) {
      calendarPending = undefined;
      if (route === 'calendar' && !dialog.open) render();
    }
  }
}

function tasks() {
  const all = data.tasks ?? [];
  const visible = taskFilter === 'all' ? all : all.filter(task => task.status === taskFilter);
  const filters = [['todo', '未完成'], ['done', '已完成'], ['all', '全部']];
  return `${pageHeader('任务中心', '设置任务优先级、预计用时和截止时间，完成后记录实际用时。', button('新建任务', 'new-task', { kind: 'primary', iconName: 'plus' }))}<section class="card">${cardHeader('任务列表', 'tasks', chip(`${visible.length} 项`, 'neutral'))}<div class="filter-bar" aria-label="筛选任务">${filters.map(([value, label]) => `<button type="button" class="segmented-button" data-action="filter-tasks" data-value="${value}" aria-pressed="${taskFilter === value}">${label}</button>`).join('')}</div>${taskRows(visible)}</section>`;
}

function goals() {
  const cards = (data.goals ?? []).map(goal => {
    const linked = (data.tasks ?? []).filter(task => task.goalId === goal.id);
    const done = linked.filter(task => task.status === 'done').length;
    return `<article class="card data-card"><div class="data-card-header">${toneIcon('target')}<h2>${esc(goal.title)}</h2></div>${goal.description ? `<p>${esc(goal.description)}</p>` : ''}<div><div class="progress-line"><span>关联任务</span><strong>${done} / ${linked.length}</strong></div>${progress(done, linked.length, `目标 ${goal.title} 的进度`)}</div>${goal.targetAt ? `<p class="list-meta">目标日期 ${esc(fmt(goal.targetAt, { year: 'numeric', month: 'long', day: 'numeric' }))}</p>` : ''}</article>`;
  });
  return `${pageHeader('长期目标', '把任务关联到长期目标，查看完成进展并推演日程变化。', button('新建目标', 'new-goal', { kind: 'primary', iconName: 'plus' }))}<div class="view-stack">${cards.length ? `<div class="card-grid">${cards.join('')}</div>` : `<section class="card">${empty('添加一个目标，并在创建任务时建立关联。', 'target', true)}</section>`}${simulationView()}</div>`;
}

function simulationView() {
  const modes = [['event', '临时增加日程'], ['task', '调整现有任务'], ['new-task', '新增任务']];
  const availableTasks = (data.tasks ?? []).filter(task => task.status !== 'done');
  const selectedTask = availableTasks.find(task => task.id === scenarioTaskId) ?? availableTasks[0];
  const isTaskMode = scenarioMode === 'task';
  const isNewTask = scenarioMode === 'new-task';
  const formValues = formSnapshot['simulate-task'] ?? {};
  const newTask = formSnapshot['simulate-new-task'] ?? {};
  let form;
  if (isTaskMode && !selectedTask) form = empty('创建一项待办后，即可推演它的排期变化。');
  else {
    const taskFields = isTaskMode ? `<div class="field-grid">${selectField('任务', 'taskId', availableTasks.map(task => [task.id, task.title]), selectedTask.id)}${selectField('优先级', 'priority', Object.entries(priorityLabels), formValues.priority ?? selectedTask.priority)}${field('预计用时（分钟）', 'estimateMinutes', formValues.estimateMinutes ?? selectedTask.estimateMinutes, { type: 'number', min: 5, max: 10080, required: true })}${field('截止时间', 'dueAt', formValues.dueAt ?? localInput(selectedTask.dueAt), { type: 'datetime-local' })}</div>` : '';
    const newFields = isNewTask ? `<div class="field-grid">${field('任务名称', 'title', newTask.title ?? '', { required: true, maxlength: 240 })}${field('预计用时（分钟）', 'estimateMinutes', newTask.estimateMinutes ?? 60, { type: 'number', min: 5, max: 10080, required: true })}${selectField('优先级', 'priority', Object.entries(priorityLabels), newTask.priority ?? 'medium')}${field('截止时间', 'dueAt', newTask.dueAt ?? '', { type: 'datetime-local' })}${selectField('关联目标', 'goalId', [['', '暂未关联'], ...(data.goals ?? []).map(goal => [goal.id, goal.title])], newTask.goalId ?? '')}</div>` : '';
    const formType = isNewTask ? 'simulate-new-task' : isTaskMode ? 'simulate-task' : 'simulate';
    form = `<form data-form="${formType}" class="simulation-form">${newFields || taskFields || eventFields(formSnapshot.simulate ?? {}, 'simulate')}<p class="form-error" role="alert" hidden></p><div class="form-actions"><button class="button primary" type="submit">${icon('flask')}运行推演</button></div></form>`;
  }
  return `<div class="split-view"><section class="card">${cardHeader('日程推演', 'flask', '', '比较不同决策对时间安排和关联目标的影响。')}
    <div class="filter-bar" aria-label="推演类型">${modes.map(([value, label]) => `<button type="button" class="segmented-button" data-action="simulation-mode" data-value="${value}" aria-pressed="${scenarioMode === value}">${label}</button>`).join('')}</div>${form}</section>
    <section class="card">${cardHeader('推演结果', 'chart')}${simulation ? renderSimulation(simulation) : '<p class="aside-empty">运行推演后，这里会显示试算结果。</p>'}</section></div>`;
}

function sandbox() {
  const result = workloadResult?.days === workloadDays ? workloadResult : null;
  const controls = `<div class="calendar-tabs" aria-label="负载分析时间范围">${[7, 30].map(days => `<button type="button" class="segmented-button" data-action="workload-days" data-value="${days}" aria-pressed="${workloadDays === days}">${days} 天</button>`).join('')}</div>`;
  const summary = result?.summary;
  const content = result?.error ? `<p class="calendar-feedback" role="alert">${esc(result.error)}</p>` : summary ? `<div class="workload-content"><div class="metric-grid">${metric('可用专注时间', minutes(summary.availableMinutes), 'clock', 'blue')}${metric('已排入计划', minutes(summary.scheduledMinutes), 'calendar')}${metric('待排期缺口', minutes(summary.remainingMinutes), 'warn', 'orange')}</div>
    <div class="workload-status">${chip(`已完成 ${result.completed ?? 0} 项`, 'green')}${chip(`逾期 ${result.overdue ?? 0} 项`, result.overdue ? 'red' : 'neutral')}${chip(`冲突 ${result.conflicts?.length ?? 0} 项`, result.conflicts?.length ? 'orange' : 'neutral')}</div>
    ${result.unscheduled?.length ? `<ul class="list-body">${result.unscheduled.map(item => `<li class="list-row"><div class="list-content"><h3>${esc(item.title)}</h3><p>${esc(item.explanation)}</p></div>${chip(minutes(item.remainingMinutes), 'orange')}</li>`).join('')}</ul>` : ''}</div>` : empty('正在分析日历和待办负载。', 'chart');
  return `${pageHeader('规划沙盘', '对比未来的可用时间、任务缺口和临时日程的影响。')}<div class="view-stack"><section class="card">${cardHeader(`未来 ${workloadDays} 天`, 'chart', controls)}${content}</section>${simulationView()}</div>`;
}

async function loadWorkload() {
  if (workloadResult?.days === workloadDays || workloadPending?.days === workloadDays && workloadPending.signature === signature) return;
  const pending = { days: workloadDays, signature };
  workloadPending = pending;
  try {
    const result = await request(`/api/workload?days=${pending.days}`);
    if (workloadPending === pending && signature === pending.signature) workloadResult = { ...result, days: pending.days };
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else if (workloadPending === pending && signature === pending.signature) workloadResult = { days: pending.days, error: error.message };
  } finally {
    if (workloadPending === pending) {
      workloadPending = undefined;
      if (route === 'sandbox') render();
    }
  }
}

function changeRows(affectedTasks) {
  return `<ul class="list-body">${affectedTasks.map(item => `<li class="list-row"><div class="list-content"><h3>${esc(item.title)}</h3><p>${esc(`${item.previousStart ? stamp(item.previousStart) : '暂未排期'} → ${item.start ? stamp(item.start) : '暂未排期'}`)}</p></div></li>`).join('')}</ul>`;
}

function renderSimulation(result) {
  const { baseline, scenario, impact } = result;
  const before = baseline?.summary ?? baseline ?? {};
  const after = scenario?.summary ?? scenario ?? {};
  const impactGoals = Array.isArray(impact?.goals) ? impact.goals : [];
  const affectedTasks = impact?.affectedTasks ?? [];
  const goalStatuses = { at_risk: ['有延期风险', 'red'], improved: ['进度改善', 'green'], delayed: ['排期推迟', 'orange'], changed: ['安排变动', 'neutral'] };
  return `<div class="list-body"><div class="result-summary"><div><strong>${esc(minutes(before.scheduledMinutes))}</strong><small>原计划专注时间</small></div><div><strong>${esc(minutes(after.scheduledMinutes))}</strong><small>推演后专注时间</small></div></div><div class="progress-line"><span>待排期时间</span><strong>${esc(minutes(before.remainingMinutes))} → ${esc(minutes(after.remainingMinutes))}</strong></div>
    ${impactGoals.length ? `<ul>${impactGoals.map(item => { const [label, tone] = goalStatuses[item.status] ?? goalStatuses.changed; const title = data.goals?.find(goal => goal.id === item.goalId)?.title || '关联目标';
      return `<li class="list-row"><div class="list-content"><h3>${esc(title)}</h3><p>${esc(`${item.taskIds?.length ?? 0} 项关联任务受影响`)}</p></div>${chip(label, tone)}</li>`;
    }).join('')}</ul>` : ''}
    ${affectedTasks.length ? changeRows(affectedTasks) : '<p class="list-meta">没有任务的计划时间发生变化。</p>'}
    ${impact?.newConflicts?.length ? `<p class="form-error">这项临时日程将新增 ${impact.newConflicts.length} 项日程冲突。</p>` : ''}</div>`;
}

function memory() {
  const exportLink = '<a class="button" href="/api/memories/export" download="lifepilot-memories.json">' + icon('note') + '导出 JSON</a>';
  const cards = newest(data.memories).map(item => `<article class="card data-card"><div class="data-card-header">${toneIcon('brain')}<h2>${esc(memoryLabels[item.category] ?? item.category)}</h2>${iconButton('编辑记忆', 'edit', 'edit-memory', item.id)}${iconButton('删除记忆', 'trash', 'remove-memory', item.id)}</div><p>${esc(item.text)}</p><div class="record-footer">${chip(item.source === 'inferred' ? '助理推断' : '用户提供', item.source === 'inferred' ? '' : 'neutral')}<p class="list-meta">${item.updatedAt ? '修改于 ' : ''}${esc(stamp(item.updatedAt ?? item.createdAt))}</p></div></article>`);
  return `${pageHeader('长期记忆', '查看和维护 LifePilot 记住的偏好、习惯与个人背景。', `${exportLink}${button('添加记忆', 'new-memory', { kind: 'primary', iconName: 'plus' })}`)}${cards.length ? `<div class="card-grid">${cards.join('')}</div>` : `<section class="card">${empty('暂时没有记忆。你可以手动添加，或在对话中说「记住：……」。', 'brain', true)}</section>`}`;
}

function learning() {
  const strategies = data.learningStrategies ?? [];
  return `${pageHeader('进化中心', '记录任务实际用时，比较估时策略在留出样本上的表现。')}<div class="view-stack">${strategies.length ? `<div class="card-grid">${strategies.map(strategyCard).join('')}</div>` : `<section class="card">${empty('完成任务并填写实际用时后，LifePilot 会建立候选估时策略。', 'chart', true)}</section>`}
    <section class="card">${cardHeader('策略调整记录', 'history')}${data.learning?.length ? `<ul class="list-body">${newest(data.learning).map(item => `<li class="list-row activity-row">${toneIcon('chart', 'green')}<div class="list-content"><h3>${esc(item.title)}</h3><p class="long">${esc(item.detail)}</p><p>${esc(stamp(item.createdAt))}</p></div></li>`).join('')}</ul>` : empty('记录任务实际用时后，调整记录会显示在这里。', 'chart', true)}</section></div>`;
}

function strategyCard(strategy) {
  const status = { accepted: ['已采用', 'green'], candidate: ['候选', 'orange'], 'rolled-back': ['已回滚', 'neutral'] }[strategy.status] ?? ['待验证', 'neutral'];
  const category = strategy.category === 'general' ? '通用任务' : strategy.category === 'notice' ? '通知待办' : strategy.category;
  const error = value => Number.isFinite(value) ? `${value} 分钟` : '待验证';
  const factor = value => `${Math.round((Number(value) || 1) * 100)}%`;
  const metrics = [['基准平均误差', error(strategy.baselineError)], ['候选平均误差', error(strategy.candidateError)], ['当前估时倍率', factor(strategy.factor)], ['候选估时倍率', factor(strategy.candidate)]];
  const detail = strategy.status === 'candidate' ? (strategy.validationCount ? '候选策略需在留出样本上降低误差才会采用。' : '需要更多完成记录才能验证候选策略。') : '';
  const action = strategy.status === 'accepted' ? button('回滚策略', 'set-learning-strategy', { id: strategy.category, value: 'false', iconName: 'rotate', kind: 'small' })
    : strategy.status === 'rolled-back' ? button('重新评估', 'set-learning-strategy', { id: strategy.category, value: 'true', iconName: 'chart', kind: 'small primary' }) : '';
  return `<article class="card data-card"><div class="data-card-header">${toneIcon('chart')}<h2>${esc(category)}估时策略</h2>${chip(...status)}</div>
    <p>共 ${esc(strategy.samples)} 条样本 · ${esc(strategy.trainingCount)} 条训练 · ${esc(strategy.validationCount)} 条留出验证</p>
    <dl class="strategy-metrics">${metrics.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    ${detail ? `<p>${esc(detail)}</p>` : ''}${action ? `<div>${action}</div>` : ''}</article>`;
}

function skills() {
  const header = pageHeader('Skill 中心', '把 LifePilot 的独立技能安装到支持 Agent Skills 的宿主。');
  if (!skillCatalog) return `${header}<section class="card">${empty('正在读取 Skill 目录。', 'note')}</section>`;
  if (skillCatalog.error) return `${header}<section class="card skill-install"><p role="alert">${esc(skillCatalog.error)}</p>${button('重新读取', 'retry-skills')}</section>`;
  const cards = skillCatalog.items.map(skill => {
    const target = /^\/api\/skills\/[A-Za-z0-9_-]+\/download$/.test(skill.download) ? skill.download : '';
    const canToggle = typeof skill.enabled === 'boolean';
    const controls = `<div class="button-row">${target ? `<a class="button small skill-download" href="${esc(target)}" download>${icon('note')} 下载 Skill</a>` : ''}${canToggle ? button(skill.enabled ? '停用' : '启用', 'toggle-skill', { id: skill.id, value: String(!skill.enabled), kind: 'small' }) : ''}</div>`;
    return `<article class="card data-card"><div class="data-card-header">${toneIcon('note')}<h2>${esc(skill.name || skill.id)}</h2>${canToggle ? chip(skill.enabled ? '已启用' : '已停用', skill.enabled ? 'green' : 'neutral') : ''}</div><p>${esc(skill.description)}</p>
      ${skill.tools?.length ? `<details class="skill-details"><summary>调用工具 · ${skill.tools.length} 项</summary><ul>${skill.tools.map(tool => `<li><code>${esc(tool)}</code></li>`).join('')}</ul></details>` : ''}${controls}</article>`;
  });
  return `${header}<div class="view-stack"><section class="card skill-install">${cardHeader('安装与授权', 'plug')}<p>下载需要的 Skill，将整个技能目录放入宿主的 Skills 目录。为调用方设置该 Agent 的 <code>LIFEPILOT_SKILL_TOKEN</code>，并在 LifePilot 服务端限定其工具权限。</p></section>${cards.length ? `<div class="card-grid">${cards.join('')}</div>` : `<section class="card">${empty('服务尚未提供可下载的 Skill。')}</section>`}</div>`;
}

async function loadSkillCatalog() {
  if (skillCatalog || skillCatalogLoading || !data) return;
  skillCatalogLoading = true;
  try {
    const result = await request('/api/skills');
    skillCatalog = { items: Array.isArray(result.skills) ? result.skills : [] };
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else skillCatalog = { error: error.message };
  } finally {
    skillCatalogLoading = false;
    if (route === 'skills') render();
  }
}

const connectorIcons = { gmail: 'note', 'google-tasks': 'tasks', notion: 'note', feishu: 'chat', github: 'tasks', mcp: 'plug' };

function integrationSetup(id) { return onboardingProviders?.get(id); }

function consumeConnectionLink() {
  const url = new URL(location.href);
  const requested = url.searchParams.get('connect');
  const connected = url.searchParams.get('connected');
  const failed = url.searchParams.get('connectError');
  if (requested || connected || failed) {
    for (const key of ['connect', 'connected', 'connectError']) url.searchParams.delete(key);
    history.replaceState(history.state, '', url);
  }
  if (connected && integrationSetup(connected)?.configured) showToast(`${integrationSetup(connected).name}授权已保存。`);
  if (failed && integrationSetup(failed)) showToast(`${integrationSetup(failed).name}授权未完成，可在配置中重试。`, true);
  if (!requested || dialog.open) return;
  const provider = integrationSetup(requested);
  if (provider) {
    const trigger = app.querySelector(`[data-action="configure-integration"][data-id="${CSS.escape(requested)}"]`);
    openIntegrationSetup(requested, trigger);
  } else showToast('当前工作台未提供该应用的连接配置。', true);
}

async function loadIntegrationSetup() {
  if (!data || route !== 'integrations' || onboardingLoading || onboardingProviders || onboardingLoadError) return;
  if (data.mode !== 'personal') {
    onboardingProviders = new Map();
    consumeConnectionLink();
    return;
  }
  onboardingLoading = true;
  try {
    const result = await request('/api/onboarding/integrations');
    hasIcloudSetup = result.icloudSetup === true;
    onboardingProviders = new Map((Array.isArray(result.providers) ? result.providers : [])
      .filter(provider => typeof provider?.id === 'string' && /^[a-z][a-z0-9-]{0,50}$/.test(provider.id) && typeof provider.name === 'string')
      .map(provider => [provider.id, provider]));
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else if (error.status === 404 || error.status === 403) onboardingProviders = new Map();
    else onboardingLoadError = true;
  } finally {
    onboardingLoading = false;
  }
  if (data && route === 'integrations') {
    render();
    if (onboardingProviders) consumeConnectionLink();
  }
}

function integrationFields(provider, mode) {
  const source = mode === 'oauth' ? provider.oauthFields : provider.fields;
  return (Array.isArray(source) ? source : []).filter(item => typeof item?.key === 'string' && /^[A-Za-z][\w-]{0,90}$/.test(item.key) && typeof item.label === 'string');
}

function trustedSetupUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : undefined;
  } catch { return undefined; }
}

function oauthDestination(id, value) {
  const target = trustedSetupUrl(value);
  if (!target || ['client_secret', 'app_secret', 'access_token', 'refresh_token'].some(key => target.searchParams.has(key))) return undefined;
  if (id === 'feishu' && target.origin === 'https://accounts.feishu.cn' && target.pathname === '/open-apis/authen/v1/authorize') return target.href;
  if (['gmail', 'google-tasks'].includes(id) && target.origin === 'https://accounts.google.com' && target.pathname === '/o/oauth2/v2/auth') return target.href;
  return undefined;
}

function openIntegrationSetup(id, trigger, mode) {
  const provider = integrationSetup(id);
  if (!provider) return;
  onboardingMode = mode ?? (provider.primary === 'oauth' ? 'oauth' : 'credential');
  openDialog('configure-integration', id, trigger);
}

function integrationSetupDialog(provider) {
  const oauth = onboardingMode === 'oauth';
  const oauthName = provider.id === 'feishu' ? '飞书' : 'Google';
  const credentialMode = provider.id === 'feishu' ? '已有访问令牌' : '已有凭据';
  const options = (provider.primary === 'oauth' || integrationFields(provider, 'oauth').length) && integrationFields(provider, 'credential').length
    ? `<div class="calendar-tabs connection-modes" aria-label="连接方式">${[['oauth', `${oauthName} 授权`], ['credential', credentialMode]].map(([mode, label]) => `<button type="button" class="segmented-button" data-action="connection-mode" data-value="${mode}" aria-pressed="${onboardingMode === mode}">${label}</button>`).join('')}</div>` : '';
  const help = (Array.isArray(provider.help) ? provider.help : []).flatMap(item => {
    const url = trustedSetupUrl(item?.url);
    return url && typeof item.label === 'string' ? [`<a class="text-button" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(item.label)}</a>`] : [];
  }).join('');
  const redirect = oauth && provider.redirectUri ? `<div class="connection-redirect">${field('授权回调地址', 'redirect-display', provider.redirectUri, { readonly: true })}${button('复制地址', 'copy-redirect-uri', { kind: 'small' })}</div>` : '';
  const fields = integrationFields(provider, onboardingMode).map(item => field(item.label, item.key, '', {
    type: item.secret ? 'password' : 'text', required: !item.optional, maxlength: 4096, autocomplete: 'off', spellcheck: 'false',
    ...(!item.secret && item.placeholder && { placeholder: item.placeholder }),
  })).join('');
  const introduction = oauth ? provider.oauthHelp : provider.description;
  return [`配置 ${provider.name}`, `${options}${introduction ? `<p class="list-meta connection-instructions">${esc(introduction)}</p>` : ''}${redirect}
    ${help ? `<div class="connection-links">${help}</div>` : ''}<div class="connection-fields">${fields}</div>`, oauth ? `前往 ${oauthName} 授权` : '保存配置'];
}

async function submitIntegrationSetup(form, values) {
  const provider = integrationSetup(dialogId);
  if (!provider || submitting || pendingChat) return;
  const oauth = onboardingMode === 'oauth';
  const fields = integrationFields(provider, onboardingMode);
  const credentials = Object.fromEntries(fields.flatMap(field => {
    const value = values[field.key]?.trim();
    return value ? [[field.key, value]] : [];
  }));
  const secrets = fields.filter(field => field.secret).map(field => credentials[field.key]).filter(Boolean);
  for (const input of form.querySelectorAll('input[type="password"]')) input.value = '';
  const controls = [...form.querySelectorAll('button, input')];
  controls.forEach(control => { control.disabled = true; });
  submitting = true;
  stateVersion++;
  let saved = false;
  try {
    const result = await request(`/api/onboarding/integrations/${encodeURIComponent(provider.id)}`, 'POST', { credentials, ...(oauth && { oauth: true }) });
    if (oauth) {
      const destination = oauthDestination(provider.id, result.authorizationUrl);
      if (!destination) throw new Error('未取得有效的授权地址。');
      closeDialog();
      location.assign(destination);
      return;
    }
    if (result.configured !== true) throw new Error('服务未确认配置已保存。');
    saved = true;
    closeDialog();
    onboardingProviders = undefined;
    onboardingLoadError = false;
    showToast(`${provider.name}配置已保存。`);
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else {
      const safe = secrets.reduce((message, secret) => message.replaceAll(secret, '［已隐藏］'), error.message);
      showError(form, new Error(safe));
    }
  } finally {
    submitting = false;
    controls.forEach(control => { control.disabled = false; });
    if (form.isConnected && !saved) form.querySelector('input[type="password"]')?.focus();
  }
  if (saved) {
    await refresh();
    if (data && route === 'integrations') render();
  }
}

function integrations() {
  const cards = (data.integrations ?? []).map(item => {
    const calendar = calendarProviders.get(item.id);
    const setup = integrationSetup(item.id);
    const configured = item.configured || setup?.configured;
    const list = (item.actions ?? []).map(action => `<li>${esc(typeof action === 'string' ? action : action.label ?? action.name ?? action.description)}</li>`).join('');
    const sync = calendar && item.configured ? button(`同步 ${calendar}`, 'sync-calendar', { id: item.id, iconName: 'rotate', kind: 'small' }) : '';
    const configure = hasIcloudSetup && item.id === 'icloud-calendar'
      ? '<a class="button small" href="/calendar-connect/">连接或选择 Apple 日历</a>'
      : setup ? button('配置', 'configure-integration', { id: setup.id, iconName: 'settings', kind: 'small' }) : '';
    return `<article class="card data-card"><div class="data-card-header">${toneIcon(calendar ? 'calendar' : connectorIcons[item.id] ?? 'plug', configured ? 'green' : '')}<h2>${esc(item.name)}</h2>${chip(configured ? '已配置' : item.issue ? '配置有误' : '待配置', configured ? 'green' : item.issue ? 'orange' : 'neutral')}</div>${item.description ? `<p>${esc(item.description)}</p>` : ''}${item.issue ? `<p>${esc(item.issue)}</p>` : ''}${list ? `<ul>${list}</ul>` : ''}${sync || configure ? `<div class="button-row">${configure}${sync}</div>` : ''}</article>`;
  });
  const model = data.model ?? {};
  const modelCard = `<article class="card data-card"><div class="data-card-header">${toneIcon('sparkle', model.configured ? 'green' : '')}<h2>模型连接</h2>${chip(model.configured ? '已配置' : '本地模式', model.configured ? 'green' : 'neutral')}</div><p>${esc(model.issue || (model.configured ? model.name : '配置模型后，可使用自由对话和模型驱动的工具调用。'))}</p></article>`;
  const retry = onboardingLoadError ? `<div class="connection-load-error"><p role="alert">暂时无法加载应用连接配置。</p>${button('重试', 'retry-onboarding', { kind: 'small' })}</div>` : '';
  return `${pageHeader('应用连接', onboardingProviders?.size ? '在个人工作台中连接应用，查看工具和同步状态。' : '查看第三方工具和日历同步状态。')}${retry}<div class="card-grid">${modelCard}${cards.join('')}</div>`;
}

function activity() {
  const approvals = data.approvals ?? [];
  return `${pageHeader('执行与授权', '确认敏感操作，查看已执行的动作并撤销支持回退的操作。')}<div class="view-stack"><section class="card">${cardHeader('操作审批', 'shield', chip(`${pendingApprovals().length} 项待确认`, pendingApprovals().length ? 'orange' : 'neutral'))}${approvalRows(approvals)}</section><section class="card">${cardHeader('执行记录', 'history')}${activityRows(data.activity)}</section></div>`;
}

function notices() {
  return `${pageHeader('通知中心', '查看每日简报、任务提醒和排期风险。', button('生成今日简报', 'briefing', { iconName: 'note', kind: 'primary' }))}<section class="card">${cardHeader('全部通知', 'bell', chip(`${unreadNotices().length} 条未读`, unreadNotices().length ? 'blue' : 'neutral'))}${noticeRows(data.notices)}</section>`;
}

function settings() {
  const profile = { ...data.profile, ...formSnapshot.settings };
  const weekdays = profile.weekdays ?? [1, 2, 3, 4, 5];
  return `${pageHeader('个人设置', '配置称呼、时区、可用工作时间和每日简报时间。')}<section class="card">${cardHeader('日程与偏好', 'settings')}
    <form data-form="settings" class="settings-form"><div class="field-grid">
    ${field('称呼', 'name', profile.name, { required: true, maxlength: 40 })}
    ${field('时区', 'timeZone', profile.timeZone, { required: true, maxlength: 90, placeholder: 'Asia/Shanghai' })}
    ${field('工作开始', 'workStart', profile.workStart, { type: 'time', required: true })}
    ${field('工作结束', 'workEnd', profile.workEnd, { type: 'time', required: true })}
    ${field('午休开始', 'lunchStart', profile.lunchStart, { type: 'time' })}
    ${field('午休结束', 'lunchEnd', profile.lunchEnd, { type: 'time' })}
    ${field('每日简报时间', 'briefingTime', profile.briefingTime, { type: 'time', required: true })}
    ${field('单次专注时长（分钟）', 'focusBlockMinutes', profile.focusBlockMinutes, { type: 'number', required: true, min: 15, max: 180 })}
    ${field('晚间复盘（可选）', 'eveningTime', profile.eveningTime, { type: 'time' })}${field('周日总结（可选）', 'weeklyTime', profile.weeklyTime, { type: 'time' })}
    ${field('勿扰开始（可跨日）', 'quietStart', profile.quietStart, { type: 'time' })}${field('勿扰结束', 'quietEnd', profile.quietEnd, { type: 'time' })}
    <label class="check-field wide"><input type="checkbox" name="silenceSchoolHolidays"${profile.silenceSchoolHolidays ? ' checked' : ''}> 已设置的学校假期保持提醒静默</label>
    ${field('偏好专注开始', 'preferredFocusStart', profile.preferredFocusStart, { type: 'time' })}
    ${field('偏好专注结束', 'preferredFocusEnd', profile.preferredFocusEnd, { type: 'time' })}
    <div class="field wide"><span>工作日</span><div class="weekdays" role="group" aria-label="工作日">${[['周一', 1], ['周二', 2], ['周三', 3], ['周四', 4], ['周五', 5], ['周六', 6], ['周日', 0]].map(([label, value]) => `<label><input type="checkbox" name="weekdays" value="${value}"${weekdays.includes(value) ? ' checked' : ''}>${label}</label>`).join('')}</div></div>
    </div><p class="form-error" role="alert" hidden></p><div class="form-actions"><button class="button primary" type="submit">保存设置</button></div></form></section>`;
}

const views = { overview, chat, intake, calendar, schedule, tasks, goals, sandbox, memory, learning, skills, integrations, activity, notices, settings };

function workbenchActions(unread) {
  const mode = data.mode ?? 'local';
  const scope = mode === 'demo' ? chip('演示模式') : mode === 'personal' ? chip('个人模式', 'neutral') : data.demo ? chip('示例数据', 'neutral') : '';
  const theme = activeTheme() === 'dark' ? iconButton('切换到亮色主题', 'sun', 'theme') : iconButton('切换到暗色主题', 'moon', 'theme');
  return `${scope}${mode === 'demo' ? iconButton('重置演示', 'rotate', 'reset-demo') : ''}${theme}<a href="#notices" class="icon-button notification-button" aria-label="通知中心${unread ? `，${unread} 条未读` : ''}" title="通知中心"${unread ? ' data-unread' : ''}>${icon('bell')}</a>`;
}

function render({ focus = false, scrollConversation = false } = {}) {
  if (!data) return;
  const log = app.querySelector('.conversation-log');
  const keepBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 20;
  const previousScroll = log?.scrollTop || 0;
  const activeId = document.activeElement?.id;
  const name = data.profile?.name || '我的工作区';
  const approvalCount = pendingApprovals().length;
  const unread = unreadNotices().length;
  app.setAttribute('aria-busy', 'false');
  app.innerHTML = `<button type="button" class="drawer-scrim${drawerOpen ? ' visible' : ''}" data-action="close-menu" aria-label="关闭导航"></button>
    <aside class="sidebar${drawerOpen ? ' drawer-open' : ''}" id="app-sidebar"><a class="brand" href="#overview" aria-label="LifePilot工作台"><span class="brand-symbol">${icon('orbit')}</span><span class="brand-copy"><strong>LifePilot</strong><small>私人 AI 助理</small></span></a><nav class="navigation" aria-label="主导航">${navigation.map(([label, links]) => `<div class="nav-group"><p class="nav-label">${label}</p>${links.map(([key, text, symbol]) => `<a class="nav-item" href="#${key}" aria-label="${text}" title="${text}"${route === key ? ' aria-current="page"' : ''}>${icon(symbol)}<span class="nav-text">${text}</span>${key === 'activity' && approvalCount ? `<span class="nav-count chip orange">${approvalCount}</span>` : ''}</a>`).join('')}</div>`).join('')}</nav><div class="sidebar-footer"><a class="profile-link" href="#settings" aria-label="个人设置" title="个人设置"${route === 'settings' ? ' aria-current="page"' : ''}><span class="avatar">${esc(name.slice(0, 1))}</span><span class="profile-copy"><span class="profile-name">${esc(name)}</span><span class="profile-label">个人设置</span></span>${icon('settings')}</a></div></aside>
    <div class="main-shell"><header class="topbar"><div class="breadcrumbs"><button type="button" class="icon-button mobile-menu" data-action="menu" aria-expanded="${drawerOpen}" aria-controls="app-sidebar" aria-label="打开导航">${icon('menu')}</button><span>工作台</span>${icon('right')}<strong>${routeLabels[route]}</strong></div><div class="topbar-actions">${route === 'overview' ? '' : `<span class="date-stamp" title="${esc(zone())}">${icon('calendar')}${esc(longDate(Date.now()))}</span>`}${workbenchActions(unread)}</div></header><main class="workspace" id="workspace" tabindex="-1">${views[route]()}</main></div>`;
  if (focus) app.querySelector('#workspace').focus();
  else if (activeId === 'quick-message' || activeId === 'chat-message') app.querySelector(`#${activeId}`)?.focus();
  const newLog = app.querySelector('.conversation-log');
  if (newLog) newLog.scrollTop = scrollConversation || keepBottom ? newLog.scrollHeight : previousScroll;
  if (route === 'calendar') void loadCalendarWindow();
  if (route === 'skills') void loadSkillCatalog();
  if (route === 'sandbox') void loadWorkload();
  if (route === 'integrations') void loadIntegrationSetup();
}

function field(label, name, value = '', attributes = {}) {
  const { type = 'text', wide = false, ...constraints } = attributes;
  const html = Object.entries(constraints).map(([key, val]) => val === true ? ` ${key}` : val === false ? '' : ` ${key}="${esc(val)}"`).join('');
  return `<label class="field${wide ? ' wide' : ''}"><span>${esc(label)}</span><input class="form-input" name="${name}" value="${esc(value)}" type="${type}"${html}></label>`;
}

function selectField(label, name, choices, selected) {
  return `<label class="field"><span>${esc(label)}</span><select class="form-input" name="${name}" aria-label="${esc(label)}">${choices.map(([value, title]) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(title)}</option>`).join('')}</select></label>`;
}

function textareaField(label, name, value, { wide = false, placeholder, maxlength = 1200 } = {}) {
  return `<label class="field${wide ? ' wide' : ''}"><span>${esc(label)}</span><textarea class="form-input" name="${name}" maxlength="${maxlength}"${placeholder ? ` placeholder="${esc(placeholder)}"` : ''}>${esc(value)}</textarea></label>`;
}

function weekdayChoices() {
  return Array.from({ length: 7 }, (_, index) => [(index + 1) % 7, weekdaysByIndex[(index + 1) % 7]]);
}

function academicDetailRow(type, row = {}) {
  const meta = type === 'slot';
  return `<div class="detail-row" data-academic-row="${type}">${meta ? `<input type="hidden" name="rowId" value="${esc(row.id)}">` : ''}
    ${field(meta ? '节次名' : '假期名称', 'rowLabel', row.label, { maxlength: 80 })}${field('开始', 'rowStart', meta ? row.start : row.startDate, { type: meta ? 'time' : 'date' })}${field('结束', 'rowEnd', meta ? row.end : row.endDate, { type: meta ? 'time' : 'date' })}${iconButton(meta ? '移除此节次' : '移除此假期', 'x', 'remove-academic-row')}</div>`;
}

function termFields(term = {}) {
  return `<div class="field-grid">${field('学期名称', 'name', term.name, { wide: true, required: true, maxlength: 120, placeholder: '例如 2026 年秋季学期' })}${field('学期开始', 'startDate', term.startDate, { type: 'date', required: true })}${field('学期结束', 'endDate', term.endDate, { type: 'date', required: true })}${field('教学周起点', 'weekAnchor', term.weekAnchor, { type: 'date' })}${field('时区', 'timeZone', term.timeZone ?? zone(), { required: true, maxlength: 90 })}</div>
    <section class="dialog-secondary"><div class="editor-heading"><h3>节次时间</h3>${button('新增节次', 'add-academic-row', { value: 'slot', iconName: 'plus', kind: 'small' })}</div><div class="detail-rows" data-academic-rows="slot">${(term.slots ?? []).map(slot => academicDetailRow('slot', slot)).join('')}</div><p class="list-meta">新建学期时留空即可使用默认节次。</p></section>
    <section class="dialog-secondary"><div class="editor-heading"><h3>假期</h3>${button('新增假期', 'add-academic-row', { value: 'holiday', iconName: 'plus', kind: 'small' })}</div><div class="detail-rows" data-academic-rows="holiday">${(term.holidays ?? []).map(holiday => academicDetailRow('holiday', holiday)).join('')}</div></section>`;
}

function courseFields(term, course = {}) {
  const weekdays = weekdayChoices().map(([value, label]) => [String(value), label]);
  const slots = [['', '填写自定义时间'], ...(term?.slots ?? []).map(slot => [slot.id, `${slot.label} · ${slot.start}–${slot.end}`])];
  const bySlot = Boolean(course.startSlotId || course.startTime == null && slots.length > 1);
  return `<input type="hidden" name="termId" value="${esc(term?.id)}"><div class="field-grid">${field('课程名称', 'title', course.title, { wide: true, required: true, maxlength: 240 })}${selectField('星期', 'weekday', weekdays, String(course.weekday ?? 1))}${selectField('课程类别', 'type', courseTypes, course.type ?? 'major')}
    ${selectField('周期', 'parity', parityOptions, course.parity ?? 'all')}${field('指定周次', 'weeks', course.weeks?.join(', '), { placeholder: '例如 1,3,5-7' })}${selectField('起始节次', 'startSlotId', slots, bySlot ? course.startSlotId ?? slots[1]?.[0] : '')}${selectField('结束节次', 'endSlotId', slots, bySlot ? course.endSlotId ?? slots[1]?.[0] : '')}
    ${field('自定义开始', 'startTime', bySlot ? '' : course.startTime, { type: 'time' })}${field('自定义结束', 'endTime', bySlot ? '' : course.endTime, { type: 'time' })}
    ${field('教师', 'instructor', course.instructor, { maxlength: 120 })}${field('教室', 'location', course.location, { maxlength: 240 })}${field('校区', 'campus', course.campus, { maxlength: 120 })}${field('提前提醒（分钟）', 'reminderMinutes', course.reminderMinutes ?? 30, { type: 'number', min: 0, max: 1440, required: true })}${textareaField('课程备注', 'notes', course.notes, { wide: true })}</div>`;
}

function exceptionFields(courses) {
  const options = courses.map(course => [course.id, course.title]);
  return `<div class="field-grid">${selectField('课程', 'courseId', options, options[0]?.[0])}${selectField('安排变更', 'type', [['cancel', '停课'], ['move', '调课'], ['add', '补课']], 'cancel')}${field('原日期或补课日期', 'date', '', { type: 'date', required: true })}${field('调至日期', 'toDate', '', { type: 'date' })}${field('新开始时间', 'startTime', '', { type: 'time' })}${field('新结束时间', 'endTime', '', { type: 'time' })}${field('地点', 'location', '', { maxlength: 240, wide: true })}<p class="list-meta wide">停课只需原日期。调课可调整日期和时间，补课填新增日期。</p></div>`;
}

function routineFields() {
  const selected = calendarDate ?? dayKey();
  const weekday = dayDate(selected).getUTCDay();
  return `<div class="field-grid">${field('安排名称', 'title', '', { required: true, wide: true, maxlength: 240, placeholder: '例如 每周家教' })}${field('起始日期', 'startDate', selected, { type: 'date', required: true })}${field('结束日期', 'endDate', '', { type: 'date' })}
    ${field('开始时间', 'startTime', '16:00', { type: 'time' })}${field('结束时间', 'endTime', '17:00', { type: 'time' })}<label class="check-field wide"><input type="checkbox" name="allDay"> 全天</label>
    <div class="field wide"><span>重复星期</span><div class="weekdays" role="group" aria-label="重复星期">${weekdayChoices().map(([value, label]) => `<label><input type="checkbox" name="routineWeekday" value="${value}"${value === weekday ? ' checked' : ''}> ${label}</label>`).join('')}</div></div>
    ${field('地点', 'location', '', { maxlength: 240 })}${field('提前提醒（分钟）', 'reminderMinutes', 30, { type: 'number', min: 0, max: 1440, required: true })}${textareaField('备注', 'notes', '', { wide: true })}</div>`;
}

function eventFields(event, kind) {
  const createDay = route === 'calendar' ? calendarDate : dayKey();
  const eventDefault = createDay ? `${createDay}T09:00` : '';
  const defaultStart = event.start ?? (kind === 'simulate' ? '' : eventDefault);
  const defaultEnd = event.end ?? (kind === 'simulate' || !createDay ? '' : `${createDay}T10:00`);
  const type = event.allDay ? 'date' : 'datetime-local';
  const extra = kind === 'simulate' ? '' : `${selectField('日程安排', 'fixed', [['fixed', '固定'], ['flexible', '灵活']], event.fixed === false ? 'flexible' : 'fixed')}${selectField('分类', 'category', Object.entries(eventCategories), event.category ?? 'general')}${field('地点', 'location', event.location, { maxlength: 200 })}${field('提醒（分钟）', 'reminderMinutes', event.reminderMinutes ?? '', { type: 'number', min: 0, max: 10080 })}${textareaField('备注', 'notes', event.notes, { wide: true })}<label class="check-field wide"><input type="checkbox" name="allDay"${event.allDay ? ' checked' : ''}> 全天</label>`;
  return `<div class="field-grid">${field('日程名称', 'title', event.title, { wide: true, required: true, maxlength: 180, placeholder: kind === 'simulate' ? '例如 临时项目会议' : '例如 小组例会' })}${field('开始时间', 'start', defaultStart, { type, required: true })}${field('结束时间', 'end', defaultEnd, { type, required: true })}${extra}<p class="list-meta wide">时间按 ${esc(zone())} 解释。</p></div>`;
}

function modalContents(kind, id) {
  if (kind === 'configure-integration') return integrationSetupDialog(integrationSetup(id));
  const task = data.tasks?.find(item => item.id === id) ?? {};
  const event = (calendarWindow?.events ?? data.events)?.find(item => item.id === id) ?? {};
  const memoryItem = data.memories?.find(item => item.id === id) ?? {};
  if (kind === 'new-term' || kind === 'edit-term') return [kind === 'new-term' ? '新建学期' : '编辑学期', termFields(data.terms?.find(item => item.id === id))];
  if (kind === 'new-course' || kind === 'edit-course') {
    const course = data.courses?.find(item => item.id === id);
    const term = course ? data.terms?.find(item => item.id === course.termId) : activeTerm();
    return [course ? '编辑课程' : '添加课程', `${courseFields(term, course)}${course ? `<div class="dialog-secondary">${button('删除课程', 'delete-course', { id, kind: 'danger small', iconName: 'trash' })}</div>` : ''}`];
  }
  if (kind === 'delete-course') return ['删除课程', `<p class="list-meta">删除「${esc(data.courses?.find(item => item.id === id)?.title)}」及其未来安排？</p>`, '删除课程'];
  if (kind === 'new-exception') return ['添加课程例外', exceptionFields((data.courses ?? []).filter(item => item.termId === activeTerm()?.id))];
  if (kind === 'new-routine') return ['添加每周固定安排', routineFields()];
  if (kind === 'publish-courses') return ['发布课程到日历', publishCourseFields(data.terms?.find(item => item.id === id)), '提交发布审批'];
  if (kind === 'reset-demo') return ['重置演示工作区', '<p class="list-meta">恢复本次演示的初始课程、日程、通知和任务。你在此演示中的修改将清除。</p>', '恢复初始数据'];
  if (kind === 'delete-event') return ['删除日程', `<p class="list-meta">删除「${esc(event.title)}」？</p>`, '删除日程'];
  if (kind === 'delete-task') return ['删除任务', `<p class="list-meta">删除「${esc(task.title)}」？</p>`, '删除任务'];
  if (kind === 'new-task' || kind === 'edit-task') {
    const choices = [['', '无关联目标'], ...(data.goals ?? []).map(goal => [goal.id, goal.title])];
    return [kind === 'edit-task' ? '编辑任务' : '新建任务', `<div class="field-grid">${field('任务名称', 'title', task.title, { wide: true, required: true, maxlength: 240, placeholder: '例如 完成项目方案初稿' })}${selectField('优先级', 'priority', Object.entries(priorityLabels), task.priority ?? 'medium')}${field('预计用时（分钟）', 'estimateMinutes', task.estimateMinutes ?? 60, { type: 'number', required: true, min: 5, max: 10080 })}${field('截止时间', 'dueAt', localInput(task.dueAt), { type: 'datetime-local' })}${selectField('关联目标', 'goalId', choices, task.goalId ?? '')}${field('地点', 'location', task.location, { wide: true, maxlength: 200 })}${textareaField('任务要求', 'requirements', task.requirements?.join('\n'), { placeholder: '每行一项', wide: true })}${textareaField('准备材料', 'materials', task.materials?.join('\n'), { placeholder: '每行一项', wide: true })}</div>${kind === 'edit-task' ? `<div class="dialog-secondary">${button('删除此任务', 'delete-task', { kind: 'danger small', iconName: 'trash', id })}</div>` : ''}`];
  }
  if (kind === 'new-event' || kind === 'edit-event') {
    const start = event.start ?? event.startAt;
    const end = event.end ?? event.endAt;
    const displayed = { ...event, start: event.allDay ? dayKey(start) : localInput(start) || undefined,
      end: event.allDay ? dayKey(Date.parse(end) - 1) : localInput(end) || undefined };
    return [kind === 'edit-event' ? '编辑日程' : '添加日程', `${eventFields(displayed, kind)}${kind === 'edit-event' ? `<div class="dialog-secondary">${button('删除此日程', 'delete-event', { kind: 'danger small', iconName: 'trash', id })}</div>` : ''}`];
  }
  if (kind === 'new-goal') return ['新建目标', `<div class="field-grid">${field('目标名称', 'title', '', { wide: true, required: true, maxlength: 180, placeholder: '例如 完成毕业设计' })}<label class="field wide"><span>描述</span><textarea class="form-input" name="description" maxlength="1000" placeholder="记录期望成果或衡量标准"></textarea></label>${field('目标时间', 'targetAt', '', { type: 'datetime-local' })}</div>`];
  if (kind === 'new-memory' || kind === 'edit-memory') return [kind === 'edit-memory' ? '编辑记忆' : '添加记忆', `<div class="field-grid">${selectField('类别', 'category', Object.entries(memoryLabels), memoryItem.category ?? 'preference')}${kind === 'edit-memory' ? selectField('来源', 'source', memorySources, memoryItem.source ?? 'user') : ''}<label class="field wide"><span>内容</span><textarea class="form-input" name="text" aria-label="内容" required maxlength="1200" placeholder="例如 每天优先安排上午的专注工作。">${esc(memoryItem.text)}</textarea></label></div>`];
  if (kind === 'complete-task') return ['完成任务', `<div class="field-grid"><p class="list-meta wide">${esc(task.title)}。实际用时会用于优化之后的排期。</p>${field('实际用时（分钟）', 'actualMinutes', task.actualMinutes ?? task.estimateMinutes ?? 60, { type: 'number', required: true, min: 1, max: 10080, wide: true })}</div>`, '记录并完成'];
  if (kind === 'remove-memory') return ['删除记忆', `<p class="list-meta">删除「${esc(memoryItem.text)}」？</p>`, '删除'];
  const item = data.activity?.find(entry => entry.id === id);
  return ['撤销操作', `<p class="list-meta">撤销「${esc(item?.title)}」？</p>`, '撤销'];
}

function openDialog(kind, id, trigger) {
  dialogAction = kind;
  dialogId = id;
  if (!dialog.open) dialogTrigger = trigger;
  const [title, fields, actionLabel = '保存'] = modalContents(kind, id);
  const form = kind === 'configure-integration' ? 'data-form="integration-setup" autocomplete="off"' : 'data-form="dialog"';
  dialog.innerHTML = `<header class="dialog-heading"><h2 id="dialog-title">${esc(title)}</h2>${iconButton('关闭', 'x', 'close-dialog')}</header><form ${form}>${fields}<p class="form-error" role="alert" hidden></p><div class="form-actions">${button('取消', 'close-dialog')}<button class="button ${kind.startsWith('delete-') || ['remove-memory', 'reset-demo'].includes(kind) ? 'danger' : 'primary'}" type="submit">${esc(actionLabel)}</button></div></form>`;
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('input:not([type="hidden"]):not([readonly]), textarea, select, button[type="submit"]')?.focus();
}

function closeDialog() {
  dialog.close();
  clearClosedDialog();
}

function clearClosedDialog() {
  if (dialog.open || !dialog.firstElementChild) return;
  dialog.replaceChildren();
  const trigger = dialogTrigger;
  dialogTrigger = undefined;
  queueMicrotask(() => {
    if (dialog.open) return;
    if (trigger?.isConnected) trigger.focus();
    else {
      const action = CSS.escape(trigger?.dataset.action ?? '');
      const id = CSS.escape(trigger?.dataset.id ?? '');
      const equivalent = action ? app.querySelector(`[data-action="${action}"]${id ? `[data-id="${id}"]` : ''}`) : null;
      (equivalent ?? app.querySelector('#workspace'))?.focus();
    }
  });
}

async function request(path, method = 'GET', payload) {
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    headers: payload === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result?.error || `请求失败（${response.status}）。`);
    error.code = result?.code;
    error.status = response.status;
    throw error;
  }
  return result;
}

function lockWorkbench() {
  if (workbenchLocked) return;
  workbenchLocked = true;
  stateVersion++;
  data = undefined;
  signature = undefined;
  onboardingProviders = undefined;
  hasIcloudSetup = false;
  onboardingLoadError = false;
  calendarWindow = undefined;
  workloadResult = undefined;
  clearIntake();
  drawerOpen = false;
  draft = '';
  pendingChat = '';
  chatError = '';
  simulation = undefined;
  formSnapshot = {};
  if (dialog.open) closeDialog();
  clearTimeout(toastTimeout);
  toast.hidden = true;
  toast.textContent = '';
  app.setAttribute('aria-busy', 'false');
  app.innerHTML = `<main class="unlock-page" id="workspace" tabindex="-1"><section class="card unlock-card" aria-labelledby="unlock-title"><div class="brand-symbol">${icon('orbit')}</div><h1 id="unlock-title">解锁LifePilot工作台</h1><p>输入工作台令牌以查看私人数据和处理待确认操作。</p><form data-form="unlock" autocomplete="off">${field('工作台令牌', 'token', '', { type: 'password', required: true, maxlength: 512, autocomplete: 'off' })}<p class="form-error" role="alert" hidden></p><button class="button primary" type="submit">解锁</button></form></section></main>`;
  app.querySelector('[name="token"]')?.focus();
}

async function unlockWorkbench(form, token) {
  if (unlocking || !token) return;
  const input = form.elements.token;
  const submit = form.querySelector('[type="submit"]');
  unlocking = true;
  input.value = '';
  input.disabled = true;
  submit.disabled = true;
  try {
    const result = await request('/api/workbench/session', 'POST', { token });
    if (result.ok !== true) throw new Error('未能解锁工作台。');
    workbenchLocked = false;
  } catch (error) {
    showError(form, error);
  } finally {
    unlocking = false;
    input.disabled = false;
    submit.disabled = false;
  }
  if (workbenchLocked) input.focus();
  else {
    app.setAttribute('aria-busy', 'true');
    app.innerHTML = '<p class="loading-app" role="status">正在加载LifePilot工作台…</p>';
    await refresh();
  }
}

function showToast(message, error = false) {
  if (!message) return;
  clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.hidden = false;
  toast.classList.toggle('error', error);
  toastTimeout = setTimeout(() => { toast.hidden = true; }, 5000);
}

function showError(form, error) {
  const element = form.querySelector('.form-error');
  if (!element) return showToast(error.message, true);
  element.textContent = error.message;
  element.hidden = false;
}

function acceptState(next) {
  const changed = JSON.stringify(next);
  if (changed === signature) return false;
  signature = changed;
  calendarWindow = undefined;
  workloadResult = undefined;
  if (data?.profile?.timeZone && data.profile.timeZone !== next.profile?.timeZone) calendarDate = undefined;
  data = next;
  return true;
}

async function refresh() {
  const isEditing = () => document.activeElement?.matches('input, textarea, select');
  if (refreshing || submitting || unlocking || workbenchLocked || dialog.open || isEditing() || document.visibilityState === 'hidden') return;
  const version = stateVersion;
  refreshing = true;
  try {
    const result = await request('/api/state');
    if (version !== stateVersion || submitting || dialog.open || isEditing()) return;
    workbenchLocked = false;
    if (acceptState(result.state ?? result)) render();
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else if (!data && !workbenchLocked) {
      app.setAttribute('aria-busy', 'false');
      app.innerHTML = `<section class="loading-app" role="alert"><h1>无法加载工作台</h1><p>${esc(error.message)}</p>${button('重试', 'refresh')}</section>`;
    }
  } finally {
    refreshing = false;
  }
}

async function mutate(path, method = 'POST', payload = {}, { message, target, onSuccess } = {}) {
  if (submitting || pendingChat) {
    showToast('请等待当前操作完成。');
    return;
  }
  submitting = true;
  stateVersion++;
  const controls = target?.matches('form') ? [...target.querySelectorAll('button')] : [target].filter(Boolean);
  controls.forEach(control => { control.disabled = true; });
  let succeeded = false;
  try {
    const result = await request(path, method, payload);
    if (result.state && !workbenchLocked) acceptState(result.state);
    onSuccess?.(result);
    showToast(message);
    succeeded = true;
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else if (target?.matches('form')) showError(target, error);
    else showToast(error.message, true);
  } finally {
    submitting = false;
    controls.forEach(control => { control.disabled = false; });
  }
  if (succeeded) render();
}

function jumpTo(page) {
  route = page;
  if (location.hash !== `#${page}`) location.hash = page;
}

async function sendChat(message) {
  if (!message || pendingChat || submitting) return;
  pendingChat = message;
  pendingSince = Date.now();
  stateVersion++;
  chatError = '';
  draft = '';
  jumpTo('chat');
  render({ scrollConversation: true });
  const liveUpdates = setInterval(refresh, 2000);
  try {
    const result = await request('/api/chat', 'POST', { message });
    if (result.state && !workbenchLocked) acceptState(result.state);
  } catch (error) {
    if (error.code === 'WORKBENCH_AUTH_REQUIRED') lockWorkbench();
    else if (!workbenchLocked) {
      chatError = error.message;
      draft = message;
      if (route !== 'chat') showToast(error.message, true);
    }
  } finally {
    clearInterval(liveUpdates);
    stateVersion++;
    pendingChat = '';
    render({ scrollConversation: true });
    if (route === 'chat') app.querySelector('#chat-message')?.focus();
  }
}

function readForm(form) { return Object.fromEntries(new FormData(form)); }

function eventPayload(values) {
  const start = toInstant(values.allDay ? `${values.start}T00:00` : values.start);
  const end = toInstant(values.allDay ? `${addDays(values.end, 1)}T00:00` : values.end);
  if (!start || !end || start >= end) throw new Error('结束时间必须晚于开始时间。');
  return { title: values.title.trim(), start, end };
}

function readAcademicRows(form, type) {
  return [...form.querySelectorAll(`[data-academic-row="${type}"]`)].flatMap(row => {
    const value = name => row.querySelector(`[name="${name}"]`)?.value.trim();
    const label = value('rowLabel');
    const start = value('rowStart');
    const end = value('rowEnd');
    if (!label && !start && !end) return [];
    if (!start || !end || start > end || (type === 'slot' && (!label || start === end))) throw new Error('请补全节次或假期，结束不能早于开始。');
    return [type === 'slot' ? { id: value('rowId') || crypto.randomUUID(), label, start, end } : { label, startDate: start, endDate: end }];
  });
}

function academicMutation(form, values) {
  const id = encodeURIComponent(dialogId ?? '');
  switch (dialogAction) {
    case 'publish-courses': {
      const eventIds = new FormData(form).getAll('eventIds');
      if (!eventIds.length || eventIds.length > 16) throw new Error('请选择 1 至 16 个课程时段。');
      return ['/api/calendar/publish-courses', 'POST', { provider: values.publishProvider, eventIds }, '课程已提交发布审批，请到执行与授权查看。'];
    }
    case 'new-term': case 'edit-term': {
      const editing = dialogAction === 'edit-term';
      const slots = readAcademicRows(form, 'slot');
      const payload = { name: values.name.trim(), startDate: values.startDate, endDate: values.endDate, timeZone: values.timeZone.trim(),
        ...(values.weekAnchor && { weekAnchor: values.weekAnchor }), ...(editing || slots.length ? { slots } : {}), holidays: readAcademicRows(form, 'holiday') };
      return [editing ? `/api/terms/${id}` : '/api/terms', editing ? 'PATCH' : 'POST', payload, '学期已保存。'];
    }
    case 'new-course': case 'edit-course': {
      const editing = dialogAction === 'edit-course';
      const bySlot = Boolean(values.startSlotId || values.endSlotId);
      if (bySlot && (!values.startSlotId || !values.endSlotId)) throw new Error('请选择完整的起止节次。');
      if (!bySlot && (!values.startTime || !values.endTime)) throw new Error('请填写起止时间或选择节次。');
      const payload = { ...values, title: values.title.trim(), weekday: Number(values.weekday), weeks: parseWeekInput(values.weeks),
        reminderMinutes: Number(values.reminderMinutes), startSlotId: values.startSlotId || null, endSlotId: values.endSlotId || null,
        startTime: bySlot ? null : values.startTime, endTime: bySlot ? null : values.endTime };
      return [editing ? `/api/courses/${id}` : '/api/courses', editing ? 'PATCH' : 'POST', payload, '课程已保存，日历已更新。'];
    }
    case 'delete-course': return [`/api/courses/${id}`, 'DELETE', {}, '课程已删除，日历已更新。'];
    case 'new-exception': {
      const fields = ['courseId', 'date', 'type', 'toDate', 'startTime', 'endTime', 'location'];
      const payload = Object.fromEntries(fields.filter(key => values[key]).map(key => [key, values[key]]));
      return ['/api/course-exceptions', 'POST', payload, '课程例外已保存，日历已更新。'];
    }
    case 'new-routine': {
      const weekdays = new FormData(form).getAll('routineWeekday').map(Number);
      if (!weekdays.length) throw new Error('请选择至少一个重复星期。');
      const payload = { title: values.title.trim(), startDate: values.startDate, ...(values.endDate && { endDate: values.endDate }), weekdays,
        allDay: Boolean(values.allDay), startTime: values.startTime, endTime: values.endTime, location: values.location, notes: values.notes, reminderMinutes: Number(values.reminderMinutes) };
      return ['/api/recurring-events', 'POST', payload, '每周安排已保存，日历已更新。'];
    }
    default: return undefined;
  }
}

function submitDialog(form, values) {
  const academic = academicMutation(form, values);
  if (academic) {
    const [path, method, payload, message] = academic;
    return mutate(path, method, payload, { target: form, message, onSuccess: closeDialog });
  }
  let path;
  let method = 'POST';
  let payload = values;
  let message = '已保存。';
  const id = encodeURIComponent(dialogId ?? '');
  switch (dialogAction) {
    case 'reset-demo':
      return mutate('/api/demo/reset', 'POST', {}, { target: form, message: '演示工作区已恢复。', onSuccess: () => { formSnapshot = {}; draft = ''; simulation = undefined; academicTermId = undefined; skillCatalog = undefined; clearIntake(); closeDialog(); } });
    case 'delete-event':
      path = `/api/events/${id}`;
      method = 'DELETE';
      payload = undefined;
      message = '日程已删除，计划已更新。';
      break;
    case 'delete-task':
      path = `/api/tasks/${id}`;
      method = 'DELETE';
      payload = undefined;
      message = '任务已删除，计划已更新。';
      break;
    case 'new-task':
    case 'edit-task':
      path = dialogAction === 'edit-task' ? `/api/tasks/${id}` : '/api/tasks';
      method = dialogAction === 'edit-task' ? 'PATCH' : 'POST';
      payload = { title: values.title.trim(), estimateMinutes: Number(values.estimateMinutes), priority: values.priority, dueAt: toInstant(values.dueAt) ?? null, goalId: values.goalId || null,
        location: values.location.trim(), requirements: values.requirements.split('\n').map(item => item.trim()).filter(Boolean), materials: values.materials.split('\n').map(item => item.trim()).filter(Boolean) };
      message = '任务已保存，计划已更新。';
      break;
    case 'new-event':
    case 'edit-event':
      path = dialogAction === 'edit-event' ? `/api/events/${id}` : '/api/events';
      method = dialogAction === 'edit-event' ? 'PATCH' : 'POST';
      payload = { ...eventPayload(values), allDay: Boolean(values.allDay), fixed: values.fixed !== 'flexible', category: values.category, location: values.location.trim(), notes: values.notes.trim(), ...(values.reminderMinutes !== '' && { reminderMinutes: Number(values.reminderMinutes) }) };
      message = '日程已保存，计划已更新。';
      break;
    case 'new-goal':
      path = '/api/goals';
      payload = { ...values, title: values.title.trim(), targetAt: toInstant(values.targetAt) };
      break;
    case 'new-memory': case 'edit-memory':
      path = dialogAction === 'edit-memory' ? `/api/memories/${id}` : '/api/memories';
      method = dialogAction === 'edit-memory' ? 'PATCH' : 'POST';
      payload = { category: values.category, text: values.text.trim(), source: values.source ?? 'user' };
      message = '记忆已保存。';
      break;
    case 'complete-task':
      path = `/api/tasks/${id}`;
      method = 'PATCH';
      payload = { status: 'done', actualMinutes: Number(values.actualMinutes) };
      message = '已完成任务并记录实际用时。';
      break;
    case 'remove-memory':
      path = `/api/memories/${id}`;
      method = 'DELETE';
      payload = undefined;
      message = '记忆已删除。';
      break;
    case 'undo':
      path = `/api/activity/${id}/undo`;
      payload = {};
      message = '操作已撤销。';
      break;
    default:
      return;
  }
  return mutate(path, method, payload, { message, target: form, onSuccess: closeDialog });
}

document.addEventListener('submit', event => {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  const values = readForm(form);
  const kind = form.dataset.form;
  const errorDisplay = form.querySelector('.form-error');
  if (errorDisplay) errorDisplay.hidden = true;
  try {
    if (kind === 'unlock') unlockWorkbench(form, values.token);
    else if (kind === 'integration-setup') void submitIntegrationSetup(form, values);
    else if (kind === 'intake-parse') void parseIntake(form, values);
    else if (kind === 'intake-apply') applyIntake(form, values);
    else if (kind === 'chat') sendChat(values.message.trim());
    else if (kind === 'dialog') submitDialog(form, values);
    else if (kind === 'simulate') {
      formSnapshot.simulate = values;
      mutate('/api/simulate', 'POST', eventPayload(values), { target: form, onSuccess: result => { simulation = result; } });
    } else if (kind === 'simulate-new-task') {
      formSnapshot[kind] = values;
      mutate('/api/simulate', 'POST', { newTask: { title: values.title, estimateMinutes: Number(values.estimateMinutes),
        priority: values.priority, dueAt: toInstant(values.dueAt), goalId: values.goalId || null } }, { onSuccess: result => { simulation = result; }, target: form });
    } else if (kind === 'simulate-task') {
      formSnapshot[kind] = values;
      const payload = { taskId: values.taskId, priority: values.priority, dueAt: toInstant(values.dueAt) ?? null, estimateMinutes: Number(values.estimateMinutes) };
      mutate('/api/simulate', 'POST', payload, { target: form, onSuccess: result => { simulation = result; } });
    } else if (kind === 'settings') {
      const weekdays = new FormData(form).getAll('weekdays').map(Number);
      if (!weekdays.length) throw new Error('请至少选择一个工作日。');
      if (values.workStart >= values.workEnd) throw new Error('工作结束时间必须晚于开始时间。');
      if (Boolean(values.lunchStart) !== Boolean(values.lunchEnd) || (values.lunchStart && values.lunchStart >= values.lunchEnd)) throw new Error('请填写完整的午休时段，且结束时间必须晚于开始时间。');
      if (Boolean(values.preferredFocusStart) !== Boolean(values.preferredFocusEnd) || (values.preferredFocusStart && values.preferredFocusStart >= values.preferredFocusEnd)) throw new Error('请填写完整的偏好专注时段，且结束时间必须晚于开始时间。');
      if (Boolean(values.quietStart) !== Boolean(values.quietEnd)) throw new Error('请填写完整的勿扰时段。');
      const payload = { ...values, name: values.name.trim(), timeZone: values.timeZone.trim(), weekdays, focusBlockMinutes: Number(values.focusBlockMinutes), silenceSchoolHolidays: Boolean(values.silenceSchoolHolidays) };
      mutate('/api/profile', 'PATCH', payload, { target: form, message: '设置已保存，计划已更新。', onSuccess: () => { delete formSnapshot.settings; } });
    }
  } catch (error) {
    showError(form, error);
  }
});

document.addEventListener('input', event => {
  const form = event.target.closest('[data-form]');
  const kind = form?.dataset.form;
  if (kind === 'chat') draft = event.target.value;
  else if (kind === 'intake-parse' && ['text', 'kind'].includes(event.target.name)) intakeDraft[event.target.name] = event.target.value;
  else if (kind === 'intake-apply' && event.target.name) intakeEdits[event.target.name] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
  else if (kind === 'simulate' || kind === 'simulate-new-task' || (kind === 'simulate-task' && event.target.name !== 'taskId')) formSnapshot[kind] = readForm(form);
  else if (kind === 'settings') formSnapshot.settings = { ...readForm(form), weekdays: new FormData(form).getAll('weekdays').map(Number), silenceSchoolHolidays: form.elements.silenceSchoolHolidays.checked };
});

document.addEventListener('change', event => {
  if (event.target.name === 'publishProvider') {
    for (const input of event.target.form.querySelectorAll('[name="eventIds"]')) {
      input.disabled = input.dataset.published.split(',').includes(event.target.value);
      if (input.disabled) input.checked = false;
    }
    return;
  }
  if (event.target.name === 'file' && event.target.form?.dataset.form === 'intake-parse') {
    intakeFile = event.target.files[0];
    render();
    return;
  }
  if (event.target.name === 'academicTerm') {
    academicTermId = event.target.value;
    render();
    app.querySelector('[name="academicTerm"]')?.focus();
    return;
  }
  if (event.target.name === 'allDay' && ['new-event', 'edit-event'].includes(dialogAction) && event.target.form?.dataset.form === 'dialog') {
    for (const [name, clock] of [['start', '09:00'], ['end', '10:00']]) {
      const input = event.target.form.elements[name];
      const key = input.value.slice(0, 10);
      input.value = '';
      input.type = event.target.checked ? 'date' : 'datetime-local';
      input.value = key ? (event.target.checked ? key : `${key}T${clock}`) : '';
    }
    return;
  }
  if (event.target.name !== 'taskId' || event.target.form?.dataset.form !== 'simulate-task') return;
  scenarioTaskId = event.target.value;
  delete formSnapshot['simulate-task'];
  simulation = undefined;
  render();
  app.querySelector('[data-form="simulate-task"] [name="taskId"]')?.focus();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target.id === 'chat-message') {
    event.preventDefault();
    event.target.form.requestSubmit();
  }
  if (event.key === 'Escape' && drawerOpen) {
    drawerOpen = false;
    render();
    app.querySelector('.mobile-menu')?.focus();
  }
});

document.addEventListener('click', event => {
  if (event.target.closest('.skip-link')) {
    const workspace = app.querySelector('#workspace');
    if (workspace) {
      event.preventDefault();
      workspace.focus();
    }
    return;
  }
  const trigger = event.target.closest('[data-action]');
  if (!trigger) {
    if (drawerOpen && event.target.closest('.sidebar a')) {
      drawerOpen = false;
      if (event.target.closest('a').hash === location.hash) render();
    }
    return;
  }
  const { action, id, value } = trigger.dataset;
  const encoded = encodeURIComponent(id ?? '');
  switch (action) {
    case 'menu':
    case 'close-menu':
      drawerOpen = action === 'menu' && !drawerOpen;
      render();
      if (drawerOpen) app.querySelector('.sidebar [aria-current="page"], .sidebar .brand')?.focus();
      else app.querySelector('.mobile-menu')?.focus();
      break;
    case 'refresh': refresh(); break;
    case 'close-dialog':
      if (!submitting || dialogAction !== 'configure-integration') closeDialog();
      break;
    case 'theme':
      themeChoice = activeTheme() === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('lifepilot-theme', themeChoice); } catch { /* A browser may disable storage. */ }
      applyTheme();
      render();
      app.querySelector('[data-action="theme"]')?.focus();
      break;
    case 'new-task': case 'edit-task': case 'new-event': case 'edit-event': case 'new-goal': case 'new-memory': case 'edit-memory': case 'remove-memory': case 'undo': case 'delete-event': case 'delete-task': case 'reset-demo':
    case 'new-term': case 'edit-term': case 'new-course': case 'edit-course': case 'delete-course': case 'new-exception': case 'new-routine': case 'publish-courses':
      openDialog(action, id, trigger);
      break;
    case 'go-intake':
      intakeDraft.kind = value;
      jumpTo('intake');
      break;
    case 'clear-intake-file':
      intakeFile = undefined;
      render();
      break;
    case 'example-intake':
      intakeDraft = { kind: 'notice', text: `项目展示报名材料提交\n截止时间：${addDays(dayKey(), 3)} 18:00\n地点：实训楼 A302\n要求：提交项目计划书，准备现场演示。\n准备材料：项目计划书、展示视频。` };
      intakeFile = undefined;
      render();
      break;
    case 'add-academic-row': {
      const rows = dialog.querySelector(`[data-academic-rows="${value}"]`);
      rows?.insertAdjacentHTML('beforeend', academicDetailRow(value));
      rows?.lastElementChild?.querySelector('[name="rowLabel"]')?.focus();
      break;
    }
    case 'remove-academic-row': trigger.closest('[data-academic-row]')?.remove(); break;
    case 'retry-skills': skillCatalog = undefined; render(); break;
    case 'workload-days': workloadDays = Number(value); render(); break;
    case 'toggle-skill':
      mutate(`/api/skills/${encoded}`, 'PATCH', { enabled: value === 'true' }, { target: trigger, message: 'Skill 状态已更新。', onSuccess: result => { skillCatalog = { items: result.skills }; } });
      break;
    case 'set-learning-strategy': {
      const enabled = value === 'true';
      mutate(`/api/learning/${encoded}`, 'PATCH', { enabled }, { target: trigger, message: enabled ? '估时策略已重新评估。' : '估时策略已回滚。' });
      break;
    }
    case 'configure-integration': openIntegrationSetup(id, trigger); break;
    case 'connection-mode':
      if (value === 'oauth' || value === 'credential') openIntegrationSetup(dialogId, undefined, value);
      break;
    case 'copy-redirect-uri': {
      const input = dialog.querySelector('[name="redirect-display"]');
      if (!input) break;
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(input.value).then(() => showToast('已复制授权回调地址。'), () => { input.focus(); input.select(); });
      else { input.focus(); input.select(); }
      break;
    }
    case 'retry-onboarding':
      onboardingLoadError = false;
      void loadIntegrationSetup();
      break;
    case 'task-status': {
      const item = data.tasks?.find(task => task.id === id);
      if (item?.status === 'done') mutate(`/api/tasks/${encoded}`, 'PATCH', { status: 'todo' }, { target: trigger, message: '任务已重新打开。' });
      else if (item) openDialog('complete-task', id, trigger);
      break;
    }
    case 'rebuild': mutate('/api/plan/rebuild', 'POST', {}, { target: trigger, message: '计划已重新生成。' }); break;
    case 'briefing': mutate('/api/briefing', 'POST', {}, { target: trigger, message: '今日简报已生成。' }); break;
    case 'sync-calendar': {
      const calendar = calendarProviders.get(id);
      if (calendar) mutate(`/api/integrations/${id}/sync`, 'POST', {}, { target: trigger, message: `${calendar}已同步。` });
      break;
    }
    case 'read-notice': mutate(`/api/notices/${encoded}/read`, 'POST', {}, { target: trigger }); break;
    case 'approve-approval': case 'reject-approval':
      mutate(`/api/approvals/${encoded}`, 'POST', { decision: action === 'approve-approval' ? 'approve' : 'reject' }, { target: trigger, message: '审批决定已保存。' });
      break;
    case 'calendar-previous': case 'calendar-next': case 'today': case 'select-day':
      calendarDate = action === 'today' ? dayKey() : action === 'select-day' ? value : shiftCalendar(action === 'calendar-previous' ? -1 : 1);
      render();
      (app.querySelector(`.calendar-cell[data-value="${calendarDate}"]`) ?? app.querySelector(`[data-action="${action}"]`))?.focus();
      break;
    case 'calendar-view':
      calendarView = value;
      render();
      app.querySelector('.calendar-tabs [aria-pressed="true"]')?.focus();
      break;
    case 'filter-tasks':
      taskFilter = value;
      render();
      app.querySelector('.segmented-button[aria-pressed="true"]')?.focus();
      break;
    case 'simulation-mode':
      scenarioMode = value;
      simulation = undefined;
      render();
      app.querySelector('.segmented-button[aria-pressed="true"]')?.focus();
      break;
    case 'prompt': sendChat(value); break;
  }
});

dialog.addEventListener('close', clearClosedDialog);
dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
window.addEventListener('hashchange', () => {
  route = currentRoute();
  drawerOpen = false;
  window.scrollTo(0, 0);
  render({ focus: !pendingChat });
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
refresh();
setInterval(refresh, 12000);
