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
  return '<div class="wx-scene" aria-hidden="true"><i class="wx-orb"></i><i class="wx-cloud wx-cloud-far"></i><i class="wx-cloud wx-cloud-near"></i><i class="wx-drops"></i></div>';
}

function cityName(city) {
  return String(city?.name || '');
}

function emptyCard() {
  return `${scene()}<div class="wx-intro"><h2>当地天气</h2><p>查看气温与逐小时预报</p>
    <button type="button" class="wx-choose" data-weather-action="choose" aria-haspopup="dialog">${ico('pin',15)}选择城市${ico('right',13)}</button></div>`;
}

export function weatherCard() {
  return `<section class="weather-card" data-home-weather data-weather-state="empty" data-weather-sky="day" aria-label="天气预报">${emptyCard()}</section>`;
}

function scopeState(scope) {
  if (scopes.has(scope)) return scopes.get(scope);
  let city;
  const key = 'timeagent.weather.city.' + scope;
  try {
    const candidate = JSON.parse(localStorage.getItem(key));
    if (candidate?.name && Number.isFinite(candidate.latitude) && Number.isFinite(candidate.longitude)) city = candidate;
  } catch { /* The picker still works in memory when storage is unavailable. */ }
  const state = {city, key, data:null, request:null, retryAt:0, error:''};
  scopes.set(scope, state);
  return state;
}

function degrees(value) {
  return Number.isFinite(value) ? Math.round(value) + '°' : '—';
}

function hourForecast(hours) {
  if (!hours?.length) return '';
  return `<ol class="wx-hours" aria-label="逐小时天气预报">${hours.slice(0,5).map(hour => {
    const label = String(hour.time || '').slice(11,16);
    const rain = Number.isFinite(hour.precipitationProbability) ? '，降水概率 ' + hour.precipitationProbability + '%' : '';
    return `<li title="${esc(label + ' ' + hour.weatherText + rain)}"><time datetime="${esc(hour.time)}">${esc(label)}</time>
      ${symbol(weatherType(hour.weatherCode),hour.isDay,17)}<span class="wx-sr">${esc(hour.weatherText)}</span><b>${degrees(hour.temperature)}</b></li>`;
  }).join('')}</ol>`;
}

function sky(data) {
  if (!data) return 'day';
  const current = data.current;
  if (current.isDay === false) return 'night';
  const type = weatherType(current.weatherCode);
  if (type === 'rain' || type === 'storm') return 'rain';
  if (type === 'snow') return 'snow';
  if (type === 'cloud' || type === 'fog') return 'overcast';
  return type === 'clear' ? 'clear' : 'day';
}

function updateCardMarkup(card, markup) {
  const focused = document.activeElement;
  const action = card.contains(focused) && focused.dataset.weatherAction;
  const sourceFocused = focused?.matches('.wx-source a') && card.contains(focused);
  card.innerHTML = markup;
  if (action === 'choose' || action === 'refresh') card.querySelector(`[data-weather-action="${action}"]`)?.focus({preventScroll:true});
  else if (sourceFocused) card.querySelector('.wx-source a')?.focus({preventScroll:true});
}

