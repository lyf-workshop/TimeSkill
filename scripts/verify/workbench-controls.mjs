import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createApplication } from '../../src/server/index.mjs';
import { callIntegration } from '../../src/server/integrations.mjs';

const browser = await chromium.launch({channel:process.env.TIMEAGENT_BROWSER_CHANNEL || undefined});
const screenshotDir = process.env.TIMEAGENT_SCREENSHOTS;
const counts = new Map();
const roles = new Set(['button','link','DisclosureTriangle','checkbox','radio','tab','switch','combobox']);
const errors = [];
const token = randomBytes(32).toString('hex'), skillToken = randomBytes(32).toString('hex');
const apps = [];

async function start(mode) {
  const env = {TIMEAGENT_WEB_AI:'off',AGENT_SEED_DEMO:String(mode === 'demo'),AGENT_WORKBENCH_TOKEN:token,
    AGENT_SKILL_CLIENTS:JSON.stringify([{id:'controls-test',token:skillToken,tools:['create_task']}])};
  if (mode === 'personal') env.FEISHU_USER_ACCESS_TOKEN = 'isolated-control-fixture';
  const due = String(Date.now() + 5 * 86400000);
  const call = (name,args) => callIntegration(name,args,{env,fetch:async (url, options) => {
    assert.equal(new URL(url).host, 'open.feishu.cn');
    assert.equal(options.method,'GET');
    return Response.json({code:0,data:{items:[{guid:'controls-source',summary:'核对实验记录',due:{timestamp:due},completed_at:'0'}]}});
  }});
  const app = createApplication({mode,env,file:':memory:',startJobs:false,syncOnStart:false,call});
  apps.push(app);
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  return 'http://127.0.0.1:' + app.server.address().port;
}

async function session(origin, mobile = false) {
  const context = await browser.newContext({viewport:mobile ? {width:390,height:844} : {width:1440,height:900},
    locale:'zh-CN',timezoneId:'Asia/Shanghai',isMobile:mobile,hasTouch:mobile});
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Accessibility.enable');
  return {context,page,cdp,origin};
}

async function visit(s, hash, ready) {
  await s.page.goto(s.origin + '/' + hash);
  const screen = hash.startsWith('#') ? 'main[data-section="' + hash.slice(1).split('/')[0] + '"] ' : '';
  await s.page.locator(screen + ready).first().waitFor();
}

async function inventory(s, label) {
  const {nodes} = await s.cdp.send('Accessibility.getFullAXTree');
  const controls = nodes.filter(node => !node.ignored && roles.has(node.role.value));
  assert(controls.length > 0, label + ' 应有可操作项');
  for (const node of controls) {
    if (node.name?.value?.trim()) continue;
    const {node: element} = await s.cdp.send('DOM.describeNode', {backendNodeId:node.backendDOMNodeId});
    assert.fail(label + ' 存在无名称的控件 ' + element.localName + ' ' + JSON.stringify(element.attributes));
  }
  counts.set(label, controls.length);
}

const action = (p, name) => p.locator('[data-act="' + name + '"]:visible').first();
const key = async (control, value = 'Enter') => { await control.focus(); await control.press(value); };
const focused = el => el === document.activeElement;
const painted = el => {
  const style = getComputedStyle(el);
  return [style.backgroundColor, style.borderColor, style.color, style.boxShadow, style.filter, style.scale].join('/');
};

async function checkPointerAndFocus(p) {
  const control = p.locator('.daybook-landscape [data-act=new-event]');
  await p.mouse.move(0, 0);
  const rest = await control.evaluate(painted);
  await control.hover();
  await p.waitForFunction(({el,rest}) => {
    const s = getComputedStyle(el);
    return [s.backgroundColor,s.borderColor,s.color,s.boxShadow,s.filter,s.scale].join('/') !== rest;
  }, {el:await control.elementHandle(),rest});
  const hover = await control.evaluate(painted);
  await p.mouse.down();
  assert(await control.evaluate(el => el.matches(':active')));
  assert.notEqual(await control.evaluate(painted), hover, '按下应有视觉反馈');
  await p.mouse.move(0, 0);
  await p.mouse.up();
  await p.keyboard.press('Tab');
  await control.focus();
  assert(await control.evaluate(el => el.matches(':focus-visible') && parseFloat(getComputedStyle(el).outlineWidth) >= 2));
  await control.press('Space');
  await p.locator('dialog[open] form[data-form=event]').waitFor();
  await p.keyboard.press('Escape');
  assert(await control.evaluate(focused), 'Esc 关闭编辑器后应返回新建按钮');
  await p.emulateMedia({reducedMotion:'reduce'});
  await control.hover();
  await p.mouse.down();
  assert(await control.evaluate(el => ['none','1'].includes(getComputedStyle(el).scale)), '减少动态效果应停用按压缩放');
  await p.mouse.move(0,0);
  await p.mouse.up();
  await p.emulateMedia({reducedMotion:'no-preference'});
}

