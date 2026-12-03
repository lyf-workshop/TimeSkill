import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { isAgentClient } from '../src/shared/agent-clients.mjs';
import { appleAccountPage, openDesktopUrl, openWindowsTerminal } from './lifepilot-local-window.mjs';

const usage = 'npm run connect -- --calendar icloud|google';
const icloudCommand = 'npm run connect -- --calendar icloud';
const validEmail = value => typeof value === 'string' && value.length <= 254 && /^[^\s@:\p{C}]+@[^\s@:\p{C}]+\.[^\s@:\p{C}]+$/u.test(value);
const displayName = value => String(value || 'iCloud 日历').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 160);
const providers = {
  icloud: {
    label: 'iCloud 日历',
    guide: '账户邮箱可在 iPhone「设置 → 你的姓名 → 登录与安全性」查看。',
  },
  google: {
    label: 'Google 日历',
    guide: '输入已取得 Google 日历授权的 OAuth 凭据。授权说明 https://developers.google.com/identity/protocols/oauth2/web-server',
    fields: [
      { key: 'GOOGLE_CLIENT_ID', label: 'OAuth Client ID' },
      { key: 'GOOGLE_CLIENT_SECRET', label: 'OAuth Client Secret', secret: true },
      { key: 'GOOGLE_REFRESH_TOKEN', label: 'OAuth Refresh Token', secret: true },
      { key: 'GOOGLE_CALENDAR_ID', label: 'Google 日历 ID（留空使用 primary）', optional: true, fallback: 'primary' },
    ],
  },
};

export class CalendarInputError extends Error {}

async function question(input, output, { label, secret }) {
  // Raw TTY input plus an omitted readline output stream suppresses all echo.
  const reader = createInterface({ input, output: secret ? undefined : output, terminal: true, historySize: 0 });
  const abort = new AbortController();
  reader.once('SIGINT', () => abort.abort());
  reader.once('close', () => abort.abort());
  try {
    if (secret) output.write(`${label}（输入时隐藏） `);
    return (await reader.question(secret ? '' : `${label} `, { signal: abort.signal })).trim();
  } catch (error) {
    if (abort.signal.aborted) throw new CalendarInputError('已取消连接。');
    throw new CalendarInputError('终端输入未完成，请重新运行连接命令。');
  } finally {
    reader.close();
    if (secret) output.write('\n');
  }
}

function workbenchLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      return `${url.origin}/classic/#integrations`;
    }
  } catch { /* The stored connection can be verified after the workbench starts. */ }
  return undefined;
}

export async function discoverIcloud(credentials, { fetch = globalThis.fetch } = {}) {
  let adapter;
  try {
    adapter = await import('../src/server/icloud-calendar.mjs');
  } catch {
    throw new CalendarInputError('【本机运行环境】无法载入 iCloud 日历组件。请使用 Node.js 22.16 或更新版本，并在项目根目录运行 npm ci。');
  }
  try {
    const { data } = await adapter.callIcloudCalendar('icloud_calendar_discover', {}, { env: credentials, fetch });
    return data.calendars;
  } catch (error) {
    if (error instanceof adapter.IcloudDavError) {
      const diagnostic = new CalendarInputError(error.message);
      if (error.httpStatus) diagnostic.httpStatus = error.httpStatus;
      throw diagnostic;
    }
    throw new CalendarInputError('【本机运行环境】无法执行 iCloud 日历查询。请检查本机的 Node.js 版本和安装依赖。');
  }
}

async function selectIcloud(credentials, input, output, discover) {
  output.write('正在向 Apple 验证凭据并读取可用日历…\n');
  let calendars;
  try {
    calendars = await discover(credentials);
  } catch (error) {
    if (error instanceof CalendarInputError) throw error;
    throw new CalendarInputError('【本机运行环境】日历连接引导执行异常。');
  }
  if (!calendars.length) throw new CalendarInputError('【枚举日历】Apple 已返回日历目录，其中没有支持日程事件的日历。请在设备上启用 iCloud 日历并创建一个 iCloud 日历。');
  if (calendars.length === 1) return calendars[0].id;
  output.write('选择要同步的 iCloud 日历：\n');
  output.write('  *. 全部日历（汇总读取）\n');
  calendars.forEach((calendar, i) => {
    const name = displayName(calendar.name || '未命名日历');
    output.write(`  ${i + 1}. ${name}${calendar.canWrite === false ? '（只读）' : ''}\n`);
  });
  while (true) {
    const value = await question(input, output, { label: '请输入日历编号或 *' });
    if (value === '*') return '*';
    if (/^[1-9]\d*$/.test(value) && Number(value) <= calendars.length) return calendars[Number(value) - 1].id;
    output.write(`请输入 1 至 ${calendars.length} 的编号，或输入 *。\n`);
  }
}

