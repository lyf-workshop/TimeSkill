import { esc, ico } from '../components/ui.mjs';

const path = '/api/timeagent/external-planning';
const zone = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dueText = value => !value ? '无截止时间' : /^\d{4}-\d{2}-\d{2}$/.test(value)
  ? value + ' 截止' : zone.format(new Date(value)) + ' 截止（北京时间）';
const when = (start, end) => start.slice(5, 10).replace('-', '/') + '　' + start.slice(11) + '–' + end.slice(11);
const option = (value, label, current) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
const button = (id, label, primary = false) => `<button type="button" class="btn${primary ? ' primary' : ''}" data-external-act="${id}">${esc(label)}</button>`;
const connect = provider => `<a class="text-link" href="#connections/${encodeURIComponent(provider)}">管理应用连接 →</a>`;
let session;
let revisit = false;

export function revisitExternalPlanning() { revisit = true; }

export function externalPlanningPage(personal) {
  if (!personal) return `<section class="panel external-intro"><h2>${ico('calendar',20)}从外部任务安排日程</h2>
    <p>连接个人工作台后，可以从飞书或 Google Tasks 读取待办，为它找一段空闲时间。</p>
    <a class="btn primary" href="#install">连接个人工作台</a></section>`;
  return '<div data-external-planning></div>';
}

function newSession(key, provider) {
  return { key, provider, status: null, target: 'local', calendars: null, calendarId: '', minutes: 30, tasks: null,
    next: '', selected: null, slots: null, proposal: null, busy: '', error: '', node: null };
}

function planCard(s) {
  if (!s.selected) return '';
  const task = s.selected;
  const cal = s.target !== 'icloud-calendar' ? '' : s.calendars?.length
    ? `<label class="field">iCloud 日历<select data-external-field="calendarId">${s.calendars.map(c => option(c.calendarId,c.name,s.calendarId)).join('')}</select></label>`
    : `<p>${s.calendars ? '没有可写的 iCloud 日历。' : '请读取可写的 iCloud 日历。'} ${button('icloud','读取日历')}</p>`;
  const choices = s.slots == null ? '' : !s.slots.length ? '<p class="external-note">未来七天内没有符合时长且早于截止时间的空档。</p>'
    : `<fieldset class="external-slots"><legend>可用时段（北京时间）</legend>${s.slots.map((slot, i) =>
      `<label><input type="radio" name="external-slot" value="${esc(slot.start)}" ${(s.slot || s.slots[0].start) === slot.start ? 'checked' : ''}>
        <span>${esc(when(slot.start, slot.end))}</span></label>`).join('')}</fieldset>${button('prepare', '预览日程', true)}`;
  const canFind = s.target !== 'icloud-calendar' || !!s.calendarId;
  return `<section class="panel external-card"><h2>${ico('clock',18)}安排时间</h2>
    <div class="external-selected"><strong>${esc(task.title)}</strong><small>${esc(dueText(task.due))}</small></div>
    <div class="external-fields"><label class="field">目标日历<select data-external-field="target">${s.status.targets.map(t => option(t.id,t.name,s.target)).join('')}</select></label>
      ${cal}<label class="field">需要时长<select data-external-field="minutes">${[15,30,45,60,90,120].map(n => option(String(n), n + ' 分钟', String(s.minutes))).join('')}</select></label></div>
    ${canFind ? button('slots','查找空档', !s.slots) : ''}
    ${choices}</section>`;
}

