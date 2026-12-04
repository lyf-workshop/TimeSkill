import { action, empty, esc, ico, jump } from '../components/ui.mjs';
import { command } from './install.mjs';
import { applicationOperations, openApplicationOperation, submitApplicationOperation, nextOperationPage } from '../components/connection-actions.mjs';

const calendars = new Set(['google-calendar', 'icloud-calendar']);
const taskSources = new Set(['feishu', 'google-tasks']);
const icons = { 'icloud-calendar': 'calendar', 'google-calendar': 'calendar', 'google-tasks': 'tasks',
  feishu: 'tasks', gmail: 'inbox', github: 'code', notion: 'book', mcp: 'plug' };
const toolLabels = {
  google_calendar_list: '读取指定时段的日程', google_calendar_create: '创建日程',
  icloud_calendar_discover: '查看可用日历和写入权限', icloud_calendar_list: '读取日程',
  icloud_calendar_create: '创建日程', icloud_calendar_update: '调整原日程时间', icloud_calendar_delete_event: '经确认删除日程', confirm_icloud_event_proposal: '确认本次对话的日程提案',
  gmail_search: '搜索邮件', gmail_get_draft: '读取草稿', gmail_create_draft: '创建草稿', gmail_send_draft: '发送确认过的草稿',
  google_tasks_list: '读取任务清单', google_tasks_create: '创建待办',
  notion_search: '搜索授权页面', notion_create_page: '在指定页面下创建笔记',
  feishu_tasks_list: '读取飞书任务', feishu_tasks_create: '创建任务',
  github_issues_list: '查看仓库 Issue', github_issue_create: '提交 Issue',
};

export function createConnectionsView() {
  return { phase: 'idle', integrations: [], providers: [], icloudSetup: false, managed: false, error: '', syncing: null };
}

export async function loadConnections(view, ctx, savedId) {
  if (!ctx.personal || !ctx.local || view.phase !== 'idle') return;
  view.phase = 'loading';
  const confirmed = savedId || (ctx.provider && new URLSearchParams(location.search).get('connected') === ctx.provider ? ctx.provider : '');
  try {
    let data;
    // Saving a managed account can briefly restart the local service with the new credentials.
    for (const delay of [0, 250, 650, 1200]) {
      if (delay) await new Promise(resolve => setTimeout(resolve,delay));
      try { data = await ctx.request('/api/timeagent/integrations'); }
      catch (error) {
        if (error.status !== 503 || delay === 1200) throw error;
        continue;
      }
      if (!confirmed || data.integrations?.some(item => item.id === confirmed && item.configured)) break;
    }
    if (!Array.isArray(data.integrations)) throw new Error('服务没有返回应用列表。');
    Object.assign(view, { phase: 'ready', integrations: data.integrations, providers: data.providers || [], calendarDefault: data.calendarDefault,
      icloudSetup: data.icloudSetup === true, managed: data.managed === true, error: '' });
  } catch (err) {
    Object.assign(view, { phase: 'error', error: err.message });
  }
  ctx.render();
}

function providerInfo(view, id) {
  return view.providers.find(provider => provider.id === id);
}

function status(item) {
  if (item.issue) return '<span class="connection-status issue">配置异常</span>';
  if (item.configured) return '<span class="connection-status active">已配置</span>';
  return '<span class="connection-status">待配置</span>';
}

function badge(item) {
  return `<span class="connection-icon">${ico(icons[item.id] || 'plug', 21)}</span>`;
}

function planLink(item) {
  return item.configured && taskSources.has(item.id)
    ? `<a class="text-link" href="#external-plan/${esc(item.id)}">安排外部任务 ${ico('right',14)}</a>` : '';
}

function appCards(view) {
  if (!view.integrations.length) return empty('此服务没有提供应用连接');
  const order = ['icloud-calendar', 'google-calendar', 'feishu', 'google-tasks'];
  const rank = id => order.includes(id) ? order.indexOf(id) : order.length;
  const sorted = [...view.integrations].sort((a,b) => rank(a.id) - rank(b.id));
  return `<div class="connection-toolbar">${action('connection-refresh','刷新连接状态','reset','small')}</div><div class="connection-grid">${sorted.map(item => `<article class="panel connection-card">
    <div class="connection-card-head">${badge(item)}${status(item)}</div>
    <h2><a href="#connections/${esc(encodeURIComponent(item.id))}">${esc(item.name)}</a></h2>
    <p>${esc(item.description)}</p><div class="connection-card-foot">${jump('connections/' + encodeURIComponent(item.id), '查看连接')}${planLink(item)}</div>
    </article>`).join('')}</div>`;
}