async function confirmSavedPassword(email, input, output, loadSavedPassword) {
  if (!validEmail(email)) {
    throw new CalendarInputError('请在 --use-saved-password-for 后填写同一 Apple 账户登记的邮箱。');
  }
  const label = `请确认 ${email} 属于上次的 Apple 账户。输入 Y 同意使用本机保存的 App 专用密码向 Apple 查询日历，并将所选日历同步到本机：[Y/N]`;
  if (await question(input, output, { label }) !== 'Y') throw new CalendarInputError('已取消使用已保存的 App 专用密码。');
  let password;
  try {
    const load = loadSavedPassword ?? (await import('./lifepilot-onboarding.mjs')).loadSavedIcloudPassword;
    password = await load();
  } catch {
    throw new CalendarInputError('无法读取本机保存的 App 专用密码。请运行 npm run connect -- --calendar icloud 重新输入。');
  }
  if (!password) throw new CalendarInputError('本工作区尚未保存 App 专用密码。请运行 npm run connect -- --calendar icloud 进行首次接入。');
  return { ICLOUD_CALENDAR_USERNAME: email, ICLOUD_CALENDAR_APP_PASSWORD: password };
}

async function chooseIcloudAccount(input, output, { hasSavedAccount, loadSavedAccount, openAccountPage, discover }) {
  const savedAvailable = await hasSavedAccount();
  const label = savedAvailable
    ? '输入 1 同意用本机保存的 Apple 账户和 App 专用密码读取日历，或输入要连接的 Apple 账户邮箱'
    : 'Apple 账户登录邮箱';
  const choose = async (email, password) => {
    const credentials = { ICLOUD_CALENDAR_USERNAME: email, ICLOUD_CALENDAR_APP_PASSWORD: password };
    credentials.ICLOUD_CALENDAR_ID = await selectIcloud(credentials, input, output, discover);
    return credentials;
  };
  let email;
  while (!validEmail(email)) {
    email = await question(input, output, { label });
    if (savedAvailable && email === '1') {
      const stored = (await loadSavedAccount())?.env;
      email = stored?.ICLOUD_CALENDAR_USERNAME;
      if (validEmail(email) && stored.ICLOUD_CALENDAR_APP_PASSWORD) {
        try { return await choose(email, stored.ICLOUD_CALENDAR_APP_PASSWORD); }
        catch (error) {
          if (!(error instanceof CalendarInputError) || error.httpStatus !== 401) throw error;
          output.write('Apple 已拒绝保存的凭据。请为同一账户填写新的 App 专用密码。\n');
        }
      }
    }
    if (!validEmail(email)) output.write('请填写 Apple 账户已登记的邮箱，例如 name@example.com。\n');
  }
  output.write(`生成 App 专用密码请在 ${appleAccountPage} 登录后选择「登录和安全 → App 专用密码」，名称可填 TimeSkill。\n`);
  let offeredPage = true;
  for (;;) {
    const label = offeredPage ? 'App 专用密码（需要生成时按回车打开 Apple 账户页）' : '粘贴生成的 App 专用密码';
    const password = await question(input, output, { label, secret: true });
    if (password && !/[\u0000-\u001F\u007F]/.test(password)) return choose(email, password);
    if (!password && offeredPage) {
      offeredPage = false;
      if (!await openAccountPage(appleAccountPage)) output.write(`请在浏览器打开 ${appleAccountPage}\n`);
    } else output.write('请填写有效的 App 专用密码。\n');
  }
}

