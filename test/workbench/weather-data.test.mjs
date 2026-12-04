import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeatherClient, localCityMatches, weatherCities } from '../../src/timeagent-web/components/weather-data.mjs';

const city = weatherCities[0];
const start = Date.parse('2026-12-03T03:15:00Z');
const halfHour = 30 * 60 * 1000;
const payload = {
  timezone: 'Asia/Shanghai',
  current: { time: '2026-12-03T11:15', temperature_2m: 0, weather_code: 71, is_day: 1 },
  daily: { time: ['2026-12-02', '2026-12-03'], temperature_2m_max: [10, 2], temperature_2m_min: [1, -4], precipitation_probability_max: [13, 0] },
  hourly: { time: ['2026-12-03T11:00', '2026-12-03T12:00', '2026-12-03T13:00', '2026-12-03T14:00'], temperature_2m: [4, 2, null, 1], weather_code: [2, 0, 3, 909], precipitation_probability: [10, 0, 99, null], is_day: [1, 1, 1, 0] },
};

function response(value, status = 200) {
  return new Response(JSON.stringify(value), { status });
}

function memoryStorage() {
  let value;
  return { getItem: () => value, setItem: (_key, next) => { value = next; } };
}

test('定位在本地匹配附近城市，预报及其缓存只使用城市级坐标', async () => {
  const urls = [];
  const storage = memoryStorage();
  const client = createWeatherClient({storage,now:() => start,fetchImpl:async url => {
    urls.push(new URL(url));
    return response(payload);
  }});
  const original = {latitude:30.270123,longitude:-97.743988,accuracy:12};
  const austin = await client.cityAtPosition(original);
  assert.deepEqual(austin,{id:'position:30.3,-97.7',name:'奥斯汀',latitude:30.3,longitude:-97.7,
    region:'',country:'美国',timezone:'America/Chicago'});
  assert.equal((await client.cityAtPosition({latitude:-41.284512,longitude:174.774302})).name,'惠灵顿');
  assert.equal((await client.cityAtPosition({latitude:39.907845,longitude:116.397436})).name,'北京');
  assert.equal((await client.cityAtPosition({latitude:39.907845,longitude:116.397436,accuracy:50_000})).name,'当前位置');
  assert.equal(urls.length,0);
  assert.equal(storage.getItem(),undefined);
  await client.getWeather(austin);
  const sameCell = await client.cityAtPosition({latitude:30.299876,longitude:-97.700321});
  await client.getWeather(sameCell);
  assert.equal(urls.length,1);
  assert.equal(urls[0].origin,'https://api.open-meteo.com');
  assert.equal(urls[0].searchParams.get('latitude'),'30.3');
  assert.equal(urls[0].searchParams.get('longitude'),'-97.7');
  assert.equal(JSON.parse(storage.getItem())[0].key,'30.3,-97.7');
  for (const coordinate of [original.latitude,original.longitude]) {
    assert(!JSON.stringify([austin,urls[0].href,storage.getItem()]).includes(String(coordinate)));
  }
});

test('远离城市、跨日界线、地名表读取失败和无效设备坐标都有确定结果', async () => {
  const remote = {latitude:0.012345,longitude:179.98543};
  const results = [];
  const client = createWeatherClient({fetchImpl:async url => {results.push(new URL(url));return response(payload);}});
  const ocean = await client.cityAtPosition(remote);
  assert.equal(ocean.name,'当前位置');
  assert.equal(ocean.longitude,-180);
  assert.deepEqual(ocean,await client.cityAtPosition({...remote,longitude:-179.98}));
  const dateline = createWeatherClient({loadPlaces:async () => [[0,179.98,'日界线测试','','']]});
  assert.equal((await dateline.cityAtPosition(remote)).name,'日界线测试');
  assert.equal((await dateline.cityAtPosition({...remote,latitude:1})).name,'当前位置');
  await client.getWeather(ocean);
  assert.equal(results[0].searchParams.get('longitude'),'-180');
  assert.equal((await client.cityAtPosition({latitude:90,longitude:145})).longitude,0);
  const unavailable = createWeatherClient({loadPlaces:async () => {throw new Error('missing asset');}});
  const paris = await unavailable.cityAtPosition({latitude:48.856612,longitude:2.352222});
  assert.deepEqual([paris.name,paris.latitude,paris.longitude],['当前位置',48.9,2.4]);
  for (const coords of [null,{}, {latitude:91,longitude:1},{latitude:0,longitude:-181},{latitude:NaN,longitude:0}]) {
    await assert.rejects(client.cityAtPosition(coords),/有效位置/);
  }
});

