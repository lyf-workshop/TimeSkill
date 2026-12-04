import {
  createState,
  addSampleCalendars,
  runTool,
  runScenario,
  scenarioCatalog,
  renderScenarioPrompt,
  listEvents,
} from './shared/timeagent.mjs';
import {
  esc,
  ico,
  dt,
  dateKey,
  shift,
  monday,
  md,
  dayName,
  hm,
  pretty,
  calendarCategory,
  pill,
  action,
  iconBtn,
  empty,
  json,
  jump,
  field,
  toast,
} from './components/ui.mjs';
import { addMinutes, epoch, MINUTE, normalizeEvent, weeklyRuleWindows } from './shared/timeagent-model.mjs';
import { bindEventEditor, calendarPage, eventForm, formEventRange, mountBrowserCalendar, syncEventEditor, toggleAllDay } from './pages/calendar.mjs';
import { customizePage, customizeAction, customizeSubmit } from './pages/personalization.mjs';
import { rulesPage, rulesAction, rulesSubmit, ruleNotesHtml } from './pages/rules.mjs';
import { dashboard, daybookHeader, mountDaybookWallpaper, nextArrangement, nextOpenSlot, openSlotSummary, updateAgendaStatus, updateDaybookSky } from './pages/dashboard.mjs';
import { createAgentView, demoIntent, confirmDemo, recordingDialog } from './components/workspace-agent.mjs';
import { workspaceChoices, saveWorkbenchBookmark } from './components/workspace-picker.mjs';
import { bindReplay } from './components/workflow-replay.mjs';
import { aboutContent } from './pages/about.mjs';
import { tasksPage, taskForm, taskStepsForm, syncTaskTotals } from './pages/tasks.mjs';
import { saveFormRecord } from './components/record-edits.mjs';
import { playPage } from './pages/playground.mjs';
import { auditPage, auditProposalLink } from './pages/audit.mjs';
import { connectionsPage, createConnectionsView, loadConnections, connectionsAction, connectionsSubmit } from './pages/connections.mjs';
import { approvalsPage } from './pages/approvals.mjs';
import { externalPlanningPage, mountExternalPlanning, revisitExternalPlanning } from './pages/external-planning.mjs';
import { changes, toolTitle } from './components/tool-results.mjs';
import { installPage, command, evidenceHtml } from './pages/install.mjs';
import { isLocalWorkbenchAddress, webWorkspace } from './shared/web-workspace.mjs';
import { workbenchLaunch, hasLaunchTicket, clearLaunchTicket, enterWorkbench, launchNotice } from './workbench-launch.mjs';
const personalSite = document.querySelector('meta[name=timeagent-mode]')?.content === 'personal';
const temporaryAccess = document.querySelector('meta[name=timeagent-access]')?.content === 'temporary';
const workspace = webWorkspace(location.search, personalSite);
const { personal, browser: browserOnly, storage: key } = workspace;
const localPersonal = personal && !temporaryAccess && isLocalWorkbenchAddress(location);
let connectionsView = createConnectionsView();
let overview = null;
let approvalData = null, approvalError = '', approvalRead = null, approvalBusy = false;
let chosenWorkspace;
let navigationVersion = 0;
const hosted = !!document.querySelector('meta[name=timeagent-runtime][content=node]') && !browserOnly && personalSite === personal;
const agentView = createAgentView();
const shell = document.querySelector('#shell'),
  dialog = document.querySelector('dialog');
const pages = {
  home: { title: '工作台', icon: 'home' },
  calendar: { title: '日历', icon: 'calendar' },
  tasks: { title: '任务规划', icon: 'tasks', description: '把课业拆成可完成的步骤，安排到截止前的空闲时段。' },
  customize: { title: '我的快捷功能', icon: 'sliders', description: '创建自己的日程类型，把常用安排保存为可重复执行的步骤。' },
  rules: { title: '排程规则', icon: 'shield', description: '为固定安排留出时间，告诉 Agent 你习惯怎样工作。' },
  playground: { title: 'Skill 体验', icon: 'flask', description: '选择校园场景，修改指令参数，查看工具调用如何改变日程。' },
  install: { title: 'Skill 安装', icon: 'grid', description: '连接你常用的 Agent，与工作台共享日历和任务。' },
  audit: { title: '执行记录', icon: 'activity', description: '查看每次调用的参数、返回结果和数据变化。' },
  ...(personal && {
    connections: {title:'应用连接',icon:'plug',description:'选择日历和任务来源，管理授权与同步。'},
    approvals: {title:'待确认事项',icon:'shield',description:'核对 Agent 准备写入的内容、目标和执行结果。'},
    'external-plan': {title:'跨应用排程',icon:'flow',description:'从任务清单选一项待办，给它安排日历时间。'},
  }),
};
let state,
  sandbox,
  connections = [],
  locked = false,
  bootError = '',
  loginError = '',
  loading = true,
  acting = false,
  storageWarning = '',
  refreshing = false,
  revision = 0;
const narrowCalendar = matchMedia('(max-width: 700px)');
let calendarViewChosen = false;
let composingInput;
document.addEventListener('compositionstart', event => { composingInput = event.target; });
document.addEventListener('compositionend', () => { composingInput = undefined; });
const ui = {
  page: 'home',
  detail: '',
  menu: false,
  anchor: null,
  view: narrowCalendar.matches ? 'day' : 'week',
  calendarSideOpen: !narrowCalendar.matches,
  miniMonth: null,
  filter: 'all',
  hiddenCalendars: [],
  search: '',
  taskFilter: 'all',
  scene: null,
  play: null,
  params: {},
  platform: 'quick',
  auditSource: 'all',
  auditRange: 'all',
  auditSelected: null,
  evidence: null,
};
function campusClock() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
}
const withSandboxLock = (fn) =>
  navigator.locks?.request ? navigator.locks.request(key, fn) : Promise.resolve().then(fn);
function loadSandbox() {
  const value = localStorage.getItem(key);
  if (value) {
    const s = JSON.parse(value);
    if (s?.version !== 1 || !['events', 'tasks', 'blocks', 'history'].every((k) => Array.isArray(s[k])))
      throw new Error(browserOnly ? '此浏览器保存的日历数据无法读取。' : '浏览器中的沙盒数据无法读取。请从下方重置示例。');
    const today = campusClock().slice(0, 10);
    s.today = today;
    for (const key of ['categories', 'shortcuts', 'shortcutRuns', 'planningRules']) s[key] ??= [];
    return browserOnly ? s : addSampleCalendars(s);
  }
  return createState({ sample: !browserOnly });
}
function saveSandbox(s) {
  localStorage.setItem(key, JSON.stringify(s));
  sandbox = s;
  if (!personal) state = s;
}

let loadedCalendarPreference;
function calendarPreferenceKey() {
  if (personal && !state?.workspaceId) return null;
  const scope = personal ? 'personal.' + state.workspaceId : browserOnly ? 'browser' : 'demo';
  return 'timeskill.calendar.hidden.' + scope;
}

function loadCalendarVisibility() {
  const preference = calendarPreferenceKey();
  if (loadedCalendarPreference === preference) return;
  loadedCalendarPreference = preference;
  ui.hiddenCalendars = [];
  if (!preference) return;
  try {
    const hidden = JSON.parse(localStorage.getItem(preference));
    if (Array.isArray(hidden)) ui.hiddenCalendars = hidden.filter(id => typeof id === 'string');
  } catch { /* A view preference is optional when browser storage is unavailable. */ }
}

function saveCalendarVisibility(hidden) {
  const preference = calendarPreferenceKey();
  if (!preference) return;
  ui.hiddenCalendars = hidden;
  try {
    if (hidden.length) localStorage.setItem(preference, JSON.stringify(hidden));
    else localStorage.removeItem(preference);
  } catch { /* Keep the view usable for this session. */ }
}
async function request(path, body) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const e = new Error(data.error?.message || data.error || `服务返回 ${response.status}`);
    e.status = response.status;
    throw e;
  }
  return data;
}
async function checkAssistant() {
  if (!hosted || locked || agentView.checking) return;
  agentView.checking = true;
  render();
  try { agentView.capability = await request('/api/timeagent/assistant/status'); }
  catch { agentView.capability = {available:false,reason:'暂时无法读取模型连接状态。'}; }
  finally { agentView.checking = false; if (ui.page === 'home') render(); }
}

function runBrowserIntent(apply) {
  return withSandboxLock(() => {
    let next = loadSandbox();
    const trace = [];
    const result = apply((tool,args) => {
      const executed = runTool(next,tool,args,{source:'网页 Agent'});
      if (executed.entry?.status === 'error') throw new Error('工具未完成本次操作。');
      next = executed.state;
      trace.push({tool,arguments:args,result:executed.result});
      return executed.result;
    });
    saveSandbox(next);
    return {...result,trace};
  });
}

async function useAssistant(confirm) {
  if (!hosted || locked || !agentView.capability?.available || agentView.busy) return;
  const proposal = agentView.result?.proposal;
  if (confirm && !proposal || !confirm && proposal) return;
  agentView.busy = true;
  agentView.error = '';
  if (!confirm) agentView.result = null;
  render();
  try {
    if (confirm) {
      agentView.result = personal
        ? await request('/api/timeagent/assistant/confirm',{proposalId:proposal.id})
        : await runBrowserIntent(invoke => confirmDemo(proposal,invoke));
    } else {
      const result = await request('/api/timeagent/assistant/run',{message:agentView.draft,workspace:personal ? 'personal' : 'demo'});
      agentView.result = !personal && result.status === 'local_action'
        ? await runBrowserIntent(invoke => demoIntent(result.action,invoke)) : result;
    }
    if (personal) { revision++; await refresh(true); }
  } catch (error) {
    agentView.error = error.message || '本次指令未完成。';
    if (error.status === 409) agentView.result = null;
    if (error.status === 401 && personal) {
      Object.assign(agentView,createAgentView());
      await refresh(true);
    }
  } finally { agentView.busy = false; render(); }
}

