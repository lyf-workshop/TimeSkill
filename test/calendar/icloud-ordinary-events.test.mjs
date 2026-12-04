import assert from 'node:assert/strict';
import test from 'node:test';
import ICAL from 'ical.js';
import { icloudAccountId } from '../../src/server/icloud-preferences.mjs';
import { ordinaryEventFixture, baseEnv, collection, ics, vevent, second, target } from '../fixtures/icloud-caldav.mjs';

const accountId = icloudAccountId(baseEnv);
const first = { accountId, title: '材料组会', start: '2026-12-04T15:00:00+08:00', end: '2026-12-04T16:00:00+08:00' };
const later = { accountId, start: '2026-12-04T15:30:00+08:00', end: '2026-12-04T16:30:00+08:00' };
const wholeDay = { start: '2026-12-04T00:00:00+08:00', end: '2026-12-05T00:00:00+08:00' };
const eventId = 'abc12345'.repeat(8);
const resourceId = 'calendar%20item.ics';
const identity = { resourceId, uid: 'other-client-uid@example.test', etag: '"original-v1"' };
const content = (...extra) => ics(...vevent('UID:' + identity.uid, 'SUMMARY:研讨会', 'LOCATION:材料楼 302',
  'DTSTART;TZID=Asia/Shanghai:20261204T150000', 'DURATION:PT1H', 'DESCRIPTION:保留备注', 'X-ORIGINAL:keep',
  'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', 'DESCRIPTION:出发', 'END:VALARM', ...extra));

test('creates in exactly one authorized calendar and verifies or safely retries the same resource', async () => {
  const { calendars, call, requests, resources } = ordinaryEventFixture();
  const args = { calendarId: calendars.lab, eventId, ...first, location: '材料楼 302' };
  const saved = await call('icloud_calendar_create', args);
  assert.equal(saved.created, true);
  assert.equal(saved.data.accountId, accountId);
  assert.equal(saved.data.calendarId, calendars.lab);
  assert.equal(saved.data.calendarName, '实验室');
  assert.equal(saved.data.title, first.title);
  assert.equal(saved.data.start, '2026-12-04T07:00:00.000Z');
  assert.equal(saved.data.resourceId, eventId+'.ics');
  assert.equal(saved.data.location, args.location);
  assert.equal((await call('icloud_calendar_create', args)).created, false);
  const puts = requests.filter(req => req.method === 'PUT');
  assert(puts.every(req => req.headers['If-None-Match'] === '*' && req.url === calendars.lab + eventId + '.ics'));
  assert.equal(resources.size, 1);
  await assert.rejects(call('icloud_calendar_create', { ...args, title: '另一事项' }), { httpStatus: 409 });
  for (const bad of ['实验室', '*', calendars.lab.replace('4321', '2222')]) {
    await assert.rejects(call('icloud_calendar_create', { ...args, calendarId: bad }), /已发现的日历编号/);
  }
  const found = await call('icloud_calendar_list', { calendarId: calendars.lab, ...wholeDay });
  assert.equal(found.data.accountId, accountId);
  assert.equal((await call('icloud_calendar_discover')).data.accountId, accountId);
  const [item] = found.data.items;
  assert.equal(item.resourceId, saved.data.resourceId);
  assert.equal(item.uid, saved.data.uid);
  assert.equal(item.etag, saved.data.etag);
  assert.equal(resources.size, 1);
});

test('reschedules the original external event while preserving its UID, alarms, metadata and other calendar', async () => {
  const { calendars, call, resources, requests } = ordinaryEventFixture();
  const record = { body: content('SEQUENCE:7'), etag: identity.etag };
  resources.set(calendars.personal + resourceId, record);
  resources.set(calendars.lab + resourceId, record);
  const original = (await call('icloud_calendar_get', { calendarId: calendars.lab, resourceId })).data;
  assert.equal(original.uid, identity.uid);
  const updated = await call('icloud_calendar_update', { calendarId: calendars.lab, ...identity, ...later });
  assert.equal(updated.data.start, '2026-12-04T07:30:00.000Z');
  assert.equal(updated.data.title, original.title);
  assert.equal(updated.data.location, '材料楼 302');
  assert.equal(updated.data.uid, original.uid);
  assert.equal(updated.data.resourceId, original.resourceId);
  assert.notEqual(updated.data.etag, original.etag);
  const puts = requests.filter(req => req.method === 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].headers['If-Match'], identity.etag);
  assert.equal(resources.get(calendars.personal + resourceId), record);
  const event = new ICAL.Component(ICAL.parse(resources.get(calendars.lab + resourceId).body)).getFirstSubcomponent('vevent');
  assert.equal(event.getFirstPropertyValue('description'), '保留备注');
  assert.equal(event.getFirstPropertyValue('sequence'), 8);
  assert.equal(event.getFirstPropertyValue('x-original'), 'keep');
  assert.equal(event.getFirstSubcomponent('valarm').getFirstPropertyValue('trigger').toSeconds(), -900);
  assert.equal(event.getFirstProperty('dtstart').getParameter('tzid'), undefined);
  assert.equal(event.hasProperty('duration'), false);
  await assert.rejects(call('icloud_calendar_update', { calendarId: calendars.lab, ...identity, ...later }), { httpStatus: 412 });
  assert.equal(requests.filter(req => req.method === 'PUT').length, 1);
});

