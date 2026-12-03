import {
  createState,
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
import { addMinutes, weeklyRuleWindows } from './shared/timeagent-model.mjs';
import { calendarPage, eventForm, formEventRange, mountBrowserCalendar, toggleAllDay } from './pages/calendar.mjs';
import { customizePage, customizeAction, customizeSubmit } from './pages/personalization.mjs';
import { rulesPage, rulesAction, rulesSubmit, ruleNotesHtml } from './pages/rules.mjs';
import { dashboard, updateAgendaStatus } from './pages/dashboard.mjs';
import { createAgentView, demoIntent, confirmDemo, recordingDialog } from './components/workspace-agent.mjs';
import { workspaceChoices, saveWorkbenchBookmark } from './components/workspace-picker.mjs';
import { bindReplay } from './components/workflow-replay.mjs';
import { aboutContent } from './pages/about.mjs';
import { tasksPage, taskForm } from './pages/tasks.mjs';
import { playPage } from './pages/playground.mjs';
import { auditPage } from './pages/audit.mjs';
import { changes, toolTitle } from './components/tool-results.mjs';
import { installPage, command, evidenceHtml } from './pages/install.mjs';
import { isLocalWorkbenchAddress, webWorkspace } from './shared/web-workspace.mjs';
import { workbenchLaunch, hasLaunchTicket, clearLaunchTicket, enterWorkbench, launchNotice } from './workbench-launch.mjs';
const personalSite = document.querySelector('meta[name=timeagent-mode]')?.content === 'personal';
const temporaryAccess = document.querySelector('meta[name=timeagent-access]')?.content === 'temporary';
const workspace = webWorkspace(location.search, personalSite);
const { personal, browser: browserOnly, storage: key } = workspace;
const hosted = !!document.querySelector('meta[name=timeagent-runtime][content=node]') && !browserOnly && personalSite === personal;
const agentView = createAgentView();
const shell = document.querySelector('#shell'),
  dialog = document.querySelector('dialog');
const pages = {
  home: { title: '工作台', icon: 'home' },
  calendar: { title: '日程管理', icon: 'calendar', description: '查看课表、查找空档，协调课程和校园活动。' },
  tasks: { title: '任务规划', icon: 'tasks', description: '把课业拆成可完成的步骤，安排到截止前的空闲时段。' },
  customize: { title: '我的快捷功能', icon: 'sliders', description: '创建自己的日程类型，把常用安排保存为可重复执行的步骤。' },
  rules: { title: '排程规则', icon: 'shield', description: '为固定安排留出时间，告诉 Agent 你习惯怎样工作。' },
  playground: { title: 'Skill 体验', icon: 'flask', description: '选择校园场景，修改指令参数，查看工具调用如何改变日程。' },
  install: { title: 'Skill 安装', icon: 'grid', description: '连接你常用的 Agent，与工作台共享日历和任务。' },
  audit: { title: '执行记录', icon: 'activity', description: '查看每次调用的参数、返回结果和数据变化。' },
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
const ui = {
  page: 'home',
  menu: false,
  anchor: null,
  view: 'week',
  filter: 'all',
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
    return s;
  }
  return createState({ sample: !browserOnly });
}
function saveSandbox(s) {
  localStorage.setItem(key, JSON.stringify(s));
  sandbox = s;
  if (!personal) state = s;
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
  if (refreshing || (!initial && (acting || dialog.open || document.hidden || locked))) return;
  refreshing = true;
  const stamp = revision;
  try {
    const data = await request('/api/timeagent/state');
    if (revision !== stamp) return;
    const changed =
      JSON.stringify(state) !== JSON.stringify(data.state) ||
      JSON.stringify(connections) !== JSON.stringify(data.connections);
    if (!ui.anchor || ui.anchor === state?.today) ui.anchor = data.state.today;
    state = data.state;
    connections = data.connections || [];
    locked = false;
    bootError = '';
    if (changed && !initial) render();
    else document.querySelector('#live-error')?.remove();
  } catch (e) {
    if (e.status === 401) {
      locked = true;
      state = undefined;
      connections = [];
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
async function perform(tool, args) {
  if (personal) {
    revision++;
    let data;
    try {
      data = await request('/api/timeagent/tool', { tool, arguments: args, requestId: crypto.randomUUID() });
    } catch (e) {
      if (e.status === 401) {
        locked = true;
        state = undefined;
        connections = [];
        dialog.close();
        render();
      }
      throw e;
    }
    state = data.state;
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
function modal(title, html) {
  shell.querySelector('[data-recording-showcase] video')?.pause();
  dialog.innerHTML = `<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2>${iconBtn('cancel', '关闭', 'close')}</div><div class="modal-body">${html}</div>`;
  if (!dialog.open) dialog.showModal();
  const eventForm = dialog.querySelector('form[data-form="event"]');
  if (eventForm) displayConflicts(eventForm);
}
function chooseWorkspace() {
  modal('打开工作台', workspaceChoices({ personalSite, personal, browserOnly, canCopyShared: personal && !temporaryAccess && !locked && !!state }));
}
function lockedWorkspace() {
  if (temporaryAccess) {
    const ready = hasLaunchTicket();
    const input = ready ? '' : field('登录链接或一次性登录码', 'launch', 'password', '', 'required autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="4096"');
    return `<div class="panel lock-panel">${ico('shield', 28)}<h2>登录个人工作台</h2>
      <p>${ready ? '点击下方按钮，使用收到的一次性链接登录。' : '请从与 Agent 的对话中复制完整登录链接或一次性登录码，粘贴到下方。'}</p>
      <form data-form="workbench-launch" autocomplete="off">${input}<div class="form-error" role="alert">${esc(loginError || launchNotice)}</div>
      <button class="btn primary">进入个人工作台</button></form></div>`;
  }
  const unlockForm = `<form data-form="unlock">${field('工作台密钥', 'token', 'password', '', 'required autocomplete="off"')}<div class="form-error" role="alert"></div><button class="btn primary">解锁工作区</button></form>`;
  const instructions = !isLocalWorkbenchAddress(location)
    ? `<p>在运行这个工作台的服务器终端执行下方命令，然后在自己的浏览器打开生成的 60 秒解锁链接。</p>${command('npm run workbench:host -- --login-link')}
      <p>工作台由他人部署时，请向管理员索取自己的访问方式。</p><details><summary>使用工作台密钥解锁</summary>${unlockForm}</details>`
    : `<p>对已接入的 Agent 说「打开我的个人工作台${ui.page === 'calendar' ? '日历' : '首页'}」，或在部署 TimeAgent 的本机终端复制密钥后解锁。</p>${command('npm run connect -- --copy-workbench-key')}${unlockForm}`;
  return `<div class="panel lock-panel">${ico('shield', 28)}<h2>解锁个人工作区</h2>${instructions}<p><a class="text-link" href="./?workspace=browser#home">先用浏览器工作台</a> · <a class="text-link" href="#install">安装指南</a></p></div>`;
}
let browserCalendar;
function mountCalendar() {
  browserCalendar = mountBrowserCalendar(shell.querySelector('[data-browser-calendar]'), state, ui, (start, allDay) => {
    modal('新建日程', eventForm(state, ui.anchor, undefined, start, allDay));
  });
}
function render() {
  browserCalendar?.destroy();
  const page = pages[ui.page] || pages.home;
  const nav = (group) =>
    group
      .map(
        (k) =>
          `<a class="${k === ui.page ? 'active' : ''}" ${k === ui.page ? 'aria-current="page"' : ''} href="#${k}">${ico(pages[k].icon, 18)}<span>${esc(pages[k].title)}</span></a>`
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
  const hour = Number(campusClock().slice(11, 13));
  const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const dateLabel = date ? `${date.slice(0, 4)}年${md(date)}　星期${dayName(date).slice(1)}` : '';
  const title = home ? browserOnly ? '我的工作台' : personal && state ? greeting : personal ? '个人工作台' : '校园示例工作台' : ui.page === 'playground' ? 'Skill Playground' : page.title;
  const primaryPages = ['home', 'calendar', 'tasks'];
  shell.innerHTML = `<div class="layout ${ui.menu ? 'nav-open' : ''}">
    <aside class="sidebar" id="workspace-nav">
      <div class="brand-row"><a href="#home" class="brand" aria-label="TimeAgent 工作台"><img src="./icon.svg" alt="" width="35" height="35"><strong>TimeAgent</strong></a>
        ${iconBtn('menu', '关闭菜单', 'close', 'data-drawer-close')}</div>
      <div class="nav-label">工作空间</div><nav aria-label="工作空间">${nav(['home', 'calendar', 'tasks', 'rules', 'customize'])}</nav>
      <div class="nav-label">Agent 工具</div><nav aria-label="Agent 工具">${nav(['playground', 'install', 'audit'])}</nav>
      <button type="button" class="about-link" data-act="about">${ico('book', 17)}作品介绍</button>
      <div class="workspace-id"><span class="workspace-mark">${ico(personal || browserOnly ? 'user' : 'campus', 22)}</span><span><strong>${personal ? '个人工作区' : browserOnly ? '浏览器工作台' : '校园体验工作区'}</strong><small>${personal ? '与已连接的 Agent 共享' : '数据保存在此浏览器'}</small></span></div>
    </aside>
    <button class="scrim" aria-label="收起菜单" data-act="menu"></button>
    <div class="main-area" ${ui.menu ? 'inert' : ''}>
      <header class="topbar"><div class="crumb"><img class="mobile-brand-icon" src="./icon.svg" alt="" width="26" height="26">${ico('sidebar', 16)}<span>工作空间</span><i>/</i><strong>${page.title}</strong></div>
        <div class="top-tools"><span class="mode"><i></i>${personal ? '个人模式' : browserOnly ? '仅此浏览器' : '体验沙盒'}</span><button type="button" class="workbench-trigger" data-act="choose-workspace" aria-haspopup="dialog">${ico('layers',15)}打开工作台</button><span class="top-rule"></span>${iconBtn('theme', '切换深浅主题', document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</div></header>
      <main id="content" tabindex="-1" data-section="${ui.page}">
        <div class="page-head${home ? ' welcome-head' : ''}"><div>
          ${home && date ? `<div class="welcome-date">${ico('calendar', 14)}<time datetime="${esc(date)}">${esc(dateLabel)}</time></div>` : ''}
          <h1>${esc(title)}</h1>
          ${home ? '' : `<p>${esc(page.description)}</p>`}
        </div><div class="head-actions">${area === undefined ? headActions() : ''}</div></div>
        ${storageWarning ? `<div class="notice">${esc(storageWarning)}</div>` : ''}<div id="page">${area ?? pageContent()}</div>
      </main>
    </div>
    <nav class="mobile-tabs" aria-label="快捷导航" ${ui.menu ? 'inert' : ''}>
      ${primaryPages.map(k => `<a href="#${k}" ${k === ui.page ? 'aria-current="page"' : ''}>${ico(pages[k].icon, 20)}<span>${({home:'工作台',calendar:'日程',tasks:'任务'})[k]}</span></a>`).join('')}
      <button type="button" data-act="menu" aria-label="打开菜单" aria-controls="workspace-nav" aria-expanded="${ui.menu}" class="${primaryPages.includes(ui.page) ? '' : 'is-current'}">${ico('menu',20)}<span>更多</span></button>
    </nav>
  </div>`;
  if (home) {
    bindReplay(shell);
    updateAgendaStatus(shell);
  }
  mountCalendar();
  const tabTitle = home && browserOnly ? '我的浏览器工作台' : home && personal ? '个人工作台' : page.title;
  document.title = `${tabTitle} · TimeAgent`;
}
function headActions() {
  if (ui.page === 'home') {
    const agentShortcut = agentView.capability?.available && !browserOnly
      ? action('focus-agent', '交给 Agent', 'terminal') : '';
    return action('new-event', '新建日程', 'plus', 'primary') + action('new-task', '新建任务', 'tasks') + agentShortcut;
  }
  if (ui.page === 'calendar') return action('new-event', '新建日程', 'plus', 'primary');
  if (ui.page === 'tasks')
    return action('plan', '安排任务', 'calendar') + action('new-task', '新建任务', 'plus', 'primary');
  if (ui.page === 'playground') return action('reset', '重置沙盒', 'reset', '');
  if (ui.page === 'audit') return action('real-trace', '真实 Agent 记录', 'terminal');
  return '';
}
function pageContent() {
  if (ui.page === 'home') return dashboard(state, connections, personal, ui.evidence, agentView, {personal,browser:browserOnly,hosted});
  if (ui.page === 'calendar') return calendarPage(state, ui);
  if (ui.page === 'tasks') return tasksPage(state, ui);
  if (ui.page === 'customize') return customizePage(state);
  if (ui.page === 'rules') return rulesPage(state, ui);
  if (ui.page === 'playground') return sandbox ? playPage(sandbox, ui) : empty('沙盒存储不可用');
  if (ui.page === 'audit') return auditPage(state, ui, personal);
  return installPage(personal, connections, ui);
}
function customizationContext() {
  return { get state() { return state; }, ui, perform, render, modal, toast, closeModal: () => dialog.close() };
}
function route() {
  const target = location.hash.slice(1);
  if (browserOnly && target === 'playground') {
    location.replace('./?workspace=demo#playground');
    return;
  }
  if (target === 'content') {
    document.getElementById('content')?.focus();
    return;
  }
  ui.page = Object.hasOwn(pages, target) ? target : 'home';
  ui.menu = false;
  if (dialog.open) dialog.close();
  render();
  window.scrollTo(0, 0);
}
function changeMonth(day, n) {
  const d = dt(day);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return dateKey(d);
}
function findTask(id) {
  return state.tasks.find((t) => t.id === id);
}
function formError(form, msg) {
  const error = form.querySelector('.form-error');
  if (error) error.textContent = msg;
  else toast(msg);
}
function conflictRows(list) {
  return list.length ? `<pre>${json(list)}</pre>` : empty('所选范围没有时间冲突');
}
function useCategoryDuration(form) {
  if (form.dataset.id || form.dataset.manualEnd || form.elements.allDay.checked || !form.elements.start.value) return;
  const category = state.categories?.find(item => item.id === form.elements.type.value);
  if (category?.defaultMinutes) form.elements.end.value = addMinutes(form.elements.start.value, category.defaultMinutes);
}
function displayConflicts(form) {
  const area = form.querySelector('.event-conflicts');
  if (!area) return;
  area.replaceChildren();
  const { start, end } = formEventRange(form);
  if (!start || !end || end <= start) return;
  try {
    const overlaps = listEvents(state, { start, end }).filter(
      (e) => (e.seriesId || e.id) !== form.dataset.id
    );
    if (overlaps.length) {
      const p = document.createElement('p');
      p.className = 'notice';
      p.textContent =
        '时间重叠：' +
        overlaps
          .slice(0, 3)
          .map((e) => e.title + ' ' + hm(e.start) + '–' + hm(e.end))
          .join('，') +
        '。可修改时间，或保留这项安排。';
      area.append(p);
    }
    const reserved = weeklyRuleWindows(state, { start, end });
    if (reserved.length) {
      const message = document.createElement('p');
      message.className = 'notice';
      message.textContent = '这段时间已按规则留空（' + [...new Set(reserved.map(w => w.ruleName))].join('、') + '）。如果正在记录这项固定活动，可以继续保存。';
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
  if (e.readOnly || e.taskId || e.type === 'focus') {
    modal(
      e.title,
      `<div class="info-body">${pill(calendarCategory(state, e).label, calendarCategory(state, e).color)}<p>${pretty(occ || e.start)} · ${esc(e.location || '')}</p><p>${e.taskId ? '此时间块由任务排程生成。可在任务规划中修改任务并重新排程。' : '此安排来自已同步的日历或课表，请在来源中编辑。'}</p>${e.taskId ? jump('tasks', '打开任务规划') : ''}</div>`
    );
    return;
  }
  modal('编辑日程', eventForm(state, ui.anchor, e));
}
function splitForm(t) {
  const vals = t.subtasks.length ? t.subtasks : [{ title: t.title, minutes: t.estimateMinutes }];
  modal(
    '编辑子任务',
    `<form data-form="split" data-id="${esc(t.id)}"><p class="hint">为每一步填写名称和用时。已有子任务的完成状态将一起保存。</p><div class="split-rows">${vals.map((s) => splitRow(s)).join('')}</div>${action('add-split', '添加一步', 'plus', 'small')}<div class="form-error" role="alert"></div><div class="form-actions"><span></span>${action('cancel', '取消')}<button class="btn primary">保存拆解</button></div></form>`
  );
}
function splitRow(s = {}) {
  return `<div class="split-row" data-row data-id="${esc(s.id || '')}" data-done="${!!s.done}">${field('名称', 'sub-title', 'text', s.title || '', 'required maxlength="180"')}${field('分钟', 'sub-minutes', 'number', s.minutes || 30, 'required min="1" max="10080"')}${iconBtn('remove-split', '移除此步', 'close')}</div>`;
}
function readAudit(id) {
  const e = state.history.find((q) => q.id === id);
  if (!e) return;
  modal(
    toolTitle(e.tool),
    `<p class="inline">${pill(e.status === 'error' ? '失败' : '成功', e.status === 'error' ? 'rose' : 'green')} ${esc(e.source)} · ${esc(e.time)}</p><h3>工具参数</h3><pre>${json({ tool: e.externalTool || e.tool, arguments: e.params, ...(e.requestId ? { requestId: e.requestId } : {}) })}</pre><h3>返回结果</h3><pre>${json(e.result)}</pre><h3>数据差异</h3>${changes(e.diff)}${e.undoable ? `<div class="form-actions">${action('undo', '撤销此修改', 'reset', '', `data-id="${esc(e.id)}"`)}</div>` : ''}`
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
  if (act === 'agent-status') return checkAssistant();
  if (act === 'agent-confirm') return useAssistant(true);
  if (act === 'agent-dismiss') { agentView.result = null; agentView.error = ''; return render(); }
  if (act === 'agent-recording') return modal('OpenClaw 工作流回放',recordingDialog());
  if (act.startsWith('custom-')) return customizeAction(act, btn, customizationContext());
  if (act.startsWith('rule-')) return rulesAction(act, btn, customizationContext());
  switch (act) {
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
      dialog.close();
      break;
    case 'retry':
      await refresh(true);
      render();
      break;
    case 'new-event':
      modal('新建日程', eventForm(state, ui.page === 'calendar' ? ui.anchor : state.today));
      break;
    case 'event':
      readEvent(id, btn.dataset.occ);
      break;
    case 'delete-event':
      modal(
        '删除日程',
        `<p>确认删除「${esc(state.events.find((e) => e.id === id)?.title)}」及其重复安排？</p><form data-form="delete-event" data-id="${esc(id)}"><div class="form-error" role="alert"></div><div class="form-actions"><span></span>${action('cancel', '取消')}<button class="btn danger">确认删除</button></div></form>`
      );
      break;
    case 'prev':
    case 'next': {
      const n = act === 'prev' ? -1 : 1;
      ui.anchor =
        ui.view === 'month' || btn.dataset.period === 'month'
          ? changeMonth(ui.anchor, n)
          : shift(ui.anchor, n * (ui.view === 'week' ? 7 : 1));
      render();
      break;
    }
    case 'today':
      ui.anchor = state.today;
      render();
      break;
    case 'view':
      ui.view = view;
      render();
      break;
    case 'pick-day':
      if (dialog.open) {
        dialog.close();
        ui.search = '';
        ui.filter = 'all';
      }
      ui.anchor = date;
      ui.view = 'day';
      if (ui.page !== 'calendar') location.hash = 'calendar';
      else render();
      break;
    case 'free': {
      const a = ui.anchor;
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
      download(r.text, 'timeagent.ics', 'text/calendar;charset=utf-8');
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
      break;
    case 'remove-split':
      btn.closest('[data-row]').remove();
      break;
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
      const subtasks = task.subtasks.map(step =>
        step.id === btn.dataset.step ? { ...step, done: !step.done } : step
      );
      await perform('save_subtasks', { id, subtasks });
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
      break;
    case 'copy': {
      const text = btn.dataset.text;
      if (navigator.clipboard?.writeText)
        try {
          await navigator.clipboard.writeText(text);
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
        `<p>在已完成安装的个人项目中用 Agent 查询本周课表，然后打开个人工作台查看执行记录。手工配置的客户端也可在已设定访问令牌的终端执行只读探测。</p>${command('node scripts/skill-client.mjs list_tools')}<p class="hint">能列出 TimeAgent 工具表示服务接受了该客户端的令牌。</p>`
      );
      break;
  }
}
async function submit(form, submitter) {
  const d = new FormData(form),
    v = Object.fromEntries(d),
    id = form.dataset.id,
    kind = form.dataset.form;
  if (kind === 'workspace-agent') { agentView.draft = v.instruction || ''; return useAssistant(false); }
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
    return;
  }
  if (kind === 'reset') {
    if (browserOnly) return;
    await withSandboxLock(() => saveSandbox(createState()));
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
      `<p>服务已接受凭据。该客户端可调用 ${scoped.length} 个 TimeAgent 工具。</p>${scoped.length ? '' : '<p class="hint">请在个人服务中为客户端分配需要的 TimeAgent 工具权限。</p>'}<details class="result-json"><summary>完整工具发现响应</summary><pre>${json(payload)}</pre></details>`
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
    const original = id && state.events.find(entry => entry.id === id);
    const args = {
      title: v.title.trim(),
      ...formEventRange(form),
      type: category ? (original?.type || 'personal') : v.type,
      ...(category ? { categoryId: category.id } : original?.categoryId ? { categoryId: null } : {}),
      location: v.location.trim(),
      fixed: d.has('fixed'),
      repeat: v.repeat,
      until: v.repeat !== 'none' && v.until ? v.until : null,
    };
    await perform(id ? 'update_event' : 'create_event', id ? { id, ...args } : args);
    ui.anchor = v.start.slice(0, 10);
  }
  if (kind === 'delete-event') await perform('delete_event', { id });
  if (kind === 'import') {
    const file = d.get('ics');
    if (!file?.size || file.size > 2 * 1024 * 1024) throw new Error('请选择 2 MiB 以内的 ICS 文件。');
    const text = await file.text();
    if (text.length > 500000) throw new Error('单次导入最多支持 50 万字符。');
    const r = await perform('import_ics', { text });
    dialog.close();
    render();
    const missingTypes = r.unmatchedCategories?.length
      ? `<p class="hint">以下类型尚未匹配。可在「我的快捷功能」创建同名类型，再导入同一文件更新分类：${r.unmatchedCategories.map(esc).join('、')}。</p>`
      : '';
    modal('ICS 导入结果', missingTypes + `<pre>${json(r)}</pre>`);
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
    const task = findTask(id),
      args = {
        title: v.title.trim(),
        dueAt: v.dueAt,
        estimateMinutes: Number(v.estimateMinutes),
        priority: v.priority,
        ...(id ? { progress: Number(v.progress) } : {}),
      };
    await perform(id ? 'update_task' : 'create_task', id ? { id, ...args } : args);
    if (task?.subtasks?.length) {
      const done = new Set(d.getAll('sub-done'));
      if (task.subtasks.some((s) => !!s.done !== done.has(s.id)))
        await perform('save_subtasks', {
          id,
          subtasks: task.subtasks.map((s) => ({ ...s, done: done.has(s.id) })),
        });
    }
  }
  if (kind === 'split') {
    if (!form.querySelector('[data-row]')) throw new Error('请至少保留一个子任务。');
    const subtasks = [...form.querySelectorAll('[data-row]')].map((row) => ({
      ...(row.dataset.id ? { id: row.dataset.id } : {}),
      title: row.querySelector('[name=sub-title]').value.trim(),
      minutes: Number(row.querySelector('[name=sub-minutes]').value),
      done: row.dataset.done === 'true',
    }));
    await perform('save_subtasks', { id, subtasks });
  }
  if (dialog.open) dialog.close();
  render();
  toast(kind === 'delete-event' ? '日程已删除' : '修改已保存');
}
document.addEventListener('click', async (event) => {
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
  if (!btn || acting) return;
  event.preventDefault();
  acting = true;
  try {
    await onAction(btn);
  } catch (e) {
    toast(e.message || '操作失败');
  } finally {
    acting = false;
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ui.menu && !dialog.open) {
    ui.menu = false;
    render();
    document.querySelector('.mobile-tabs [data-act="menu"]')?.focus();
  }
});
matchMedia('(max-width: 700px)').addEventListener('change', event => {
  if (!event.matches && ui.menu) {
    ui.menu = false;
    render();
  }
});
document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  if (acting) return;
  acting = true;
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await submit(form, button);
  } catch (e) {
    formError(form, String(e.message || e));
  } finally {
    if (button) button.disabled = false;
    acting = false;
  }
});
document.addEventListener('change', (event) => {
  const t = event.target;
  if (t.matches('[data-calendar-type]')) {
    ui.filter = [...document.querySelectorAll('[data-calendar-type]:checked')].map(input => input.value);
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
  if (t.id === 'agent-instruction') agentView.draft = t.value;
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
    if (t.name === 'end') t.form.dataset.manualEnd = 'true';
    if (t.name === 'start' && t.validity.valid) useCategoryDuration(t.form);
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
  if (!document.hidden && ui.page === 'home') updateAgendaStatus(shell);
}
window.setInterval(refreshAgendaClock, 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden || acting || dialog.open) return;
  refreshAgendaClock();
  if (personal) void refresh();
  if (!sandbox || campusClock().slice(0, 10) === sandbox.today) return;
  const oldDay = sandbox.today;
  try {
    sandbox = loadSandbox();
    if (!personal) {
      state = sandbox;
      if (ui.anchor === oldDay) ui.anchor = sandbox.today;
    }
    render();
  } catch (error) {
    toast(error.message);
  }
});
window.addEventListener('storage', (e) => {
  if (e.key === key && !acting && !dialog.open) {
    try {
      sandbox = loadSandbox();
      if (!personal) state = sandbox;
      render();
    } catch {}
  }
});
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) {
    const rect = dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)
      dialog.close();
  }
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
