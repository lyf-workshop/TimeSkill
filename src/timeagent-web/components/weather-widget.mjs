import {esc, ico} from './ui.mjs';
import {freshMs, localCityMatches, maxCacheAge, weatherClient} from './weather-data.mjs';

const scopes = new Map();
const mounted = new WeakSet();
const retryDelay = 15 * 60_000;
let active;
let picker;
let timer;
let watching = false;

function weatherType(code) {
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloud';
  if (code === 45 || code === 48) return 'fog';
  if ([71,73,75,77,85,86].includes(code)) return 'snow';
  if (code >= 95) return 'storm';
  if (code >= 51 && code <= 82) return 'rain';
  return 'cloud';
}

function symbol(type, isDay, size = 21) {
  if (type === 'clear') return ico(isDay === false ? 'moon' : 'sun', size);
  const cloud = '<path d="M6.5 16.4a4.2 4.2 0 0 1-.1-8.4 5.4 5.4 0 0 1 10.3-1 4.8 4.8 0 1 1 1.1 9.4z"/>';
  const detail = {
    partly:'<path d="M18.1 3.1V2m3.4 2.6.8-.8m-.1 5.1h1"/>',
    rain:'<path d="m8.4 19-1 2m5.5-2-1 2m5.5-2-1 2"/>',
    snow:'<path d="M7 20h.1m5.4 1.2h.1M18 20h.1" stroke-width="2.5"/>',
    storm:'<path d="m12.8 15-2.7 4h3.2l-1.6 3.4"/>',
    fog:'<path d="M4.5 19.2h15M7.5 22h9"/>',
  }[type] || '';
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${cloud}${detail}</svg>`;
}

function scene() {
  const cloud = `<path class="wx-cloud-shade" d="M2 28c5-3 11-5 17-7 3-7 11-10 16-9 6-8 16-10 24-7 7 2 10 8 13 10 9-2 16 1 19 6 3 0 5 1 8 3-10 4-18 5-28 5-10 4-23 4-34 3-13 0-23 1-35-4Z"/>
    <path class="wx-cloud-body" d="M2 26c5-3 11-4 16-5 3-7 10-10 17-9 3-6 9-10 15-10 10-1 16 5 20 12 9-2 16 2 20 7 4 1 6 1 9 3-9 3-15 3-23 3-10 3-20 3-26 2-15 3-33 2-48-3Z"/>
    <path class="wx-cloud-stroke" d="M8 30c6 1 11 2 16 1m31 1 9-1 6-2"/>`;
  return `<div class="wx-scene" aria-hidden="true"><div class="wx-stamp-picture">
    <i class="wx-stars"></i><i class="wx-orb"></i>
    <svg class="wx-cloud wx-cloud-far" viewBox="0 0 102 36" focusable="false">${cloud}</svg>
    <i class="wx-ridge-back"></i><i class="wx-ridge-front"></i><i class="wx-pasture"></i><i class="wx-lane"></i>
    <i class="wx-tree wx-tree-far"></i><i class="wx-tree wx-tree-near"></i><i class="wx-cottage"></i>
    <div class="wx-precip"><i class="wx-drops"></i></div><i class="wx-lightning"></i>
    <svg class="wx-cloud wx-cloud-near" viewBox="0 0 102 36" focusable="false">${cloud}</svg>
  </div></div>`;
}

function cityName(city) {
  return String(city?.name || '');
}

function emptyActions(state) {
  const pending = !!state?.locationRequest;
  return `<div class="wx-location-actions"><button type="button" class="wx-choose" data-weather-action="locate" aria-busy="${pending}" aria-disabled="${pending}">${ico('pin',15)}${pending ? '正在定位…' : '使用当前位置'}</button>
    <button type="button" class="wx-manual" data-weather-action="choose" aria-haspopup="dialog">选择城市</button></div>
    ${state?.locationMessage ? `<p class="wx-geo-note" role="status">${esc(state.locationMessage)}</p>` : ''}`;
}

const emptyIntro = '<div class="wx-intro"><h2>当地天气</h2><p>选择城市，查看接下来几小时的天气。</p></div>';

export function weatherCard() {
  return `<section class="weather-card" data-home-weather data-weather-state="empty" data-weather-sky="day" aria-label="天气预报">
    <div class="wx-head-area"></div><div class="wx-visual-row"><div class="wx-main-copy" aria-live="polite" aria-atomic="true">${emptyIntro}</div>${scene()}</div>
    <div class="wx-tail">${emptyActions()}</div></section>`;
}

function savedCity(raw) {
  try {
    const city = JSON.parse(raw);
    if (city?.name && Number.isFinite(city.latitude) && Number.isFinite(city.longitude)) return city;
  } catch {}
  return null;
}

function scopeState(scope) {
  if (scopes.has(scope)) return scopes.get(scope);
  let city;
  const key = 'timeagent.weather.city.' + scope;
  try {
    city = savedCity(localStorage.getItem(key));
  } catch { /* The picker still works in memory when storage is unavailable. */ }
  const state = {city, key, data:null, selectedHour:null, request:null, retryAt:0, error:'', locationRequest:null, locationMessage:'', nextLocationCheck:0};
  scopes.set(scope, state);
  return state;
}

function degrees(value) {
  return Number.isFinite(value) ? Math.round(value) + '°' : '—';
}

function localHour(time, currentTime) {
  const datePrefix = time.slice(0,10) === currentTime.slice(0,10) ? '' : time.slice(5,10) + ' ';
  return datePrefix + time.slice(11,16);
}

function precipitation(hour) {
  return Number.isFinite(hour.precipitationProbability) ? '降水概率 ' + hour.precipitationProbability + '%' : '';
}

function readingMarkup(data, hour) {
  const reading = hour || data.current;
  const label = localHour(reading.time,data.current.time) + (hour ? ' 预报' : ' 实况');
  const {high,low} = data.today || {};
  const detail = hour ? precipitation(hour) : [
    Number.isFinite(high) ? '最高 ' + degrees(high) : '',
    Number.isFinite(low) ? '最低 ' + degrees(low) : '',
  ].filter(Boolean).join('  /  ');
  return `<p class="wx-reading-time"><time datetime="${esc(reading.time)}">${esc(label)}</time></p>
    <div class="wx-current"><strong class="wx-temperature" aria-label="${Math.round(reading.temperature)} 摄氏度">${degrees(reading.temperature)}</strong>
    <div class="wx-conditions"><b>${esc(reading.weatherText)}</b>${detail ? `<small>${esc(detail)}</small>` : ''}</div></div>`;
}

function hourForecast(hours, currentTime, selected) {
  if (!hours.length) return '';
  const buttons = hours.map(hour => {
    const summary = [localHour(hour.time,currentTime),hour.weatherText,precipitation(hour)].filter(Boolean).join(' · ');
    return `<li><button type="button" class="wx-hour" data-wx-hour="${esc(hour.time)}" aria-pressed="${hour === selected}"
      aria-label="${esc(summary + '，' + Math.round(hour.temperature) + ' 摄氏度')}">
      <time datetime="${esc(hour.time)}">${esc(hour.time.slice(11,16))}</time>${symbol(weatherType(hour.weatherCode),hour.isDay,19)}
      <b>${degrees(hour.temperature)}</b></button></li>`;
  }).join('');
  return `<div class="wx-hour-heading"><h3>逐小时预报</h3><button type="button" class="wx-live-return" data-weather-action="live" ${selected ? '' : 'hidden'}>${ico('left',12)}返回实况</button></div>
    <ol class="wx-hours" aria-label="逐小时天气预报">${buttons}</ol>`;
}

function selectHour(card, state, time) {
  if (!state.data || state.selectedHour === time) return;
  const hour = time ? state.data.hourly?.find(item => item.time === time) : null;
  if (time && !hour) return;
  const returnButton = card.querySelector('.wx-live-return');
  if (!hour && document.activeElement === returnButton) {
    card.querySelector('.wx-hour[aria-pressed=true]')?.focus({preventScroll:true});
  }
  state.selectedHour = time;
  for (const option of card.querySelectorAll('[data-wx-hour]')) option.setAttribute('aria-pressed',String(option.dataset.wxHour === time));
  returnButton.hidden = !hour;
  card.querySelector('.wx-main-copy').innerHTML = readingMarkup(state.data,hour);
  setCardSky(card,hour || state.data.current);
}

function sky(reading, type) {
  if (!reading) return 'day';
  if (reading.isDay === false) return 'night';
  if (type === 'rain' || type === 'storm') return 'rain';
  if (type === 'snow') return 'snow';
  if (type === 'cloud' || type === 'fog') return 'overcast';
  return type === 'clear' ? 'clear' : 'day';
}

function setCardSky(card, reading) {
  const type = reading ? weatherType(reading.weatherCode) : '';
  card.dataset.weatherType = type;
  card.dataset.weatherSky = sky(reading,type);
}

function updateCardMarkup(card, header, main, tail) {
  const focused = document.activeElement;
  const action = card.contains(focused) && focused.dataset.weatherAction;
  const hour = card.contains(focused) && focused.dataset.wxHour;
  const sourceFocused = focused?.matches('.wx-source a') && card.contains(focused);
  card.querySelector('.wx-head-area').innerHTML = header;
  card.querySelector('.wx-main-copy').innerHTML = main;
  card.querySelector('.wx-tail').innerHTML = tail;
  if (action) (card.querySelector(`[data-weather-action="${action}"]:not([hidden])`) || card.querySelector('.wx-hour') || card.querySelector('[data-weather-action="choose"]'))?.focus({preventScroll:true});
  else if (hour) (card.querySelector(`[data-wx-hour="${CSS.escape(hour)}"]`) || card.querySelector('.wx-hour[aria-pressed=true]') || card.querySelector('[data-weather-action="choose"]'))?.focus({preventScroll:true});
  else if (sourceFocused) card.querySelector('.wx-source a')?.focus({preventScroll:true});
}

function paint(state) {
  const card = active?.card;
  if (active?.state !== state || !card?.isConnected) return;
  const {city, data, request, error} = state;
  const current = data?.current;
  const hours = data?.hourly?.slice(0,5) || [];
  const selected = hours.find(hour => hour.time === state.selectedHour);
  if (!selected) state.selectedHour = null;
  const phase = !city ? 'empty' : request ? data ? 'refreshing' : 'loading' : error || data?.stale ? data ? 'stale' : 'error' : data ? 'ready' : 'loading';
  card.dataset.weatherState = phase;
  setCardSky(card,selected || current);
  active.onWeather?.(current ? weatherType(current.weatherCode) : '',current);
  card.setAttribute('aria-busy',String(Boolean(request || state.locationRequest)));
  if (picker?.open) {
    const button = picker.querySelector('[data-wx-locate]');
    button.setAttribute('aria-disabled',String(Boolean(state.locationRequest)));
    button.setAttribute('aria-busy',String(Boolean(state.locationRequest)));
    picker.querySelector('[data-wx-locate-label]').textContent = state.locationRequest ? '正在定位…' : '使用当前位置';
    const note = picker.querySelector('.wx-geo-note');
    note.textContent = state.locationMessage || (city?.followLocation ? '天气会随当前位置更新。' : '');
    note.hidden = !note.textContent;
  }
  if (!city) {
    updateCardMarkup(card,'',emptyIntro,emptyActions(state));
    return;
  }
  const retry = phase === 'stale' || phase === 'error';
  const refreshLabel = request ? '正在刷新天气' : retry ? '重试天气' : '刷新天气';
  const header = `<header class="wx-top"><button type="button" class="wx-location" data-weather-action="choose" aria-label="切换城市" aria-describedby="wx-active-city" aria-haspopup="dialog" title="${city.followLocation ? '跟随当前位置 · 切换城市' : '切换城市'}">
      ${ico('pin',15)}<span id="wx-active-city">${esc(cityName(city))}</span>${ico('right',12)}</button>
      ${phase === 'error' ? '' : `<button type="button" class="wx-icon" data-weather-action="refresh" aria-label="${refreshLabel}" title="${refreshLabel}" ${request ? 'aria-disabled="true" aria-busy="true"' : ''}>${ico('reset',16)}</button>`}</header>`;
  const locationNote = state.locationMessage ? `<p class="wx-geo-note" role="status">${esc(state.locationMessage)}</p>` : '';
  if (!data) {
    updateCardMarkup(card,header + locationNote,`<div class="wx-feedback" role="status"><h2>${error ? '天气暂不可用' : state.locationRequest ? '正在定位…' : '正在获取天气…'}</h2></div>`,
      error ? `<div class="wx-feedback"><p>${esc(error)}</p><button type="button" class="wx-choose" data-weather-action="refresh" aria-label="重试天气">${ico('reset',14)}重试</button></div>` : '');
    return;
  }
  const stamp = String(current.time || '').replace('T',' ').slice(5,16);
  updateCardMarkup(card,header + locationNote,readingMarkup(data,selected),
    `${hourForecast(hours,current.time,selected)}
    <footer class="wx-source"><span role="status" title="${esc(data.warning || '')}">${retry ? '更新失败 · ' : ''}${esc(stamp)} 更新</span><a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" aria-label="天气数据来源 Open-Meteo">Open-Meteo ${ico('arrowUp',10)}</a></footer>`);
}