test('refuses ambiguous resources, recurrence, invitations, mismatched identities and missing or revoked write rights', async () => {
  const books = [collection(target, '个人', { write: false }), collection(second, '实验室')];
  const { call, resources, requests } = ordinaryEventFixture({ collections: books });
  resources.set(second + resourceId, { body: content(), etag: identity.etag });
  const args = { calendarId: second, ...identity, ...later };
  for (const extra of ['RRULE:FREQ=WEEKLY', 'ATTENDEE:mailto:person@example.test', 'RECURRENCE-ID:20261204T070000Z']) {
    resources.set(second + resourceId, { body: content(extra), etag: identity.etag });
    await assert.rejects(call('icloud_calendar_update', args), /普通日程/);
  }
  resources.set(second + resourceId, { body: ics(...vevent('UID:' + identity.uid,
    'DTSTART;VALUE=DATE:20261204', 'DTEND;VALUE=DATE:20261205')), etag: identity.etag });
  await assert.rejects(call('icloud_calendar_update', args), /普通日程/);
  resources.set(second + resourceId, { body: content(), etag: identity.etag });
  await assert.rejects(call('icloud_calendar_update', { ...args, uid: 'different' }), { httpStatus: 412 });
  await assert.rejects(call('icloud_calendar_update', { ...args, etag: '*' }), /当前版本/);
  for (const bad of ['../other.ics', '%2e%2e%2fother.ics', 'https://p93-caldav.icloud.com/other.ics']) {
    await assert.rejects(call('icloud_calendar_update', { ...args, resourceId: bad }), /资源标识|不匹配/);
  }
  await assert.rejects(call('icloud_calendar_create', { calendarId: target, ...first, eventId }), /写入权限/);
  await assert.rejects(call('icloud_calendar_update', { ...args, accountId: 'icloud:' + '0'.repeat(64) }), /账户已变化/);
  books[1] = collection(second, '实验室', { write: false });
  await assert.rejects(call('icloud_calendar_update', args), /写入权限/);
  assert.equal(requests.filter(req => req.method === 'PUT').length, 0);
});

test('handles a concurrent modification and reports uncertainty if the post-write readback fails', async () => {
  const raced = ordinaryEventFixture({ intercept(url, options, resources) {
    if (options.method === 'PUT') resources.set(url, { body: content(), etag: '"modified-elsewhere"' });
  } });
  raced.resources.set(second + resourceId, { body: content(), etag: identity.etag });
  await assert.rejects(raced.call('icloud_calendar_update', { calendarId: second, ...identity, ...later }), { httpStatus: 412 });
  assert.equal(raced.resources.get(second + resourceId).etag, '"modified-elsewhere"');
  const uncertain = ordinaryEventFixture({ intercept(url, options) {
    if (options.method === 'GET') return new Response(null, { status: 503 });
  } });
  await assert.rejects(uncertain.call('icloud_calendar_create', { calendarId: target, ...first, eventId }), { uncertain: true });
});

const deleteArgs = { accountId, calendarId: second, ...identity };
const deleteName = 'icloud_calendar_delete_event';

test('deletes only the approved version in its original calendar and checks its exact address for absence', async () => {
  const { call, resources, requests } = ordinaryEventFixture();
  const record = { body: content(), etag: identity.etag };
  resources.set(second + resourceId, record);
  resources.set(target + resourceId, record);
  const { data } = await call(deleteName, deleteArgs);
  assert.equal(data.accountId, accountId);
  assert.equal(data.calendarId, second);
  assert.equal(data.calendarName, '实验室');
  assert.equal(data.resourceId, resourceId);
  assert.equal(data.uid, identity.uid);
  assert.equal(data.etag, identity.etag);
  assert.equal(data.title, '研讨会');
  assert.equal(data.start, '2026-12-04T07:00:00.000Z');
  assert.equal(data.end, '2026-12-04T08:00:00.000Z');
  assert.equal(data.deleted, true);
  assert.equal(data.verified, true);
  const eventRequests = requests.filter(req => req.method !== 'PROPFIND');
  assert.deepEqual(eventRequests.map(req => req.method), ['GET', 'DELETE', 'GET']);
  assert(eventRequests.every(req => req.url === second + resourceId));
  assert.equal(eventRequests[1].headers['If-Match'], identity.etag);
  assert.equal(resources.get(target + resourceId), record);
  await assert.rejects(call(deleteName, deleteArgs), { httpStatus: 404, uncertain: false });
  assert.equal(requests.filter(req => req.method === 'DELETE').length, 1);
});