test('定位地名查找支持独立取消，一个页面取消不会影响共用地名表的另一页面，超时仍可预报', async () => {
  let complete, loads = 0;
  const client = createWeatherClient({loadPlaces:() => new Promise(resolve => {loads++; complete = resolve;})});
  const stop = new AbortController();
  const coords = {latitude:14.5,longitude:-125.4};
  const cancelled = client.cityAtPosition(coords,{signal:stop.signal});
  const remaining = client.cityAtPosition(coords);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(loads,1);
  stop.abort();
  await assert.rejects(cancelled,{name:'AbortError'});
  await assert.rejects(client.cityAtPosition(coords,{signal:stop.signal}),{name:'AbortError'});
  complete([]);
  assert.equal((await remaining).name,'当前位置');
  const slow = createWeatherClient({loadPlaces:() => new Promise(() => {}),timeoutMs:10});
  assert.equal((await slow.cityAtPosition(coords)).name,'当前位置');
});

test('本地城市建议和未选城市全程离线，全球搜索使用中文、处理重名和缺失字段', async () => {
  const urls = [];
  const client = createWeatherClient({ fetchImpl: async (url, options) => {
    urls.push(new URL(url));
    assert.equal(options.credentials, 'omit');
    return response({ results: [
      { id: 501, name: '剑桥', admin1: '英格兰', country: '英国', latitude: 52.2, longitude: 0.1 },
      { id: 502, name: '剑桥', country: '美国', latitude: 42.4, longitude: -71.1 },
      { id: 503, name: '异常位置', latitude: null, longitude: 0 },
    ] });
  } });
  assert.deepEqual(localCityMatches(' HANGZHOU ').map(row => row.name), ['杭州']);
  assert.ok(localCityMatches('').length >= 8);
  assert.deepEqual(await client.searchCities('杭'), localCityMatches('杭'));
  await assert.rejects(client.getWeather(null), /选择有效/);
  await assert.rejects(client.getWeather({ ...city, longitude: 181 }), /选择有效/);
  assert.equal(urls.length, 0);
  const results = await client.searchCities(' 剑桥 ');
  assert.equal(urls[0].origin, 'https://geocoding-api.open-meteo.com');
  assert.equal(urls[0].searchParams.get('name'), '剑桥');
  assert.equal(urls[0].searchParams.get('language'), 'zh');
  assert.deepEqual(results.map(row => [row.id, row.country, row.region]), [['501', '英国', '英格兰'], ['502', '美国', '']]);
  assert.deepEqual(await createWeatherClient({ fetchImpl: async () => response({}) }).searchCities('No such place'), []);
});

test('实况保留城市时区、零值和数据缺口，每日摘要按城市日期配对，逐小时从下一时刻开始', async () => {
  let target;
  const client = createWeatherClient({ fetchImpl: async url => { target = new URL(url); return response(payload); }, now: () => start });
  const result = await client.getWeather(city);
  assert.equal(target.origin, 'https://api.open-meteo.com');
  assert.equal(target.searchParams.get('timezone'), 'auto');
  assert.equal(target.searchParams.get('temperature_unit'), 'celsius');
  assert.equal(target.searchParams.get('latitude'), String(city.latitude));
  assert.deepEqual(result.current, { time: '2026-12-03T11:15', temperature: 0, weatherCode: 71, weatherText: '小雪', isDay: true });
  assert.deepEqual(result.today, { date: '2026-12-03', high: 2, low: -4, precipitationProbability: 0 });
  assert.deepEqual(result.hourly.map(hour => [hour.time.slice(-5), hour.temperature, hour.precipitationProbability, hour.isDay]), [
    ['12:00', 2, 0, true], ['14:00', 1, null, false],
  ]);
  assert.equal(result.hourly[1].weatherText, '天气状况未分类');
  assert.equal(result.fetchedAt, new Date(start).toISOString());
  assert.equal(result.stale, false);
});

