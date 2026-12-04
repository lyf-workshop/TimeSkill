import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {sampleWallpaper} from './weather-wallpaper-sample.mjs';

const scenes = ['.study-scene','.wx-scene'];
const motionKeys = ['offset','computedOffset','easing','composite','transform','opacity'];

export async function checkWeatherArtBounds(card) {
  const box = await card.evaluate(el => {
    const scene = el.querySelector('.wx-scene');
    const area = scene.getBoundingClientRect(), style = getComputedStyle(scene);
    const protectedElements = 'button,.wx-temperature,.wx-conditions,.wx-hours,.wx-reading-time,.wx-source,.wx-main-copy,.wx-geo-note,.wx-feedback h2,.wx-feedback p';
    const overlaps = [...el.querySelectorAll(protectedElements)].filter(node => {
      const rect = node.getBoundingClientRect();
      return Math.min(area.right,rect.right)-Math.max(area.left,rect.left) > .5 &&
        Math.min(area.bottom,rect.bottom)-Math.max(area.top,rect.top) > .5;
    }).map(node => node.className || node.tagName);
    return {width:area.width,height:area.height,overlaps,hidden:scene.getAttribute('aria-hidden'),
      clipped:style.contain.includes('paint') || ['clip','hidden'].includes(style.overflow)};
  });
  assert(box.width>0 && box.height>0 && box.clipped && box.hidden==='true','天气插画应可见且裁剪在自己的装饰区内');
  assert.deepEqual(box.overlaps,[],'天气装饰区应避开数值、文字和所有按钮');
}

async function checkCardMotion(card,kind) {
  await checkWeatherArtBounds(card);
  const selector = kind === 'cloud' ? '.wx-cloud-near' : '.wx-precip .wx-drops';
  const motion = await card.locator(selector).evaluate(async el => {
    const animation = el.getAnimations().find(a=>a.playState==='running');
    if (!animation) return null;
    await animation.ready;
    const points = [];
    await new Promise(resolve => {
      let start;
      function sampleFrame(time) {
        start ??= time;
        const transform = new DOMMatrix(getComputedStyle(el).transform);
        points.push([transform.e,transform.f,animation.effect.getComputedTiming().progress]);
        if (time-start < 700) requestAnimationFrame(sampleFrame);
        else resolve();
      }
      requestAnimationFrame(sampleFrame);
    });
    return {points,direction:animation.effect.getTiming().direction};
  });
  assert(motion,'相应天气元素应有实际运行的动画');
  const xs = motion.points.map(([x])=>x), ys = motion.points.map(([,y])=>y);
  if (kind === 'cloud') {
    assert(Math.max(...xs)-Math.min(...xs)>.01,'云应缓慢横移');
  } else {
    assert.equal(motion.direction,'normal');
    assert(Math.max(...ys)-Math.min(...ys)>.01);
    assert(motion.points.slice(1).every(([,y,progress],i)=>progress<motion.points[i][2] || y>=ys[i]-.01),'同一轮内雨点应向下移动');
  }
  await checkWeatherArtBounds(card);
}

async function phaseToggle(toggle) {
  await toggle.evaluate(button => {
    const values = button.phaseSamples = [];
    const lead = button.closest('.daybook-lead');
    const snap = () => values.push(['.study-scene','.wx-scene'].flatMap(selector =>
      lead.querySelector(selector).getAnimations({subtree:true}).map(a=>({
        name:a.animationName,css:getComputedStyle(a.effect.target).animationPlayState,
        progress:a.effect.getComputedTiming().progress}))));
    button.addEventListener('click',snap,{capture:true,once:true});
    button.addEventListener('click',snap,{once:true});
  });
  await toggle.click();
  const [before,after] = await toggle.evaluate(button => {
    const result = button.phaseSamples; delete button.phaseSamples; return result;
  });
  assert(before.length>=2 && after.length===before.length);
  for (const [i,layer] of after.entries()) {
    assert.notEqual(layer.css,before[i].css,layer.name);
    assert(layer.progress!==null && Math.abs(layer.progress-before[i].progress)<.001,'暂停和恢复应保留各层的相位');
  }
  return before.map(layer=>layer.progress);
}

