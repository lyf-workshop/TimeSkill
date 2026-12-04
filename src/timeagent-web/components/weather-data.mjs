const forecastUrl = 'https://api.open-meteo.com/v1/forecast';
const geocodingUrl = 'https://geocoding-api.open-meteo.com/v1/search';
const storageKey = 'timeagent.weather.forecasts.v1';
export const freshMs = 30 * 60 * 1000;
export const maxCacheAge = 24 * 60 * 60 * 1000;
const maxCachedCities = 8;
const cityRadiusKm = 15;
const radians = Math.PI / 180;
const localTimestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;

const cityEntries = [
  ['1816670', '北京', '北京市', '中国', 39.9075, 116.3972, 'Asia/Shanghai', 'beijing peking'],
  ['1796236', '上海', '上海市', '中国', 31.2222, 121.4581, 'Asia/Shanghai', 'shanghai'],
  ['1808926', '杭州', '浙江', '中国', 30.2937, 120.1614, 'Asia/Shanghai', 'hangzhou'],
  ['1809858', '广州', '广东', '中国', 23.1167, 113.2500, 'Asia/Shanghai', 'guangzhou canton'],
  ['1795565', '深圳', '广东', '中国', 22.5455, 114.0683, 'Asia/Shanghai', 'shenzhen'],
  ['1815286', '成都', '四川', '中国', 30.6667, 104.0667, 'Asia/Shanghai', 'chengdu'],
  ['1791247', '武汉', '湖北', '中国', 30.5833, 114.2667, 'Asia/Shanghai', 'wuhan'],
  ['1799962', '南京', '江苏', '中国', 32.0617, 118.7778, 'Asia/Shanghai', 'nanjing'],
  ['1814906', '重庆', '重庆市', '中国', 29.5603, 106.5577, 'Asia/Shanghai', 'chongqing'],
  ['1819729', '香港', '香港', '中国', 22.2783, 114.1747, 'Asia/Hong_Kong', 'hong kong xianggang'],
  ['1850147', '东京', '东京都', '日本', 35.6895, 139.6917, 'Asia/Tokyo', 'tokyo dongjing'],
  ['2643743', '伦敦', '英格兰', '英国', 51.5085, -0.1257, 'Europe/London', 'london lundun'],
  ['5128581', '纽约', '纽约州', '美国', 40.7143, -74.0060, 'America/New_York', 'new york niuyue'],
  ['4887398', '芝加哥', '伊利诺伊州', '美国', 41.8500, -87.6500, 'America/Chicago', 'chicago zhijiage'],
];

export const weatherCities = Object.freeze(cityEntries.map(([id, name, region, country, latitude, longitude, timezone]) =>
  Object.freeze({ id, name, region, country, latitude, longitude, timezone })));

export function localCityMatches(query = '') {
  const term = String(query).trim().toLowerCase();
  return weatherCities.filter((city, index) =>
    [city.name, city.region, city.country, cityEntries[index][7]].some(value => value.toLowerCase().includes(term)));
}

const conditions = {
  0: '晴', 1: '大部晴朗', 2: '局部多云', 3: '阴', 45: '雾', 48: '雾凇',
  51: '轻微毛毛雨', 53: '毛毛雨', 55: '较强毛毛雨', 56: '轻微冻毛毛雨', 57: '较强冻毛毛雨',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '轻微冻雨', 67: '强冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '小阵雨', 81: '阵雨', 82: '强阵雨', 85: '小阵雪', 86: '强阵雪',
  95: '雷暴', 96: '雷暴伴小冰雹', 99: '雷暴伴大冰雹',
};

function validCity(city) {
  return typeof city?.name === 'string' && city.name.trim().length > 0 &&
    Number.isFinite(city.latitude) && Math.abs(city.latitude) <= 90 &&
    Number.isFinite(city.longitude) && Math.abs(city.longitude) <= 180;
}

function readCity(row) {
  if (!validCity(row)) return null;
  return {
    id: String(row.id ?? [row.latitude, row.longitude].join(',')),
    name: row.name, region: typeof row.admin1 === 'string' ? row.admin1 : '',
    country: typeof row.country === 'string' ? row.country : '',
    latitude: row.latitude, longitude: row.longitude,
    timezone: typeof row.timezone === 'string' ? row.timezone : '',
  };
}

function numberOrNull(value) {
  return Number.isFinite(value) ? value : null;
}