async function refresh(initial = false) {
  if (refreshing || (!initial && (acting || dialog.open || document.hidden || locked || document.activeElement === composingInput))) return;
  refreshing = true;
  const stamp = revision;
  try {
    const data = await request('/api/timeagent/state' + (localPersonal ? '?overview=1' : ''));
    if (revision !== stamp || (!initial && document.activeElement === composingInput)) return;
    const changed =
      JSON.stringify(state) !== JSON.stringify(data.state) ||
      JSON.stringify(connections) !== JSON.stringify(data.connections) ||
      JSON.stringify(overview) !== JSON.stringify(data.overview ?? null);
    if (!ui.anchor || ui.anchor === state?.today) ui.anchor = data.state.today;
    if (state && state.workspaceId !== data.state.workspaceId) {
      approvalData = null;
      approvalError = '';
    }
    state = data.state;
    connections = data.connections || [];
    overview = data.overview ?? null;
    locked = false;
    bootError = '';
    if (!initial && ui.page === 'approvals' && localPersonal) void loadApprovals({background:!changed});
    else if (changed && !initial && !['connections','external-plan'].includes(ui.page)) render();
    else document.querySelector('#live-error')?.remove();
  } catch (e) {
    if (e.status === 401) {
      if (revision !== stamp) return;
      lockWorkspace();
      if (!initial) render();
    } else if (initial || !state) {
      bootError = e.message;
    } else if (!document.querySelector('#live-error')) {
      const p = document.createElement('p');
      p.id = 'live-error';
      p.className = 'notice';
      p.textContent = '个人服务暂时不可达，正在重试。';
      document.querySelector('#content')?.prepend(p);
    }
  } finally {
    refreshing = false;
  }
}
async function perform(tool, args, form) {
  if (personal) {
    revision++;
    if (form && (tool === 'create_event' || tool === 'create_task')) {
      form.dataset.creationKey ||= 'workbench:' + crypto.randomUUID();
      args = {...args, sourceKey:form.dataset.creationKey};
    }
    const signature = form && JSON.stringify([tool,args]);
    if (form && form.dataset.writeSignature !== signature) {
      form.dataset.writeSignature = signature;
      form.dataset.writeId = crypto.randomUUID();
    }
    let data;
    try {
      data = await request('/api/timeagent/tool', { tool, arguments: args, requestId: form?.dataset.writeId || crypto.randomUUID() });
    } catch (e) {
      if (e.status === 401) {
        lockWorkspace();
        render();
      } else if (form && !e.status) {
        throw new Error('尚未收到保存回执，请恢复连接后再次保存。');
      } else if (form?.dataset.creationKey && e.status === 409 && e.message.startsWith('原通知已经存在')) {
        throw new Error('上次提交已创建记录。请在工作台打开已保存的记录，继续编辑。');
      }
      throw e;
    }
    state = {...data.state, workspaceId:state.workspaceId};
    return data.result;
  }
  return withSandboxLock(() => {
    let result;
    try {
      result = runTool(loadSandbox(), tool, args, { source: '工作台' });
    } catch (error) {
      if (error.state) saveSandbox(error.state);
      throw error;
    }
    saveSandbox(result.state);
    if (result.entry?.status === 'error')
      throw new Error(result.result.error?.message || result.result.error || '工具执行失败');
    return result.result;
  });
}
// The shell and dialog replace their markup when a selection or a service response changes.
function focusedControl(root, node = document.activeElement) {
  if (!node || !root.contains(node)) return;
  let selector;
  if (node.hasAttribute('data-act')) {
    selector = '[data-act="' + CSS.escape(node.dataset.act) + '"]';
    for (const key of ['id','step','view','mode','value','date','occ','period','tool']) {
      if (node.dataset[key] !== undefined) selector += '[data-' + key + '="' + CSS.escape(node.dataset[key]) + '"]';
    }
  } else if (node.matches('[data-search], #agent-instruction')) {
    selector = node.matches('[data-search]') ? '[data-search]' : '#agent-instruction';
  } else if (node.matches('[data-audit-filter]')) {
    selector = '[data-audit-filter="' + CSS.escape(node.dataset.auditFilter) + '"]';
  } else if (node.matches('[data-calendar-source], [data-calendar-type]')) {
    const attr = node.hasAttribute('data-calendar-source') ? 'data-calendar-source' : 'data-calendar-type';
    selector = '[' + attr + '][value="' + CSS.escape(node.value) + '"]';
  } else if (node.matches('[data-wallpaper-toggle]')) {
    selector = '[data-wallpaper-toggle]';
  } else if (node.matches('a[href^="#"]')) {
    selector = 'a[href="' + CSS.escape(node.getAttribute('href')) + '"]';
  } else return;
  const zone = node.closest('.mobile-tabs,.sidebar,.topbar,main');
  return (zone ? (zone.id ? '#' + zone.id : '.' + zone.classList[0]) + ' ' : '') + selector;
}