async function refresh(state, force = false) {
  if (!state.city || state.request || document.hidden || active?.state !== state || !active.card.isConnected) return;
  const controller = new AbortController();
  state.request = controller;
  state.retryAt = 0;
  state.error = '';
  paint(state);
  try {
    const data = await weatherClient.getWeather(state.city,{force,signal:controller.signal});
    if (state.request === controller) {
      state.data = data;
      if (data.stale) state.retryAt = Date.now() + retryDelay;
    }
  } catch (error) {
    if (state.request === controller && !controller.signal.aborted) {
      state.data = null;
      state.error = error.message || '请稍后重试。';
      state.retryAt = Date.now() + retryDelay;
    }
  } finally {
    if (state.request === controller) {
      state.request = null;
      paint(state);
      if (active?.state === state) updateVisibleForecast();
    }
  }
}

function updateVisibleForecast() {
  clearTimeout(timer);
  const state = active?.state;
  if (!state) return;
  if (!active.card.isConnected) {
    state.request?.abort();
    cancelLocation(state);
    return;
  }
  if (document.hidden || !state.city) return;
  const now = Date.now();
  if (state.city.followLocation && !picker?.open && !state.locationRequest && now >= state.nextLocationCheck) {
    void locateCity(state,true);
    return;
  }
  if (state.locationRequest && !state.data) return;
  const fetched = Date.parse(state.data?.fetchedAt);
  if (state.data && now >= fetched + maxCacheAge) {
    state.error = state.data.warning || '上次预报已过期，请刷新天气。';
    state.data = null;
    paint(state);
  }
  if (state.request) return;
  const nextFetch = state.retryAt || (state.data ? fetched + freshMs : 0);
  if (now >= nextFetch) {
    void refresh(state);
    return;
  }
  const next = state.data ? Math.min(nextFetch,fetched + maxCacheAge) : nextFetch;
  timer = setTimeout(updateVisibleForecast,next - now);
}

