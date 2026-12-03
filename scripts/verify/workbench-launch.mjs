import assert from 'node:assert/strict';

// Hold the stylesheet and main module so this check would time out if redemption depended on rendering or boot().
export async function openBeforeWorkbenchLoads(context, link, { expectExchange = true, problems = [] } = {}) {
  const page = await context.newPage();
  page.on('pageerror', error => problems.push(error.message));
  page.setDefaultTimeout(8000);
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route(/\/(?:app\.mjs|styles\/timeagent\.css)$/, async route => { await hold; await route.continue(); }, { times: 2 });
  const exchanges = [];
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/workbench/calendar-launch/redeem') exchanges.push(response.status());
  });
  const destination = new URL(link).hash.startsWith('#open-calendar=') ? '#calendar' : '#home';
  try {
    await page.goto(link, { waitUntil: 'commit' });
    // A deliberately stalled render-blocking stylesheet can also stall animation frames.
    await page.waitForFunction(hash => location.hash === hash, destination, { polling: 50 });
    const redeemed = await page.evaluate(async () => (await import('./workbench-launch.mjs')).workbenchLaunch);
    assert.equal(redeemed, expectExchange ? true : undefined);
    assert.equal(await page.locator('#shell main').count(), 0);
  } finally {
    release();
  }
  await page.locator('main[data-section="' + destination.slice(1) + '"]').waitFor();
  assert.deepEqual(exchanges, expectExchange ? [200] : []);
  return page;
}
