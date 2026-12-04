import assert from 'node:assert/strict';
import {checkWeatherArtBounds,checkWeatherWallpaper} from './weather-wallpaper.mjs';

// Call native Edge geolocation with Playwright coordinates for the successful path.
// Delay a callback or return a timeout only where the test needs that specific outcome.
function observeGeolocation() {
  const geo = navigator.geolocation;
  const original = geo.getCurrentPosition.bind(geo);
  const probe = window.weatherLocationProbe = {calls:0, behavior:'native'};
  geo.getCurrentPosition = (success, failure, options) => {
    probe.calls++;
    if (probe.behavior === 'timeout') {
      queueMicrotask(() => failure({code:3, message:'fixture timeout'}));
    } else if (probe.behavior === 'delay') {
      probe.finish = () => success({timestamp:Date.now(), coords:{latitude:47.61, longitude:-122.33, accuracy:20}});
    } else if (probe.behavior === 'grant') {
      // A headless browser has no interactive permission bubble. Hold the request
      // until the test grants the origin, then use its native position provider.
      probe.finish = () => original(success,failure,options);
    } else {
      original(success, failure, options);
    }
  };
}

async function fixture(browser, address) {
  const origin = new URL(address).origin;
  const context = await browser.newContext({geolocation:{latitude:39.90432,longitude:116.39775}});
  const forecasts = [], otherOrigins = [], errors = [];
  const sample = {code:0,day:1,hour:10};
  const date = new Date().toISOString().slice(0,10);
  await context.addInitScript(observeGeolocation);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || !/^https?:$/.test(url.protocol)) return route.continue();
    if (url.origin !== 'https://api.open-meteo.com' || url.pathname !== '/v1/forecast') {
      otherOrigins.push(url.origin);
      return route.abort();
    }
    forecasts.push([Number(url.searchParams.get('latitude')), Number(url.searchParams.get('longitude'))]);
    const time = date+'T'+String(sample.hour).padStart(2,'0')+':00';
    const hours = Array.from({length:5},(_,i)=>new Date(Date.parse(time+'Z')+i*3600000).toISOString().slice(0,16));
    const hourly = hours.map(t=>Number(t.slice(11,13))%5);
    const degrees = sample.code===73 ? -2 : 21;
    return route.fulfill({json:{timezone:Number(url.searchParams.get('longitude'))<0 ? 'America/Chicago' : 'Asia/Shanghai',
      current:{time,temperature_2m:degrees,weather_code:sample.code,is_day:sample.day},
      daily:{time:[date],temperature_2m_max:[degrees+2],temperature_2m_min:[degrees-8],precipitation_probability_max:[10]},
      hourly:{time:hours,temperature_2m:hours.map((_,i)=>degrees+i),weather_code:hourly.map(i=>[2,61,3,0,95][i]),
        is_day:hours.map(()=>sample.day),precipitation_probability:hourly.map(i=>[25,72,null,0,85][i])}}});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',err => errors.push(err.message));
  const card = page.locator('[data-home-weather]');
  const empty = page.locator('[data-home-weather][data-weather-state=empty]');
  const ready = page.locator('[data-home-weather][data-weather-state=ready]');
  const locate = card.getByRole('button',{name:'使用当前位置',exact:true});
  const cities = card.getByRole('button',{name:/^(选择城市|切换城市)$/});
  const picker = page.getByRole('dialog',{name:'选择天气城市'});
  const chooseShanghai = async () => {
    await cities.click();
    await picker.getByRole('button',{name:'上海',exact:true}).click();
    await ready.getByText(/上海/).first().waitFor();
  };
  const calls = () => page.evaluate(() => window.weatherLocationProbe.calls);
  const permission = () => page.evaluate(async () => (await navigator.permissions.query({name:'geolocation'})).state);
  const initialized = async () => {
    await page.goto(address);
    await empty.waitFor();
    await locate.waitFor();
    await cities.waitFor();
    await page.waitForLoadState('networkidle');
  };
  const close = async () => {
    await context.close();
    assert.deepEqual(errors,[]);
    assert.deepEqual(otherOrigins,[],'定位和城市解析只通过已知预报接口出站');
  };
  return {origin,context,page,empty,ready,card,locate,cities,picker,chooseShanghai,calls,permission,initialized,close,forecasts,sample};
}

