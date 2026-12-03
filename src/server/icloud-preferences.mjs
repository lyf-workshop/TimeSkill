import { createHash } from 'node:crypto';
import { RequestError } from './workspace.mjs';
import { resolveIcloudCalendar } from './icloud-destination.mjs';

const labelField = { type: 'string', minLength: 1, maxLength: 100, description: '用户自己的事项类别，例如“实验室组会”。' };
const accountField = { type: 'string', pattern: '^icloud:[a-f0-9]{64}$', description: '从当前账户的偏好查询结果复制。' };
const calendarField = { type: 'string', minLength: 1, maxLength: 2048, description: '同名日历经用户区分后复制实际编号。同时提供名称时，两者必须匹配。' };
const calendarNameField = { type: 'string', minLength: 1, maxLength: 512, description: '用户点名时首选只传其原话中的日历名称，例如“实验室”。由服务端精确匹配。' };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
export const icloudPreferenceTools = [
  { name: 'icloud_calendar_list_preferences', calendarPreference: 'list', write: false, schema: schema({}),
    description: '读取当前工作区及 Apple 账户的日历分类偏好，核对每条规则的目标和使用权限。只有 usable 为 true 的规则可用于新建日程。' },
  { name: 'icloud_calendar_save_preference', calendarPreference: 'save', write: true,
    schema: { ...schema({ accountId: accountField, label: labelField, calendarName: calendarNameField, calendarId: calendarField, enabled: { type: 'boolean' } }, ['accountId', 'label']),
      anyOf: [{ required: ['calendarName'] }, { required: ['calendarId'] }, { required: ['enabled'] }] },
    description: '用户明确要求记住习惯并点名日历时，只传其原话 calendarName（另传 accountId、label），服务端解析目标。若重名先列候选，用户区分后用编号。返回已存日历名称和编号。同一标签可改目标，enabled 可启停。' },
  { name: 'icloud_calendar_remove_preference', calendarPreference: 'remove', write: true,
    schema: schema({ accountId: accountField, label: labelField }, ['accountId', 'label']),
    description: '按用户要求删除当前账户的一条分类偏好。' },
];

export function icloudAccountId(env) {
  const account = env.ICLOUD_CALENDAR_USERNAME?.trim().toLowerCase();
  if (!account) throw new RequestError('尚未连接 iCloud 日历账户。', 409);
  return 'icloud:' + createHash('sha256').update(account).digest('hex');
}

function matchingRule(rules, label) {
  return rules.find(rule => rule.label.toLowerCase() === label.toLowerCase());
}

export function activeIcloudPreference(state, accountId, label) {
  if (typeof label !== 'string') return undefined;
  const rule = matchingRule(state.icloudCalendarPreferences?.[accountId] ?? [], label.normalize('NFKC').trim());
  return rule?.enabled ? rule : undefined;
}

function describeTarget(calendars, id) {
  if (!calendars) return { availability: 'unknown' };
  const target = calendars.find(calendar => calendar.id === id);
  if (!target) return { availability: 'missing' };
  const permission = Object.hasOwn(target, 'canCreate') ? target.canCreate : target.canWrite;
  return { calendarName: target.name, availability: permission === true ? 'writable' : permission === false ? 'read-only' : 'unknown' };
}

export async function runIcloudPreference(action, args, { store, env, call, clientId, requestId }) {
  const accountId = icloudAccountId(env);
  function verifyAccount() {
    if (icloudAccountId(env) !== accountId || (action !== 'list' && args.accountId !== accountId))
      throw new RequestError('iCloud 账户已变更，请重新查询当前账户的偏好。', 409);
  }
  verifyAccount();
  async function discover() {
    const { data } = await call('icloud_calendar_discover', {}, { env });
    if (data?.accountId !== accountId || !Array.isArray(data.calendars)) throw new Error('无法确认当前账户的日历列表。');
    return data.calendars;
  }
  function rulesFor(state) {
    return state.icloudCalendarPreferences?.[accountId] ?? [];
  }
  if (action === 'list') {
    let calendars;
    if (rulesFor(store.get()).length) {
      // Keep disabled or stale rules manageable even when Apple cannot be reached.
      try { calendars = await discover(); } catch {}
    }
    verifyAccount();
    const preferences = rulesFor(store.get()).map(rule => {
      const target = describeTarget(calendars, rule.calendarId);
      return { ...rule, ...target, usable: rule.enabled && target.availability === 'writable' };
    });
    return { accountId, preferences };
  }

  const label = args.label.normalize('NFKC').trim();
  if (!label || label.length > 100 || /[\p{Cc}\p{Cf}]/u.test(label)) throw new RequestError('请输入有意义的事项类别。');
  const signature = JSON.stringify([action, accountId, label, args.calendarId ?? null, args.enabled ?? null,
    ...(args.calendarName === undefined ? [] : [args.calendarName])]);
  function previous(state) {
    const receipt = state.icloudPreferenceReceipts?.find(item => item.clientId === clientId && item.requestId === requestId);
    if (receipt && receipt.signature !== signature) throw new RequestError('该请求 ID 已用于另一条偏好操作。', 409);
    return receipt?.result;
  }
  const state = store.get();
  const replay = previous(state);
  if (replay) return replay;
  const existing = matchingRule(rulesFor(state), label);
  const namedDestination = args.calendarName !== undefined || args.calendarId !== undefined;
  let target;
  if (action === 'save' && (namedDestination || args.enabled)) {
    if (!namedDestination && !existing) throw new RequestError('新建分类偏好需要提供目标日历。');
    let calendars;
    try { calendars = await discover(); }
    catch { throw new RequestError('无法核对 Apple 日历的写入权限，请稍后重试。', 502); }
    target = resolveIcloudCalendar(calendars, namedDestination ? args : { calendarId: existing.calendarId });
    if (describeTarget(calendars, target.id).availability !== 'writable') throw new RequestError('目标日历未获确认可新建日程，请重新选择。', 409);
  }
  verifyAccount();
  return store.mutate(current => {
    const replay = previous(current);
    if (replay) return replay;
    const rules = rulesFor(current);
    const rule = matchingRule(rules, label);
    let result;
    if (action === 'remove') {
      if (rule) rules.splice(rules.indexOf(rule), 1);
      result = { accountId, label, removed: Boolean(rule) };
    } else {
      if (!namedDestination && !rule) throw new RequestError('找不到此分类偏好。', 404);
      if (!namedDestination && target && rule.calendarId !== target.id)
        throw new RequestError('核对权限时目标日历已改变，请重新查看偏好。', 409);
      const preference = { label, calendarId: target?.id ?? rule.calendarId,
        calendarName: target ? target.name || target.id : rule.calendarName, enabled: args.enabled ?? rule?.enabled ?? true };
      if (rule) rules[rules.indexOf(rule)] = preference;
      else rules.push(preference);
      (current.icloudCalendarPreferences ??= {})[accountId] = rules;
      result = { accountId, preference };
    }
    // A delayed retry must not restore an older mapping after a later edit or deletion.
    const receipts = (current.icloudPreferenceReceipts ??= []);
    receipts.push({ clientId, requestId, signature, result });
    if (receipts.length > 1000) receipts.shift();
    return result;
  });
}
