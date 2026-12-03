import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSkillApi } from '../../src/server/skill-api.mjs';
import { activeIcloudPreference, icloudAccountId } from '../../src/server/icloud-preferences.mjs';
import { createStore } from '../../src/server/workspace.mjs';

const list = 'icloud_calendar_list_preferences';
const save = 'icloud_calendar_save_preference';
const remove = 'icloud_calendar_remove_preference';
const first = 'https://caldav.icloud.com/test/calendars/first/';
const second = 'https://caldav.icloud.com/test/calendars/second/';
const client = { id: 'openclaw', token: 'test-openclaw-calendar-preferences-token-0001', tools: [list, save, remove] };
const viewer = { id: 'reader', token: 'test-only-read-calendar-preferences-token-0002', tools: [list] };
function setup(store, username = 'test@example.invalid') {
  const env = { AGENT_SEED_DEMO: 'false', ICLOUD_CALENDAR_USERNAME: username, ICLOUD_CALENDAR_APP_PASSWORD: 'fixture',
    AGENT_WORKBENCH_TOKEN: 'test-owner-calendar-preferences-token-0003', AGENT_SKILL_CLIENTS: JSON.stringify([client, viewer]) };
  const source = { calendars: [
    { id: first, name: '科研', canWrite: true, canCreate: true },
    { id: second, name: '科研', canWrite: true, canCreate: true },
  ] };
  const api = createSkillApi(store, env, { call: async name => {
    assert.equal(name, 'icloud_calendar_discover');
    const accountId = icloudAccountId(env);
    await source.beforeDiscover?.();
    if (source.offline) throw new Error('offline');
    return { data: { accountId, calendars: source.calendars } };
  } });
  async function invoke(name, args, requestId, user = client) {
    const identity = api.auth('Bearer ' + user.token);
    return (await api.invoke(identity, { tool: name, arguments: args, requestId })).result;
  }
  return { invoke, source, env };
}

test('a named iCloud preference is saved by its discovered ID; mismatched and ambiguous targets leave it intact', async t => {
  const store = createStore(':memory:', { AGENT_SEED_DEMO: 'false' });
  t.after(() => store.close());
  const { invoke, source } = setup(store);
  source.calendars[0].name = '个人';
  source.calendars[1].name = '实验室';
  const { accountId } = await invoke(list, {});
  const request = { accountId, label: '组会', calendarName: '实验室' };
  const saved = await invoke(save, request, 'name-only');
  assert.deepEqual(saved.preference, { label: '组会', calendarId: second, calendarName: '实验室', enabled: true });
  const lookup = () => activeIcloudPreference(store.get(), accountId, ' 组会 ');
  assert.equal(lookup().calendarId, second);
  await assert.rejects(invoke(save, { ...request, calendarId: first }, 'bad-id'), /名称和编号不匹配/);
  await assert.rejects(invoke(save, { ...request, calendarName: '实验' }, 'partial-name'), /完全匹配/);
  await assert.rejects(invoke(save, { ...request, calendarName: '个人' }, 'name-only'), /请求 ID/);
  source.calendars[0].name = '实验室';
  source.calendars[0].canCreate = false;
  // Read-only names are still ambiguous: access rights cannot identify which calendar the user meant.
  await assert.rejects(invoke(save, request, 'duplicate-name'), /同名/);
  const after = await invoke(list, {});
  assert.equal(after.preferences.length, 1);
  assert.equal(after.preferences[0].calendarId, second);
  assert.equal(after.preferences[0].usable, true);
  const chosen = await invoke(save, { ...request, calendarId: second }, 'confirmed-id');
  assert.equal(chosen.preference.calendarId, second);
  await invoke(save, { accountId, label: '组会', enabled: false }, 'pause');
  assert.equal(lookup(), undefined);
});

