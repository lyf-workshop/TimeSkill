import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createApplication } from '../../src/server/index.mjs';
import { icloudAccountId } from '../../src/server/icloud-preferences.mjs';

test('OpenClaw proposes ordinary events for a specific iCloud calendar and receives verified receipts', async t => {
  const calendarId = 'https://p01-caldav.icloud.com/123/calendars/research/';
  const readOnly = 'https://p01-caldav.icloud.com/123/calendars/subscribed/';
  const personalId = 'https://p01-caldav.icloud.com/123/calendars/personal/';
  const key = 'openclaw-calendar-approval-test-token-0001';
  const operator = 'operator-calendar-approval-test-token-0001';
  const otherKey = 'other-calendar-approval-test-token-0002';
  const shiftOnly = 'shift-only-calendar-approval-test-token-0003';
  const tools = ['icloud_calendar_discover', 'icloud_calendar_list', 'icloud_calendar_create', 'icloud_calendar_update', 'icloud_calendar_shift', 'icloud_calendar_save_preference'];
  const env = { ICLOUD_CALENDAR_USERNAME: 'fixture@example.test', ICLOUD_CALENDAR_APP_PASSWORD: 'test-only',
    ICLOUD_CALENDAR_ID: calendarId, AGENT_SKILL_CLIENTS: JSON.stringify([{ id: 'openclaw', token: key, tools },
      { id: 'second-agent', token: otherKey, tools: ['icloud_calendar_update'] }, { id: 'no-update', token: shiftOnly, tools: ['icloud_calendar_shift'] }]),
    AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'Asia/Shanghai', AGENT_WORKBENCH_TOKEN: operator };
  const accountId = icloudAccountId(env);
  const calendars = [{ id: calendarId, name: '实验室', canWrite: true }, { id: readOnly, name: '实验室', canWrite: false },
    { id: personalId, name: '个人', canWrite: true }];
  const events = new Map();
  const writes = [];
  const app = createApplication({ file: ':memory:', env, mode: 'personal', startJobs: false,
    async call(name, args) {
      if (name === 'icloud_calendar_discover') return { data: { accountId: icloudAccountId(env), calendars } };
      if (name === 'icloud_calendar_list') return { data: { accountId, calendarId, calendarName: '实验室', items: [...events.values()] } };
      if (name === 'icloud_calendar_get') return { data: events.get(args.resourceId) };
      assert.equal(args.calendarId, calendarId);
      assert(!Object.hasOwn(args, 'preferenceLabel') && !Object.hasOwn(args, 'calendarName'));
      writes.push(name);
      const creating = name === 'icloud_calendar_create';
      assert(creating || name === 'icloud_calendar_update');
      if (creating) assert.match(args.eventId, /^[a-f0-9]{64}$/);
      const resourceId = creating ? args.eventId + '.ics' : args.resourceId;
      const previous = events.get(resourceId);
      if (!creating && previous.etag !== args.etag) throw new Error('日程版本已变化');
      const event = { accountId, calendarId, calendarName: '实验室', id: resourceId.slice(0, -4), resourceId,
        uid: creating ? args.eventId + '@timeagent' : previous.uid, etag: '"v' + writes.length + '"',
        title: args.title ?? previous.title, start: new Date(args.start).toISOString(), end: new Date(args.end).toISOString(),
        location: args.location ?? previous?.location };
      events.set(resourceId, event);
      return { data: args.title === '读回不符' ? { ...event, calendarId: readOnly } : event };
    },
  });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const bridge = new Client({ name: 'openclaw-approval-test', version: '1' });
  await bridge.connect(new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('../../scripts/lifepilot-mcp.mjs', import.meta.url))],
    env: { LIFEPILOT_URL: base, LIFEPILOT_SKILL_TOKEN: key } }));
  t.after(() => bridge.close());
  const invoke = (name, args = {}) => bridge.callTool({ name, arguments: args });
  async function use(name, args) {
    const response = await invoke(name, args);
    assert(!response.isError, JSON.stringify(response.content));
    return response.structuredContent.result;
  }
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const login = await post('/api/workbench/session', { token: operator });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const decide = (id, decision = 'approve') => post('/api/approvals/' + id, { decision }, { Cookie: cookie });
  const status = proposal => use('get_proposal_status', { approvalId: proposal.approvalId });
  const discovery = await use('icloud_calendar_discover');
  const toolNames = (await bridge.listTools()).tools.map(tool => tool.name);
  for (const tool of tools) assert(toolNames.includes(tool));
  const creation = { accountId: discovery.accountId, calendarId, start: '2030-04-01T14:00:00+08:00',
    end: '2030-04-01T15:00:00+08:00', title: '材料组会', location: '材料楼 302', lifepilotRequestId: 'fixture-create' };
  assert((await invoke('icloud_calendar_create', { ...creation, calendarId: readOnly })).isError);
  assert((await invoke('icloud_calendar_create', { ...creation, calendarId: '实验室' })).isError);
  assert((await invoke('icloud_calendar_create', { ...creation, eventId: 'forged' })).isError);
  const [a, b] = await Promise.all([use('icloud_calendar_create', creation), use('icloud_calendar_create', creation)]);
  assert.equal(a.status, 'pending');
  assert.equal(a.approvalId, b.approvalId);
  assert.deepEqual(writes, []);
  const preview = app.store.get().approvals[0];
  assert.match(preview.title, /实验室.*材料组会/);
  assert(preview.detail.includes(calendarId) && preview.detail.includes(creation.start));
  const unauthorized = await post('/api/approvals/' + a.approvalId, { decision: 'approve' }, { Authorization: 'Bearer ' + key });
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(writes, []);
  assert.equal((await decide(a.approvalId)).status, 200);
  const first = (await status(a)).readback;
  assert.equal(first.calendarId, calendarId);
  assert.equal(first.location, creation.location);
  assert.deepEqual((await use('icloud_calendar_create', creation)).readback, first);
  assert.equal((await decide(a.approvalId)).status, 409);
  assert.equal(writes.length, 1);

  const move = { accountId, calendarId, resourceId: first.resourceId, uid: first.uid, etag: first.etag,
    start: '2030-04-01T15:30:00+08:00', end: '2030-04-01T16:30:00+08:00', lifepilotRequestId: 'fixture-move' };
  const proposal = await use('icloud_calendar_update', move);
  assert.match(proposal.title, /实验室.*材料组会/);
  assert.equal((await decide(proposal.approvalId)).status, 200);
  const moved = (await status(proposal)).readback;
  assert.equal(moved.resourceId, first.resourceId);
  assert.equal(moved.uid, first.uid);
  assert.equal(moved.location, first.location);
  assert.equal(moved.start, new Date(move.start).toISOString());
  assert((await invoke('icloud_calendar_update', { ...move, lifepilotRequestId: 'stale-etag' })).isError);

  const uncertain = await use('icloud_calendar_create', { ...creation, title: '读回不符', lifepilotRequestId: 'bad-readback' });
  await decide(uncertain.approvalId);
  const problem = await status(uncertain);
  assert.equal(problem.status, 'uncertain');
  assert.equal(problem.readback, undefined);
  assert.equal(problem.verification.calendarId, calendarId);
  assert(events.has(problem.verification.resourceId));

  const changed = await use('icloud_calendar_create', { ...creation, lifepilotRequestId: 'switch-account' });
  env.ICLOUD_CALENDAR_USERNAME = 'different@example.test';
  assert.equal((await decide(changed.approvalId)).status, 409);
  assert((await invoke('icloud_calendar_create', creation)).isError);
  assert((await invoke('get_proposal_status', { approvalId: a.approvalId })).isError);
  assert.equal(writes.length, 3);

  env.ICLOUD_CALENDAR_USERNAME = 'fixture@example.test';
  const { calendarId: explicitId, ...bySelector } = creation;
  const choose = (selector, id) => invoke('icloud_calendar_create', { ...bySelector, ...selector, lifepilotRequestId: id });
  assert((await choose({ calendarName: '实验室' }, 'duplicate-names')).isError);
  assert((await choose({ calendarName: '个人', calendarId: explicitId }, 'wrong-id-name')).isError);
  assert((await choose({}, 'no-selector')).isError);
  const named = await use('icloud_calendar_create', { ...bySelector, calendarName: '个人', lifepilotRequestId: 'name-only' });
  assert(named.title.includes('个人'));
  assert.equal((await decide(named.approvalId, 'reject')).status, 200);

  const preference = { accountId, label: '组会' };
  await use('icloud_calendar_save_preference', { ...preference, calendarId, lifepilotRequestId: 'save-lab' });
  assert((await choose({ calendarName: '个人', preferenceLabel: '组会' }, 'crossed-pref')).isError);
  const fromPreference = { ...bySelector, preferenceLabel: '组会', lifepilotRequestId: 'with-label' };
  const frozen = await use('icloud_calendar_create', fromPreference);
  assert(frozen.title.includes('实验室'));
  await use('icloud_calendar_save_preference', { ...preference, calendarId: personalId, lifepilotRequestId: 'save-personal' });
  assert.equal((await use('icloud_calendar_create', fromPreference)).approvalId, frozen.approvalId);
  assert.equal((await decide(frozen.approvalId)).status, 200);
  assert.equal((await status(frozen)).readback.calendarId, calendarId);
  await use('icloud_calendar_save_preference', { ...preference, enabled: false, lifepilotRequestId: 'disable-pref' });
  assert((await choose({ preferenceLabel: '组会' }, 'disabled-pref')).isError);
  assert((await choose({ preferenceLabel: '尚未保存' }, 'unknown-pref')).isError);
  assert.equal(writes.length, 4);

  const byReceipt = { sourceApprovalId: proposal.approvalId, start: '2030-04-01T16:00:00+08:00',
    end: '2030-04-01T17:00:00+08:00', lifepilotRequestId: 'move-from-receipt' };
  const otherAgent = await post('/api/skill/v1', { tool: 'icloud_calendar_update',
    arguments: { sourceApprovalId: byReceipt.sourceApprovalId, start: byReceipt.start, end: byReceipt.end },
    requestId: 'other-agent' }, { Authorization: 'Bearer ' + otherKey });
  assert.equal(otherAgent.status, 409);
  for (const invalid of [{ calendarId: personalId }, { uid: 'placeholder' }, { sourceApprovalId: uncertain.approvalId },
    { sourceApprovalId: a.approvalId }, { sourceApprovalId: 'unknown' }]) {
    assert((await invoke('icloud_calendar_update', { ...byReceipt, ...invalid })).isError);
  }
  env.ICLOUD_CALENDAR_USERNAME = 'second@example.test';
  assert((await invoke('icloud_calendar_update', byReceipt)).isError);
  env.ICLOUD_CALENDAR_USERNAME = 'fixture@example.test';
  const latest = await use('icloud_calendar_update', byReceipt);
  assert.equal(writes.length, 4);
  assert.equal((await decide(latest.approvalId)).status, 200);
  const movedAgain = (await use('icloud_calendar_update', byReceipt)).readback;
  assert.equal(movedAgain.uid, first.uid);
  assert.equal(movedAgain.resourceId, first.resourceId);
  assert.equal(movedAgain.start, new Date(byReceipt.start).toISOString());
  assert.equal(writes.length, 5);

  const shift = { sourceApprovalId: latest.approvalId, minutes: 30, lifepilotRequestId: 'push-half-hour' };
  const limited = { Authorization: 'Bearer ' + shiftOnly };
  const discoveryResponse = await post('/api/skill/v1', { tool: 'list_tools' }, limited);
  assert(!(await discoveryResponse.json()).result.tools.some(tool => tool.name === 'icloud_calendar_shift'));
  const escaped = await post('/api/skill/v1', { tool: 'icloud_calendar_shift', arguments: {
    sourceApprovalId: latest.approvalId, minutes: 30 }, requestId: 'not-allowed' }, limited);
  assert.equal(escaped.status, 403);
  for (const extra of [{ minutes: 0 }, { minutes: 0.5 }, { calendarId: 'main' }, { sourceApprovalId: a.approvalId }]) {
    assert((await invoke('icloud_calendar_shift', { ...shift, ...extra })).isError);
  }
  const later = await use('icloud_calendar_shift', shift);
  assert.equal(later.status, 'pending');
  assert.equal(writes.length, 5);
  assert.equal((await decide(later.approvalId)).status, 200);
  const shifted = (await use('icloud_calendar_shift', shift)).readback;
  assert.equal(shifted.start, '2030-04-01T08:30:00.000Z');
  assert.equal(shifted.end, '2030-04-01T09:30:00.000Z');
  assert.equal(shifted.uid, first.uid);
  assert.equal(writes.at(-1), 'icloud_calendar_update');
  assert.equal(writes.length, 6);
  const earlier = await use('icloud_calendar_shift', { sourceApprovalId: later.approvalId, minutes: -540, lifepilotRequestId: 'earlier' });
  await decide(earlier.approvalId);
  const earlierReadback = (await status(earlier)).readback;
  assert.equal(earlierReadback.start, '2030-03-31T23:30:00.000Z');
  assert.equal(earlierReadback.end, '2030-04-01T00:30:00.000Z');
});