async function demoControls(s) {
  const p = s.page;
  await p.clock.setFixedTime(new Date('2026-12-04T02:00:00Z'));
  await visit(s,'#home','[data-home-weather]');
  await inventory(s,'首页');
  await checkPointerAndFocus(p);
  const theme = action(p,'theme');
  await key(theme,'Space');
  assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');
  assert(await theme.evaluate(focused),'主题切换后焦点应保留');
  await key(theme,'Space');
  await key(action(p,'about'));
  await inventory(s,'作品介绍弹窗');
  await p.keyboard.press('Escape');
  const replay = p.locator('[data-agent-example]');
  if (!await replay.evaluate(el => el.open)) await key(replay.locator(':scope > summary'));
  await key(replay.locator('[data-replay-step="2"]'),'Space');
  assert.equal(await replay.locator('[data-replay-step="2"]').getAttribute('aria-pressed'),'true');
  await replay.locator('[data-replay-frame]').last().waitFor();
  await inventory(s,'工作流回放');
  await visit(s,'#calendar','.fc');
  await key(p.locator('[data-view=month]'),'Space');
  assert.equal(await p.locator('[data-view=month]').getAttribute('aria-pressed'),'true');
  const overflow = p.locator('.fc-more-link').first();
  await key(overflow);
  const close = p.getByRole('button',{name:'关闭更多日程'});
  await close.waitFor();
  assert(await close.evaluate(focused));
  await inventory(s,'月历更多日程');
  if (screenshotDir) {
    await mkdir(screenshotDir,{recursive:true});
    await p.screenshot({path:join(screenshotDir,'calendar-keyboard.png'),animations:'disabled'});
  }
  await p.keyboard.press('Escape');
  await close.waitFor({state:'hidden'});
  assert(await overflow.evaluate(focused));
  const more = p.locator('.calendar-more > summary');
  await key(more);
  await key(action(p,'import'));
  await p.locator('form[data-form=import]').waitFor();
  await inventory(s,'导入日历弹窗');
  await p.keyboard.press('Escape');
  for (const [hash,ready] of [['#tasks','[data-act=new-task]'],['#customize','h1'],['#rules','[data-act=rule-new]'],
    ['#playground','[data-act=scene]'],['#audit','h1'],['#install','[data-act=platform]']]) {
    await visit(s,hash,ready);
    await inventory(s,hash);
  }
  await visit(s,'#rules','[data-act=rule-try]');
  await key(action(p,'rule-try'));
  const toggle = p.locator('dialog [data-act=rule-demo-switch][aria-pressed=false]').first();
  const mode = await toggle.getAttribute('data-mode');
  await key(toggle,'Space');
  assert.equal(await p.locator('dialog [data-act=rule-demo-switch][data-mode="'+mode+'"]').getAttribute('aria-pressed'),'true');
  await inventory(s,'规则试排');
  await p.keyboard.press('Escape');
  await visit(s,'#tasks','[data-act=plan]');
  await key(action(p,'plan'));
  await inventory(s,'任务规划');
  await p.keyboard.press('Escape');
  for (const [hash,act] of [['#install','platform'],['#playground','scene']]) {
    await visit(s,hash,'[data-act='+act+']');
    const candidate = p.locator('[data-act='+act+'][aria-pressed=false]').first();
    const id = await candidate.getAttribute('data-id');
    await key(candidate,'Space');
    const current = p.locator('[data-act='+act+'][data-id="'+id+'"]');
    assert.equal(await current.getAttribute('aria-pressed'),'true');
    assert(await current.evaluate(focused), '切换 '+act+' 后应能继续键盘操作');
  }
  await visit(s,'course-import/','#try-sample');
  await inventory(s,'课表导入');
  await key(p.locator('#try-sample'));
  await p.locator('#confirm-form:visible').waitFor({timeout:20000});
  await inventory(s,'课表识别确认');
  await visit(s,'source/','#files a');
  await inventory(s,'源码与部署');
}