async function checkHourlyForecast(f) {
  const buttons = f.card.locator('.wx-hours button[data-wx-hour][aria-pressed]');
  const main = f.card.locator('.wx-main-copy');
  const back = f.card.getByRole('button',{name:'返回实况',exact:true});
  const forecastCount = f.forecasts.length;
  const checkReading = async ({index=null,time,temperature,condition,type,rain}) => {
    const isForecast = index!==null;
    const label = main.locator('.wx-reading-time');
    await label.filter({hasText:isForecast ? '预报' : '实况'}).waitFor();
    if (isForecast) assert((await label.innerText()).includes(time),'主读数应显示所选时段');
    assert.equal(await main.locator('.wx-temperature').innerText(),temperature+'°');
    assert.equal(await main.locator('.wx-conditions b').innerText(),condition);
    const text = await main.innerText();
    if (Number.isFinite(rain)) assert.match(text,new RegExp('降[水雨][^0-9%]*'+rain+'\\s*%'));
    else if (isForecast) assert.doesNotMatch(text,/降[水雨]|%/);
    const states = await buttons.evaluateAll(items=>items.map(button=>button.getAttribute('aria-pressed')));
    assert.deepEqual(states,Array.from({length:5},(_,i)=>String(i===index)));
    assert.equal(await back.isVisible(),isForecast);
    assert.equal(await f.card.getAttribute('data-weather-type'),type);
    assert.equal(await f.card.locator('.wx-drops').isVisible(),type==='rain' || type==='storm');
    assert.equal(await f.page.locator('.daybook-lead').getAttribute('data-weather'),'clear','左侧壁纸应继续反映实况');
  };
  const current = {temperature:21,condition:'晴',type:'clear'};
  const first = {index:0,time:'10:00',temperature:21,condition:'局部多云',type:'partly',rain:25};
  const clear = {index:3,time:'13:00',temperature:24,condition:'晴',type:'clear',rain:0};
  await f.page.setViewportSize({width:320,height:640});
  await checkReading(current);
  await buttons.first().click();
  await checkReading(first);
  await buttons.nth(1).click();
  await checkReading({index:1,time:'11:00',temperature:22,condition:'小雨',type:'rain',rain:72});
  await buttons.nth(2).focus();
  await f.page.keyboard.press('Enter');
  await checkReading({index:2,time:'12:00',temperature:23,condition:'阴',type:'cloud'});
  await f.page.keyboard.press('ArrowRight');
  await checkReading(clear);
  await f.page.keyboard.press('End');
  await checkReading({index:4,time:'14:00',temperature:25,condition:'雷暴',type:'storm',rain:85});
  await f.page.keyboard.press('Home');
  await checkReading(first);
  await back.click();
  await checkReading(current);
  await buttons.nth(3).focus();
  await f.page.keyboard.press('Space');
  await checkReading(clear);
  assert(await buttons.nth(3).evaluate(button=>document.activeElement===button),'键盘选择后应能继续操作逐小时按钮');
  await checkWeatherArtBounds(f.card);
  assert(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'320px 下逐小时详情不应产生横向滚动');
  assert.equal(f.forecasts.length,forecastCount,'选择时段或返回实况应直接使用已获取的天气数据');

  const refreshAt = async hour => {
    f.sample.hour = hour;
    await Promise.all([f.page.waitForResponse(r=>new URL(r.url()).host==='api.open-meteo.com'),
      f.card.getByRole('button',{name:'刷新天气',exact:true}).click()]);
    await buttons.first().filter({hasText:hour+':00'}).waitFor();
  };
  await refreshAt(11);
  await checkReading({...clear,index:2,temperature:23});
  await refreshAt(14);
  await checkReading(current);
  await buttons.first().click();
  await checkReading({index:0,time:'14:00',temperature:21,condition:'雷暴',type:'storm',rain:85});
  await f.cities.click();
  await f.picker.getByRole('button',{name:'北京',exact:true}).click();
  await f.ready.getByText('北京',{exact:true}).waitFor();
  await checkReading(current);
}