function instructions(item, view) {
  if (item.id === 'icloud-calendar' && view.icloudSetup)
    return `<p>在 Apple 授权页选择要同步的日历。可以重新打开此页更换选择。</p><a class="btn primary" href="/calendar-connect/">${ico('calendar',16)}连接或选择 Apple 日历</a>`;
  if (calendars.has(item.id)) {
    const google = item.id === 'google-calendar';
    const text = google ? '在部署设备的项目目录运行连接引导，输入已获授权的 Google OAuth 凭据和目标日历 ID。留空将使用主日历。'
      : '在部署设备的项目目录运行连接引导，用 Apple 账户和 App 专用密码选择要同步的日历。';
    return `<p>${text}</p>${command('npm run connect -- --calendar ' + (google ? 'google' : 'icloud'))}`;
  }
  if (item.id === 'mcp')
    return '<p>在部署设备的服务配置中设置 <code>AGENT_MCP_URL</code> 和 <code>AGENT_MCP_TOOLS</code> 工具白名单。使用令牌认证时一并设置 <code>AGENT_MCP_TOKEN</code>，然后重启服务。</p>';
  if (['gmail', 'google-tasks', 'feishu', 'github', 'notion'].includes(item.id))
    return `<p>在部署设备的项目目录运行引导，打开该服务提供的应用授权页。</p>${command('npm run connect -- --app ' + item.id)}`;
  return '<p>请在部署设备上更新此应用的服务配置。</p>';
}

const itemAttr = id => `data-id="${esc(id)}"`;
function defaultControls(item, view) {
  if (!calendars.has(item.id)) return '';
  const options = view.calendarDefault;
  if (options?.canChoose) {
    const names = { local: '工作台日历', 'icloud-calendar':'iCloud 日历', 'google-calendar':'Google 日历' };
    const current = names[options.provider];
    return `<div class="connection-default"><h4>Agent 默认日历</h4><p>${current ? '当前默认来源为' + current + '。' : '尚未指定默认来源。'}</p>
      <div class="connection-default-choices">${item.configured && item.defaultBinding && options.provider !== item.id ? action('connection-default','设为 Agent 默认日历','calendar','small',itemAttr(item.id)) : ''}
      ${options.provider !== 'local' ? action('connection-default','使用工作台日历','home','small',itemAttr('local')) : ''}</div></div>`;
  }
  if (!item.configured || !view.integrations.some(other => other.id !== item.id && other.configured && calendars.has(other.id))) return '';
  return `<details class="connection-default"><summary>设为 Agent 的默认日历来源</summary>
    <p>请在部署设备的项目目录运行下方命令。</p>${command('npm run connect -- --calendar ' + (item.id === 'icloud-calendar' ? 'icloud' : 'google') + ' --set-default --json')}</details>`;
}
function detailPage(item, view) {
  const provider = providerInfo(view, item.id);
  const configure = provider ? `<p>${esc(provider.description)}</p>
      ${action('connection-configure', item.configured ? '更新授权与配置' : '配置连接', 'plug', 'primary', itemAttr(item.id))}`
    : instructions(item, view);
  const actions = (item.actions || []).map(tool => {
    const key = typeof tool === 'string' ? tool : tool.name;
    return `<li>${ico('check',15)}<span>${esc(toolLabels[key] || tool.description || key)}</span></li>`;
  }).join('');
  const sync = item.sync;
  const syncStamp = sync?.syncedAt && new Date(sync.syncedAt);
  const synced = syncStamp && Number.isFinite(syncStamp.getTime()) ? syncStamp.toLocaleString('zh-CN', { hour12:false }) : '';
  const canSync = item.configured && calendars.has(item.id);
  return `<div class="connection-detail"><div class="connection-toolbar"><a class="text-link connection-back" href="#connections">${ico('left',15)}全部应用</a>${action('connection-refresh','刷新连接状态','reset','small')}</div>
    <section class="panel connection-identity"><div class="connection-title">${badge(item)}<h2>${esc(item.name)}</h2>${status(item)}</div>
      <p>${esc(item.description)}</p>${item.issue ? `<p class="connection-problem" role="alert">${esc(item.issue)}</p>` : ''}
      ${planLink(item)}
    </section><div class="connection-columns"><section class="panel connection-block"><h3>连接设置</h3>${configure}
      ${canSync ? `<div class="connection-sync">${action('connection-sync', view.syncing === item.id ? '正在同步' : '立即同步日历', 'reset', 'small',
        itemAttr(item.id) + (view.syncing === item.id ? ' disabled data-pending aria-busy="true"' : view.syncing ? ' disabled' : ''))}${synced ? `<small>${sync.name ? esc(sync.name) + ' · ' : ''}上次同步 ${esc(synced)}</small>` : ''}</div>` : ''}
      ${defaultControls(item, view)}
    </section><section class="panel connection-block"><h3>${item.configured ? '可用操作' : '连接后可用的操作'}</h3>${applicationOperations(item, toolLabels, view)
      ?? (actions ? `<ul class="connection-tools">${actions}</ul>` : '<p>服务尚未提供工具。</p>')}
    </section></div></div>`;
}

