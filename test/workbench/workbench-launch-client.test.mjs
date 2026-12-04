import assert from 'node:assert/strict';
import test from 'node:test';

const origin = 'https://workspace.example.test';
const ticket = 'a'.repeat(43);

async function openPage(t, { hash = '', userAgent = 'Mobile Safari', status = 200 } = {}) {
  const location = new URL(origin + '/' + hash);
  const requests = [];
  const globals = {
    location, navigator: { userAgent },
    history: { replaceState(_state, _title, next) { location.href = new URL(next, location).href; } },
    document: {
      readyState: 'complete',
      querySelector(selector) { return { content: selector.includes('timeagent-access') ? 'temporary' : 'personal' }; },
    },
    async fetch(path, options) { requests.push({path, options}); return { ok: status === 200, status }; },
  };
  for (const [key, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable:true, value });
    t.after(() => prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key]);
  }
  const client = await import('../../src/timeagent-web/workbench-launch.mjs?' + encodeURIComponent(t.name));
  await client.workbenchLaunch;
  return {client, requests, location};
}

test('WeChat opens the temporary link without redeeming its ticket until the user enters', async t => {
  const {client,requests,location} = await openPage(t, { hash:'#open-calendar=' + ticket, userAgent:'iPhone MicroMessenger/8' });
  assert.equal(location.hash, '#calendar');
  assert.equal(requests.length, 0);
  assert(client.hasLaunchTicket());
  assert.equal(await client.enterWorkbench(), 'calendar');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/api/workbench/calendar-launch/redeem');
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.mode, 'same-origin');
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(requests[0].options.body), {ticket});
  assert.equal(client.hasLaunchTicket(), false);
});

test('a page opened without its fragment accepts a pasted same-origin link or raw code', async t => {
  const {client, requests} = await openPage(t);
  for (const input of [origin + '.elsewhere/#open-workbench=' + ticket, origin + '/#home', 'partial-code']) {
    await assert.rejects(client.enterWorkbench(input));
  }
  assert.equal(requests.length, 0);
  assert.equal(await client.enterWorkbench(origin + '/#open-calendar=' + ticket), 'calendar');
  assert.equal(await client.enterWorkbench(ticket), 'home');
  assert.equal(requests.length, 2);
});

test('a management login keeps the selected proposal and strips the ticket from browser history', async t => {
  const { client, requests, location } = await openPage(t, { hash:'#open-workbench=' + ticket + '&view=approvals/p-42' });
  assert.equal(location.hash, '#approvals/p-42');
  assert.equal(requests.length, 1);
  assert.equal(client.hasLaunchTicket(), false);
  await assert.rejects(client.enterWorkbench(origin + '/#open-workbench=' + ticket + '&view=https://example.org'));
  assert.equal(requests.length, 1);
});

test('ordinary browsing retains automatic login and removes the fragment even on expiry', async t => {
  const {client,requests,location} = await openPage(t, {hash:'#open-workbench=' + ticket, status:401});
  assert.equal(await client.workbenchLaunch, false);
  assert.equal(requests.length, 1);
  assert.equal(location.hash, '#home');
  assert.equal(client.hasLaunchTicket(), false);
  assert.match(client.launchNotice, /已使用或已过期/);
});