export async function syncSelectedCalendar(provider, calendarId, client = 'codex', { service, fetch = globalThis.fetch } = {}) {
  if (!isAgentClient(client)) throw new CalendarInputError('不支持的日历客户端。');
  const getService = service ?? (await import('./lifepilot-onboarding.mjs')).ensureOnboardingService;
  const { url, settings } = await getService();
  const response = await fetch(new URL('/api/skill/v1', url), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90_000),
    headers: { Authorization: `Bearer ${settings.clients[client]}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'sync_calendar', arguments: { provider: provider + '-calendar' } }),
  });
  const { clientId, result } = await response.json();
  const all = provider === 'icloud' && calendarId === '*';
  if (!response.ok || clientId !== client || result?.provider !== provider + '-calendar' || !result.calendarId
      || (result.calendarId !== calendarId && !(provider === 'icloud' && result.calendarName === calendarId))
      || (all && (result.calendarId !== '*' || !Number.isSafeInteger(result.calendarsSynced) || result.calendarsSynced < 1))
      || !Number.isSafeInteger(result.eventsSynced) || result.eventsSynced < 0) {
    throw new CalendarInputError('当前工作台未返回所选日历的同步结果。');
  }
  const name = result.calendarName || (provider === 'google' && calendarId === 'primary' ? 'Google 主日历' : providers[provider].label);
  return { calendarName: displayName(name), eventsSynced: result.eventsSynced, ...(all && { calendarsSynced: result.calendarsSynced }) };
}

export async function selectAllSavedIcloud({ client = 'codex', setDefault = false } = {}) {
  const { readSavedIcloud, saveOnboardingCalendar } = await import('./lifepilot-onboarding.mjs');
  const record = await readSavedIcloud();
  if (!record) throw new CalendarInputError('请先连接自己的 iCloud 账户，再选择全部日历。');
  await saveOnboardingCalendar('icloud', { ...record.env, ICLOUD_CALENDAR_ID: '*' });
  return defaultCalendarStatus({ requestedProvider: 'icloud', setDefault: setDefault ? 'icloud' : undefined, client });
}

export async function defaultCalendarStatus({ requestedProvider, setDefault, client = 'codex', load, sync = syncSelectedCalendar, remember } = {}) {
  const onboarding = await import('./lifepilot-onboarding.mjs');
  const { preferred, choices } = await (load ?? onboarding.readCalendarChoices)();
  const active = choices.filter(choice => choice.selection);
  const target = setDefault ?? requestedProvider ?? preferred;
  if (target === 'local') {
    if (setDefault) await (remember ?? onboarding.rememberCalendarDefault)({ provider: 'local' });
    return { status: 'local-only', message: '已选择本机个人工作区，可以直接查看和安排本地任务。' };
  }
  if (!target && active.length > 1) {
    return { status: 'choose-default', providers: active.map(({ provider }) => provider + '-calendar'),
      message: '已连接多个日历服务。请选择日常使用的默认日历，后续可以直接说要做的事。' };
  }
  const choice = target ? choices.find(entry => entry.provider === target) : active[0] ?? choices[0];
  if (!choice) {
    return { status: 'not-connected', ...(target && { provider: target + '-calendar' }),
      message: '可以先使用本机工作区。要结合手机中的安排，请选择你平时使用的日历完成授权。' };
  }
  const provider = choice.provider + '-calendar';
  if (!choice.selection) {
    return { status: 'needs-selection', provider, message: '已有账户记录，请在本机授权窗口中选定要使用的日历。' };
  }
  let checked;
  try { checked = await sync(choice.provider, choice.selection, client); }
  catch {
    return { status: 'sync-failed', provider, message: '暂时无法核对已连接的日历。请检查网络，必要时重新授权后继续。' };
  }
  if (setDefault) await (remember ?? onboarding.rememberCalendarDefault)(choice);
  return { status: 'connected', provider, calendarName: checked.calendarName, eventsSynced: checked.eventsSynced,
    ...(choice.provider === 'icloud' && choice.selection === '*' && { calendarsSynced: checked.calendarsSynced }) };
}

export async function openGoogleCalendar({ reconnect = false, client = 'codex', platform = process.platform, load,
  sync = syncSelectedCalendar, launch = openWindowsTerminal } = {}) {
  if (!reconnect) {
    const checked = await defaultCalendarStatus({ requestedProvider: 'google', client, load, sync });
    if (checked.status !== 'not-connected') return checked;
  }
  const script = fileURLToPath(new URL('./lifepilot-connect.mjs', import.meta.url));
  const args = ['--calendar', 'google', ...(client !== 'codex' ? ['--client', client] : [])];
  const command = 'npm run connect -- ' + args.join(' ');
  if (platform === 'win32' && launch({ title: 'TimeSkill - 连接 Google 日历', script, args })) {
    return { status: 'awaiting-authorization', message: '已打开本机 Google 日历接入窗口。请在窗口中输入该日历的 OAuth 凭据。' };
  }
  return { status: 'needs-terminal', command, message: '请在本机终端运行 ' + command + ' 连接 Google 日历。' };
}

export async function openIcloudCalendar({ reconnect = false, statusOnly = false, wait = false, client = 'codex', platform = process.platform,
  loadSelection, sync = id => syncSelectedCalendar('icloud', id, client), launch = openWindowsTerminal,
  openBrowser = async options => (await import('./lifepilot-calendar-browser.mjs')).openCalendarBrowser(options) } = {}) {
  if (!reconnect) {
    const read = loadSelection ?? (await import('./lifepilot-onboarding.mjs')).loadSavedIcloudSelection;
    const selected = await read();
    if (selected) {
      try {
        const { calendarName, eventsSynced, calendarsSynced } = await sync(selected);
        return { status: 'connected', calendarName, eventsSynced, ...(selected === '*' && { calendarsSynced }) };
      } catch {
        throw new CalendarInputError('已保存日历，但本次同步失败。请检查网络后重试。更换日历或授权时运行 ' + icloudCommand + ' --open --reconnect。');
      }
    }
  }
  if (statusOnly) return { status: 'not-connected', message: '本工作区尚未选择并保存 Apple 日历。' };
  let browser;
  try { browser = await openBrowser({ client, wait }); } catch { /* Desktop guide unavailable; use the terminal below. */ }
  if (browser) return browser;
  const script = fileURLToPath(new URL('./lifepilot-connect.mjs', import.meta.url));
  const args = ['--calendar', 'icloud', ...(client !== 'codex' ? ['--client', client] : [])];
  if (platform === 'win32' && launch({ title: 'TimeSkill - 连接 Apple 日历', script, args })) {
    return { status: 'awaiting-authorization', message: '已打开本机 Apple 日历授权窗口。按窗口提示选择日历，首次连接可在窗口中打开 Apple 账户页生成 App 专用密码。' };
  }
  const command = 'npm run connect -- ' + args.join(' ');
  return { status: 'needs-terminal', command, message: '请在本机项目目录的交互式终端运行 ' + command + ' 完成授权。' };
}

export async function connectCalendar(provider, { input = stdin, output = stdout, persist, discover = discoverIcloud, client = 'codex',
  useSavedPasswordFor, loadSavedPassword, verifyGoogle, sync = id => syncSelectedCalendar(provider, id, client),
  hasSavedAccount = async () => (await import('./lifepilot-onboarding.mjs')).hasSavedIcloud(),
  loadSavedAccount = async () => (await import('./lifepilot-onboarding.mjs')).readSavedIcloud(), openAccountPage = openDesktopUrl } = {}) {
  if (!Object.hasOwn(providers, provider)) throw new CalendarInputError(`用法 ${usage}`);
  const reuse = useSavedPasswordFor !== undefined;
  if (reuse && provider !== 'icloud') throw new CalendarInputError('--use-saved-password-for 仅适用于 iCloud 日历。');
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') {
    throw new CalendarInputError('请在本机交互式终端运行此命令并直接输入凭据。');
  }

  const { label, guide, fields } = providers[provider];
  output.write(`连接 ${label}\n${guide}\n`);
  let credentials = {};
  if (provider === 'icloud') {
    if (reuse) {
      credentials = await confirmSavedPassword(useSavedPasswordFor, input, output, loadSavedPassword);
      credentials.ICLOUD_CALENDAR_ID = await selectIcloud(credentials, input, output, discover);
    } else {
      credentials = await chooseIcloudAccount(input, output, { hasSavedAccount, loadSavedAccount, openAccountPage, discover });
    }
  }
  for (const field of fields ?? []) {
    while (true) {
      const value = await question(input, output, field);
      if ((value || field.optional) && !/[\u0000-\u001F\u007F]/.test(value)) {
        const chosen = value || field.fallback;
        if (chosen) credentials[field.key] = chosen;
        break;
      }
      output.write('请输入有效的单行值。\n');
    }
  }

  if (provider === 'google') {
    output.write('正在验证 Google 日历读取权限…\n');
    try {
      const verify = verifyGoogle ?? (await import('../src/server/integrations.mjs')).verifyIntegrationConnection;
      await verify('google-calendar', credentials);
    } catch {
      throw new CalendarInputError('未能读取 Google 日历。请核对 OAuth 授权、目标日历和网络后重试。');
    }
  }
  let result;
  let OnboardingError;
  try {
    const onboarding = persist ? undefined : await import('./lifepilot-onboarding.mjs');
    OnboardingError = onboarding?.OnboardingError;
    const save = persist ?? onboarding.saveOnboardingCalendar;
    result = await save(provider, credentials);
  } catch (error) {
    if (OnboardingError && error instanceof OnboardingError) throw new CalendarInputError(error.message);
    throw new CalendarInputError('无法保存日历连接。请检查个人工作区的运行状态和文件访问权限。');
  }

  output.write(provider === 'icloud' ? '已从 Apple 读取日历列表，选定的连接已保存到个人工作区。\n' : `${label}凭据已保存到个人工作区。\n`);
  const url = workbenchLink(result?.url);
  if (url) output.write(`${url}\n`);
  output.write('正在读取选定日历…\n');
  let checked;
  try { checked = await sync(provider === 'icloud' ? credentials.ICLOUD_CALENDAR_ID : credentials.GOOGLE_CALENDAR_ID); }
  catch { throw new CalendarInputError('连接信息已保存，日历同步尚未完成。请稍后对 Agent 说「看看我这周的安排」重试。'); }
  output.write(`已连接「${checked.calendarName}」，当前同步窗口内有 ${checked.eventsSynced} 条日程。\n`);
  return result;
}