export function connectionsPage(view, { personal, local, provider }) {
  if (!personal) return `<section class="panel connection-block"><h2>在个人工作台连接应用</h2><p>在部署个人服务后，可以连接自己的日历、邮件和任务清单。</p>${jump('install','安装个人工作台')}</section>`;
  if (!local) return `<section class="panel connection-block"><h2>在部署设备上管理应用</h2><p>在运行个人服务的设备上打开本机工作台，进入「应用连接」配置账户和同步日历。</p>
    ${command('npm run connect -- --open-workbench')}<a class="text-link" href="./guide/hosted.md" target="_blank" rel="noopener">跨设备访问说明 ${ico('arrowUp',14)}</a></section>`;
  if (view.phase === 'error') return `<section class="panel connection-block" role="alert"><h2>无法读取应用连接</h2><p>${esc(view.error)}</p>${action('connection-refresh','重试','reset','small')}</section>`;
  if (view.phase !== 'ready') return '<section class="panel connection-block" role="status">正在读取应用连接…</section>';
  if (!provider) return appCards(view);
  const item = view.integrations.find(item => item.id === provider);
  return item ? detailPage(item, view) : `<section class="panel connection-block"><h2>未找到此应用</h2>${jump('connections','返回全部应用')}</section>`;
}

function safeHttps(value) {
  try {
    const target = new URL(value);
    return target.protocol === 'https:' && !target.username && !target.password ? target : null;
  } catch { return null; }
}

function oauthUrl(id, value) {
  const target = safeHttps(value);
  const endpoint = id === 'feishu' ? 'https://accounts.feishu.cn/open-apis/authen/v1/authorize'
    : ['gmail', 'google-tasks', 'google-calendar'].includes(id) ? 'https://accounts.google.com/o/oauth2/v2/auth' : '';
  if (!target || target.origin + target.pathname !== endpoint || target.hash ||
    ['client_secret', 'app_secret', 'access_token', 'refresh_token'].some(key => target.searchParams.has(key))) {
    throw new Error('未取得有效的应用授权地址，请重新配置。');
  }
  return target.href;
}

function formFields(provider, mode) {
  const fields = mode === 'oauth' ? provider.oauthFields : provider.fields;
  return (fields || []).filter(f => /^[A-Za-z][\w-]{0,90}$/.test(f.key) && typeof f.label === 'string');
}

function setupForm(provider, mode) {
  const oauth = mode === 'oauth';
  const name = provider.id === 'feishu' ? '飞书' : 'Google';
  const choices = provider.oauthFields?.length && provider.fields?.length
    ? `<div class="segmented connection-modes" role="group" aria-label="授权方式">${[['oauth',name + ' 授权'], ['credential','已有凭据']]
      .map(([key,label]) => `<button type="button" data-act="connection-mode" ${itemAttr(provider.id)} data-mode="${key}" aria-pressed="${key === mode}" class="${key === mode ? 'selected' : ''}">${label}</button>`).join('')}</div>`
    : '';
  const help = (provider.help || []).filter(link => safeHttps(link.url)).map(link =>
    `<a class="text-link" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.label)} ${ico('arrowUp',12)}</a>`).join('');
  const fields = formFields(provider, mode).map(f => `<label class="field">${esc(f.label)}
    <input name="${esc(f.key)}" type="${f.secret ? 'password' : 'text'}" ${f.optional ? '' : 'required'} maxlength="4096"
      autocomplete="off" autocapitalize="none" spellcheck="false"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}></label>`).join('');
  return `<form class="connection-form" data-form="connection-setup" ${itemAttr(provider.id)} data-mode="${mode}" autocomplete="off">
    ${choices}<p class="hint">${esc(oauth ? provider.oauthHelp : provider.description)}</p>
    ${oauth && provider.redirectUri ? `<div class="connection-callback"><span>OAuth 回调地址</span>${command(provider.redirectUri)}</div>` : ''}
    ${help ? `<div class="connection-help">${help}</div>` : ''}${fields}
    <div class="form-error" role="alert"></div><div class="form-actions">${action('cancel','取消')}<button type="submit" class="btn primary">${oauth ? '前往' + name + '授权' : '保存配置'}</button></div>
    </form>`;
}