function cancelLocation(state) {
  state.locationRequest?.abort();
  state.locationRequest = null;
}

function locationFailure(error) {
  if (error?.code === 1) return '未获得定位权限，可手动选择城市。';
  if (error?.code === 3) return '定位超时，请重试或手动选择城市。';
  return '暂时无法定位，请重试或手动选择城市。';
}

async function locateCity(state, automatic = false) {
  if (state.locationRequest) return;
  const request = new AbortController();
  state.locationRequest = request;
  state.locationMessage = '';
  state.nextLocationCheck = Date.now() + freshMs;
  const originDialog = picker?.open ? picker : null;
  const current = () => !request.signal.aborted && active?.state === state && active.card.isConnected && (!originDialog || originDialog.open);
  try {
    if (!window.isSecureContext || !navigator.geolocation) {
      state.locationMessage = window.isSecureContext ? '浏览器未提供定位，可手动选择城市。' : '定位需要 HTTPS 或本机地址，也可手动选择城市。';
      return;
    }
    // A saved city is still usable when the browser requires a new permission prompt.
    if (automatic) {
      let permission;
      try { permission = await navigator.permissions?.query({name:'geolocation'}); } catch {}
      if (!current()) return;
      if (permission?.state !== 'granted') {
        state.locationMessage = '显示上次位置的天气，点击城市可重新定位。';
        return;
      }
    }
    paint(state);
    const position = await new Promise((resolve,reject) => navigator.geolocation.getCurrentPosition(resolve,reject,{
      enableHighAccuracy:false, maximumAge:5 * 60_000, timeout:10_000,
    }));
    if (!current()) return;
    const city = await weatherClient.cityAtPosition(position.coords,{signal:request.signal});
    if (!current()) return;
    selectCity(state,{...city,followLocation:true});
    originDialog?.close();
  } catch (error) {
    if (current()) state.locationMessage = locationFailure(error);
  } finally {
    if (state.locationRequest === request) {
      state.locationRequest = null;
      paint(state);
      updateVisibleForecast();
    }
  }
}