function refocus(root, selector) {
  if (!selector) return false;
  const target = [...root.querySelectorAll(selector)].find(node =>
    !node.matches(':disabled') && !node.closest('[inert]') && node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
  target?.focus({preventScroll:true});
  return !!target;
}

let dialogOrigin, actionOrigin, editorBeforeDelete, taskBeforeSplit;
const editorInitialValues = new WeakMap();
const loginDraftKey = 'timeskill.event-after-login';
const editorContextKeys = ['editBase','lastField','manualEnd','timedStart','timedEnd','endsAtMidnight','creationKey','writeSignature','writeId'];
let loginDraft;

function lockWorkspace() {
  const editor = dialog.open && dialog.querySelector('form[data-form=event]');
  if (editor && state) keepLoginDraft(editor);
  locked = true;
  state = undefined;
  connections = [];
  overview = null;
  approvalData = null;
  connectionsView = createConnectionsView();
  if (dialog.open) dialog.close();
}

function keepLoginDraft(form) {
  const context = Object.fromEntries(editorContextKeys.filter(key => form.dataset[key] !== undefined).map(key => [key,form.dataset[key]]));
  loginDraft = {workspaceId:state.workspaceId, id:form.dataset.id, values:Object.fromEntries(new FormData(form)), context};
  try { sessionStorage.setItem(loginDraftKey,JSON.stringify(loginDraft)); } catch {}
}

function resumeLoginDraft() {
  if (!state || locked || !personal) return;
  try { loginDraft ??= JSON.parse(sessionStorage.getItem(loginDraftKey)); } catch {}
  if (!loginDraft) return;
  const draft = loginDraft;
  loginDraft = undefined;
  try { sessionStorage.removeItem(loginDraftKey); } catch {}
  if (draft.workspaceId !== state.workspaceId || !draft.values || !draft.context) return;
  const original = draft.id && state.events.find(e => e.id === draft.id && !e.readOnly);
  const detached = draft.id && !original;
  modal(detached ? '将草稿另存为新日程' : original ? '编辑日程' : '新建日程', eventForm(state,state.today,original));
  const form = dialog.querySelector('.calendar-editor');
  if (form.elements.allDay.checked !== !!draft.values.allDay) {
    form.elements.allDay.checked = !!draft.values.allDay;
    toggleAllDay(form);
  }
  for (const input of form.elements) {
    if (!input.name) continue;
    if (input.type === 'checkbox') input.checked = Object.hasOwn(draft.values,input.name);
    else if (Object.hasOwn(draft.values,input.name)) input.value = draft.values[input.name];
  }
  for (const key of editorContextKeys) {
    if (typeof draft.context[key] === 'string' && !(detached && ['editBase','creationKey','writeSignature','writeId'].includes(key))) form.dataset[key] = draft.context[key];
  }
  form.querySelector('[data-repeat-field]').hidden = form.elements.repeat.value === 'none';
  rememberDuration(form);
  displayConflicts(form);
  (form.elements.namedItem(form.dataset.lastField || 'title') || form.elements.title).focus();
  const notice = document.createElement('p');
  notice.className = 'editor-draft-status';
  notice.setAttribute('role','status');
  notice.textContent = detached ? '原记录已删除或已变为只读。草稿已恢复，保存后会创建新日程。' : '已恢复登录前的草稿，请核对后保存。';
  form.querySelector('.editor-footer').prepend(notice);
}

function clearDraftNotice() {
  const notice = document.getElementById('toast');
  if (!notice.querySelector('.toast-action')) return;
  notice.hidden = true;
  notice.replaceChildren();
}

function modal(title, html, {kind, icon} = {}) {
  shell.querySelector('[data-recording-showcase] video')?.pause();
  clearDraftNotice();
  const replacing = dialog.open;
  const previous = replacing ? focusedControl(dialog) : null;
  if (!replacing) dialogOrigin = actionOrigin || {page:ui.page, selector:focusedControl(shell)};
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.innerHTML = html;
  const recordForm = body.querySelector('form:is([data-form="event"],[data-form="task"])[data-id]');
  if (recordForm?.dataset.id) {
    const bucket = recordForm.dataset.form === 'event' ? state.events : state.tasks;
    const base = bucket.find(row => row.id === recordForm.dataset.id);
    if (base) recordForm.dataset.editBase = JSON.stringify(base);
  }
  const formName = body.querySelector('form[data-form]')?.dataset.form;
  kind ||= formName === 'event' ? 'event' : ['delete-event','reset'].includes(formName) ? 'confirm' : formName ? 'form' : 'details';
  icon ||= ({event:'calendar',task:'tasks',split:'list',plan:'calendar',free:'clock',import:'upload',reset:'reset','delete-event':'trash','test-connection':'plug'})[formName] || pages[ui.page]?.icon || 'grid';
  dialog.dataset.dialogKind = kind;
  dialog.innerHTML = `<div class="modal-head"><div class="modal-heading"><span class="modal-symbol" aria-hidden="true">${ico(icon,20)}</span><h2 id="modal-title">${esc(title)}</h2></div>${iconBtn('cancel', '关闭', 'close')}</div>`;
  dialog.append(body);
  if (!replacing) dialog.showModal();
  if (!replacing || !refocus(dialog,previous)) {
    const firstInput = [...body.querySelectorAll('form input, form select, form textarea')].find(input => !input.matches(':disabled') && input.getClientRects().length);
    (body.querySelector('[autofocus]') || firstInput || dialog.querySelector('.modal-head button')).focus({preventScroll:true});
  }
  const editor = dialog.querySelector('form[data-form="event"]');
  if (editor) {
    bindEventEditor(editor);
    rememberDuration(editor);
    displayConflicts(editor);
    editorInitialValues.set(editor, JSON.stringify([...new FormData(editor)]));
  }
}

// Keep the actual form controls so partially filled dates and the selected duration survive a return.
function captureEditor(form) {
  return {nodes:[...dialog.children], scroll:form.querySelector('.editor-fields').scrollTop, origin:dialogOrigin, workspaceId:state.workspaceId,
    record:form.dataset.id && JSON.stringify(state.events.find(e => e.id === form.dataset.id)), id:form.dataset.id};
}

function restoreEditor(draft, focusSelector) {
  dialog.dataset.dialogKind = 'event';
  dialog.replaceChildren(...draft.nodes);
  dialogOrigin = draft.origin;
  if (!dialog.open) dialog.showModal();
  const editor = dialog.querySelector('.calendar-editor');
  displayConflicts(editor);
  editor.querySelector('.editor-fields').scrollTop = draft.scroll;
  const target = focusSelector ? editor.querySelector(focusSelector) : editor.elements.namedItem(editor.dataset.lastField || 'title');
  (target?.getClientRects().length ? target : editor.elements.namedItem('title')).focus({preventScroll:true});
}

function dismissDialog(recover = false) {
  if (dialog.querySelector('form[data-submitting]')) return;
  if (returnToTaskAfterSplit()) return;
  if (editorBeforeDelete && dialog.querySelector('[data-form="delete-event"]')) {
    const draft = editorBeforeDelete;
    editorBeforeDelete = undefined;
    restoreEditor(draft,'[data-act="delete-event"]');
    return;
  }
  const form = dialog.querySelector('.calendar-editor');
  const changed = recover && form && editorInitialValues.get(form) !== JSON.stringify([...new FormData(form)]);
  const draft = changed && captureEditor(form);
  dialog.close();
  if (draft) toast('日程编辑已关闭', {label:'恢复草稿', run:() => {
    if (!state || locked || state.workspaceId !== draft.workspaceId || draft.origin?.page !== ui.page) return;
    if (draft.id && draft.record !== JSON.stringify(state.events.find(e => e.id === draft.id))) {
      toast('原日程已有变更，请从日历重新打开。');
      return;
    }
    restoreEditor(draft);
  }});
}
function chooseWorkspace() {
  modal('打开工作台', workspaceChoices({ personalSite, personal, browserOnly, canCopyShared: personal && !temporaryAccess && !locked && !!state }));
}
function lockedWorkspace() {
  const draftHint = loginDraft ? '<p role="status">日程草稿已保留。重新登录同一个工作区后可以继续编辑。</p>' : '';
  if (temporaryAccess) {
    const ready = hasLaunchTicket();
    const input = ready ? '' : field('登录链接或一次性登录码', 'launch', 'password', '', 'required autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="4096"');
    return `<div class="panel lock-panel">${ico('shield', 28)}<h2>登录个人工作台</h2>
      <p>${ready ? '点击下方按钮，使用收到的一次性链接登录。' : '请从与 Agent 的对话中复制完整登录链接或一次性登录码，粘贴到下方。'}</p>
      ${draftHint}<form data-form="workbench-launch" autocomplete="off">${input}<div class="form-error" role="alert">${esc(loginError || launchNotice)}</div>
      <button class="btn primary">进入个人工作台</button></form></div>`;
  }
  const unlockForm = `<form data-form="unlock">${field('工作台密钥', 'token', 'password', '', 'required autocomplete="off"')}<div class="form-error" role="alert"></div><button class="btn primary">解锁工作区</button></form>`;
  const instructions = !isLocalWorkbenchAddress(location)
    ? `<p>在运行这个工作台的服务器终端执行下方命令，然后在自己的浏览器打开生成的 60 秒解锁链接。</p>${command('npm run workbench:host -- --login-link')}
      <p>工作台由他人部署时，请向管理员索取自己的访问方式。</p><details><summary>使用工作台密钥解锁</summary>${unlockForm}</details>`
    : `<p>对已接入的 Agent 说「打开我的个人工作台${ui.page === 'calendar' ? '日历' : '首页'}」，或在部署 TimeSkill 的本机终端复制密钥后解锁。</p>${command('npm run connect -- --copy-workbench-key')}${unlockForm}`;
  return `<div class="panel lock-panel">${ico('shield', 28)}<h2>解锁个人工作区</h2>${draftHint}${instructions}<p><a class="text-link" href="./?workspace=browser#home">先用浏览器工作台</a> · <a class="text-link" href="#install">安装指南</a></p></div>`;
}
let browserCalendar;
function openNewEvent(day, start, allDay, end) {
  const hidden = ui.page === 'calendar' ? ui.hiddenCalendars : [];
  modal('新建日程', eventForm(state, day, undefined, start, allDay, end, hidden));
}

function mountCalendar() {
  browserCalendar = mountBrowserCalendar(shell.querySelector('[data-browser-calendar]'), state, ui, (start, allDay, end) => {
    openNewEvent(ui.anchor, start, allDay, end);
  }, (id, times) => {
    const record = state.events.find(event => event.id === id);
    if (record && !record.readOnly && !record.taskId && (!record.repeat || record.repeat === 'none')) {
      modal('调整日程时间', eventForm(state, ui.anchor, {...record, ...times}));
    }
  }, offset => {
    if (ui.page !== 'calendar' || ui.view !== 'day' || dialog.open) return;
    ui.anchor = calendarDay(shift(ui.anchor, offset));
    ui.miniMonth = null;
    render();
  });
}
function firstUse() {
  if (!localPersonal || !state || state.events.length || state.tasks.length || state.blocks.length ||
      overview?.calendarConnected || overview?.localCalendarSelected) return false;
  if (chosenWorkspace === state.workspaceId) return false;
  try { return localStorage.getItem('timeskill.start.' + state.workspaceId) !== 'local'; } catch { return true; }
}

function personalContext() {
  return {personal, local:localPersonal && !!state && !locked, provider:ui.detail, workspaceId:state?.workspaceId, request, render, modal,
    closeModal:() => dialog.close(), toast, refresh:async () => { await refresh(true); }};
}

async function loadApprovals({background = false} = {}) {
  if (!localPersonal || !state || locked || ui.page !== 'approvals') return;
  if (approvalRead) return approvalRead;
  const workspaceId = state.workspaceId;
  approvalRead = (async () => {
    let redraw = !background;
    try {
      const data = await request('/api/timeagent/approvals');
      if (state?.workspaceId === workspaceId && !locked) {
        redraw ||= !!approvalError || JSON.stringify(approvalData) !== JSON.stringify(data);
        approvalData = data;
        approvalError = '';
      }
    } catch (error) {
      if (state?.workspaceId !== workspaceId) return;
      redraw ||= approvalError !== error.message;
      approvalError = error.message;
      if (error.status === 401) await refresh(true);
    } finally {
      approvalRead = null;
      if (redraw && ui.page === 'approvals' && state?.workspaceId === workspaceId) render();
    }
  })();
  return approvalRead;
}

function loadPageData() {
  if (!personal || !state || locked || loading) return;
  if (ui.page === 'connections') void loadConnections(connectionsView, personalContext());
  if (ui.page === 'approvals') void loadApprovals();
}

async function showHomeWeather() {
  const slot = shell.querySelector('[data-weather-slot]');
  if (!slot) return;
  const scope = personal ? 'personal.' + state.workspaceId : browserOnly ? 'browser' : 'demo';
  try {
    const { weatherCard, mountWeather } = await import('./components/weather-widget.mjs');
    if (!slot.isConnected) return;
    slot.innerHTML = weatherCard();
    const lead = slot.closest('.daybook-lead');
    await mountWeather(slot,{scope,onWeather:(type,current) => updateDaybookSky(lead,type,current)});
  } catch {
    if (slot.isConnected) slot.innerHTML = `<section class="weather-fallback"><h2>天气</h2><p>天气卡暂时无法加载。</p>${action('load-weather','重试','reset','small')}</section>`;
  }
}

let disposeWallpaper;
function render() {
  if (ui.page === 'calendar') loadCalendarVisibility();
  const samePage = shell.querySelector('main')?.dataset.section === ui.page;
  const previousFocus = samePage && focusedControl(shell);
  const textInput = previousFocus && document.activeElement.matches('[data-search], #agent-instruction') && document.activeElement;
  const selection = textInput && [textInput.selectionStart,textInput.selectionEnd,textInput.selectionDirection];
  const toolsOpen = samePage && shell.querySelector('.nav-more')?.open;
  browserCalendar?.destroy();
  disposeWallpaper?.();
  disposeWallpaper = undefined;
  const page = pages[ui.page] || pages.home;
  const nav = (group) =>
    group
      .map(
        (k) =>
          `<a class="${k === ui.page ? 'active' : ''}" ${k === ui.page ? 'aria-current="page"' : ''} href="#${k}">${ico(pages[k].icon, 18)}<span>${esc(pages[k].title)}</span>${k === 'approvals' && overview?.pendingCount ? `<b class="pending-nav-count">${Number(overview.pendingCount)}</b>` : ''}</a>`
      )
      .join('');
  const publicInstall = personal && ui.page === 'install' && !state;
  const area = publicInstall
    ? installPage(false, [], ui)
    : loading
    ? '<div class="panel busy" role="status">正在打开工作区…</div>'
    : bootError
      ? `<div class="panel lock-panel">${ico('warn', 28)}<h2>工作区暂时无法打开</h2><p>${esc(bootError)}</p>${personal ? action('retry', '重新连接', 'reset') : browserOnly ? '' : action('reset', '重置沙盒', 'reset')}</div>`
      : locked
        ? lockedWorkspace()
        : undefined;
  const date = state?.today || sandbox?.today;
  const home = ui.page === 'home';
  const clock = campusClock();
  const hour = Number(clock.slice(11, 13));
  const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const dateLabel = date ? `${date.slice(0, 4)}年${md(date)}　星期${dayName(date).slice(1)}` : '';
  const title = home ? browserOnly ? '我的工作台' : personal && state ? greeting : personal ? '个人工作台' : '校园示例工作台' : ui.page === 'playground' ? 'Skill Playground' : page.title;
  const primaryPages = ['home', 'calendar', 'tasks'];
  shell.innerHTML = `<div class="layout ${ui.menu ? 'nav-open' : ''}">
    <aside class="sidebar" id="workspace-nav">
      <div class="brand-row"><a href="#home" class="brand" aria-label="TimeSkill 工作台"><img src="./icon.svg" alt="" width="35" height="35"><strong>TimeSkill</strong></a>
        ${iconBtn('menu', '关闭菜单', 'close', 'data-drawer-close')}</div>
      <div class="nav-label">工作空间</div><nav aria-label="工作空间">${nav(personal ? primaryPages : ['home', 'calendar', 'tasks', 'rules', 'customize'])}</nav>
      ${personal ? `<div class="nav-label">连接与协作</div><nav aria-label="连接与协作">${nav(['connections','external-plan','approvals','audit'])}</nav>
        <details class="nav-more" ${['rules','customize','playground','install'].includes(ui.page) ? 'open' : ''}><summary>工作台工具</summary><nav aria-label="工作台工具">${nav(['rules','customize','install','playground'])}</nav></details>`
        : `<div class="nav-label">Agent 工具</div><nav aria-label="Agent 工具">${nav(['playground', 'install', 'audit'])}</nav>`}
      <button type="button" class="about-link" data-act="about">${ico('book', 17)}作品介绍</button>
      <div class="workspace-id"><span class="workspace-mark">${ico(personal || browserOnly ? 'user' : 'campus', 22)}</span><span><strong>${personal ? '个人工作区' : browserOnly ? '浏览器工作台' : '校园体验工作区'}</strong><small>${personal ? '与已连接的 Agent 共享' : '数据保存在此浏览器'}</small></span></div>
    </aside>
    <button class="scrim" aria-label="收起菜单" data-act="menu"></button>
    <div class="main-area" ${ui.menu ? 'inert' : ''}>
      <header class="topbar"><div class="crumb"><img class="mobile-brand-icon" src="./icon.svg" alt="" width="26" height="26">${ico('sidebar', 16)}<span>工作空间</span><i>/</i><strong>${page.title}</strong></div>
        <div class="top-tools"><span class="mode"><i></i>${personal ? '个人模式' : browserOnly ? '仅此浏览器' : '体验沙盒'}</span><button type="button" class="workbench-trigger" data-act="choose-workspace" aria-haspopup="dialog">${ico('layers',15)}打开工作台</button><span class="top-rule"></span>${iconBtn('theme', '切换深浅主题', document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 'aria-pressed="' + (document.documentElement.dataset.theme === 'dark') + '"')}</div></header>
      <main id="content" tabindex="-1" data-section="${ui.page}">
        ${home && area === undefined ? daybookHeader(state,clock,greeting,headActions()) : ui.page === 'calendar' && area === undefined ? '' : `<div class="page-head${home ? ' welcome-head' : ''}"><div>
          ${home && date ? `<div class="welcome-date">${ico('calendar', 14)}<time datetime="${esc(date)}">${esc(dateLabel)}</time></div>` : ''}
          <h1>${esc(title)}</h1>
          ${page.description && !home ? `<p>${esc(page.description)}</p>` : ''}
        </div><div class="head-actions">${area === undefined ? headActions() : ''}</div></div>`}
        ${storageWarning ? `<div class="notice">${esc(storageWarning)}</div>` : ''}<div id="page">${area ?? pageContent()}</div>
      </main>
    </div>
    <nav class="mobile-tabs" aria-label="快捷导航" ${ui.menu ? 'inert' : ''}>
      ${primaryPages.map(k => `<a href="#${k}" ${k === ui.page ? 'aria-current="page"' : ''}>${ico(pages[k].icon, 20)}<span>${({home:'工作台',calendar:'日程',tasks:'任务'})[k]}</span></a>`).join('')}
      <button type="button" data-act="menu" aria-label="打开菜单" aria-controls="workspace-nav" aria-expanded="${ui.menu}" class="${primaryPages.includes(ui.page) ? '' : 'is-current'}">${ico('menu',20)}<span>更多</span></button>
    </nav>
  </div>`;
  if (home) {
    disposeWallpaper = mountDaybookWallpaper(shell.querySelector('.daybook-lead'));
    bindReplay(shell);
    updateAgendaStatus(shell);
    void showHomeWeather();
  }
  mountCalendar();
  if (ui.page === 'external-plan' && personal && state && !locked)
    mountExternalPlanning(shell.querySelector('[data-external-planning]'), personalContext());
  const navTools = shell.querySelector('.nav-more');
  if (samePage && navTools && typeof toolsOpen === 'boolean') navTools.open = toolsOpen;
  if (previousFocus && !dialog.open && refocus(shell,previousFocus) && selection) document.activeElement.setSelectionRange(...selection);
  const tabTitle = home && browserOnly ? '我的浏览器工作台' : home && personal ? '个人工作台' : page.title;
  document.title = `${tabTitle} · TimeSkill`;
}
function headActions() {
  if (ui.page === 'home') {
    if (firstUse()) return action('new-event','新建日程','plus','primary');
    const agentShortcut = agentView.capability?.available && !browserOnly
      ? action('focus-agent', '交给 Agent', 'terminal') : '';
    return action('new-event', '新建日程', 'plus', 'primary') + action('new-task', '新建任务', 'tasks') + agentShortcut;
  }
  if (ui.page === 'tasks')
    return action('plan', '安排任务', 'calendar') + action('new-task', '新建任务', 'plus', 'primary');
  if (ui.page === 'playground') return action('reset', '重置沙盒', 'reset', '');
  if (ui.page === 'audit') return action('real-trace', '真实 Agent 记录', 'terminal');
  return '';
}
function pageContent() {
  if (ui.page === 'home') return dashboard(state, connections, personal, ui.evidence, agentView, {personal,browser:browserOnly,hosted,overview,clock:campusClock(),firstUse:firstUse()});
  if (ui.page === 'connections') return connectionsPage(connectionsView, personalContext());
  if (ui.page === 'approvals') return approvalsPage({data:approvalData,selectedId:ui.detail,busy:approvalBusy,error:approvalError,local:localPersonal});
  if (ui.page === 'external-plan') return externalPlanningPage(personal);
  if (ui.page === 'calendar') return calendarPage(state, ui);
  if (ui.page === 'tasks') return tasksPage(state, ui);
  if (ui.page === 'customize') return customizePage(state);
  if (ui.page === 'rules') return rulesPage(state, ui);
  if (ui.page === 'playground') return sandbox ? playPage(sandbox, ui) : empty('沙盒存储不可用');
  if (ui.page === 'audit') return auditPage(state, ui, personal, localPersonal);
  return installPage(personal, connections, ui);
}
function customizationContext() {
  return { get state() { return state; }, ui, perform, render, modal, toast, closeModal: () => dialog.close() };
}
function route() {
  navigationVersion++;
  clearDraftNotice();
  const [target, detail = '', extra] = location.hash.slice(1).split('/');
  if (browserOnly && target === 'playground') {
    location.replace('./?workspace=demo#playground');
    return;
  }
  if (target === 'content') {
    document.getElementById('content')?.focus();
    return;
  }
  const previousPage = ui.page;
  const keyboardNavigation = shell.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
  ui.page = extra === undefined && Object.hasOwn(pages, target) ? target : 'home';
  if (ui.page === 'connections' && previousPage !== 'connections') connectionsView = createConnectionsView();
  if (ui.page === 'external-plan') revisitExternalPlanning();
  ui.detail = ['connections','approvals','external-plan'].includes(ui.page) && /^[\w-]{1,80}$/.test(detail) ? detail : '';
  ui.menu = false;
  if (dialog.open) dialog.close();
  render();
  loadPageData();
  if (keyboardNavigation && previousPage !== ui.page) shell.querySelector('main').focus({preventScroll:true});
  window.scrollTo(0, 0);
}
function changeMonth(day, n) {
  const d = dt(day);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return dateKey(d);
}
function calendarDay(day) {
  if (day < '1900-01-01') return '1900-01-01';
  if (day > '2199-12-31') return '2199-12-31';
  return day;
}
function findTask(id) {
  return state.tasks.find((t) => t.id === id);
}
async function latestEditedRecord(kind,id) {
  const current = personal ? (await request('/api/timeagent/state')).state : loadSandbox();
  return (kind === 'event' ? current.events : current.tasks).find(row => row.id === id);
}
function formError(form, msg) {
  const error = form.querySelector('.form-error');
  if (error) error.textContent = msg;
  else toast(msg);
}
function conflictRows(list) {
  if (!list.length) return empty('所选范围没有时间冲突');
  return `<ul class="dialog-conflicts">${list.map(item => {
    const end = item.end.slice(0,10) === item.start.slice(0,10) ? hm(item.end) : pretty(item.end);
    return `<li><button type="button" data-act="locate-event" data-date="${esc(item.start.slice(0,10))}" data-time="${esc(hm(item.start))}">
      ${ico('calendar',18)}<span><strong>${esc(item.title)} · ${esc(item.otherTitle)}</strong><small>${esc(pretty(item.start))} – ${esc(end)}</small></span>${ico('right',15)}</button></li>`;
  }).join('')}</ul>`;
}
function useCategoryDuration(form) {
  if (form.dataset.id || form.dataset.manualEnd || form.elements.allDay.checked || !form.elements.start.value) return;
  const category = state.categories?.find(item => item.id === form.elements.type.value);
  if (category?.defaultMinutes) {
    form.elements.end.value = addMinutes(form.elements.start.value, category.defaultMinutes);
    rememberDuration(form);
  }
}
function rememberDuration(form) {
  const {start,end} = formEventRange(form);
  if (start && end && end > start) form.dataset.minutes = (epoch(end) - epoch(start)) / MINUTE;
}
function shiftEventEnd(form) {
  const {start,end,allDay} = form.elements;
  const duration = Number(form.dataset.minutes);
  if (!start.value || !start.validity.valid || !Number.isFinite(duration) || duration <= 0) return;
  end.value = allDay.checked ? shift(start.value, Math.max(0, Math.round(duration / 1440) - 1)) : addMinutes(start.value, duration);
}
function displayConflicts(form) {
  syncEventEditor(form);
  const area = form.querySelector('.event-conflicts');
  if (!area) return;
  area.replaceChildren();
  const { start, end } = formEventRange(form);
  if (!start || !end || end <= start) return;
  if (state.events.find(event => event.id === form.dataset.id)?.transparent) return;
  try {
    const overlaps = listEvents(state, { start, end }).filter(
      (e) => !e.transparent && (e.seriesId || e.id) !== form.dataset.id
    );
    if (overlaps.length) {
      const names = overlaps.slice(0,3).map(e => e.title + '（' + (e.allDay ? '全天' : hm(e.start) + '–' + hm(e.end)) + '）');
      area.innerHTML = `<p class="notice">${ico('clock',15)}<span><strong>与 ${overlaps.length} 项安排重叠</strong>${esc(names.join('、'))}</span></p>`;
    }
    const reserved = weeklyRuleWindows(state, { start, end });
    if (reserved.length) {
      const message = document.createElement('p');
      message.className = 'notice';
      message.innerHTML = `${ico('shield',15)}<span><strong>此时段已预留</strong>${esc([...new Set(reserved.map(w => w.ruleName))].join('、'))}</span>`;
      area.append(message);
    }
  } catch {}
}
function readEvent(id, occ) {
  const e =
    state.events.find((x) => x.id === id) ||
    state.blocks.find((x) => x.id === id) ||
    listEvents(state, {
      start: occ?.slice(0, 10) || state.today,
      end: shift(occ?.slice(0, 10) || state.today, 1),
    }).find((x) => x.id === id || x.seriesId === id);
  if (!e) throw new Error('日程已变更，请刷新后重试。');
  if (e.readOnly || e.taskId) {
    const start = occ || e.start;
    const end = addMinutes(start, (epoch(e.end) - epoch(e.start)) / MINUTE);
    const lastDate = e.allDay ? shift(end, -1) : end.slice(0,10);
    const dates = start.slice(0,10) + (start.slice(0,10) === lastDate ? '' : ' 至 ' + lastDate);
    const hours = e.allDay ? '全天' : hm(start) + ' – ' + hm(end) + '（北京时间）';
    const category = calendarCategory(state,e);
    modal(e.title,`<section class="dialog-event-details">${pill(category.label,category.color)}
      <dl><dt>${ico('calendar',16)}日期</dt><dd>${esc(dates)}</dd><dt>${ico('clock',16)}时间</dt><dd>${esc(hours)}</dd>
      ${e.location ? `<dt>${ico('pin',16)}地点</dt><dd>${esc(e.location)}</dd>` : ''}</dl>
      <p class="hint">${e.taskId ? '这段时间由任务排程生成，可在任务规划中修改。' : '这项安排来自同步的日历或课表，可在来源中编辑。'}</p>
      ${e.taskId ? jump('tasks','打开任务规划') : ''}</section>`,{icon:'calendar'});
    return;
  }
  modal('编辑日程', eventForm(state, ui.anchor, e));
}
function splitForm(t) {
  if (!t) return;
  const parent = dialog.open ? dialog.querySelector('form[data-form="task"]') : null;
  taskBeforeSplit = parent?.dataset.id === t.id
    ? {form:parent, nodes:[...dialog.children], scroll:parent.closest('.modal-body').scrollTop} : undefined;
  const vals = t.subtasks.length ? t.subtasks : [{ title: t.title, minutes: t.estimateMinutes }];
  modal(
    '编辑子任务',
    `<form data-form="split" data-id="${esc(t.id)}"><p class="hint">为每一步填写名称和用时。已有子任务的完成状态将一起保存。</p><div class="split-rows">${vals.map((s) => splitRow(s)).join('')}</div>${action('add-split', '添加一步', 'plus', 'small')}<div class="form-error" role="alert"></div><div class="form-actions"><span></span>${action('cancel', '取消')}<button class="btn primary">保存拆解</button></div></form>`
  );
}
function returnToTaskAfterSplit(saved) {
  if (!taskBeforeSplit || !dialog.open || !dialog.querySelector('form[data-form="split"]')) return false;
  const {form,nodes,scroll} = taskBeforeSplit;
  taskBeforeSplit = undefined;
  if (saved) {
    // The split commits its own estimates, progress and steps. Retain only the user's pending overrides.
    for (const name of ['estimateMinutes','progress']) {
      const input = form.elements.namedItem(name);
      if (input.readOnly && input.dataset.manualValue === input.defaultValue) input.dataset.manualValue = String(saved[name]);
      if (input.value === input.defaultValue) input.value = String(saved[name]);
      input.defaultValue = String(saved[name]);
    }
    const checkedDrafts = new Map([...form.querySelectorAll('[name="sub-done"]')]
      .filter(input => input.checked !== input.defaultChecked)
      .map(input => [input.value,input.checked]));
    form.querySelector('.task-editor-steps').outerHTML = taskStepsForm(saved);
    for (const input of form.querySelectorAll('[name="sub-done"]')) {
      if (checkedDrafts.has(input.value)) input.checked = checkedDrafts.get(input.value);
    }
    const base = JSON.parse(form.dataset.editBase);
    form.dataset.editBase = JSON.stringify({...base,subtasks:saved.subtasks,estimateMinutes:saved.estimateMinutes,progress:saved.progress});
    syncTaskTotals(form);
  }
  dialog.replaceChildren(...nodes);
  form.closest('.modal-body').scrollTop = scroll;
  form.querySelector('[data-act="split"]').focus({preventScroll:true});
  return true;
}
function splitRow(s = {}) {
  return `<div class="split-row" data-row data-id="${esc(s.id || '')}" data-done="${!!s.done}">${field('名称', 'sub-title', 'text', s.title || '', 'required maxlength="180"')}${field('分钟', 'sub-minutes', 'number', s.minutes || 30, 'required min="1" max="10080"')}${iconBtn('remove-split', '移除此步', 'close')}</div>`;
}
function readAudit(id) {
  const e = state.history.find((q) => q.id === id);
  if (!e) return;
  modal(
    toolTitle(e.tool),
    `<p class="inline">${pill(e.status === 'error' ? '失败' : '成功', e.status === 'error' ? 'rose' : 'green')} ${esc(e.source)} · ${esc(e.time)}</p>${auditProposalLink(e,localPersonal)}<h3>工具参数</h3><pre>${json({ tool: e.externalTool || e.tool, arguments: e.params, ...(e.requestId ? { requestId: e.requestId } : {}) })}</pre><h3>返回结果</h3><pre>${json(e.result)}</pre><h3>数据差异</h3>${changes(e.diff)}${e.undoable ? `<div class="form-actions">${action('undo', '撤销此修改', 'reset', '', `data-id="${esc(e.id)}"`)}</div>` : ''}`
  );
}
function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function connInput() {
  modal(
    '测试授权连接',
    `<form data-form="test-connection"><p class="hint">向当前个人服务发送一次只读的工具发现请求。令牌仅用于本次请求。</p>${field('该 Agent 的访问令牌', 'token', 'password', '', 'autocomplete="off" required')}<div class="form-error" role="alert"></div><div class="form-actions"><span></span>${action('cancel', '取消')}<button class="btn primary">测试连接</button></div></form>`
  );
}
async function onAction(btn) {
  const { act, id, view, date, value } = btn.dataset;
  if (act.startsWith('connection-')) return connectionsAction(act, btn, connectionsView, personalContext());
  if (act.startsWith('approval-') && localPersonal && ui.page === 'approvals') {
    if (act === 'approval-refresh') return loadApprovals();
    if (!['approval-approve','approval-reject','approval-undo'].includes(act) || !id || approvalBusy) return;
    approvalBusy = {act,id};
    await approvalRead;
    render();
    try {
      if (act === 'approval-undo') await request('/api/activity/' + encodeURIComponent(id) + '/undo',{});
      else await request('/api/approvals/' + encodeURIComponent(id),{decision:act === 'approval-approve' ? 'approve' : 'reject'});
    } finally {
      approvalBusy = false;
      await refresh(true);
      await loadApprovals();
    }
    return;
  }
  if (act === 'agent-status') return checkAssistant();
  if (act === 'agent-confirm') return useAssistant(true);
  if (act === 'agent-dismiss') { agentView.result = null; agentView.error = ''; return render(); }
  if (act === 'agent-recording') return modal('OpenClaw 工作流回放',recordingDialog());
  if (act.startsWith('custom-')) return customizeAction(act, btn, customizationContext());
  if (act.startsWith('rule-')) return rulesAction(act, btn, customizationContext());
  switch (act) {
    case 'load-weather':
      return showHomeWeather();
    case 'use-open-slot': {
      const slot = nextOpenSlot(state,campusClock());
      if (!slot || slot.start !== btn.dataset.start) {
        render();
        toast('空档已变化，请查看新的可用时段');
        break;
      }
      modal('安排这段时间', eventForm(state, slot.start.slice(0,10), undefined, slot.start, false, slot.end));
      break;
    }
    case 'calendar-sidebar':
      ui.calendarSideOpen = !ui.calendarSideOpen;
      render();
      shell.querySelector(ui.calendarSideOpen && narrowCalendar.matches ? '.calendar-side button' : '[data-act="calendar-sidebar"]')?.focus({preventScroll:true});
      break;
    case 'new-calendar': {
      const scope = personal ? '保存在个人工作台，已接入的 Agent 也能使用这本日历。'
        : browserOnly ? '保存在当前浏览器的工作台。' : '保存在当前浏览器的示例工作台。';
      modal('新建日历本', `<form data-form="calendar-book">
        ${field('日历本名称','name','text','','required maxlength="80" autocomplete="off" placeholder="例如：科研项目" autofocus aria-describedby="calendar-book-scope"')}
        <p id="calendar-book-scope" class="hint">${scope}</p><div class="form-error" role="alert"></div>
        <div class="form-actions">${action('cancel','取消')}<button type="submit" class="btn primary">创建日历本</button></div></form>`, {icon:'calendar'});
      break;
    }
    case 'show-all-calendars':
      saveCalendarVisibility([]);
      render();
      shell.querySelector('[data-calendar-source]')?.focus({preventScroll:true});
      break;
    case 'only-calendar': {
      const rows = [...shell.querySelectorAll('[data-calendar-source]')];
      if (!rows.some(row => row.value === id)) break;
      saveCalendarVisibility(rows.map(row => row.value).filter(value => value !== id));
      render();
      break;
    }
    case 'use-local-calendar': {
      if (!state || !localPersonal) return;
      const workspaceId = state.workspaceId, originNavigation = navigationVersion;
      btn.disabled = true;
      try {
        const { calendarDefault } = await request('/api/timeagent/integrations');
        if (locked || state?.workspaceId !== workspaceId) return;
        if (calendarDefault?.canChoose && calendarDefault.provider !== 'local') {
          await request('/api/timeagent/calendar-default', {provider:'local', workspaceId});
        }
      } finally {
        btn.disabled = false;
      }
      if (locked || state?.workspaceId !== workspaceId) return;
      chosenWorkspace = workspaceId;
      try { localStorage.setItem('timeskill.start.' + workspaceId,'local'); } catch {}
      if (navigationVersion === originNavigation && ui.page === 'home') location.hash = 'calendar';
      else if (ui.page === 'home') render();
      break;
    }
    case 'focus-agent': {
      const input = shell.querySelector('#agent-instruction');
      if (input) {
        input.focus({preventScroll:true});
        input.scrollIntoView({block:'center'});
      }
      break;
    }
    case 'choose-workspace':
      chooseWorkspace();
      break;
    case 'forget-workbench':
      saveWorkbenchBookmark('');
      chooseWorkspace();
      dialog.querySelector('.workspace-address summary')?.focus();
      toast('已移除工作台书签');
      break;
    case 'theme': {
      const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = t;
      try {
        localStorage.setItem('timeagent.theme', t);
      } catch {}
      render();
      break;
    }
    case 'menu':
      ui.menu = !ui.menu;
      render();
      if (ui.menu) document.querySelector('.sidebar nav [aria-current="page"]')?.focus();
      else document.querySelector('.mobile-tabs [data-act="menu"]')?.focus();
      break;
    case 'about':
      modal('作品介绍', aboutContent());
      break;
    case 'cancel':
      dismissDialog(btn.matches('.modal-head button'));
      break;
    case 'retry':
      await refresh(true);
      render();
      break;
    case 'new-event': {
      const now = campusClock();
      const day = ui.page === 'calendar' ? ui.anchor : now.slice(0,10);
      const start = day === now.slice(0,10) ? addMinutes(now,30 - Number(now.slice(14,16)) % 30) : undefined;
      openNewEvent(day,start);
      break;
    }
    case 'event':
      readEvent(id, btn.dataset.occ);
      break;
    case 'delete-event': {
      const editor = btn.closest('form[data-form="event"]');
      const record = state.events.find(e => e.id === id);
      if (!record || !editor) break;
      editorBeforeDelete = captureEditor(editor);
      modal(
        '删除日程',
        `<form data-form="delete-event" data-id="${esc(id)}"><p class="delete-target">${esc(record.title)}</p><p class="delete-scope">${record.repeat && record.repeat !== 'none' ? '将删除整个重复系列，包括之后的安排。' : '这项安排将从工作台日历中移除。'}</p><div class="form-error" role="alert"></div><div class="form-actions">${action('cancel','返回编辑','','','autofocus')}<button type="submit" class="btn danger">确认删除</button></div></form>`
      );
      break;
    }
    case 'prev':
    case 'next': {
      const n = act === 'prev' ? -1 : 1;
      if (btn.dataset.period === 'mini-month') {
        ui.miniMonth = calendarDay(changeMonth(ui.miniMonth || ui.anchor, n));
      } else {
        ui.anchor = calendarDay(ui.view === 'month' ? changeMonth(ui.anchor, n) : shift(ui.anchor, n * (ui.view === 'week' ? 7 : 1)));
        ui.miniMonth = null;
      }
      render();
      const selector = '[data-act="' + act + '"]' + (btn.dataset.period ? '[data-period="mini-month"]' : ':not([data-period])');
      shell.querySelector(selector)?.focus({preventScroll:true});
      break;
    }
    case 'today':
      ui.anchor = state.today;
      ui.miniMonth = null;
      render();
      shell.querySelector('[data-act="today"]')?.focus({preventScroll:true});
      break;
    case 'view':
      calendarViewChosen = true;
      ui.view = view;
      render();
      shell.querySelector('[data-act="view"][aria-pressed="true"]')?.focus({preventScroll:true});
      break;
    case 'locate-event':
    case 'pick-day':
      if (act === 'locate-event') {
        ui.search = '';
        ui.calendarFocusTime = btn.dataset.time;
      }
      if (dialog.open) {
        dialog.close();
        ui.search = '';
        ui.filter = 'all';
      }
      ui.anchor = calendarDay(date);
      ui.miniMonth = null;
      if (narrowCalendar.matches) ui.calendarSideOpen = false;
      calendarViewChosen = true;
      ui.view = 'day';
      if (ui.page !== 'calendar') location.hash = 'calendar';
      else render();
      break;
    case 'free': {
      const a = ui.page === 'home' ? state.today : ui.anchor;
      modal(
        '查询连续空闲时间',
        `<form data-form="free"><div class="form-grid">${field('开始日期', 'start', 'date', a, 'required')}${field('截止日期（含）', 'end', 'date', shift(a, 6), 'required')}</div>${field('最短时长（分钟）', 'minutes', 'number', 120, 'required min="1" max="1440"')}<div class="form-error" role="alert"></div><div class="form-actions"><button class="btn primary">查询空闲</button></div></form>`
      );
      break;
    }
    case 'conflicts': {
      const r = await perform('check_conflicts', {
        start: monday(state.today),
        end: shift(monday(state.today), 7),
      });
      render();
      modal('本周冲突', conflictRows(r.conflicts) + ruleNotesHtml(r.ruleNotes));
      break;
    }
    case 'import':
      modal(
        '导入日历',
        `<form data-form="import"><label class="field">选择 ICS 日历文件（最多 50 万字符，2 MiB）<input type="file" accept=".ics,text/calendar" name="ics" required></label><div class="form-error" role="alert"></div><div class="form-actions"><button class="btn primary">导入 ICS</button></div></form><div class="resource-list"><a href="./course-import/index.html${workspace.query}">${ico('book')}从课表 PDF 导入课程 ${ico('arrowUp', 15)}</a></div>`
      );
      break;
    case 'export': {
      const r = await perform('export_ics', {});
      download(r.text, 'timeskill.ics', 'text/calendar;charset=utf-8');
      render();
      toast('日历已导出');
      break;
    }
    case 'new-task':
      modal('新建任务', taskForm(state));
      break;
    case 'task':
      modal('任务详情', taskForm(state, findTask(id)));
      break;
    case 'task-filter':
      ui.taskFilter = value;
      render();
      break;
    case 'split':
      splitForm(findTask(id));
      break;
    case 'add-split':
      dialog.querySelector('.split-rows').insertAdjacentHTML('beforeend', splitRow());
      dialog.querySelector('.split-row:last-child input')?.focus();
      break;
    case 'remove-split': {
      const row = btn.closest('[data-row]');
      const neighbor = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      (neighbor?.querySelector('[data-act="remove-split"]') || dialog.querySelector('[data-act="add-split"]')).focus();
      break;
    }
    case 'plan':
      modal(
        '安排剩余任务',
        `<form data-form="plan"><p class="hint">避开固定日程，按截止时间反向安排未完成的任务。原有学习时间块会随新计划更新。</p>${field('可安排的起始时间', 'from', 'datetime-local', campusClock().slice(0, 10) === state.today ? campusClock() : state.today + 'T08:00', 'required')}<div class="form-error" role="alert"></div><div class="form-actions">${action('cancel', '取消')}<button class="btn primary">生成计划</button></div></form>`
      );
      break;
    case 'scene':
      ui.scene = id;
      render();
      break;
    case 'audit-detail':
      if (ui.page === 'audit') {
        ui.auditSelected = id;
        render();
      }
      readAudit(id);
      break;
    case 'toggle-step': {
      const task = findTask(id);
      if (!task || task.readOnly) break;
      const step = task.subtasks?.find(item => item.id === btn.dataset.step);
      if (!step) break;
      await perform('update_task', {id,completedSteps:[{id:step.id,done:!step.done}]});
      ui.expandedTask = id;
      render();
      break;
    }
    case 'undo': {
      await perform('undo_action', { id });
      dialog.close();
      render();
      toast('已撤销修改');
      break;
    }
    case 'reset':
      if (browserOnly) break;
      modal(
        '重置体验沙盒',
        `<p>本浏览器中的示例日程、任务及体验记录将恢复到初始状态。个人服务中的数据独立保存。</p><form data-form="reset"><div class="form-error" role="alert"></div><div class="form-actions">${action('cancel', '取消')}<button class="btn danger">确认重置</button></div></form>`
      );
      break;
    case 'real-trace':
      if (!ui.evidence) {
        try {
          const r = await fetch('./evidence/agent.json', { cache: 'no-store' });
          if (r.ok) ui.evidence = await r.json();
        } catch {}
      }
      modal('真实 Agent 调用', evidenceHtml(ui.evidence));
      break;
    case 'install-client':
    case 'platform':
      ui.platform = id;
      render();
      if (act === 'install-client') shell.querySelector('.install-guide-tabs [aria-pressed="true"]')?.focus();
      break;
    case 'copy': {
      const text = btn.dataset.text;
      if (navigator.clipboard?.writeText)
        try {
          await navigator.clipboard.writeText(text);
          btn.dataset.copied = '';
          const glyph = btn.querySelector('svg');
          if (glyph) glyph.outerHTML = ico('check',16);
          clearTimeout(btn.copyTimer);
          btn.copyTimer = setTimeout(() => {
            delete btn.dataset.copied;
            const mark = btn.querySelector('svg');
            if (mark) mark.outerHTML = ico('copy',16);
          },1600);
          toast('已复制');
          break;
        } catch {}
      modal(
          '复制内容',
        `<label class="field">选择并复制以下内容<textarea readonly rows="4">${esc(text)}</textarea></label>`
      );
      dialog.querySelector('textarea').select();
      break;
    }
    case 'test-connection':
      connInput();
      break;
    case 'test-guide':
      modal(
        '测试 Agent 连接',
        `<p>在已完成安装的个人项目中用 Agent 查询本周课表，然后打开个人工作台查看执行记录。手工配置的客户端也可在已设定访问令牌的终端执行只读探测。</p>${command('node scripts/skill-client.mjs list_tools')}<p class="hint">能列出 TimeSkill 工具表示服务接受了该客户端的令牌。</p>`
      );
      break;
  }
}
async function submit(form, submitter) {
  const d = new FormData(form),
    v = Object.fromEntries(d),
    id = form.dataset.id,
    kind = form.dataset.form;
  if (kind === 'calendar-book') {
    const {calendar,created} = await perform('create_calendar', {name:v.name.trim()},form);
    if (ui.hiddenCalendars.includes(calendar.id)) saveCalendarVisibility(ui.hiddenCalendars.filter(id => id !== calendar.id));
    dialog.close();
    render();
    shell.querySelector(`[data-calendar-source][value="${CSS.escape(calendar.id)}"]`)?.focus();
    toast(created ? '已创建「' + calendar.name + '」' : '「' + calendar.name + '」已存在，可直接使用');
    return;
  }
  if (kind === 'workspace-agent') {
    agentView.draft = (v.instruction || '').trim();
    if (!agentView.draft) {
      const input = form.elements.namedItem('instruction');
      input.setCustomValidity('请先输入要交给 Agent 的指令。');
      input.reportValidity();
      return;
    }
    return useAssistant(false);
  }
  if (kind === 'connection-setup' || kind === 'connection-action') return connectionsSubmit(form, connectionsView, personalContext());
  if (kind === 'workspace-bookmark') {
    saveWorkbenchBookmark(v.address);
    chooseWorkspace();
    const saved = dialog.querySelector('.saved-workbench a');
    if (submitter?.value === 'open') return saved.click();
    saved.focus();
    toast('工作台地址已保存到此浏览器');
    return;
  }
  if (kind.startsWith('custom-')) return customizeSubmit(form, customizationContext());
  if (kind.startsWith('rule-')) return rulesSubmit(form, customizationContext());
  if (kind === 'workbench-launch' && personal && temporaryAccess) {
    loginError = '';
    try {
      const page = await enterWorkbench(v.launch);
      history.replaceState(history.state, '', location.pathname + location.search + '#' + page);
      await refresh(true);
      if (locked && !bootError) throw new Error('浏览器未保存登录状态。请用系统浏览器打开 Agent 提供的新链接。');
      route();
      resumeLoginDraft();
      void checkAssistant();
    } catch (error) {
      loginError = error.message;
      render();
    }
    return;
  }
  if (kind === 'unlock') {
    await request('/api/workbench/session', { token: v.token });
    form.reset();
    await refresh(true);
    void checkAssistant();
    render();
    loadPageData();
    resumeLoginDraft();
    return;
  }
  if (kind === 'reset') {
    if (browserOnly) return;
    await withSandboxLock(() => saveSandbox(createState()));
    if (!personal) saveCalendarVisibility([]);
    bootError = '';
    storageWarning = '';
    Object.assign(agentView, {draft:'',result:null,error:''});
    ui.play = null;
    ui.params = {};
    ui.scene = null;
    ui.anchor = state?.today || sandbox.today;
    dialog.close();
    render();
    toast('示例沙盒已重置');
    return;
  }
  if (kind === 'test-connection') {
    const response = await fetch('/api/skill/v1', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + v.token },
      body: JSON.stringify({ tool: 'list_tools', arguments: {} }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '连接测试失败');
    form.reset();
    const tools = payload.result?.tools || [],
      scoped = tools.filter((t) => t.name?.startsWith('timeagent_'));
    modal(
      '授权连接测试',
      `<p>服务已接受凭据。该客户端可调用 ${scoped.length} 个 TimeSkill 工具。</p>${scoped.length ? '' : '<p class="hint">请在个人服务中为客户端分配需要的 TimeSkill 工具权限。</p>'}<details class="result-json"><summary>完整工具发现响应</summary><pre>${json(payload)}</pre></details>`
    );
    return;
  }
  if (kind === 'play') {
    if (browserOnly) return;
    const sc = scenarioCatalog(sandbox).find((s) => s.id === id),
      params = { ...v };
    for (const f of sc.fields) if (f.type === 'number') params[f.key] = Number(params[f.key]);
    const result = await withSandboxLock(() => {
      const current = loadSandbox();
      let output;
      try {
        output = runScenario(current, id, params);
      } catch (error) {
        if (error.state) saveSandbox(error.state);
        throw error;
      }
      saveSandbox(output.state);
      return output;
    });
    ui.play = { id, data: result };
    ui.scene = id;
    ui.params[id] ??= {};
    Object.assign(ui.params[id], v);
    render();
    toast('场景已执行');
    return;
  }
  if (kind === 'event') {
    const category = (state.categories || []).find(entry => entry.id === v.type);
    const original = form.dataset.editBase && JSON.parse(form.dataset.editBase);
    const args = {
      title: v.title.trim(),
      ...formEventRange(form),
      calendarId: v.calendarId,
      type: category ? (original?.type || 'personal') : v.type,
      ...(category ? { categoryId: category.id } : original?.categoryId ? { categoryId: null } : {}),
      location: v.location.trim(),
      fixed: d.has('fixed'),
      repeat: v.repeat,
      until: v.repeat !== 'none' && v.until ? v.until : null,
    };
    try { normalizeEvent(args); } catch (error) {
      const input = !args.title ? form.elements.title : args.until && args.until < args.start.slice(0,10) ? form.elements.until : form.elements.end;
      const area = form.querySelector('.form-error');
      area.id = 'event-form-error';
      formError(form,error.message);
      input.setAttribute('aria-invalid','true');
      input.setAttribute('aria-errormessage',area.id);
      input.focus();
      return;
    }
    const fields = form.querySelector('.editor-fields');
    fields.inert = true;
    try { if (!await saveFormRecord(form,args,perform,latestEditedRecord)) return; }
    finally { fields.inert = false; }
    ui.anchor = v.start.slice(0, 10);
  }
  if (kind === 'delete-event') await perform('delete_event', { id });
  if (kind === 'import') {
    const file = d.get('ics');
    if (!file?.size || file.size > 2 * 1024 * 1024) throw new Error('请选择 2 MiB 以内的 ICS 文件。');
    const text = await file.text();
    if (text.length > 500000) throw new Error('单次导入最多支持 50 万字符。');
    const r = await perform('import_ics', { text });
    render();
    const missingTypes = r.unmatchedCategories?.length
      ? `<p class="hint">以下类型尚未匹配。可在「我的快捷功能」创建同名类型，再导入同一文件更新分类：${r.unmatchedCategories.map(esc).join('、')}。</p>`
      : '';
    modal('ICS 导入结果', `<dl class="import-counts">${[['新增',r.created],['已更新',r.updated],['无变化',r.unchanged]].map(([label,n]) => `<div><dt>${label}</dt><dd>${Number(n)}</dd></div>`).join('')}</dl>${missingTypes}<div class="form-actions">${action('cancel','完成','','primary')}</div>`,{icon:'check'});
    return;
  }
  if (kind === 'free') {
    if (v.end < v.start) throw new Error('截止日期需要晚于或等于开始日期。');
    const r = await perform('find_free_time', {
      start: v.start,
      end: shift(v.end, 1),
      minutes: Number(v.minutes),
    });
    render();
    modal(
      '查询结果',
      (r.slots.length
        ? `<div class="block-list">${r.slots.map((s) => `<div><i class="dot green"></i><span><strong>${pretty(s.start)} — ${pretty(s.end)}</strong><small>${s.minutes} 分钟</small></span></div>`).join('')}</div>`
        : empty('此范围内没有符合时长要求的空闲时间')) + ruleNotesHtml(r.ruleNotes)
    );
    return;
  }
  if (kind === 'plan') {
    const r = await perform('plan_tasks', { from: v.from });
    render();
    modal(
      '任务排程结果',
      `<p>已排入 <strong>${r.blocks.length}</strong> 个学习时间块。${r.unscheduled?.length ? `仍有 ${r.unscheduled.length} 个任务未全部排入。` : '当前任务已按可用时间安排。'}</p>${ruleNotesHtml(r.ruleNotes)}${r.unscheduled?.length ? `<pre>${json(r.unscheduled)}</pre>` : ''}<div class="form-actions">${action('cancel', '完成')}</div>`
    );
    return;
  }
  if (kind === 'task') {
    const args = {
        title: v.title.trim(),
        dueAt: v.dueAt,
        estimateMinutes: Number(v.estimateMinutes),
        priority: v.priority,
        ...(id ? { progress: Number(v.progress) } : {}),
    };
    const changed = [...form.querySelectorAll('[name="sub-done"]')].filter(step => step.checked !== step.defaultChecked);
    if (changed.length) {
      args.completedSteps = changed.map(step => ({id:step.value,done:step.checked}));
      delete args.estimateMinutes;
      delete args.progress;
    }
    if (!await saveFormRecord(form,args,perform,latestEditedRecord)) return;
  }
  if (kind === 'split') {
    if (!form.querySelector('[data-row]')) throw new Error('请至少保留一个子任务。');
    const subtasks = [...form.querySelectorAll('[data-row]')].map((row) => ({
      ...(row.dataset.id ? { id: row.dataset.id } : {}),
      title: row.querySelector('[name=sub-title]').value.trim(),
      minutes: Number(row.querySelector('[name=sub-minutes]').value),
      done: row.dataset.done === 'true',
    }));
    const result = await perform('save_subtasks', { id, subtasks });
    if (returnToTaskAfterSplit(result.task)) {
      render();
      toast('拆解已保存');
      return;
    }
  }
  if (dialog.open) dialog.close();
  render();
  toast(kind === 'delete-event' ? '日程已删除' : '修改已保存');
}
// Some touch browsers apply :active only after the finger is lifted.
let touchPress;
function releaseTouch(event) {
  if (!touchPress || (event?.pointerId != null && event.pointerId !== touchPress.id)) return;
  touchPress.node.removeAttribute('data-touch-pressed');
  touchPress = undefined;
}
document.addEventListener('pointerdown', event => {
  if (event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0) return;
  releaseTouch();
  const node = event.target.closest('button,a[href],summary,[role="button"],label');
  if (!node || node.matches(':disabled,[aria-disabled="true"],[aria-busy="true"],.scrim,.calendar-scrim')) return;
  if (node.matches('label') && !node.querySelector('input:is([type="checkbox"],[type="radio"]):enabled')) return;
  touchPress = {node, id:event.pointerId, x:event.clientX, y:event.clientY};
  node.setAttribute('data-touch-pressed','');
}, {passive:true});
document.addEventListener('pointermove', event => {
  if (touchPress?.id === event.pointerId && Math.hypot(event.clientX-touchPress.x,event.clientY-touchPress.y) > 8) releaseTouch(event);
}, {passive:true});
for (const type of ['pointerup','pointercancel','lostpointercapture']) document.addEventListener(type,releaseTouch,{passive:true});
window.addEventListener('blur',releaseTouch);

// Immediate actions finish in the current frame. Show progress for operations that actually take time.
function pendingFeedback(button) {
  if (!button) return () => {};
  const timer = setTimeout(() => {
    if (!button.isConnected) return;
    button.dataset.pending = '';
    button.setAttribute('aria-busy','true');
  },160);
  return () => {
    clearTimeout(timer);
    if (button.hasAttribute('data-pending')) {
      button.removeAttribute('data-pending');
      button.removeAttribute('aria-busy');
    }
  };
}
document.addEventListener('click', async (event) => {
  const calendarMenu = shell.querySelector('.calendar-more[open]');
  if (calendarMenu && (!calendarMenu.contains(event.target) || event.target.closest('[data-act]'))) calendarMenu.open = false;
  if (dialog.open && event.target.closest('dialog a[href^="#"], .workspace-choices a:not([target="_blank"])')) {
    dialog.close();
    ui.menu = false;
    render();
  }
  const currentLink = event.target.closest('.sidebar a');
  if (currentLink && ui.menu && currentLink.hash === '#' + ui.page) {
    event.preventDefault();
    ui.menu = false;
    render();
    return;
  }
  const btn = event.target.closest('[data-act]');
  if (!btn || btn.matches(':disabled,[aria-disabled="true"]')) return;
  event.preventDefault();
  if (acting) {
    if (btn.dataset.act === 'cancel' && dialog.open) dismissDialog(btn.matches('.modal-head button'));
    return;
  }
  acting = true;
  if (shell.contains(btn)) actionOrigin = {page:ui.page, selector:focusedControl(shell,btn), fromTools:!!btn.closest('.calendar-more')};
  const done = pendingFeedback(btn);
  try {
    await onAction(btn);
  } catch (e) {
    toast(e.message || '操作失败');
  } finally {
    done();
    actionOrigin = undefined;
    acting = false;
  }
});
document.addEventListener('keydown', event => {
  if (dialog.open && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing && !event.altKey && !event.shiftKey) {
    const editor = dialog.querySelector('.calendar-editor');
    if (editor) {
      event.preventDefault();
      if (!event.repeat && !acting) editor.requestSubmit(editor.querySelector('.form-actions .primary'));
      return;
    }
  }
  const calendarMenu = event.key === 'Escape' && !dialog.open && shell.querySelector('.calendar-more[open]');
  if (calendarMenu) {
    calendarMenu.open = false;
    calendarMenu.querySelector('summary')?.focus();
  } else if (event.key === 'Escape' && ui.menu && !dialog.open) {
    ui.menu = false;
    render();
    document.querySelector('.mobile-tabs [data-act="menu"]')?.focus();
  } else if (event.key === 'Escape' && ui.page === 'calendar' && ui.calendarSideOpen && narrowCalendar.matches && !dialog.open) {
    ui.calendarSideOpen = false;
    render();
    shell.querySelector('[data-act="calendar-sidebar"]')?.focus();
  }
});
narrowCalendar.addEventListener('change', event => {
  const hadMenu = ui.menu;
  if (!event.matches) ui.menu = false;
  ui.calendarSideOpen = !event.matches;
  if (!calendarViewChosen) ui.view = event.matches ? 'day' : 'week';
  if (ui.page === 'calendar' || hadMenu) render();
});
document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  if (acting) return;
  acting = true;
  const button = event.submitter || form.querySelector('button[type="submit"],button:not([type])');
  const wasFocused = button && document.activeElement === button;
  const done = pendingFeedback(button);
  if (button) button.disabled = true;
  if (['event','delete-event','split'].includes(form.dataset.form)) form.dataset.submitting = '';
  try {
    await submit(form, button);
  } catch (e) {
    formError(form, String(e.message || e));
  } finally {
    done();
    delete form.dataset.submitting;
    if (button) button.disabled = false;
    if (wasFocused && button.isConnected && document.activeElement === document.body) button.focus({preventScroll:true});
    acting = false;
  }
});
document.addEventListener('change', (event) => {
  const t = event.target;
  if (t.matches('[data-calendar-source]')) {
    const hidden = new Set(ui.hiddenCalendars);
    if (t.checked) hidden.delete(t.value);
    else hidden.add(t.value);
    saveCalendarVisibility([...hidden]);
    render();
    shell.querySelector(`[data-calendar-source][value="${CSS.escape(t.value)}"]`)?.focus({preventScroll:true});
    return;
  }
  if (t.matches('form[data-form="task"] [name="sub-done"]')) syncTaskTotals(t.form);
  if (t.matches('[data-calendar-type]')) {
    ui.filter = [...document.querySelectorAll('[data-calendar-type]:checked')].map(input => input.value);
    render();
    shell.querySelector(`[data-calendar-type][value="${CSS.escape(t.value)}"]`)?.focus({preventScroll:true});
  }
  if (t.matches('[data-calendar-jump]') && t.validity.valid && /^\d{4}-\d{2}-\d{2}$/.test(t.value)) {
    ui.anchor = calendarDay(t.value);
    ui.miniMonth = null;
    if (narrowCalendar.matches) ui.calendarSideOpen = false;
    render();
  }
  if (t.matches('[data-audit-filter]')) {
    const key = t.dataset.auditFilter;
    if (key === 'auditSource' || key === 'auditRange') {
      ui[key] = t.value;
      ui.auditSelected = null;
      render();
    }
  }
  if (t.matches('[data-filter]')) {
    ui.filter = t.value;
    render();
  }
  if (t.form?.dataset.form === 'event' && t.name === 'allDay') {
    toggleAllDay(t.form);
    rememberDuration(t.form);
    displayConflicts(t.form);
  }
  if (t.form?.dataset.form === 'event' && t.name === 'type') {
    useCategoryDuration(t.form);
    displayConflicts(t.form);
  }
  if (t.name === 'repeat') {
    const wrap = t.form.querySelector('[data-repeat-field]');
    wrap.hidden = t.value === 'none';
  }
});
document.addEventListener('toggle',event => {
  if (event.target.matches('[data-agent-example]')) agentView.replayOpen = event.target.open;
},true);
document.addEventListener('input', (event) => {
  const t = event.target;
  if (t.form?.dataset.form === 'event') {
    const invalid = t.form.querySelector('[aria-invalid="true"]');
    if (invalid) {
      invalid.removeAttribute('aria-invalid');
      invalid.removeAttribute('aria-errormessage');
      t.form.querySelector('.form-error').textContent = '';
    }
  }
  if (t.id === 'agent-instruction') { t.setCustomValidity(''); agentView.draft = t.value; }
  if (t.form?.dataset.form === 'play') {
    const id = t.form.dataset.id;
    const values = Object.fromEntries(new FormData(t.form));
    ui.params[id] = values;
    const valid = [...t.form.querySelectorAll('input')].every((input) => input.validity.valid);
    const preview = valid ? renderScenarioPrompt(id, values) : '填写完整参数后可预览指令。';
    document.querySelector('[data-prompt]').textContent = preview;
    document.querySelector('[data-last-title]').textContent =
      ui.play?.id === id && ui.play.data.prompt !== preview ? '上次执行结果' : '执行结果';
  }
  if (t.form?.dataset.form === 'event' && ['start', 'end'].includes(t.name)) {
    if (t.name === 'end') {
      t.form.dataset.manualEnd = 'true';
      rememberDuration(t.form);
    }
    if (t.name === 'start') shiftEventEnd(t.form);
    displayConflicts(t.form);
  }
  if (t.matches('[data-search]')) {
    browserCalendar?.destroy();
    ui.search = t.value;
    const draft = document.createElement('template');
    draft.innerHTML = calendarPage(state, ui);
    document
      .querySelector('[data-calendar-content]')
      .replaceChildren(...draft.content.querySelector('[data-calendar-content]').childNodes);
    mountCalendar();
  }
});
window.addEventListener('hashchange', () => {
  // A chat browser may reuse an open tab when the new link changes only the fragment.
  if (/^#open-(calendar|workbench)=/.test(location.hash)) location.reload();
  else route();
});
function refreshAgendaClock() {
  if (document.hidden) return;
  const clock = campusClock();
  if (sandbox && !acting && !dialog.open && sandbox.today !== clock.slice(0,10)) {
    const previousDay = sandbox.today;
    try {
      sandbox = loadSandbox();
      if (!personal) {
        state = sandbox;
        if (ui.anchor === previousDay) ui.anchor = sandbox.today;
        render();
      }
    } catch (error) { toast(error.message); }
  }
  if (ui.page !== 'home') return;
  const lead = shell.querySelector('.daybook-lead[data-weather="neutral"]');
  if (lead) updateDaybookSky(lead);
  updateAgendaStatus(shell);
  const summaries = [['[data-next-arrangement]',nextArrangement], ['[data-open-slot]',openSlotSummary]];
  for (const [selector, summary] of summaries) {
    const node = shell.querySelector(selector);
    if (!state || !node || node.dataset.clock === clock) continue;
    const fragment = document.createElement('template');
    fragment.innerHTML = summary(state,clock);
    if (node.innerHTML !== fragment.innerHTML) node.replaceChildren(fragment.content);
    node.dataset.clock = clock;
  }
}
window.setInterval(refreshAgendaClock, 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden || acting || dialog.open) return;
  refreshAgendaClock();
  if (personal) void refresh();
});
window.addEventListener('storage', (e) => {
  if (e.key === calendarPreferenceKey() || e.key === null) {
    loadedCalendarPreference = undefined;
    if (ui.page === 'calendar' && !dialog.open) render();
  }
  if (e.key === key && !acting && !dialog.open) {
    try {
      sandbox = loadSandbox();
      if (!personal) state = sandbox;
      render();
    } catch {}
  }
});
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  editorBeforeDelete = undefined;
  taskBeforeSplit = undefined;
  const origin = dialogOrigin;
  dialogOrigin = undefined;
  if (!origin || origin.page !== ui.page) return;
  const finish = () => {
    if (dialog.open || origin.page !== ui.page) return;
    const focused = document.activeElement;
    if (focused !== document.body && !dialog.contains(focused)) return;
    if (!refocus(shell,origin.selector)) {
      const fallback = origin.fromTools ? '.calendar-more summary' : ui.page === 'calendar' ? '.calendar-add' : '#content';
      shell.querySelector(fallback)?.focus({preventScroll:true});
    }
  };
  finish();
  requestAnimationFrame(finish);
});
dialog.addEventListener('cancel', event => {
  event.preventDefault();
  dismissDialog(true);
});
const outsideDialog = event => {
  const rect = dialog.getBoundingClientRect();
  return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
};
let pressedBackdrop = false;
dialog.addEventListener('pointerdown', event => { pressedBackdrop = outsideDialog(event); });
dialog.addEventListener('pointercancel', () => { pressedBackdrop = false; });
dialog.addEventListener('click', (e) => {
  if (pressedBackdrop && outsideDialog(e)) dismissDialog(true);
  pressedBackdrop = false;
});
async function boot() {
  const exchanged = await workbenchLaunch;
  try {
    document.documentElement.dataset.theme =
      localStorage.getItem('timeagent.theme') ||
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    await withSandboxLock(() => {
      sandbox = loadSandbox();
      if (!localStorage.getItem(key)) saveSandbox(sandbox);
      if (!personal) state = sandbox;
    });
  } catch (e) {
    if (personal) storageWarning = '当前浏览器无法持久化体验沙盒。';
    else bootError = e.message;
  }
  route();
  if (personal) {
    await refresh(true);
    if (state) clearLaunchTicket();
    if (locked && exchanged === true) loginError = '浏览器未保存登录状态。请用系统浏览器打开 Agent 提供的新链接。';
    if (locked && !temporaryAccess && exchanged === false) toast(launchNotice);
    setInterval(() => {
      void refresh();
    }, 4000);
  }
  if (state) ui.anchor = state.today;
  loading = false;
  render();
  loadPageData();
  resumeLoginDraft();
  if (personal && ui.page === 'connections') {
    const url = new URL(location.href);
    const success = url.searchParams.get('connected'), error = url.searchParams.get('connectError');
    if (success || error) {
      toast(success ? '应用授权已完成' : '授权未完成，可重新连接');
      url.searchParams.delete('connected');
      url.searchParams.delete('connectError');
      history.replaceState(history.state,'',url);
    }
  }
  if (!locked) void checkAssistant();
  try {
    const res = await fetch('./evidence/agent.json', { cache: 'no-store' });
    if (res.ok) {
      ui.evidence = await res.json();
      if (['home', 'install', 'audit'].includes(ui.page) && !dialog.open && !locked) render();
    }
  } catch {}
}
void boot();