function probability(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

function daylight(value) {
  return value === 1 ? true : value === 0 ? false : null;
}

function validLocalTime(value) {
  if (typeof value !== 'string' || !localTimestamp.test(value)) return false;
  const time = Date.parse(value + ':00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 16) === value;
}

function forecast(payload, city, stamp) {
  const { current, daily, hourly, timezone } = payload ?? {};
  if (!validLocalTime(current?.time) || !Number.isFinite(current.temperature_2m) ||
      !Number.isInteger(current.weather_code) || typeof timezone !== 'string' || !timezone) {
    throw new Error('天气服务返回了不完整的实况数据，请稍后重试。');
  }
  const date = current.time.slice(0, 10);
  const today = Array.isArray(daily?.time) ? daily.time.indexOf(date) : -1;
  const hours = [];
  if (Array.isArray(hourly?.time)) {
    for (const [index, time] of hourly.time.entries()) {
      if (!validLocalTime(time) || time < current.time || !Number.isFinite(hourly.temperature_2m?.[index])) continue;
      const rawCode = hourly.weather_code?.[index];
      const code = Number.isInteger(rawCode) ? rawCode : null;
      hours.push({
        time, temperature: hourly.temperature_2m[index], weatherCode: code,
        weatherText: conditions[code] ?? '天气状况未分类', isDay: daylight(hourly.is_day?.[index]),
        precipitationProbability: probability(hourly.precipitation_probability?.[index]),
      });
      if (hours.length === 6) break;
    }
  }
  return {
    city, timezone,
    current: {
      time: current.time, temperature: current.temperature_2m, weatherCode: current.weather_code,
      weatherText: conditions[current.weather_code] ?? '天气状况未分类', isDay: daylight(current.is_day),
    },
    today: {
      date, high: numberOrNull(daily?.temperature_2m_max?.[today]), low: numberOrNull(daily?.temperature_2m_min?.[today]),
      precipitationProbability: probability(daily?.precipitation_probability_max?.[today]),
    },
    hourly: hours, fetchedAt: new Date(stamp).toISOString(), stale: false, warning: '',
  };
}

function sameLocalDay(first, second, timezone) {
  try {
    const formatter = new Intl.DateTimeFormat('en', { timeZone: timezone });
    return formatter.format(first) === formatter.format(second);
  } catch { return false; }
}

function abortError() {
  return new DOMException('已取消天气请求。', 'AbortError');
}

function approximatePosition(coords) {
  const lat = coords?.latitude, lon = coords?.longitude;
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) {
    throw new Error('设备未提供有效位置，请重试或选择城市。');
  }
  const latitude = Math.round(lat * 10) / 10 || 0;
  // Longitude degrees shrink toward the poles. Widen the grid there to keep city-level precision.
  const longitudeStep = Math.max(1,Math.floor(1 / Math.cos(latitude * radians)));
  const coarse = Math.round(lon * 10 / longitudeStep) * longitudeStep / 10;
  const longitude = Math.abs(latitude) === 90 ? 0 : Math.max(-180,Math.min(180,coarse)) || 0;
  const canonicalLongitude = longitude === 180 ? -180 : longitude;
  return {id:`position:${latitude},${canonicalLongitude}`,name:'当前位置',region:'',country:'',
    latitude,longitude:canonicalLongitude,timezone:''};
}

function nearbyPlace(position, places) {
  const hav = angle => Math.sin(angle / 2) ** 2;
  const latitudeRad = position.latitude * radians;
  const angularRadius = cityRadiusKm / 6371;
  let best = hav(angularRadius);
  let label;
  function nearer(latitude, longitude) {
    const deltaLat = (latitude - position.latitude) * radians;
    if (Math.abs(deltaLat) > angularRadius) return false;
    const distance = hav(deltaLat) + Math.cos(latitudeRad) * Math.cos(latitude * radians)
      * hav((longitude - position.longitude) * radians);
    if (distance >= best) return false;
    best = distance;
    return true;
  }
  for (const city of weatherCities) {
    if (nearer(city.latitude,city.longitude)) label = city;
  }
  for (const [latitude,longitude,name,countryCode,timezone] of places) {
    if (!nearer(latitude,longitude) || label?.name === name) continue;
    label = {name,country:countryCode ? new Intl.DisplayNames(['zh'],{type:'region'}).of(countryCode) : '',timezone};
  }
  return label ? {...position,name:label.name,region:label.region || '',country:label.country,timezone:label.timezone} : position;
}

const loadCityPlaces = () => import('./weather-places.mjs').then(module => module.places);

export function createWeatherClient({ fetchImpl = (...args) => globalThis.fetch(...args), storage, now = Date.now,
  timeoutMs = 8000, loadPlaces = loadCityPlaces } = {}) {
  const pending = new Map();
  const memory = new Map();

  function store() {
    try { return storage === undefined ? globalThis.window?.localStorage : storage; } catch { return null; }
  }

  function storedEntries() {
    try {
      const entries = JSON.parse(store()?.getItem(storageKey) || '[]');
      if (Array.isArray(entries)) return entries.filter(entry => typeof entry?.key === 'string' && Number.isFinite(entry.stamp));
    } catch { /* The in-memory cache survives unavailable storage. */ }
    return [];
  }

  function cached(key, city, at) {
    const entries = [memory.get(key), ...storedEntries().filter(item => item.key === key)].filter(Boolean);
    for (const { stamp, payload } of entries.sort((a, b) => b.stamp - a.stamp)) {
      if (at < stamp || at - stamp >= maxCacheAge) continue;
      try { return { data: forecast(payload, city, stamp), stamp }; } catch { /* Ignore incomplete saved data. */ }
    }
    return null;
  }

  function remember(entry) {
    memory.delete(entry.key);
    memory.set(entry.key, entry);
    if (memory.size > maxCachedCities) memory.delete(memory.keys().next().value);
    const entries = storedEntries().filter(item => item.key !== entry.key &&
      item.stamp <= entry.stamp && entry.stamp - item.stamp < maxCacheAge);
    try { store()?.setItem(storageKey, JSON.stringify([entry, ...entries].slice(0, maxCachedCities))); } catch { /* Storage quota or privacy mode. */ }
  }

  async function json(url, signal) {
    let response;
    try {
      response = await fetchImpl(url.toString(), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error('暂时无法连接天气服务，请检查网络后重试。');
    }
    if (response.status === 429) throw new Error('天气服务请求较多，请稍后重试。');
    if (!response.ok) throw new Error('天气服务暂时不可用，请稍后重试。');
    let value;
    try { value = await response.json(); } catch { throw new Error('天气服务返回了无法读取的数据，请稍后重试。'); }
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.error) throw new Error('天气服务返回了异常数据，请稍后重试。');
    return value;
  }

  // Concurrent views can share a request while independently cancelling their subscription.
  function shared(key, signal, load) {
    if (signal?.aborted) return Promise.reject(abortError());
    let request = pending.get(key);
    if (!request) {
      const controller = new AbortController();
      request = { controller, users: 0 };
      pending.set(key, request);
      const timer = setTimeout(() => controller.abort(new Error('天气服务响应超时，请重试。')), timeoutMs);
      request.promise = Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return load(controller.signal);
      }).catch(error => {
        throw controller.signal.aborted ? controller.signal.reason : error;
      }).finally(() => {
        clearTimeout(timer);
        if (pending.get(key) === request) pending.delete(key);
      });
    }
    request.users++;
    return new Promise((resolve, reject) => {
      let subscribed = true;
      function detach() {
        subscribed = false;
        signal?.removeEventListener('abort', cancel);
        request.users--;
      }
      function cancel() {
        if (!subscribed) return;
        detach();
        if (request.users === 0) {
          if (pending.get(key) === request) pending.delete(key);
          request.controller.abort(abortError());
        }
        reject(abortError());
      }
      signal?.addEventListener('abort', cancel, { once: true });
      request.promise.then(value => { if (subscribed) { detach(); resolve(value); } },
        error => { if (subscribed) { detach(); reject(error); } });
    });
  }

  async function searchCities(query, { signal } = {}) {
    if (signal?.aborted) throw abortError();
    const term = String(query ?? '').trim().slice(0, 100);
    if ([...term].length < 2) return localCityMatches(term);
    return shared('search:' + term.toLowerCase(), signal, async requestSignal => {
      const url = new URL(geocodingUrl);
      url.search = new URLSearchParams({ name: term, count: '8', language: 'zh', format: 'json' });
      const payload = await json(url, requestSignal);
      if (payload.results === undefined) return [];
      if (!Array.isArray(payload.results)) throw new Error('城市搜索返回了异常数据，请重试。');
      return payload.results.map(readCity).filter(Boolean);
    });
  }

  async function cityAtPosition(coords, { signal } = {}) {
    if (signal?.aborted) throw abortError();
    const position = approximatePosition(coords);
    if (coords.accuracy > cityRadiusKm * 1000) return position;
    try {
      const places = await shared('places',signal, requestSignal => new Promise((resolve,reject) => {
        const cancel = () => reject(requestSignal.reason);
        requestSignal.addEventListener('abort',cancel,{once:true});
        Promise.resolve().then(loadPlaces).then(resolve,reject)
          .finally(() => requestSignal.removeEventListener('abort',cancel));
      }));
      return nearbyPlace(position,places);
    } catch {
      if (signal?.aborted) throw abortError();
      // A missing local map still allows a forecast for the rounded location.
      return nearbyPlace(position,[]);
    }
  }

  async function getWeather(city, { force = false, signal } = {}) {
    if (signal?.aborted) throw abortError();
    if (!validCity(city)) throw new Error('请先选择有效的城市。');
    const key = [city.latitude, city.longitude].join(',');
    const at = now();
    const previous = cached(key, city, at);
    if (!force && previous && at - previous.stamp < freshMs && sameLocalDay(previous.stamp, at, previous.data.timezone)) return previous.data;
    try {
      const data = await shared('forecast:' + key, signal, async requestSignal => {
        const url = new URL(forecastUrl);
        url.search = new URLSearchParams({
          latitude: String(city.latitude), longitude: String(city.longitude), timezone: 'auto', temperature_unit: 'celsius',
          current: 'temperature_2m,is_day,weather_code', hourly: 'temperature_2m,is_day,weather_code,precipitation_probability',
          daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max', forecast_days: '2',
        });
        const payload = await json(url, requestSignal);
        requestSignal.throwIfAborted();
        const stamp = now();
        const result = forecast(payload, city, stamp);
        remember({ key, stamp, payload });
        return result;
      });
      return { ...data, city };
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError' || !previous || now() - previous.stamp >= maxCacheAge) throw error;
      return { ...previous.data, stale: true, warning: error.message };
    }
  }

  return { getWeather, searchCities, cityAtPosition };
}

export const weatherClient = createWeatherClient();