function selectCity(state, city, persist = true) {
  cancelLocation(state);
  state.locationMessage = '';
  if (!city || city.latitude !== state.city?.latitude || city.longitude !== state.city?.longitude) {
    state.request?.abort();
    state.request = null;
    state.data = null;
    state.selectedHour = null;
    state.error = '';
    state.retryAt = 0;
  }
  state.city = city;
  if (persist) {
    try {
      if (city) localStorage.setItem(state.key,JSON.stringify(city));
      else localStorage.removeItem(state.key);
    } catch { /* Retain the selection for this tab. */ }
  }
  paint(state);
  updateVisibleForecast();
}

function sameCity(a,b) {
  return !!a && !!b && ((a.id && a.id === b.id) || (a.latitude === b.latitude && a.longitude === b.longitude));
}

function cityPicker(state) {
  if (picker?.open) return;
  cancelLocation(state);
  const dialog = document.createElement('dialog');
  picker = dialog;
  dialog.className = 'wx-picker';
  dialog.setAttribute('aria-label','选择天气城市');
  dialog.innerHTML = `<header><h2>选择天气城市</h2><button type="button" class="wx-close" aria-label="关闭" data-wx-close>${ico('close',19)}</button></header>
    <button type="button" class="wx-use-location" data-wx-locate>${ico('pin',17)}<span data-wx-locate-label>使用当前位置</span>${ico('right',14)}</button>
    <p class="wx-geo-note" role="status" hidden></p>
    <form class="wx-find"><label>${ico('search',18)}<input autofocus type="search" placeholder="城市名称或拼音" aria-label="搜索城市" maxlength="80" autocomplete="off"></label>
      <button type="submit" disabled>全球搜索</button></form>
    <div class="wx-results" aria-live="polite"></div>
    ${state.city ? `<footer><span class="wx-city-status">${ico(state.city.followLocation ? 'pin' : 'check',14)}<span>${state.city.followLocation ? '跟随定位' : '手选城市'} · ${esc(cityName(state.city))}</span></span><button type="button" data-wx-clear>移除已选城市</button></footer>` : ''}`;
  document.body.append(dialog);
  const input = dialog.querySelector('input');
  const submit = dialog.querySelector('[type=submit]');
  const results = dialog.querySelector('.wx-results');
  let options = [];
  let search;
  function show(list, heading, message) {
    options = list;
    const source = heading === '全球城市' ? '<a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer" aria-label="城市数据来源 GeoNames">GeoNames</a>' : '';
    results.innerHTML = `<h3>${esc(heading)}${source}</h3>${list.length ? `<div class="wx-cities">${list.map((city,i) => {
      const name = cityName(city);
      const region = [...new Set([city.region,city.country].filter(value => value && value !== name))].join(' · ');
      const selected = sameCity(city,state.city);
      return `<button type="button" data-wx-city="${i}" aria-label="${esc(name)}" ${region ? `aria-describedby="wx-region-${i}"` : ''} ${selected ? 'aria-current="true"' : ''}>
        <span>${esc(name)}</span>${selected ? ico('check',15) : ''}<small id="wx-region-${i}">${esc(region)}</small></button>`;
    }).join('')}</div>` : `<p>${esc(message)}</p>`}`;
  }
  function suggestions() {
    search?.abort();
    search = null;
    const query = input.value.trim();
    submit.removeAttribute('aria-busy');
    submit.textContent = '全球搜索';
    submit.disabled = query.length < 2;
    const matches = localCityMatches(query);
    const list = !query && state.city && !state.city.followLocation ? [state.city,...matches.filter(city => !sameCity(city,state.city))] : matches;
    show(list.slice(0,8),query ? '匹配城市' : '常用城市',query.length < 2 ? '继续输入城市名称。' : '没有本地匹配，可搜索全球城市。');
  }
  input.addEventListener('input',suggestions);
  dialog.querySelector('form').addEventListener('submit',async event => {
    event.preventDefault();
    if (submit.disabled || search) return;
    const request = new AbortController();
    search = request;
    submit.setAttribute('aria-busy','true');
    submit.textContent = '搜索中…';
    show([], '全球城市', '正在搜索…');
    try {
      const list = await weatherClient.searchCities(input.value.trim(),{signal:request.signal});
      if (search === request) show(list.slice(0,12),'全球城市','没有找到城市，可更换名称或拼音。');
    } catch (error) {
      if (search === request && !request.signal.aborted) show([],'全球城市',error.message || '未能完成搜索，请重试。');
    } finally {
      if (search === request && !request.signal.aborted) {
        search = null;
        submit.removeAttribute('aria-busy');
        submit.textContent = '全球搜索';
      }
    }
  });
  dialog.addEventListener('click',event => {
    const option = event.target.closest('[data-wx-city]');
    if (option) {
      const choice = options[Number(option.dataset.wxCity)];
      if (choice) selectCity(state,choice);
      dialog.close();
    } else if (event.target.closest('[data-wx-locate]')) {
      void locateCity(state);
    } else if (event.target.closest('[data-wx-clear]')) {
      selectCity(state,null);
      dialog.close();
    } else if (event.target.closest('[data-wx-close]')) dialog.close();
    else if (event.target === dialog) {
      const {left,right,top,bottom} = dialog.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
    }
  });
  const closeOnNavigate = () => dialog.close();
  window.addEventListener('hashchange',closeOnNavigate,{once:true});
  dialog.addEventListener('close',() => {
    search?.abort();
    window.removeEventListener('hashchange',closeOnNavigate);
    dialog.remove();
    if (picker === dialog) {
      picker = null;
      cancelLocation(state);
      paint(state);
      updateVisibleForecast();
    }
    if (active?.state === state) active.card.querySelector('[data-weather-action="choose"]')?.focus({preventScroll:true});
  },{once:true});
  suggestions();
  dialog.showModal();
  paint(state);
}

