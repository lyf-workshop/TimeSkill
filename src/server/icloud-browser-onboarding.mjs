import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { callIcloudCalendar, IcloudDavError } from './icloud-calendar.mjs';
import { RequestError } from './workspace.mjs';

const assets = new Map([
  ['/calendar-connect/', ['./calendar-connect/index.html', 'text/html']],
  ['/calendar-connect/calendar.mjs', ['./calendar-connect/calendar.mjs', 'text/javascript']],
  ['/calendar-connect/calendar.css', ['./calendar-connect/calendar.css', 'text/css']],
  ['/calendar-connect/handoff.mjs', ['./calendar-handoff-client.mjs', 'text/javascript']],
]);
export async function serveCalendarSetupAsset(req, res, path) {
  const asset = assets.get(path);
  if (!asset || !['GET', 'HEAD'].includes(req.method)) return false;
  const bytes = await readFile(new URL(asset[0], import.meta.url));
  res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : bytes);
  return true;
}

const nameOf = calendar => String(calendar.name || '未命名日历').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 160);

export function createIcloudBrowserSetup({ saveIcloud, loadIcloud, hasSavedIcloud, reload, calendarBrowserSessions, calendarCall = callIcloudCalendar }) {
  const attempts = new Map();
  const timers = new Map();
  const active = new Set();
  const ownerOf = req => calendarBrowserSessions?.idFor?.(req) || createHash('sha256').update(req.headers.cookie || '').digest('hex');
  function forget(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    attempts.delete(id);
  }
  async function readApple(tool, args, env) {
    try { return (await calendarCall(tool, args, { env })).data; }
    catch (error) {
      const denied = [401, 403].includes(error.httpStatus);
      throw new RequestError(denied ? 'Apple 未接受此次访问。请核对账户邮箱和 App 专用密码，并确认 iCloud 日历已开启。'
        : error instanceof IcloudDavError ? error.message : '暂时无法从 Apple 读取日历。请检查网络后重试。', 502);
    }
  }
  async function save(env, calendars, req, res, grant, all = false) {
    const now = Date.now();
    const range = { start: new Date(now).toISOString(), end: new Date(now + 86_400_000).toISOString() };
    let next24Hours = 0, readOnly = all;
    for (const calendar of calendars) {
      if (grant && grant !== calendarBrowserSessions.idFor(req)) throw new RequestError('本次连接已结束。', 409);
      const verified = await readApple('icloud_calendar_list', { calendarId: calendar.id, ...range }, env);
      if (verified?.calendarId !== calendar.id || !Array.isArray(verified.items)) throw new RequestError('Apple 返回的日历与选项不一致，请重新读取。', 502);
      next24Hours += verified.items.length;
      if (!all) readOnly = verified.canWrite === false;
    }
    if (grant && grant !== calendarBrowserSessions.idFor(req)) throw new RequestError('本次连接已结束。', 409);
    if (grant) calendarBrowserSessions.setSaving?.(req, true);
    try { await saveIcloud({ ...env, ICLOUD_CALENDAR_ID: all ? '*' : calendars[0].id }); }
    catch {
      if (grant) calendarBrowserSessions.setSaving?.(req, false);
      throw new RequestError('已通过 Apple 验证，但本机未能保存连接。请重试。', 503);
    }
    calendarBrowserSessions?.finish?.(req, res);
    res.once('finish', () => { void Promise.resolve().then(reload).catch(() => {}); });
    return { status: 'connected', calendarName: all ? '全部 iCloud 日历' : nameOf(calendars[0]), readOnly, next24Hours };
  }
  const actions = {
    async discover(req, res, input, grant) {
      const owner = ownerOf(req);
      for (const [id, earlier] of attempts) if (earlier.owner === owner) forget(id);
      let env;
      if (input.saved === true) {
        env = await loadIcloud();
        if (!env?.ICLOUD_CALENDAR_APP_PASSWORD) throw new RequestError('本机尚未保存 Apple 账户，请输入邮箱和 App 专用密码。', 409);
      } else {
        const { email, password } = input;
        if (typeof email !== 'string' || email.length > 254 || !/^[^\s@:\p{C}]+@[^\s@:\p{C}]+\.[^\s@:\p{C}]+$/u.test(email.trim())) throw new RequestError('请填写 Apple 账户登记的电子邮件地址。');
        if (typeof password !== 'string' || !password.trim() || password.length > 254 || /[\p{C}]/u.test(password)) throw new RequestError('请填写 Apple 生成的 App 专用密码。');
        env = { ICLOUD_CALENDAR_USERNAME: email.trim(), ICLOUD_CALENDAR_APP_PASSWORD: password.trim() };
      }
      const { calendars } = await readApple('icloud_calendar_discover', {}, env);
      if (!calendars.length) throw new RequestError('此账户没有可用的日历。请在设备上打开 iCloud 日历后重试。', 409);
      if (calendars.length === 1) return save(env, calendars, req, res, grant);
      if (attempts.size >= 24) throw new RequestError('当前有多个连接页面在等待选择，请稍后重试。', 429);
      const id = randomBytes(24).toString('base64url');
      attempts.set(id, { env, calendars, owner });
      timers.set(id, setTimeout(() => forget(id), 5 * 60_000).unref());
      return { status: 'choose-calendar', attempt: id,
        calendars: calendars.map((calendar, index) => ({ index, name: nameOf(calendar), readOnly: calendar.canWrite === false })) };
    },
    async select(req, res, { attempt: id, index, scope }, grant) {
      const attempt = attempts.get(id);
      const owner = ownerOf(req);
      if (!attempt || attempt.owner !== owner) throw new RequestError('此次选择已失效，请重新读取日历。', 409);
      const all = scope === 'all' && index === undefined;
      if (!all && (scope !== undefined || !Number.isInteger(index) || !attempt.calendars[index])) throw new RequestError('请选择列表中的日历。');
      const result = await save(attempt.env, all ? attempt.calendars : [attempt.calendars[index]], req, res, grant, all);
      forget(id);
      return result;
    },
  };
  return {
    async status(req) {
      const hasSavedAccount = hasSavedIcloud ? await hasSavedIcloud() : Boolean((await loadIcloud())?.ICLOUD_CALENDAR_APP_PASSWORD);
      return { hasSavedAccount, ...(calendarBrowserSessions?.allows(req) && { canSkip: true }) };
    },
    async submit(action, req, res, input) {
      const owner = ownerOf(req);
      if (active.has(owner)) throw new RequestError('此连接正在处理，请等待当前操作完成。', 409);
      active.add(owner);
      try { return await actions[action](req, res, input, calendarBrowserSessions?.idFor?.(req)); }
      finally { active.delete(owner); }
    },
    close() { for (const id of attempts.keys()) forget(id); },
  };
}
