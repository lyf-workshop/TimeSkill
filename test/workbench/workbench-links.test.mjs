import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createWorkbenchLinks } from '../../src/server/workbench-links.mjs';

function fixture(options = {}) {
  const counts = { gateways: 0, tunnels: 0, checks: 0, tickets: 0, stopped: 0 };
  const origin = 'https://test.example.org';
  let disconnect;
  const links = createWorkbenchLinks({
    workspaceId: randomUUID(), getLocalOrigin: () => 'http://127.0.0.1:4431', issueTicket: () => randomUUID(),
    async startGateway() {
      counts.gateways++;
      return { origin: 'http://127.0.0.1:5431', probe: {}, activate(value) { assert.equal(value, origin); },
        issueLink(page, ttlMs = 60_000) {
          counts.tickets++;
          return { url: origin + '/#open-workbench=' + randomUUID(), linkExpiresAt: new Date(Date.now() + ttlMs).toISOString() };
        },
        async close() { counts.stopped++; } };
    },
    async startTunnel() {
      counts.tunnels++;
      return { publicOrigin: origin, expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        closed: new Promise(resolve => { disconnect = resolve; }), close: () => disconnect() };
    },
    async verifyRoute() { counts.checks++; }, ...options,
  });
  return { links, counts, disconnect: () => disconnect() };
}

test('a known local device and a permanent personal domain can open without any relay', async () => {
  const { links, counts } = fixture({ publicOrigin: 'https://workspace.example.org' });
  try {
    const local = await links.open({ page: 'calendar', browserLocation: 'same-device' });
    assert.equal(local.access, 'local');
    assert.ok(local.url.startsWith('http://127.0.0.1:4431/#open-calendar='));
    const remote = await links.open();
    assert.equal(remote.access, 'hosted');
    assert.ok(remote.url.startsWith('https://workspace.example.org/#open-workbench='));
    assert.equal(counts.tunnels, 0);
  } finally { await links.close(); }
});

test('proposal and connection links target a local detail without starting a relay', async t => {
  const { links, counts } = fixture({ publicOrigin: 'https://workspace.example.org' });
  t.after(() => links.close());
  for (const [page, detail, suffix] of [
    ['approvals', { approvalId: 'a-123' }, 'a-123'],
    ['connections', { provider: 'google-calendar' }, 'google-calendar'],
  ]) {
    const local = await links.open({ page, ...detail, browserLocation: 'same-device' });
    const address = new URL(local.url);
    assert.equal(address.origin, 'http://127.0.0.1:4431');
    assert(address.hash.endsWith('&view=' + page + '/' + suffix));
    for (const browserLocation of ['auto', 'remote']) {
      await assert.rejects(links.open({ page, ...detail, browserLocation }), /部署设备/);
    }
  }
  for (const input of [{page:'home',approvalId:'a'}, {page:'approvals',approvalId:'a/b'},
    {page:'connections',provider:null}, {page:'connections',approvalId:'a'}]) {
    await assert.rejects(links.open({ ...input, browserLocation:'same-device' }), /目标页面/);
  }
  assert.equal(counts.gateways, 0);
});

test('polling shares a pending route check and starts issuing independent tickets only when it succeeds', async () => {
  let ready;
  const barrier = new Promise(resolve => { ready = resolve; });
  const { links, counts, disconnect } = fixture({ preparationWaitMs: 5, verifyRoute: () => barrier });
  try {
    // Keep this isolated unit test alive while the broker uses unreferenced timers.
    await Promise.all([delay(20), ...Array.from({length: 3}, async () => {
      const opening = await links.open();
      assert.equal(opening.status, 'preparing');
      assert.equal(opening.url, undefined);
    })]);
    assert.equal(counts.tickets, 0);
    assert.equal(counts.tunnels, 1);
    ready();
    const [first, second] = await Promise.all([links.open(), links.open()]);
    assert.equal(first.access, 'temporary');
    assert.notEqual(first.url, second.url);
    disconnect();
    await delay(0);
    await links.open();
    assert.equal(counts.tunnels, 2);
    assert.equal(counts.stopped, 1);
  } finally { ready(); await links.close(); }
  assert.equal(counts.stopped, 2);
  await assert.rejects(links.open(), /重启/);
});

test('failed public route verification closes the gateway and does not issue or retry a link on each poll', async () => {
  const { links, counts } = fixture({ verifyRoute: async () => { throw new Error('test failure'); } });
  try {
    await assert.rejects(links.open(), /test failure/);
    await assert.rejects(links.open(), /test failure/);
    assert.equal(counts.stopped, 1);
    assert.equal(counts.tunnels, 1);
    assert.equal(counts.tickets, 0);
  } finally { await links.close(); }
});

test('a longer login window gets a fresh relay when the existing one expires too soon', async t => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const { links, counts } = fixture();
  t.after(() => links.close());
  for (const loginMinutes of [0, 16, 1.5, '15']) {
    await assert.rejects(links.open({loginMinutes}));
  }
  assert.equal(counts.tunnels, 0);
  const short = await links.open();
  assert.equal(Date.parse(short.linkExpiresAt), time + 60_000);
  time += 16 * 60_000;
  const extended = await links.open({loginMinutes: 15});
  assert.equal(counts.tunnels, 2);
  assert.equal(Date.parse(extended.linkExpiresAt), time + 15 * 60_000);
  assert.ok(Date.parse(extended.linkExpiresAt) <= Date.parse(extended.expiresAt));
});