function paint(state) {
  const card = active?.card;
  if (active?.state !== state || !card?.isConnected) return;
  const {city, data, request, error} = state;
  const phase = !city ? 'empty' : request ? data ? 'refreshing' : 'loading' : error || data?.stale ? data ? 'stale' : 'error' : data ? 'ready' : 'loading';
  card.dataset.weatherState = phase;
  card.dataset.weatherSky = sky(data);
  card.dataset.weatherType = data ? weatherType(data.current.weatherCode) : '';
  card.setAttribute('aria-busy',String(Boolean(request)));
  if (!city) {
    updateCardMarkup(card,emptyCard());
    return;
  }
  const current = data?.current;
  const today = data?.today;
  const retry = phase === 'stale' || phase === 'error';
  const refreshLabel = request ? '正在刷新天气' : retry ? '重试天气' : '刷新天气';
  const header = `<header class="wx-top"><button type="button" class="wx-location" data-weather-action="choose" aria-label="切换城市" aria-haspopup="dialog" title="切换城市">
      ${ico('pin',15)}<span>${esc(cityName(city))}</span>${ico('right',12)}</button>
      ${phase === 'error' ? '' : `<button type="button" class="wx-icon" data-weather-action="refresh" aria-label="${refreshLabel}" title="${refreshLabel}" ${request ? 'aria-disabled="true" aria-busy="true"' : ''}>${ico('reset',16)}</button>`}</header>`;
  if (!data) {
    updateCardMarkup(card,`${scene()}${header}<div class="wx-feedback" role="status"><h2>${error ? '天气暂不可用' : '正在获取天气…'}</h2>
      ${error ? `<p>${esc(error)}</p><button type="button" class="wx-choose" data-weather-action="refresh" aria-label="重试天气">${ico('reset',14)}重试</button>` : ''}</div>`);
    return;
  }
  const range = [Number.isFinite(today?.high) ? '最高 ' + degrees(today.high) : '',Number.isFinite(today?.low) ? '最低 ' + degrees(today.low) : ''].filter(Boolean).join('  /  ');
  const stamp = String(current.time || '').replace('T',' ').slice(5,16);
  updateCardMarkup(card,`${scene()}${header}<div class="wx-current">
    <strong class="wx-temperature" aria-label="${esc(degrees(current.temperature))} 摄氏度">${degrees(current.temperature)}</strong>
    <div class="wx-conditions"><b>${esc(current.weatherText)}</b>${range ? `<small>${esc(range)}</small>` : ''}</div></div>
    ${hourForecast(data.hourly)}
    <footer class="wx-source"><span role="status" title="${esc(data.warning || '')}">${retry ? '更新失败 · ' : ''}${esc(stamp)} 预报</span><a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" aria-label="天气数据来源 Open-Meteo">Open-Meteo ${ico('arrowUp',10)}</a></footer>`);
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
  if (!state?.city) return;
  if (!active.card.isConnected) {
    state.request?.abort();
    return;
  }
  if (document.hidden) return;
  const now = Date.now();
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

function selectCity(state, city) {
  state.request?.abort();
  state.request = null;
  state.city = city;
  state.data = null;
  state.error = '';
  state.retryAt = 0;
  try {
    if (city) localStorage.setItem(state.key,JSON.stringify(city));
    else localStorage.removeItem(state.key);
  } catch { /* Retain the selection for this tab. */ }
  paint(state);
  updateVisibleForecast();
}

function sameCity(a,b) {
  return !!a && !!b && ((a.id && a.id === b.id) || (a.latitude === b.latitude && a.longitude === b.longitude));
}

function cityPicker(state) {
  if (picker?.open) return;
  const dialog = document.createElement('dialog');
  picker = dialog;
  dialog.className = 'wx-picker';
  dialog.setAttribute('aria-label','选择天气城市');
  dialog.innerHTML = `<header><h2>选择天气城市</h2><button type="button" class="wx-close" aria-label="关闭" data-wx-close>${ico('close',19)}</button></header>
    <form class="wx-find"><label>${ico('search',18)}<input autofocus type="search" placeholder="城市名称或拼音" aria-label="搜索城市" maxlength="80" autocomplete="off"></label>
      <button type="submit" disabled>全球搜索</button></form>
    <div class="wx-results" aria-live="polite"></div>
    ${state.city ? '<footer><button type="button" data-wx-clear>移除已选城市</button></footer>' : ''}`;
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
    const list = !query && state.city ? [state.city,...matches.filter(city => !sameCity(city,state.city))] : matches;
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
      if (choice && !sameCity(choice,state.city)) selectCity(state,choice);
      dialog.close();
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
    if (picker === dialog) picker = null;
    if (active?.state === state) active.card.querySelector('[data-weather-action="choose"]')?.focus({preventScroll:true});
  },{once:true});
  suggestions();
  dialog.showModal();
}

export function mountWeather(root, {scope = 'demo'} = {}) {
  const card = root?.matches?.('[data-home-weather]') ? root : root?.querySelector('[data-home-weather]');
  if (!card) return;
  const state = scopeState(scope);
  if (active?.state !== state && picker?.open) picker.close();
  if (active?.state !== state) active?.state.request?.abort();
  active = {card,state};
  if (!mounted.has(card)) {
    mounted.add(card);
    card.addEventListener('click',event => {
      const action = event.target.closest('[data-weather-action]')?.dataset.weatherAction;
      if (active?.card !== card) return;
      if (action === 'choose') cityPicker(active.state);
      if (action === 'refresh') void refresh(active.state,true);
    });
  }
  if (!watching) {
    watching = true;
    document.addEventListener('visibilitychange',updateVisibleForecast);
    for (const event of ['focus','pageshow','hashchange']) window.addEventListener(event,updateVisibleForecast);
  }
  paint(state);
  updateVisibleForecast();
}