export function mountWeather(root, {scope = 'demo', onWeather} = {}) {
  const card = root?.matches?.('[data-home-weather]') ? root : root?.querySelector('[data-home-weather]');
  if (!card) return;
  const state = scopeState(scope);
  if (active?.state !== state && picker?.open) picker.close();
  if (active && active.state !== state) {
    active.state.request?.abort();
    cancelLocation(active.state);
  }
  active = {card,state,onWeather};
  if (!mounted.has(card)) {
    mounted.add(card);
    card.addEventListener('click',event => {
      if (active?.card !== card) return;
      const hour = event.target.closest('[data-wx-hour]');
      if (hour) return selectHour(card,active.state,hour.dataset.wxHour);
      const action = event.target.closest('[data-weather-action]')?.dataset.weatherAction;
      if (action === 'live') return selectHour(card,active.state,null);
      if (action === 'locate') void locateCity(active.state);
      if (action === 'choose') cityPicker(active.state);
      if (action === 'refresh') void refresh(active.state,true);
    });
    card.addEventListener('keydown',event => {
      const button = event.target.closest('[data-wx-hour]');
      if (!button || active?.card !== card || event.altKey || event.ctrlKey || event.metaKey) return;
      const options = Array.from(card.querySelectorAll('[data-wx-hour]'));
      const index = options.indexOf(button);
      const positions = {ArrowLeft:Math.max(0,index-1), ArrowRight:Math.min(options.length-1,index+1), Home:0, End:options.length-1};
      if (!Object.hasOwn(positions,event.key)) return;
      event.preventDefault();
      const next = options[positions[event.key]];
      next.focus({preventScroll:true});
      selectHour(card,active.state,next.dataset.wxHour);
    });
  }
  if (!watching) {
    watching = true;
    window.addEventListener('storage',event => {
      if (event.storageArea !== localStorage) return;
      for (const state of scopes.values()) {
        if (event.key !== null && event.key !== state.key) continue;
        const city = savedCity(event.newValue);
        if (city?.followLocation) state.nextLocationCheck = Date.now() + freshMs;
        selectCity(state,city,false);
      }
    });
    document.addEventListener('visibilitychange',updateVisibleForecast);
    for (const event of ['focus','pageshow','hashchange']) window.addEventListener(event,updateVisibleForecast);
  }
  paint(state);
  updateVisibleForecast();
}