export async function checkWeatherLocation(browser, address) {
  const live = await fixture(browser,address);
  try {
    await live.initialized();
    await checkWeatherArtBounds(live.card);
    assert.equal(await live.permission(),'prompt');
    assert.equal(await live.calls(),0,'首次打开首页不应触发系统定位授权');
    assert.deepEqual(live.forecasts,[]);
    assert.equal(await live.page.locator('.daybook-lead').getAttribute('data-weather'),'neutral');
    await live.page.evaluate(() => {window.weatherLocationProbe.behavior = 'grant';});
    await live.locate.click();
    await live.page.waitForFunction(() => typeof window.weatherLocationProbe.finish === 'function');
    await live.context.grantPermissions(['geolocation'],{origin:live.origin});
    await live.page.evaluate(() => window.weatherLocationProbe.finish());
    await live.ready.getByText('北京',{exact:true}).waitFor();
    assert.equal(await live.calls(),1);
    assert.deepEqual(live.forecasts.at(-1),[39.9,116.4]);
    await live.context.setGeolocation({latitude:41.87654,longitude:-87.62345});
    // Edge may reuse a recent native position. Wait for the emulated sensor to
    // publish the move before reloading the application that follows its location.
    const sensorLongitude = await live.page.evaluate(() => new Promise((resolve,reject) => {
      Geolocation.prototype.getCurrentPosition.call(navigator.geolocation,
        result=>resolve(result.coords.longitude),reject,{maximumAge:0,timeout:10000});
    }));
    assert.equal(sensorLongitude,-87.62345);
    await live.page.reload();
    await live.ready.getByText('芝加哥',{exact:true}).waitFor({
      timeout:20000,
    });
    assert.equal(await live.calls(),1,'定位模式重开应重新取得坐标');
    assert.deepEqual(live.forecasts.at(-1),[41.9,-87.6]);
    await checkWeatherWallpaper(live.page,live.sample);
    await live.cities.click();
    await live.picker.getByRole('button',{name:/移除/}).click();
    await live.empty.waitFor();
    await live.page.locator('.daybook-lead[data-weather=neutral]').waitFor();
    const previous = live.forecasts.length;
    await live.initialized();
    assert.equal(await live.permission(),'granted');
    assert.equal(await live.calls(),0,'用户移除位置后，已有定位授权也不应自动再取坐标');
    assert.equal(live.forecasts.length,previous);
  } finally { await live.close(); }

  for (const result of ['denied','timeout','delay']) {
    const f = await fixture(browser,address);
    try {
      await f.initialized();
      if (result === 'denied') {
        await f.context.grantPermissions([],{origin:f.origin});
        assert.equal(await f.permission(),'denied');
      } else {
        await f.page.evaluate(behavior => {window.weatherLocationProbe.behavior = behavior;},result);
      }
      await f.locate.click();
      if (result === 'delay') {
        await f.page.waitForFunction(() => typeof window.weatherLocationProbe.finish === 'function');
      } else {
        await f.card.getByText(result === 'denied' ? /(?:拒绝|权限|未允许|未授权|未开启)/ : /超时/).first().waitFor();
      }
      assert.deepEqual(f.forecasts,[]);
      await f.chooseShanghai();
      if (result === 'delay') {
        await f.page.evaluate(() => window.weatherLocationProbe.finish());
        await f.page.waitForLoadState('networkidle');
        await f.ready.getByText(/上海/).first().waitFor();
        assert(f.forecasts.every(([lat,lon]) => Math.abs(lat-31.22)<0.1 && Math.abs(lon-121.46)<0.1),'迟到定位不能覆盖用户的城市选择');
      }
      // Reopening a manually selected city must remain manual even when the browser grants access.
      await f.context.grantPermissions(['geolocation'],{origin:f.origin});
      const before = f.forecasts.length;
      await f.page.reload();
      await f.ready.getByText(/上海/).first().waitFor();
      await f.page.waitForLoadState('networkidle');
      assert.equal(await f.calls(),0);
      assert.equal(f.forecasts.length,before);
      if (result==='timeout') await checkHourlyForecast(f);
    } finally { await f.close(); }
  }
}