test('requires deletion privilege and a current ordinary event identity before sending DELETE', async () => {
  const book = privilege => collection(second, '实验室').replace('<D:write/>', `<D:${privilege}/>`);
  const books = [book('unbind')];
  const { call, resources, requests } = ordinaryEventFixture({ collections: books });
  const address = second + resourceId;
  for (const extra of ['ATTENDEE:mailto:guest@example.test', 'RRULE:FREQ=WEEKLY', 'X-TIMEAGENT-TYPE:course', 'X-BANXING-BLOCK-ID:focus']) {
    resources.set(address, { body: content(extra), etag: identity.etag });
    await assert.rejects(call(deleteName, deleteArgs), /普通日程/);
  }
  resources.set(address, { body: content(), etag: identity.etag });
  await assert.rejects(call(deleteName, { ...deleteArgs, uid: 'elsewhere' }), { httpStatus: 412 });
  await assert.rejects(call(deleteName, { ...deleteArgs, etag: '"stale"' }), { httpStatus: 412 });
  await assert.rejects(call(deleteName, { ...deleteArgs, etag: '*' }), /当前版本/);
  await assert.rejects(call(deleteName, { ...deleteArgs, accountId: 'other' }), /账户已变化/);
  await assert.rejects(call(deleteName, { ...deleteArgs, calendarId: '*' }), /已发现的日历编号/);
  await assert.rejects(call(deleteName, { ...deleteArgs, resourceId: '../other.ics' }), /资源标识/);
  for (const privilege of ['read', 'write-content', 'bind']) {
    books[0] = book(privilege);
    await assert.rejects(call(deleteName, deleteArgs), /删除权限/);
  }
  assert.equal(requests.filter(req => req.method === 'DELETE').length, 0);
  books[0] = book('unbind');
  assert.equal((await call(deleteName, deleteArgs)).data.verified, true);
});

test('handles a race at DELETE and reports readback failures without retrying DELETE', async () => {
  const address = second + resourceId;
  const record = { body: content(), etag: identity.etag };
  const raced = ordinaryEventFixture({ intercept(url, req, resources) {
    if (req.method === 'DELETE') resources.set(url, { ...record, etag: '"new-version"' });
  } });
  raced.resources.set(address, record);
  await assert.rejects(raced.call(deleteName, deleteArgs), { httpStatus: 412, uncertain: false });
  assert.equal(raced.resources.get(address).etag, '"new-version"');

  for (const status of [404, 410, 503]) {
    const mock = ordinaryEventFixture({ intercept(url, req) {
      if (req.method === 'DELETE') return new Response(null, { status });
    } });
    mock.resources.set(address, record);
    await assert.rejects(mock.call(deleteName, deleteArgs), { httpStatus: status, uncertain: status === 503 });
    assert.equal(mock.requests.filter(req => req.method === 'GET').length, 1);
  }

  for (const status of [200, 403, 503, 410]) {
    let readCount = 0;
    const mock = ordinaryEventFixture({ intercept(url, req) {
      if (req.method === 'GET' && ++readCount === 2) return new Response(null, { status });
    } });
    mock.resources.set(address, record);
    if (status === 410) assert.equal((await mock.call(deleteName, deleteArgs)).data.verified, true);
    else await assert.rejects(mock.call(deleteName, deleteArgs), { uncertain: true });
    assert.equal(mock.requests.filter(req => req.method === 'DELETE').length, 1);
  }
});

test('undo creation conditionally deletes the newly created version, while a replay has no new undo', async () => {
  const { call, resources } = ordinaryEventFixture();
  const args = { calendarId: second, eventId, ...first };
  const saved = await call('icloud_calendar_create', args);
  assert.equal(saved.undo.name, deleteName);
  assert.equal((await call('icloud_calendar_create', args)).undo, undefined);
  const address = second + saved.data.resourceId;
  const removed = await call(saved.undo.name, saved.undo.args);
  assert.equal(removed.data.verified, true);
  assert.equal(resources.has(address), false);
  const next = await call('icloud_calendar_create', args);
  resources.set(address, { ...resources.get(address), etag: '"edited-by-owner"' });
  await assert.rejects(call(next.undo.name, next.undo.args), { httpStatus: 412, uncertain: false });
  assert.equal(resources.get(address).etag, '"edited-by-owner"');
});