function confirmation(s) {
  const p = s.proposal, plan = p.plan;
  const status = { pending:'待确认', approved:'已安排', rejected:'已取消', executing:'正在写入', failed:'写入失败', uncertain:'结果待核对', undoing:'正在撤销', undone:'已撤销' };
  return `<section class="panel external-card"><h2>${ico('calendar',19)}${esc(status[p.status] || p.status)}</h2>
    <h3>${esc(plan.title)}</h3><dl class="external-facts"><dt>来源</dt><dd>${esc(plan.sourceName)}</dd>
    <dt>截止</dt><dd>${esc(dueText(plan.due))}</dd><dt>写入日历</dt><dd>${esc(plan.targetName)}</dd>
    ${plan.eventTitle && plan.eventTitle !== plan.title ? `<dt>日程标题</dt><dd>${esc(plan.eventTitle)}</dd>` : ''}
    <dt>安排时段</dt><dd>${esc(when(plan.start,plan.end))}（北京时间）</dd></dl>
    <p>${esc(p.failure || (p.status === 'pending' ? '确认后创建这段日历安排，原任务仍保留在来源应用。' : p.message))}</p>
    <div class="external-actions">${p.status === 'pending' ? button('approve','确认写入日历',true) + button('reject','取消提案') : button('again','继续安排')}
    <a class="text-link" href="#approvals/${encodeURIComponent(p.approvalId)}">查看审批记录 →</a></div></section>`;
}

function currentControl(node) {
  const active = document.activeElement;
  if (!node?.contains(active)) return;
  for (const attr of ['data-external-act','data-external-field']) {
    if (active.hasAttribute(attr)) return '[' + attr + '="' + CSS.escape(active.getAttribute(attr)) + '"]';
  }
  if (active.matches('input[type="radio"]')) return 'input[name="' + CSS.escape(active.name) + '"][value="' + CSS.escape(active.value) + '"]';
}

function draw(s, previous = currentControl(s.node)) {
  if (!s.node?.isConnected) return;
  const status = s.status;
  let html = '';
  if (!status) html = s.busy ? '' : button('status','重新检查连接');
  else if (s.proposal) html = confirmation(s);
  else {
    const source = status.sources.find(p => p.id === s.provider);
    const rows = (s.tasks || []).map((task,i) => `<label class="external-task"><input type="radio" name="external-task" value="${i}"
      ${s.selected?.id === task.id ? 'checked' : ''}><span><strong>${esc(task.title)}</strong><small>${esc(dueText(task.due))}</small></span></label>`).join('');
    html = `<div class="external-grid"><section class="panel external-card"><h2>${ico('tasks',18)}选择已有任务</h2>
      <label class="field">来源应用<select data-external-field="provider">${status.sources.map(p => option(p.id, p.name + (p.configured ? '' : '（未连接）'),s.provider)).join('')}</select></label>
      ${source?.configured ? `<div class="external-actions">${button('tasks',s.tasks ? '刷新任务' : '读取任务',!s.tasks)}${connect(s.provider)}</div>`
        : `<p>请先连接${esc(source?.name || '任务应用')}。</p><div class="external-actions">${connect(s.provider)}${button('status','重新检查连接')}</div>`}
      ${s.tasks ? `<fieldset class="external-task-list"><legend>未完成任务</legend>${rows || '<p class="external-note">本页没有未完成的任务。</p>'}</fieldset>` : ''}
      ${s.next ? button('more','读取下一页') : ''}</section>${planCard(s)}</div>`;
  }
  s.node.innerHTML = `<div class="external-workflow">${s.error ? `<p class="external-error" role="alert">${esc(s.error)}</p>` : ''}
    ${s.busy ? `<p class="external-note" role="status">${esc(s.busy)}</p>` : ''}<fieldset class="external-body" ${s.busy ? 'disabled' : ''}>${html}</fieldset></div>`;
  if (s.pendingAction) {
    const button = s.node.querySelector('[data-external-act="' + CSS.escape(s.pendingAction) + '"]');
    if (button) { button.setAttribute('aria-busy','true'); button.dataset.pending = ''; }
  } else if (previous && document.activeElement === document.body) {
    const control = s.node.querySelector(previous) || s.node.querySelector('.external-actions .btn, .external-body .btn');
    control?.focus({preventScroll:true});
  }
}