test('iCloud classification preferences survive restarts, use exact writable targets and stay scoped to the Apple account and workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'icloud-calendar-prefs-'));
  const file = join(root, 'private.sqlite');
  let store = createStore(file, { AGENT_SEED_DEMO: 'false' });
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const { invoke, source } = setup(store);
  assert((await invoke('list_tools', {})).tools.some(tool => tool.name === save && tool.write === true));
  const { accountId, preferences } = await invoke(list, {});
  assert.deepEqual(preferences, []);
  const rule = { accountId, label: '组会', calendarId: second };
  await assert.rejects(invoke(save, rule, undefined), /requestId/);
  await assert.rejects(invoke(save, rule, 'forbidden', viewer), /未授权/);
  await assert.rejects(invoke(save, { ...rule, calendarId: '科研' }, 'name'), /目标日历/);
  await invoke(save, rule, 'remember');
  source.calendars[1].name = '实验室';
  assert.deepEqual((await invoke(list, {})).preferences, [{ label: '组会', calendarId: second, calendarName: '实验室', enabled: true, availability: 'writable', usable: true }]);
  source.calendars[1].canCreate = false;
  assert.equal((await invoke(list, {})).preferences[0].usable, false);
  await assert.rejects(invoke(save, { ...rule, calendarId: second }, 'denied'), /未获确认/);
  source.calendars.splice(1, 1);
  assert.equal((await invoke(list, {})).preferences[0].availability, 'missing');
  source.offline = true;
  const unavailable = (await invoke(list, {})).preferences[0];
  assert.equal(unavailable.usable, false);
  assert.equal(unavailable.availability, 'unknown');
  await invoke(save, { accountId, label: '组会', enabled: false }, 'disable');
  await assert.rejects(invoke(save, { accountId, label: '组会', enabled: true }, 'enable'), /权限/);
  source.offline = false;
  await invoke(save, { ...rule, calendarId: first }, 'retarget');
  assert.equal((await invoke(list, {})).preferences[0].enabled, false);
  await invoke(save, { accountId, label: '组会', enabled: true }, 'enable-again');
  assert.equal((await invoke(list, {})).preferences[0].usable, true);
  // Replay of the first save does not revert or re-enable an intervening edit.
  await invoke(save, rule, 'remember');
  await assert.rejects(invoke(save, { ...rule, calendarId: first }, 'remember'), /请求 ID/);
  assert.equal((await invoke(list, {})).preferences[0].calendarId, first);
  store.close();
  store = createStore(file, { AGENT_SEED_DEMO: 'false' });
  const reopened = setup(store, ' TEST@example.invalid ');
  assert.equal((await reopened.invoke(list, {})).preferences[0].calendarId, first);
  const otherAccount = setup(store, 'other@example.invalid');
  const other = await otherAccount.invoke(list, {});
  assert.deepEqual(other.preferences, []);
  await assert.rejects(otherAccount.invoke(save, rule, 'remember'), /账户已变更/);
  await assert.rejects(otherAccount.invoke(save, { ...rule, accountId: other.accountId }, 'remember'), /请求 ID/);
  await assert.rejects(otherAccount.invoke(remove, { accountId, label: '组会' }, 'remove'), /账户已变更/);
  const otherWorkspace = createStore(':memory:', { AGENT_SEED_DEMO: 'false' });
  t.after(() => otherWorkspace.close());
  assert.deepEqual((await setup(otherWorkspace).invoke(list, {})).preferences, []);
  await reopened.invoke(remove, { accountId, label: '组会' }, 'remove');
  await reopened.invoke(save, rule, 'remember');
  assert.deepEqual((await reopened.invoke(list, {})).preferences, []);
});

test('a delayed target check cannot re-enable a replaced rule or write under a switched account', async t => {
  const store = createStore(':memory:', { AGENT_SEED_DEMO: 'false' });
  t.after(() => store.close());
  const { invoke, source, env } = setup(store);
  const { accountId } = await invoke(list, {});
  const rule = { accountId, label: '排练' };
  await invoke(save, { ...rule, calendarId: first, enabled: false }, 'first');
  const gate = Promise.withResolvers();
  source.beforeDiscover = () => gate.promise;
  const pending = invoke(save, { ...rule, enabled: true }, 'resume');
  source.beforeDiscover = undefined;
  await invoke(save, { ...rule, calendarId: second }, 'move');
  gate.resolve();
  await assert.rejects(pending, /目标日历已改变/);
  const current = (await invoke(list, {})).preferences[0];
  assert.equal(current.calendarId, second);
  assert.equal(current.enabled, false);
  source.beforeDiscover = () => { env.ICLOUD_CALENDAR_USERNAME = 'different@example.invalid'; };
  await assert.rejects(invoke(save, { ...rule, enabled: true }, 'resume-now'), /账户已变更/);
  assert.deepEqual((await invoke(list, {})).preferences, []);
});
