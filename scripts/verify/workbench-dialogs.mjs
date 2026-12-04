import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createApplication } from '../../src/server/index.mjs';

const token = randomBytes(32).toString('hex');
const app = createApplication({mode:'personal',file:':memory:',startJobs:false,syncOnStart:false,
  env:{AGENT_SEED_DEMO:'false',AGENT_WORKBENCH_TOKEN:token,TIMEAGENT_WEB_AI:'off'}});
app.server.listen(0,'127.0.0.1');
await once(app.server,'listening');
const origin = 'http://127.0.0.1:' + app.server.address().port;
const browser = await chromium.launch({channel:process.env.TIMEAGENT_BROWSER_CHANNEL || undefined});
const output = process.env.TIMEAGENT_SCREENSHOTS;
const errors = [];
const shift = (day, n) => new Date(Date.parse(day+'T12:00Z') + n*86400000).toISOString().slice(0,10);
const field = (form, name) => form.locator('[name="'+name+'"]');
const button = (root, name) => root.getByRole('button',{name,exact:true});
const editor = p => p.locator('form[data-form=event]');
const modal = p => p.locator('#dialog[open]');
const focused = el => el === document.activeElement;
const state = async p => (await (await p.request.get(origin+'/api/timeagent/state')).json()).state;

async function pageFor(viewport, mobile = false) {
  const context = await browser.newContext({viewport,isMobile:mobile,hasTouch:mobile,locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const response = await context.request.post(origin+'/api/workbench/session',{data:{token}});
  assert(response.ok());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  return page;
}

async function post(p, path, data) {
  const response = await p.request.post(origin+path,{data});
  const body = await response.json();
  assert(response.ok(),JSON.stringify(body.error));
  return body;
}

async function fixture(p) {
  const day = (await state(p)).today;
  const tool = (name,args) => post(p,'/api/timeagent/tool',{tool:name,arguments:args,requestId:randomUUID()});
  const term = await post(p,'/api/terms',{name:'独立样例课程',startDate:day,endDate:shift(day,7),
    timeZone:'Asia/Shanghai',slots:[{id:'one',start:'08:30',end:'09:45'}]});
  const weekday = new Date(day+'T12:00Z').getUTCDay() || 7;
  await post(p,'/api/intake/apply',{kind:'schedule',termId:term.state.terms[0].id,
    courses:[{title:'数据分析基础',weekday,startSlotId:'one',endSlotId:'one',parity:'all'}]});
  await tool('create_category',{name:'课题研讨',color:'purple',defaultMinutes:75});
  await tool('create_event',{title:'实验设备预约',start:day+'T14:00',end:day+'T15:00',type:'meeting',location:'科学楼'});
  await tool('create_event',{title:'小组记录复盘',start:day+'T10:30',end:day+'T11:30',type:'meeting',location:'图书馆研讨室'});
  const data = await state(p);
  return {day,category:data.categories.find(c => c.name === '课题研讨').id,
    existing:data.events.find(e => e.title === '小组记录复盘').id,
    readonly:data.events.find(e => e.title === '数据分析基础' && e.readOnly).id};
}

async function goCalendar(p) {
  await p.goto(origin+'/#calendar');
  await p.locator('[data-browser-calendar] .fc-view').waitFor();
}
const tile = (p,id) => p.locator('[data-calendar-content] [data-act=event][data-id="'+id+'"]').first();

async function outside(p) {
  const b = await modal(p).boundingBox();
  assert(b.x > 1,'桌面弹窗外应有可点击的遮罩');
  await p.mouse.click(b.x/2,b.y+b.height/2);
}

async function ranges(p, {day,category}) {
  await button(p,'新建日程').click();
  const f = editor(p);
  assert(await field(f,'title').evaluate(focused));
  const before = (await state(p)).events.length;
  await field(f,'title').press('Control+Enter');
  assert.equal(await field(f,'title').evaluate(el => el.validity.valueMissing),true);
  await field(f,'title').fill('跨日课题研讨');
  await field(f,'title').dispatchEvent('keydown',{key:'Enter',code:'Enter',ctrlKey:true,isComposing:true});
  assert.equal(await f.isVisible(),true);
  assert.equal((await state(p)).events.length,before,'输入法候选确认不应保存日程');
  await field(f,'type').selectOption(category);
  await field(f,'start').fill(day+'T23:30');
  assert.equal(await field(f,'end').inputValue(),shift(day,1)+'T00:45');
  await f.locator('[data-event-duration="30"]').click();
  assert.equal(await field(f,'end').inputValue(),shift(day,1)+'T00:00');
  assert.equal(await f.locator('[data-event-duration="30"]').getAttribute('aria-pressed'),'true');
  await field(f,'allDay').check();
  assert.equal(await field(f,'start').inputValue(),day);
  assert.equal(await field(f,'end').inputValue(),day);
  assert.equal(await f.locator('[data-event-duration="30"]').isVisible(),false);
  await field(f,'allDay').uncheck();
  assert.equal(await field(f,'start').inputValue(),day+'T23:30');
  assert.equal(await field(f,'end').inputValue(),shift(day,1)+'T00:00');
  await field(f,'allDay').check();
  await field(f,'end').fill(shift(day,1));
  await field(f,'repeat').selectOption('weekly');
  await field(f,'until').fill(shift(day,14));
  await field(f,'title').press('Control+Enter');
  await f.waitFor({state:'hidden'});
  const saved = (await state(p)).events.find(e => e.title === '跨日课题研讨');
  assert.deepEqual([saved.start,saved.end,saved.allDay,saved.repeat,saved.until,saved.categoryId],
    [day+'T00:00',shift(day,2)+'T00:00',true,'weekly',shift(day,14),category]);
  return saved.id;
}

async function editing(p, {day,existing,category,readonly}, newId) {
  await tile(p,readonly).click();
  await modal(p).getByText(/来源中编辑/).waitFor();
  assert.equal(await modal(p).locator('[data-act=delete-event],form[data-form=event]').count(),0);
  await p.keyboard.press('Escape');
  const original = (await state(p)).events.find(e => e.id === existing);
  const originTile = tile(p,existing);
  await originTile.press('Enter');
  const f = editor(p);
  await field(f,'title').fill('尚未保存的实验讨论');
  await field(f,'location').fill('图书馆三层');
  await field(f,'type').selectOption(category);
  await field(f,'repeat').selectOption('weekly');
  await field(f,'until').fill(shift(day,14));
  await field(f,'start').fill(day+'T14:15');
  await f.locator('[data-event-duration="60"]').click();
  await f.locator('.event-conflicts').getByText(/实验设备预约/).waitFor();
  const values = () => f.evaluate(el => Object.fromEntries(new FormData(el).entries()));
  const expected = await values();
  const del = f.locator('[data-act=delete-event]');
  for (const leave of ['return','x','escape','backdrop']) {
    await del.click();
    const confirmation = p.locator('form[data-form=delete-event]');
    await confirmation.waitFor();
    if (leave === 'return') await button(confirmation,'返回编辑').click();
    if (leave === 'x') await modal(p).locator('.modal-head button').click();
    if (leave === 'escape') await p.keyboard.press('Escape');
    if (leave === 'backdrop') await outside(p);
    await f.waitFor();
    assert.deepEqual(await values(),expected,leave+' 应保留草稿的所有字段');
    assert(await del.evaluate(focused),'返回编辑应定位到删除入口');
  }
  const restore = p.getByRole('button',{name:'恢复草稿'});
  for (const dismiss of ['escape','backdrop','x']) {
    if (dismiss === 'escape') await p.keyboard.press('Escape');
    if (dismiss === 'backdrop') await outside(p);
    if (dismiss === 'x') await modal(p).locator('.modal-head button').click();
    await f.waitFor({state:'hidden'});
    assert.deepEqual((await state(p)).events.find(e => e.id === existing), original);
    await restore.click();
    assert.deepEqual(await values(), expected);
  }
  await button(f,'取消').click();
  await f.waitFor({state:'hidden'});
  assert.equal(await restore.isVisible(),false);
  await originTile.press('Enter');
  assert.equal(await field(f,'title').inputValue(),original.title);
  await p.keyboard.press('Escape');
  await f.waitFor({state:'hidden'});
  assert(await originTile.evaluate(focused),'关掉编辑器后焦点应返回来源日程');
  await originTile.press('Enter');
  await field(f,'title').fill('已改期的小组记录复盘');
  await field(f,'start').fill(day+'T15:30');
  await f.locator('[data-event-duration="120"]').click();
  await field(f,'title').press('Meta+Enter');
  await f.waitFor({state:'hidden'});
  await p.reload();
  await originTile.press('Enter');
  assert.equal(await field(f,'title').inputValue(),'已改期的小组记录复盘');
  assert.equal(await field(f,'start').inputValue(),day+'T15:30');
  assert.equal(await field(f,'end').inputValue(),day+'T17:30');
  await button(f,'取消').click();
  await tile(p,newId).click();
  await del.click();
  await p.locator('form[data-form=delete-event] button.danger').click();
  await modal(p).waitFor({state:'hidden'});
  assert(!(await state(p)).events.some(e => e.id === newId));
}

async function ordinary(p) {
  await p.goto(origin+'/#tasks');
  const trigger = button(p,'新建任务').first();
  await trigger.click();
  const form = p.locator('form[data-form=task]');
  await field(form,'title').fill('整理实验图表');
  await button(form,'保存任务').click();
  await form.waitFor({state:'hidden'});
  const task = (await state(p)).tasks.find(t => t.title === '整理实验图表');
  assert(task);
  await p.locator('[data-act=task][data-id="'+task.id+'"]').first().click();
  assert.equal(await field(form,'title').inputValue(),task.title);
  await p.keyboard.press('Escape');
  await goCalendar(p);
  const free = p.locator('[data-act=free]').first();
  await free.click();
  await p.locator('form[data-form=free] button.primary').click();
  await modal(p).getByRole('heading',{name:'查询结果'}).waitFor();
  await p.keyboard.press('Escape');
  await modal(p).waitFor({state:'hidden'});
  await p.waitForFunction(() => document.activeElement?.dataset.act === 'free');
}

async function recoverableSaves(p, data) {
  await goCalendar(p);
  const form = editor(p);
  const title = '核对断线提交';
  const committed = async () => (await state(p)).events.filter(event => event.title === title);
  await button(p,'新建日程').click();
  await field(form,'title').fill(title);
  await p.route('**/api/timeagent/tool',async route => {
    const response = await route.fetch();
    assert(response.ok());
    await response.body();
    await route.abort('connectionreset');
  },{times:1});
  await button(form,'保存日程').click();
  await form.getByText(/尚未收到保存回执/).waitFor();
  assert.equal((await committed()).length,1);
  await button(form,'保存日程').click();
  await form.waitFor({state:'hidden'});
  assert.equal((await committed()).length,1);

  const search = p.locator('[data-search]');
  await search.fill('断线提交');
  await search.evaluate(el => el.setSelectionRange(2,2));
  const prior = await search.elementHandle();
  await post(p,'/api/timeagent/tool',{tool:'update_event',arguments:{id:data.existing,location:'另一客户端修改了地点'},requestId:randomUUID()});
  await p.waitForFunction(node => !node.isConnected,prior);
  assert(await search.evaluate(focused));
  await p.keyboard.insertText('后');
  assert.equal(await search.inputValue(),'断线后提交');
  await search.fill('');

  await button(p,'新建日程').click();
  await field(form,'title').fill('恢复跨日草稿');
  await field(form,'location').fill('图书馆');
  await field(form,'allDay').check();
  await field(form,'end').fill(shift(data.day,2));
  await field(form,'repeat').selectOption('weekly');
  await field(form,'until').fill(shift(data.day,14));
  const fields = () => form.evaluate(el => Object.fromEntries(new FormData(el)));
  const draft = await fields();
  await p.context().clearCookies();
  await button(form,'保存日程').click();
  await p.locator('[data-form=unlock]').waitFor();
  await p.reload();
  const unlock = p.locator('[data-form=unlock]');
  await field(unlock,'token').fill(token);
  await unlock.getByRole('button').click();
  await form.getByText(/已恢复登录前的草稿/).waitFor();
  assert.deepEqual(await fields(),draft);
  assert(!(await state(p)).events.some(e => e.title === draft.title));
  await button(form,'保存日程').click();
  await form.waitFor({state:'hidden'});
  assert.equal((await state(p)).events.filter(e => e.title === draft.title).length,1);
}

async function midnight(p) {
  await p.clock.install({time:new Date('2026-12-03T15:59:50Z')});
  await p.goto(origin+'/?workspace=browser#home');
  const date = p.locator('time.welcome-date');
  await date.waitFor();
  assert.equal(await date.getAttribute('datetime'),'2026-12-03');
  await p.clock.fastForward(75_000);
  assert.equal(await date.getAttribute('datetime'),'2026-12-04');
  await button(p,'新建日程').click();
  assert.match(await field(editor(p),'start').inputValue(),/^2026-12-04T/);
}

async function layouts(p, data, name) {
  await goCalendar(p);
  await tile(p,data.existing).click();
  const f = editor(p);
  await field(f,'title').fill('课程设计讨论');
  await f.locator('[data-event-duration="60"]').click();
  await field(f,'location').fill('图书馆三楼 · 研讨室');
  const viewport = p.viewportSize();
  for (const el of [modal(p),button(f,'保存日程')]) {
    const box = await el.boundingBox();
    assert(box.x >= -1 && box.y >= -1 && box.x+box.width <= viewport.width+1 &&
      box.y+box.height <= viewport.height+1,'弹窗与保存操作应留在视口内');
  }
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),viewport.width);
  assert(await modal(p).evaluate(el => el.scrollWidth <= el.clientWidth+1));
  if (output && name) {
    await p.evaluate(()=>document.fonts.ready);
    await p.screenshot({path:join(output,name+'.png'),animations:'disabled'});
  }
  await button(f,'取消').click();
}

try {
  if (output) await mkdir(output,{recursive:true});
  const desktop = await pageFor({width:1440,height:900});
  const data = await fixture(desktop);
  await layouts(desktop,data,'desktop');
  const mobile = await pageFor({width:390,height:844},true);
  await layouts(mobile,data,'mobile');
  await mobile.locator('[data-act=theme]:visible').click();
  await mobile.setViewportSize({width:320,height:568});
  await layouts(mobile,data);
  assert.equal(await mobile.locator('html').getAttribute('data-theme'),'dark');
  await desktop.setViewportSize({width:844,height:390});
  await layouts(desktop,data);
  await desktop.setViewportSize({width:1440,height:900});
  await goCalendar(desktop);
  await editing(desktop,data,await ranges(desktop,data));
  await ordinary(desktop);
  await recoverableSaves(desktop,data);
  await midnight(mobile);
  assert.deepEqual(errors,[]);
  console.log('日程编辑与四种窗口尺寸通过；保存断线重试、登录后恢复草稿、后台更新时的输入光标、前台跨午夜也已验证');
} finally {
  await browser.close();
  await app.close();
}
