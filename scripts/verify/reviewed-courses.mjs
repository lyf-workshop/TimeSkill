import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createApplication } from '../../src/server/index.mjs';
import { defaultSlots, normalizeImportedCourse } from '../../src/server/academic-course.mjs';
import { normalizeTerm } from '../../src/server/schedule.mjs';

export async function checkReviewedCourseImports(browser) {
  const operator = randomBytes(24).toString('hex');
  const app = createApplication({mode:'personal',file:':memory:',startJobs:false,
    env:{AGENT_SEED_DEMO:'false',AGENT_WORKBENCH_TOKEN:operator}});
  await new Promise(resolve => app.server.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  try {
    for (const workspace of ['browser','personal']) {
      const context = await browser.newContext();
      try {
        if (workspace === 'personal') {
          const login = await context.request.post(origin + '/api/workbench/session',{data:{token:operator}});
          assert.equal(login.status(),200);
        }
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const courseUrl = origin + '/course-import/?workspace=' + workspace;
        await page.goto(courseUrl);
        const openSample = async () => {
          await page.locator('#try-sample').click();
          await page.locator('#confirm-form:visible').waitFor({timeout:25000});
        };
        await openSample();
        const firstDay = '2032-04-05';
        const termLength = Number(await page.locator('#term-weeks').inputValue());
        const term = normalizeTerm({name:'课程学期',startDate:firstDay,timeZone:'Asia/Shanghai',slots:defaultSlots,
          endDate:new Date(Date.parse(firstDay) + (termLength * 7 - 1) * 86400000).toISOString().slice(0,10)});
        const legacy = normalizeImportedCourse({title:'验收科学课',weekday:1,startSlot:1,endSlot:2,
          weeks:[1,2,3],location:'甲教室'},term);
        const oldUid = 'course:' + legacy.id + ':' + firstDay + '@timeagent.course';
        const text = ['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:' + oldUid,'SUMMARY:验收科学课',
          'DTSTART:20320405T080000','DTEND:20320405T094000','LOCATION:甲教室','RRULE:FREQ=WEEKLY;COUNT=3',
          'X-TIMEAGENT-TYPE:course','END:VEVENT','END:VCALENDAR'].join('\r\n');
        await page.goto(origin + '/?workspace=' + workspace + '#calendar');
        await page.locator('.calendar-more summary').click();
        await page.locator('.calendar-more [data-act=import]').click();
        const upload = page.locator('[data-form=import]');
        await upload.locator('[type=file]').setInputFiles({name:'legacy.ics',mimeType:'text/calendar',buffer:Buffer.from(text)});
        await upload.locator('button.primary').click();
        await page.getByRole('heading',{name:'ICS 导入结果'}).waitFor();
        const events = () => page.evaluate(async mode => mode === 'browser'
          ? JSON.parse(localStorage.getItem('timeagent.browser-calendar.v1')).events
          : (await (await fetch('/api/timeagent/state')).json()).state.events,workspace);
        const [old] = await events();
        assert.equal(old.uid,oldUid);
        await page.goto(courseUrl);
        await openSample();
        const row = i => page.locator('[data-course]').nth(i);
        const field = (i,name) => row(i).locator('[name="' + name + '"]');
        const toggle = i => row(i).locator('[type=checkbox]');
        const save = async () => {
          await page.locator('button[value=workspace]').click();
          await page.waitForFunction(() => !document.querySelector('#confirm-form').inert);
          assert(await page.locator('#outcome').isVisible(),await page.locator('#import-status').innerText());
          return JSON.parse(await page.locator('#saved-detail').textContent());
        };
        await page.locator('#first-day').fill(firstDay);
        await field(1,'start-slot').fill('0');
        for (const i of [1,2,3]) await toggle(i).uncheck();
        assert(await field(1,'start-slot').isDisabled());
        await field(0,'title').fill(legacy.title);
        await field(0,'location').fill(legacy.location);
        await field(0,'weekday').selectOption('1');
        await field(0,'start-slot').fill('1');
        await field(0,'end-slot').fill('2');
        await field(0,'weeks').fill('1-2');
        assert.equal((await save()).updated,1);
        let stored = await events();
        assert.equal(stored.length,1);
        assert.equal(stored[0].id,old.id);
        assert.equal(stored[0].until,'2032-04-12');
        assert.match(stored[0].uid,/^pdf-[a-f0-9]{64}-0@timeagent\.course$/);
        const revisedUid = stored[0].uid;
        await field(0,'title').fill('修订科学课');
        await field(0,'weekday').selectOption('2');
        await field(0,'start-slot').fill('3');
        await field(0,'end-slot').fill('4');
        await field(0,'weeks').fill('1,3,5');
        assert.equal((await save()).created,2);
        await field(0,'weeks').fill('2');
        assert.equal((await save()).removed,2);
        stored = await events();
        assert.equal(stored.length,1);
        assert.equal(stored[0].uid,revisedUid);
        assert.equal(stored[0].id,old.id);
        assert.equal(stored[0].title,'修订科学课');
        assert.equal(stored[0].start,'2032-04-13T10:00');
        await toggle(1).check();
        await field(1,'title').fill('修订科学课');
        await field(1,'weekday').selectOption('2');
        await field(1,'start-slot').fill('1');
        await field(1,'end-slot').fill('2');
        await field(1,'weeks').fill('2');
        assert.equal((await save()).created,1);
        stored = await events();
        assert.equal(stored.length,2);
        assert.equal(new Set(stored.map(event => event.uid)).size,2);
        assert.equal((await save()).unchanged,2);
        await field(0,'location').fill('待确认的新教室');
        await page.locator('#pdf-file').setInputFiles({name:'invalid.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid')});
        await page.locator('#read-form button[type=submit]').click();
        await page.locator('#import-status[data-error]').waitFor();
        assert(await page.locator('#confirm-form').isVisible());
        assert.equal(await field(0,'location').inputValue(),'待确认的新教室');
        assert.equal(await page.locator('#outcome').isVisible(),false);
        assert.deepEqual(await events(),stored);
        assert.equal((await save()).updated,1);
      } finally { await context.close(); }
    }
  } finally { await app.close(); }
}