test('30分钟预报缓存可跨页面复用；过期/明确刷新失败返回带有原时间的缓存；24小时后显示服务错误', async () => {
  const storage = memoryStorage();
  let at = start;
  let requests = 0;
  let offline = false;
  const options = { storage, now: () => at, fetchImpl: async () => {
    requests++;
    return offline ? response({}, 503) : response(payload);
  } };
  const client = createWeatherClient(options);
  const first = await client.getWeather(city);
  offline = true;
  at += halfHour - 1;
  assert.deepEqual(await createWeatherClient(options).getWeather(city), first);
  assert.equal(requests, 1);
  const forced = await client.getWeather(city, { force: true });
  assert.equal(forced.stale, true);
  assert.match(forced.warning, /暂时不可用/);
  at++;
  const cached = await client.getWeather(city);
  assert.equal(cached.stale, true);
  assert.equal(cached.fetchedAt, first.fetchedAt);
  await assert.rejects(client.getWeather(weatherCities[1]), /暂时不可用/);
  at = start + 24 * 60 * 60 * 1000;
  await assert.rejects(client.getWeather(city), /暂时不可用/);
});

test('跨城市当地午夜重取每日高低温，即使距离上次刷新不足30分钟', async () => {
  let at = Date.parse('2026-12-03T15:55:00Z');
  let requests = 0;
  const client = createWeatherClient({ now: () => at, fetchImpl: async () => { requests++; return response(payload); } });
  await client.getWeather(city);
  at += 10 * 60 * 1000;
  await client.getWeather(city);
  assert.equal(requests, 2);
});

test('异常响应、限流和损坏的持久化缓存都可恢复，缺少实况字段时不会合成气温', async () => {
  const results = [response({ current: { ...payload.current, temperature_2m: null }, timezone: payload.timezone }),
    response({}, 429), new Response('<html>'), response(payload)];
  const storage = { getItem: () => '{', setItem: () => { throw new Error('quota'); } };
  const client = createWeatherClient({ storage, now: () => start, fetchImpl: async () => results.shift() });
  await assert.rejects(client.getWeather(city), /不完整/);
  await assert.rejects(client.getWeather(city), /请求较多/);
  await assert.rejects(client.getWeather(city), /无法读取/);
  const result = await client.getWeather(city);
  assert.deepEqual(await client.getWeather(city), result);
});

test('同一城市合并并发请求，取消一个订阅不影响其他订阅，最后一个取消可立即重试', async () => {
  const requests = [];
  const client = createWeatherClient({ now: () => start, fetchImpl: (url, { signal }) => new Promise((resolve, reject) => {
    requests.push({ signal, done: () => resolve(response(payload)) });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) });
  const controller = new AbortController();
  const early = client.getWeather(city, { signal: controller.signal });
  const samePlace = client.getWeather({ ...city, name: '北京别称' });
  await Promise.resolve();
  assert.equal(requests.length, 1);
  controller.abort();
  await assert.rejects(early, { name: 'AbortError' });
  assert.equal(requests[0].signal.aborted, false);
  requests[0].done();
  assert.equal((await samePlace).city.name, '北京别称');
  const next = new AbortController();
  const cancelled = client.getWeather(city, { force: true, signal: next.signal });
  await Promise.resolve();
  next.abort();
  const again = client.getWeather(city, { force: true });
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(requests.length, 3);
  assert.equal(requests[1].signal.aborted, true);
  requests[2].done();
  assert.equal((await again).stale, false);
});

test('每个网络请求带超时 AbortSignal，预报与搜索超时后都可以再次发起', async () => {
  const signals = [];
  const client = createWeatherClient({ timeoutMs: 10, fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
    signals.push(signal);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) });
  await Promise.all([
    assert.rejects(client.getWeather(city), /响应超时/),
    assert.rejects(client.searchCities('广州'), /响应超时/),
  ]);
  await assert.rejects(client.getWeather(city), /响应超时/);
  assert.equal(signals.length, 3);
  assert.ok(signals.every(signal => signal.aborted));
});