export async function checkWeatherWallpaper(page, sample) {
  const lead = page.locator('.daybook-lead');
  const card = lead.locator('[data-home-weather]');
  const hero = lead.locator('.daybook-landscape');
  const toggle = hero.locator('button[data-wallpaper-toggle]');
  const profile = {};
  const modes = async (left,right) => {
    await page.locator(`.daybook-lead[data-wallpaper="${left}"][data-card-motion="${right}"]`).waitFor();
    for (const [i,selector] of scenes.entries()) {
      const expected = (i ? right : left)==='live';
      const actual = await lead.locator(selector).evaluate(async node=>{
        const animations=node.getAnimations({subtree:true});
        await Promise.allSettled(animations.map(a=>a.ready));
        return animations.filter(a=>a.playState==='running').flatMap(a=>a.effect.getKeyframes().flatMap(f=>Object.keys(f)));
      });
      assert.equal(actual.length>0,expected,selector+' 实际动效应与可见状态一致');
      assert(actual.every(key=>motionKeys.includes(key)),'动效只应改变合成属性');
    }
  };
  const forecast = async (code,day,expected,period='day',hour=10) => {
    Object.assign(sample,{code,day,hour});
    await Promise.all([page.waitForResponse(res=>new URL(res.url()).host==='api.open-meteo.com'),
      card.locator('[data-weather-action=refresh]').click()]);
    await page.locator(`.daybook-lead[data-weather="${expected}"][data-daylight="${period}"] [data-weather-state=ready]`).waitFor();
    await checkWeatherArtBounds(card);
  };
  const layout = async (width,height) => {
    await page.setViewportSize({width,height});
    await lead.scrollIntoViewIfNeeded();
    const ranges = await lead.evaluate(node => [node,...node.querySelectorAll('.daybook-landscape,.daybook-weather,[data-wallpaper-toggle]')]
      .filter(el=>el.getClientRects().length).map(el=>{const r=el.getBoundingClientRect();return [r.left,r.right];}));
    assert(ranges.every(([left,right])=>left>=-1 && right<=width+1));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    await checkWeatherArtBounds(card);
  };
  const shot = async name => {
    if (process.env.TIMEAGENT_SCREENSHOTS) await page.screenshot({path:join(process.env.TIMEAGENT_SCREENSHOTS,name+'.png'),animations:'allow'});
  };

  await page.emulateMedia({reducedMotion:'no-preference'});
  await layout(1440,900);
  await hero.locator('.study-scene[aria-hidden=true] .study-window').waitFor();
  await modes('live','live');
  await forecast(0,1,'clear','dawn',6);
  await forecast(2,1,'cloud');
  await modes('live','live');
  await checkCardMotion(card,'cloud');
  const lamp = () => hero.locator('.study-lamplight').evaluate(el=>getComputedStyle(el).backgroundImage);
  const daylight = await lamp();
  await shot('weather-study-cloud-desktop');
  await forecast(45,1,'fog','dusk',18);
  await forecast(61,1,'rain');
  await checkCardMotion(card,'rain');
  await modes('live','live');
  if (process.env.TIMEAGENT_WALLPAPER_PROFILE) profile.rain=await sampleWallpaper(page);
  await phaseToggle(toggle);
  await modes('static','static');
  const held = await lead.evaluate(async node => {
    const animations = ['.study-scene','.wx-scene'].flatMap(s=>node.querySelector(s).getAnimations({subtree:true}));
    await Promise.all(animations.map(a=>a.ready));
    return animations.map(a=>a.effect.getComputedTiming().progress);
  });
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.deepEqual(await phaseToggle(toggle),held);
  await modes('live','live');
  await forecast(95,0,'storm','night');
  assert.notEqual(await lamp(),daylight,'夜间的灯光应区别于白天的窗景');
  await shot('weather-study-night-desktop');
  await forecast(73,1,'snow');
  if (process.env.TIMEAGENT_WALLPAPER_PROFILE) {
    profile.snow=await sampleWallpaper(page);
    await writeFile(process.env.TIMEAGENT_WALLPAPER_PROFILE,JSON.stringify(profile,null,2));
  }

  await forecast(61,1,'rain');
  await layout(844,390);
  await checkCardMotion(card,'rain');
  await layout(390,844);
  await shot('weather-study-rain-mobile');
  await layout(320,640);
  await forecast(2,1,'cloud');
  await checkCardMotion(card,'cloud');
  await forecast(61,1,'rain');
  await checkCardMotion(card,'rain');
  await card.evaluate(el=>el.scrollIntoView({block:'start'}));
  await modes('static','live');
  await checkCardMotion(card,'rain');
  await page.locator('.ta-dashboard > :last-child').scrollIntoViewIfNeeded();
  await modes('static','static');

  // A short landscape viewport exposes the top card on its own.
  await layout(568,180);
  await hero.evaluate(el=>el.scrollIntoView({block:'start'}));
  await modes('live','static');
  await layout(1440,900);
  await modes('live','live');
  await toggle.click();
  await page.reload();
  await modes('static','static');
  await toggle.click();
  await modes('live','live');
  await page.emulateMedia({reducedMotion:'reduce'});
  await modes('static','static');
  await toggle.waitFor({state:'hidden'});
  await hero.locator('.study-scene[aria-hidden=true] .study-window').waitFor();
  await checkWeatherArtBounds(card);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await modes('live','live');

  const address = page.url();
  await page.evaluate(() => document.addEventListener('visibilitychange',() => {
    if (document.hidden) {
      const lead = document.querySelector('.daybook-lead');
      const running = ['.study-scene','.wx-scene'].some(s=>lead.querySelector(s).getAnimations({subtree:true}).some(a=>a.playState==='running'));
      sessionStorage.setItem('verify.wallpaper.hidden',JSON.stringify([lead.dataset.wallpaper,lead.dataset.cardMotion,running]));
    }
  }));
  await page.goto('about:blank');
  await page.goto(address);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('verify.wallpaper.hidden'))),['static','static',false]);
  await modes('live','live');
  await page.evaluate(() => {
    Object.defineProperty(navigator.connection,'saveData',{configurable:true,value:true});
    navigator.connection.dispatchEvent(new Event('change'));
  });
  await modes('static','static');
  await toggle.waitFor({state:'hidden'});
  await page.evaluate(() => {
    delete navigator.connection.saveData;
    navigator.connection.dispatchEvent(new Event('change'));
  });
  await modes('live','live');
}