async function execute(s, action, context) {
  if (s.busy) return;
  const node = s.node, previous = currentControl(node);
  const task = s.selected;
  const args = { provider: s.provider, taskId: task?.id, pageToken: task?.pageToken, target: s.target,
    calendarId: s.calendarId, minutes: s.minutes, start: s.slot || s.slots?.[0]?.start };
  const request = (operation, data = {}) => context.request(path, { operation, ...data });
  s.busy = { status:'正在检查连接…', tasks:'正在读取任务…', more:'正在读取下一页…', icloud:'正在读取日历…',
    slots:'正在核对忙闲时间…', prepare:'正在生成提案…', approve:'正在复查并写入…', reject:'正在取消提案…' }[action] || '';
  s.error = '';
  s.pendingAction = action;
  draw(s);
  try {
    if (action === 'status') {
      s.status = await request('status', { approvalId: s.proposal?.approvalId });
      if (s.proposal) s.proposal = s.status.proposal || null;
      s.provider ||= (s.status.sources.find(p => p.configured) || s.status.sources[0]).id;
      if (!s.status.sources.find(p => p.id === s.provider)?.configured) {
        s.tasks = null; s.selected = null; s.slots = null; s.next = '';
      }
      if (!s.status.targets.some(t => t.id === s.target)) { s.target = 'local'; s.slots = null; }
    } else if (action === 'tasks' || action === 'more') {
      const page = await request('tasks', { provider: s.provider, pageToken: action === 'more' ? s.next : '' });
      if (action === 'tasks') { s.selected = null; s.slots = null; }
      const combined = [...(action === 'more' ? s.tasks : []), ...page.tasks];
      s.tasks = [...new Map(combined.map(t => [t.id,t])).values()]; s.next = page.nextPageToken;
    } else if (action === 'icloud') {
      s.calendars = (await request('icloud')).calendars;
      s.calendarId = s.calendars[0]?.calendarId || '';
    } else if (action === 'slots') {
      const result = await request('slots',args);
      s.selected = result.task; s.slots = result.slots; s.slot = s.slots[0]?.start;
    } else if (action === 'prepare') s.proposal = await request('prepare', args);
    else if (action === 'approve' || action === 'reject') {
      s.proposal = await request('decide',{ approvalId: s.proposal.approvalId, decision: action });
      await context.refresh?.();
    } else if (action === 'again') {
      s.proposal = null; s.slots = null; s.slot = ''; s.selected = null;
    }
  } catch (error) { s.error = error.message; }
  finally { s.busy = ''; s.pendingAction = ''; draw(s, s.node === node ? previous : undefined); }
}

export function mountExternalPlanning(node, context) {
  if (!node) return;
  if (context.local === false) {
    node.innerHTML = '<section class="panel external-intro"><h2>在部署设备上安排外部任务</h2><p>请在运行个人服务的电脑上打开已解锁的本机工作台。</p></section>';
    return;
  }
  const preferred = ['feishu','google-tasks'].includes(context.provider) ? context.provider : '';
  const key = (context.workspaceId || '') + ':' + preferred;
  if (!session || session.key !== key) session = newSession(key, preferred);
  const s = session;
  s.node = node;
  node.onclick = e => {
    const btn = e.target.closest('[data-external-act]');
    if (btn) void execute(s,btn.dataset.externalAct,context);
  };
  node.onchange = e => {
    const field = e.target.dataset.externalField;
    if (e.target.name === 'external-slot') { s.slot = e.target.value; return; }
    if (e.target.name === 'external-task') s.selected = s.tasks[Number(e.target.value)];
    else if (field === 'provider') { s.provider = e.target.value; s.tasks = null; s.selected = null; s.next = ''; }
    else if (field === 'target') s.target = e.target.value;
    else if (field === 'calendarId') s.calendarId = e.target.value;
    else if (field === 'minutes') s.minutes = Number(e.target.value);
    else return;
    s.slots = null; s.slot = ''; s.error = '';
    draw(s);
    if (field === 'target' && s.target === 'icloud-calendar' && !s.calendars) void execute(s,'icloud',context);
  };
  const shouldReload = revisit;
  revisit = false;
  if (!s.busy && (shouldReload || (!s.status && !s.error))) void execute(s,'status',context);
  else draw(s);
}