async function reload(view, ctx, savedId) {
  if (view.phase === 'loading') return;
  view.phase = 'idle';
  await loadConnections(view, ctx, savedId);
}

export async function connectionsAction(act, button, view, ctx) {
  if (!ctx.personal || !ctx.local) return;
  const id = button.dataset.id;
  if (act === 'connection-default' && view.calendarDefault?.canChoose) {
    const binding = view.integrations.find(item => item.id === id && item.configured)?.defaultBinding;
    if (id !== 'local' && (!binding || id !== ctx.provider || !calendars.has(id))) return;
    try {
      const result = await ctx.request('/api/timeagent/calendar-default', {provider:id, ...(binding && {defaultBinding:binding})});
      if (result.calendarDefault?.provider !== id) throw new Error('服务尚未确认默认日历。');
      view.calendarDefault = result.calendarDefault;
      ctx.render();
      ctx.toast('默认日历已更新');
    } catch (error) {
      if (error.status === 409) await reload(view, ctx);
      throw error;
    }
    return;
  }
  if (act === 'connection-tool' || act === 'connection-send-read-draft')
    return openApplicationOperation(button, view, ctx, toolLabels);
  if (act === 'connection-next') return nextOperationPage(button, view, ctx, toolLabels);
  if (act === 'connection-refresh') return reload(view, ctx);
  if (act === 'connection-configure' || act === 'connection-mode') {
    const provider = providerInfo(view, id);
    if (!provider) return;
    const mode = (button.dataset.mode || provider.primary) === 'oauth' && provider.oauthFields?.length ? 'oauth' : 'credential';
    ctx.modal('配置 ' + provider.name, setupForm(provider, mode));
    return;
  }
  if (act === 'connection-sync' && !view.syncing && calendars.has(id) && view.integrations.some(item => item.id === id && item.configured)) {
    view.syncing = id;
    ctx.render();
    try {
      await ctx.request('/api/integrations/' + id + '/sync', {});
      ctx.toast('日历已同步');
      await reload(view, ctx);
    } finally {
      view.syncing = null;
      ctx.render();
    }
  }
}

export async function connectionsSubmit(form, view, ctx) {
  if (!ctx.personal || !ctx.local) throw new Error('请在本机个人工作台完成授权。');
  if (form.dataset.form === 'connection-action') return submitApplicationOperation(form, view, ctx, toolLabels);
  const provider = providerInfo(view, form.dataset.id);
  if (!provider) throw new Error('此服务没有提供该应用的授权表单。');
  const mode = form.dataset.mode;
  const credentials = {};
  const fields = formFields(provider, mode);
  for (const field of fields) {
    const input = form.elements.namedItem(field.key);
    const value = input.value.trim();
    if (value) credentials[field.key] = value;
    if (field.secret) input.value = '';
  }
  try {
    const result = await ctx.request('/api/onboarding/integrations/' + encodeURIComponent(provider.id), {
      credentials, ...(mode === 'oauth' && { oauth: true, returnTo: 'connections' }),
    });
    if (mode === 'oauth') {
      const url = oauthUrl(provider.id, result.authorizationUrl);
      if (form.isConnected && form.closest('dialog')?.open) location.assign(url);
      return;
    }
    if (result.configured !== true) throw new Error('服务尚未确认保存配置。');
  } catch (error) {
    let message = error.message || '配置未能保存。';
    for (const f of fields.filter(f => f.secret && credentials[f.key])) message = message.replaceAll(credentials[f.key], '［已隐藏］');
    throw new Error(message);
  }
  if (form.isConnected) ctx.closeModal();
  ctx.toast(provider.name + ' 配置已保存');
  await reload(view, ctx, provider.id);
}
