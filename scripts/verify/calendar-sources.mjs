import assert from 'node:assert/strict';

const stateKey = 'timeagent.sandbox.v1';
const sourceBox = (page, id) => page.locator(`#calendar-side [data-calendar-source][value="${id}"]`);
const eventIds = async page => [...new Set(await page.locator('[data-calendar-content] [data-act="event"]').evaluateAll(
  nodes => nodes.map(node => node.dataset.id)))].sort();

export async function checkCalendarBookEdits(page) {
  const title = '社团日历验收';
  const eventTitle = '校刊选题讨论';
  const book = page.locator('#calendar-side label').filter({hasText:title}).locator('[data-calendar-source]');
  const editor = page.locator('dialog form[data-form="event"]');
  const tile = page.locator('[data-calendar-content] [data-act="event"]').filter({hasText:eventTitle}).first();
  async function createBook() {
    await page.locator('[data-act="new-calendar"]').click();
    const form = page.locator('form[data-form="calendar-book"]');
    await form.locator('[name=name]').fill(title);
    await form.locator('button[type=submit]').click();
    await form.waitFor({state:'hidden'});
  }
  await createBook();
  const id = await book.inputValue();
  await createBook();
  assert.equal(await book.count(),1);
  assert.equal(await book.inputValue(),id);
  await page.locator(`[data-act="only-calendar"][data-id="${id}"]`).click();
  await page.locator('[data-act="new-event"]').first().click();
  assert.equal(await editor.locator('[name=calendarId]').inputValue(),id);
  await editor.locator('[name=title]').fill(eventTitle);
  const day = (await editor.locator('[name=start]').inputValue()).slice(0,10);
  await editor.locator('[name=start]').fill(day+'T14:00');
  await editor.locator('[name=end]').fill(day+'T15:00');
  await editor.locator('button[type=submit]').click();
  await tile.waitFor();
  await page.reload();
  await tile.click();
  assert.equal(await editor.locator('[name=calendarId]').inputValue(),id);
  await editor.locator('[name=calendarId]').selectOption('local');
  await editor.locator('button[type=submit]').click();
  await editor.waitFor({state:'hidden'});
  await tile.waitFor({state:'hidden'});
  await page.locator('[data-act="show-all-calendars"]').click();
  await tile.click();
  assert.equal(await editor.locator('[name=calendarId]').inputValue(),'local');
  await page.keyboard.press('Escape');
}