test('issues undo only for the accepted version and a confirmed new resource', async () => {
  const args = { calendarId: second, eventId, ...first };
  for (const responseTag of ['"accepted"', null]) {
    const changed = ordinaryEventFixture({ intercept(url, req, resources) {
      if (req.method !== 'PUT') return;
      const changedBody = req.body.replace('END:VEVENT', 'DESCRIPTION:Changed elsewhere\r\nEND:VEVENT');
      resources.set(url, { body: changedBody, etag: '"changed"' });
      return new Response(null, { status: 201, headers: responseTag ? { ETag: responseTag } : {} });
    } });
    await assert.rejects(changed.call('icloud_calendar_create', args), { uncertain: true });
  }
  const replay = ordinaryEventFixture({ intercept(url, req, resources) {
    if (req.method !== 'PUT') return;
    resources.set(url, { body: req.body, etag: '"accepted"' });
    return new Response(null, { status: 204 });
  } });
  const result = await replay.call('icloud_calendar_create', args);
  assert.equal(result.created, false);
  assert.equal(result.undo, undefined);
});

test('undo reschedule restores the entire original ICS using the post-change ETag even during a concurrent edit', async () => {
  let race = false;
  const { call, resources, requests } = ordinaryEventFixture({ intercept(url, req, records) {
    if (race && req.method === 'PUT') records.set(url, { ...records.get(url), etag: '"concurrent"' });
  } });
  const address = second + resourceId;
  const record = { body: content('SEQUENCE:9'), etag: identity.etag };
  resources.set(address, record);
  const moved = await call('icloud_calendar_update', { calendarId: second, ...identity, ...later });
  const { name, args } = moved.undo;
  assert.equal(name, 'icloud_calendar_restore_event');
  assert.equal(args.originalIcs, record.body);
  assert.equal(args.expectedEtag, moved.data.etag);
  assert.equal(JSON.stringify(moved.data).includes('X-ORIGINAL'), false);
  const recovered = await call(name, args);
  assert.equal(resources.get(address).body, record.body);
  assert.equal(recovered.data.start, '2026-12-04T07:00:00.000Z');
  assert.equal(recovered.data.restored, true);
  assert.equal(recovered.data.verified, true);
  assert.equal(requests.filter(req => req.method === 'PUT').at(-1).headers['If-Match'], moved.data.etag);
  await assert.rejects(call(name, args), { httpStatus: 412 });
  const movedAgain = await call('icloud_calendar_update', { calendarId: second, ...identity, etag: recovered.data.etag, ...later });
  race = true;
  await assert.rejects(call(name, movedAgain.undo.args), { httpStatus: 412, uncertain: false });
  assert.equal(resources.get(address).etag, '"concurrent"');
});

test('undo deletion recreates the original resource only while absent and verifies every original property', async () => {
  let mutateRestoredBody = false;
  const { call, resources, requests } = ordinaryEventFixture({ intercept(url, req, records) {
    if (mutateRestoredBody && req.method === 'GET' && records.has(url)) {
      const { body, etag } = records.get(url);
      return new Response(body.replace('X-ORIGINAL:keep', 'X-ORIGINAL:changed'), { headers: { ETag: etag } });
    }
  } });
  const address = second + resourceId;
  const record = { body: content(), etag: identity.etag };
  resources.set(address, record);
  const { data, undo: { name, args } } = await call(deleteName, deleteArgs);
  assert.equal(data.originalIcs, undefined);
  assert.equal(args.restoreMode, 'recreate');
  assert.equal(args.originalIcs, record.body);
  await assert.rejects(call(name, { ...args, accountId: 'other' }), /账户已变化/);
  await assert.rejects(call(name, { ...args, uid: 'other' }), /UID/);
  const replacement = { body: content().replace(identity.uid, 'new-owner-event'), etag: '"unrelated"' };
  resources.set(address, replacement);
  await assert.rejects(call(name, args), { httpStatus: 412 });
  assert.equal(resources.get(address), replacement);
  resources.delete(address);
  const recovered = await call(name, args);
  assert.equal(recovered.data.verified, true);
  assert.equal(recovered.data.accountId, accountId);
  assert.equal(recovered.data.uid, identity.uid);
  assert.equal(resources.get(address).body, record.body);
  assert(requests.filter(req => req.method === 'PUT').every(req => req.url === address && req.headers['If-None-Match'] === '*'));
  const deletedAgain = await call(deleteName, { ...deleteArgs, etag: recovered.data.etag });
  mutateRestoredBody = true;
  await assert.rejects(call(name, deletedAgain.undo.args), { uncertain: true });
});
