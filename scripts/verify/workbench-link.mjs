// Opt-in live check. Only an isolated in-memory workspace is connected to the relay.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { chromium } from 'playwright';
import { createApplication } from '../../src/server/index.mjs';

const token = randomUUID();
const agent = new Client({ name: 'workbench-link-qa', version: '1' });
const app = createApplication({
  mode: 'personal', file: ':memory:', startJobs: false,
  env: {
    AGENT_SEED_DEMO: 'false', TIMEAGENT_WEB_AI: 'off', AGENT_WORKBENCH_TOKEN: randomUUID(),
    AGENT_SKILL_CLIENTS: JSON.stringify([{ id: 'owner', token, tools: ['open_workbench', 'timeagent_create_event', 'timeagent_list_events'] }]),
  },
});
async function call(name, args) {
  const result = await agent.callTool({ name, arguments: args });
  if (result.isError) throw new Error(result.content?.[0]?.text || 'MCP 调用失败');
  return result.structuredContent.result;
}

let browser;
try {
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const local = 'http://127.0.0.1:' + app.server.address().port;
  await agent.connect(new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('../lifepilot-mcp.mjs', import.meta.url))],
    env: { LIFEPILOT_URL: local, LIFEPILOT_SKILL_TOKEN: token } }));
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(Date.now());
  const item = { title: 'TimeAgent link test', start: day + 'T09:00', end: day + 'T10:00' };
  await call('timeagent_create_event', item);
  browser = await chromium.launch({ channel: process.env.TIMEAGENT_BROWSER_CHANNEL || undefined });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.on('pageerror', error => console.warn('Browser error:', error.name));
  let login;
  const deadline = Date.now() + 225_000;
  do {
    login = await call('open_workbench', {});
    if (login.status !== 'preparing') break;
    await delay(login.retryAfterSeconds * 1000);
  } while (Date.now() < deadline);
  assert.equal(login.access, 'temporary');
  assert.ok(login.url, 'Agent did not receive a ready link');
  const address = new URL(login.url);
  console.log('Public route ready. Checking a fresh mobile browser context.');
  const statePath = address.origin + '/api/timeagent/state';
  assert.equal((await fetch(statePath, { signal: AbortSignal.timeout(15_000) })).status, 401);
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/workbench/calendar-launch/redeem') console.log('Ticket redemption HTTP', response.status());
  });
  await page.goto(login.url, { waitUntil: 'commit', timeout: 60_000 });
  await page.locator('.dash-agenda').getByText(item.title, { exact: true }).waitFor({ timeout: 90_000 });
  assert.equal(new URL(page.url()).hash, '#home');
  const snapshot = await (await context.request.get(statePath)).json();
  assert.equal(snapshot.state.workspaceId, login.workspaceId);
  const editStatus = await page.evaluate(async (day) => {
    const response = await fetch('/api/timeagent/tool', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'create_event', requestId: 'verify-browser', arguments: {
        title: 'TimeAgent browser edit', start: day + 'T13:00', end: day + 'T14:00' } }) });
    return response.status;
  }, day);
  assert.equal(editStatus, 200);
  const readback = await call('timeagent_list_events', { start: day + 'T00:00', end: day + 'T23:59' });
  assert.ok(readback.events.some(event => event.title === 'TimeAgent browser edit'));
  const ticket = address.hash.split('=')[1];
  const replay = await fetch(address.origin + '/api/workbench/calendar-launch/redeem', {
    method: 'POST', headers: { Origin: address.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ticket}),
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(replay.status, 401);
  assert.equal(JSON.stringify(app.store.get()).includes(ticket), false);
  console.log('Verified public HTTPS, browser sign-in, bidirectional MCP/website updates and single-use ticket.');
} catch (error) {
  // Browser automation errors can include their destination URL; never print an open ticket.
  console.error(String(error.message).replace(/https?:\/\/[^\s"')]+/g, '[address]').replace(/[\w-]{43,}/g, '[redacted]'));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await agent.close();
  await app.close();
}