export async function checkCalendarSources(browser, base) {
  const demo = new URL(base);
  demo.searchParams.set('workspace', 'demo');
  demo.hash = 'calendar';
  const desktop = await browser.newContext({ viewport: {width:1440,height:1000} });
  const mobile = await browser.newContext({ viewport:{width:390,height:844}, isMobile:true, hasTouch:true });
  try {
    const page = await desktop.newPage();
    await page.goto(demo.href);
    await sourceBox(page, 'demo-personal').waitFor();
    assert(await sourceBox(page, 'demo-work').isChecked());
    assert(await sourceBox(page, 'local').isChecked());

    // Close the date window around a controlled pair of events of the same type.
    // Far-future matches exercise the calendar search's separate "other dates" path.
    const stored = await page.evaluate(key => {
      const data = JSON.parse(localStorage.getItem(key));
      const sample = id => data.events.find(event => event.id === id);
      const date = data.today;
      const later = new Date(Date.parse(date + 'T12:00:00Z') + 90 * 86400000).toISOString().slice(0,10);
      const lunch = sample('lunch'), seminar = sample('reading-seminar');
      const item = (event, id, day, hour) => ({ ...event, id, title:'筛选验收 ' + id,
        type:'meeting', start:day + 'T' + hour + ':00', end:day + 'T' + hour + ':30', repeat:'none' });
      data.events = [item(lunch,'personal',date,'09'), item(seminar,'work',date,'10'),
        item(lunch,'personal-later',later,'09'), item(seminar,'work-later',later,'10')];
      data.blocks = [];
      const text = JSON.stringify(data);
      localStorage.setItem(key,text);
      return text;
    }, stateKey);
    await page.reload();
    const personal = sourceBox(page,'demo-personal'), work = sourceBox(page,'demo-work'), local = sourceBox(page,'local');
    const search = page.locator('[data-search]');
    await page.locator('[data-calendar-content] [data-id="work"]').first().waitFor();
    await local.uncheck();
    await work.uncheck();
    for (const kind of ['day','week','month']) {
      await page.locator(`[data-act="view"][data-view="${kind}"]`).click();
      await page.locator(`[data-browser-calendar][data-view-kind="${kind}"] .fc-view`).waitFor();
      assert.deepEqual(await eventIds(page), ['personal'], kind);
    }
    await search.fill('筛选验收');
    await page.locator('.search-results').waitFor();
    assert.deepEqual(await eventIds(page), ['personal','personal-later']);
    await work.check();
    assert.deepEqual(await eventIds(page), ['personal','personal-later','work','work-later']);
    await personal.uncheck();
    assert.deepEqual(await eventIds(page), ['work','work-later']);
    const meetings = page.locator('[data-calendar-type][value=meeting]');
    await meetings.uncheck();
    assert.deepEqual(await eventIds(page), []);
    await meetings.check();
    assert.deepEqual(await eventIds(page), ['work','work-later']);
    await search.fill('');
    await page.reload();
    await work.waitFor();
    assert(await work.isChecked());
    assert.equal(await personal.isChecked(), false);
    assert.equal(await local.isChecked(), false);
    await page.locator('[data-calendar-content] [data-id="work"]').first().waitFor();
    assert.deepEqual(await eventIds(page), ['work']);
    await work.uncheck();
    assert.deepEqual(await eventIds(page), []);
    await page.reload();
    await work.waitFor();
    assert.equal(await work.isChecked(), false);
    assert.equal(await page.locator('#calendar-side [data-calendar-source]:checked').count(),0);
    const browserWorkspace = new URL(demo);
    browserWorkspace.searchParams.set('workspace','browser');
    const separate = await desktop.newPage();
    await separate.goto(browserWorkspace.href);
    assert(await sourceBox(separate,'local').isChecked(), '示例工作台的显示选择应与浏览器个人日历分开保存');
    await checkCalendarBookEdits(separate);
    await separate.close();
    await page.locator('[data-act="show-all-calendars"]').first().click();
    await page.locator('[data-calendar-content] [data-id="work"]').first().waitFor();
    assert.deepEqual(await eventIds(page), ['personal','work']);
    await page.locator('[data-act="only-calendar"][data-id="demo-personal"]').click();
    assert.equal(await page.locator('#calendar-side [data-calendar-source]:checked').count(),1);
    assert(await personal.isChecked());
    assert.deepEqual(await eventIds(page), ['personal']);
    await page.locator('[data-act="show-all-calendars"]').first().click();
    assert.deepEqual(await eventIds(page), ['personal','work']);
    assert.equal(await page.evaluate(key => localStorage.getItem(key),stateKey), stored);

    const phone = await mobile.newPage();
    await phone.goto(demo.href);
    const lunch = phone.locator('[data-calendar-content] [data-act="event"][data-id="lunch"]').first();
    await lunch.waitFor({state:'attached'});
    await phone.locator('[data-act="calendar-sidebar"][aria-expanded="false"]').tap();
    await sourceBox(phone, 'demo-personal').tap();
    assert.equal(await sourceBox(phone, 'demo-personal').isChecked(), false);
    await phone.locator('[data-act="calendar-sidebar"][aria-expanded="true"]').tap();
    assert.equal(await lunch.count(),0);
    await phone.reload();
    await phone.locator('[data-act="calendar-sidebar"][aria-expanded="false"]').tap();
    assert.equal(await sourceBox(phone, 'demo-personal').isChecked(), false);
    await sourceBox(phone, 'demo-personal').tap();
    await phone.locator('[data-act="calendar-sidebar"][aria-expanded="true"]').tap();
    await lunch.waitFor({state:'attached'});
  } finally {
    await Promise.all([desktop.close(),mobile.close()]);
  }
}