async function personalControls(s) {
  const p = s.page;
  await visit(s,'#home','[data-form=unlock]');
  await inventory(s,'个人解锁');
  assert.equal((await s.context.request.post(s.origin+'/api/workbench/session',{data:{token}})).status(),200);
  await p.reload();
  await p.locator('.start-choices').waitFor();
  await inventory(s,'个人首次选择');
  await visit(s,'#connections','.connection-grid');
  await inventory(s,'应用目录');
  const links = await p.locator('.connection-grid a[href^="#connections/"]').evaluateAll(items =>
    [...new Set(items.map(el => el.hash))]);
  assert(links.length >= 5);
  for (const link of links) {
    await visit(s,link,'a[href="#connections"]');
    await inventory(s,link);
  }
  await visit(s,'#external-plan','.external-body select');
  await inventory(s,'跨应用排程');
  const external = name => p.locator('[data-external-act="'+name+'"]');
  await key(external('tasks'));
  await key(p.locator('input[name=external-task]').first(),'Space');
  await key(external('slots'));
  await key(external('prepare'));
  await external('reject').waitFor();
  await inventory(s,'跨应用提案确认');
  await key(external('reject'));
  await external('again').waitFor();
  await inventory(s,'跨应用取消回执');
  const proposed = await s.context.request.post(s.origin+'/api/skill/v1',{headers:{Authorization:'Bearer '+skillToken},
    data:{tool:'create_task',arguments:{title:'核对按钮状态',estimateMinutes:30},requestId:randomUUID()}});
  assert.equal(proposed.status(),200);
  const id = (await proposed.json()).result.approvalId;
  await visit(s,'#approvals/'+id,'[data-act=approval-reject]');
  await inventory(s,'待确认详情');
  await key(action(p,'approval-reject'));
  await p.locator('.approval-detail [data-status=rejected]').waitFor();
  await inventory(s,'审批回执');

  await visit(s,'#calendar','.fc');
  await key(action(p,'new-event'));
  const form = p.locator('form[data-form=event]');
  await form.locator('[name=title]').fill('按钮回归示例');
  const save = form.getByRole('button',{name:'保存日程'});
  let proceed;
  const gate = new Promise(resolve => {proceed = resolve;});
  await p.route('**/api/timeagent/tool', async route => { await gate; await route.continue(); },{times:1});
  try {
    await Promise.all([p.waitForRequest('**/api/timeagent/tool'),key(save)]);
    assert(await save.isDisabled(),'请求未完成时保存按钮应禁用');
    await form.locator('button:disabled[aria-busy=true]').waitFor();
    await inventory(s,'提交中');
  } finally { proceed(); }
  await form.waitFor({state:'hidden'});
}

async function mobileControls(s) {
  const p = s.page;
  await visit(s,'#home','.daybook-lead');
  const menu = p.getByRole('button',{name:'打开菜单'});
  const box = await menu.boundingBox();
  assert(box.height >= 40);
  const touch = {x:box.x+box.width/2,y:box.y+box.height/2};
  const press = () => s.cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touch]});
  const cancel = () => s.cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  const marked = p.locator('[data-touch-pressed]');
  const resting = await menu.evaluate(painted);
  await press();
  await marked.waitFor();
  assert.notEqual(await menu.evaluate(painted),resting,'手指按住时应有视觉反馈');
  await cancel();
  await marked.waitFor({state:'detached'});
  await press();
  await marked.waitFor();
  await s.cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:touch.x,y:touch.y-40}]});
  await marked.waitFor({state:'detached'});
  await cancel();
  assert.equal(await p.locator('.nav-open').count(),0,'触屏滑动不应打开菜单');
  await press();
  assert(await menu.evaluate(() => matchMedia('(pointer: coarse)').matches && matchMedia('(hover: none)').matches));
  await s.cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await marked.waitFor({state:'detached'});
  assert(await p.locator('.main-area').evaluate(el => el.inert));
  await inventory(s,'手机更多');
  await p.locator('.sidebar a[href="#calendar"]').tap();
  await p.locator('[data-browser-calendar][data-view-kind=day]').waitFor();
  await p.locator('[data-act=calendar-sidebar][aria-expanded=false]').tap();
  await p.locator('#calendar-side [data-act=pick-day][aria-pressed=true]').tap();
  assert.equal(await p.locator('#calendar-side').isVisible(),false);
  await action(p,'new-event').tap();
  await inventory(s,'手机编辑器');
  await p.locator('dialog [data-act=cancel]').first().tap();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
}

try {
  const demo = await start('demo'), personal = await start('personal');
  await demoControls(await session(demo));
  await personalControls(await session(personal));
  await mobileControls(await session(demo,true));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify(Object.fromEntries(counts),null,2));
} finally {
  await browser.close();
  await Promise.all(apps.map(app => app.close()));
}
