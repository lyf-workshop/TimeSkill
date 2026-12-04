import assert from 'node:assert/strict';
import { callIcloudCalendar } from '../../src/server/icloud-calendar.mjs';

const root = 'https://caldav.icloud.com/';
const shard = 'https://p93-caldav.icloud.com';
const homePath = '/4321/calendars/';
const target = `${shard}${homePath}habits/`;
const second = `${shard}${homePath}meetings/`;
const account = 'mock@example.test';
const password = 'mock-apple-app-password';
const baseEnv = { ICLOUD_CALENDAR_USERNAME: account, ICLOUD_CALENDAR_APP_PASSWORD: password };
const authorization = `Basic ${Buffer.from(`${account}:${password}`).toString('base64')}`;
const propstat = (props, code = '200 OK') => `<D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 ${code}</D:status></D:propstat>`;
const item = (href, props) => `<D:response><D:href>${href}</D:href>${propstat(props)}</D:response>`;
const multistatus = (...responses) => new Response(
  `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${responses.join('')}</D:multistatus>`,
  { status: 207, headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
);
const collection = (url, name, { write = true, zone = 'America/Los_Angeles', component = 'VEVENT' } = {}) => item(
  url,
  `<D:displayname>${name}</D:displayname><D:resourcetype><D:collection/><C:calendar/></D:resourcetype>`
    + `<D:current-user-privilege-set><D:privilege><D:${write ? 'write' : 'read'}/></D:privilege></D:current-user-privilege-set>`
    + `<C:supported-calendar-component-set><C:comp name="${component}"/></C:supported-calendar-component-set>`
    + (zone ? `<C:calendar-timezone-id>${zone}</C:calendar-timezone-id>` : ''),
);
const ics = (...lines) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n');
const vevent = (...properties) => ['BEGIN:VEVENT', ...properties, 'END:VEVENT'];
const reportItem = (name, data) => item(`${homePath}habits/${name}.ics`, `<D:getetag>"etag-${name}"</D:getetag><C:calendar-data><![CDATA[${data}]]></C:calendar-data>`);

function fixture(handler, { calendars = [collection(target, 'Home &amp; Habits'), collection(second, 'Meetings')], env = {}, rootStatus } = {}) {
  const requests = [];
  const fetch = async (input, options) => {
    const url = String(input);
    requests.push({ url, ...options });
    assert.equal(options.headers.Authorization, authorization);
    assert.equal(options.redirect, 'manual');
    assert(!url.includes(account) && !url.includes(password));
    if (url === root) {
      assert.equal(options.method, 'PROPFIND');
      if (rootStatus === 207) return multistatus(item('/', '<D:displayname>Server home</D:displayname>'));
      if (rootStatus) return new Response(null, { status: rootStatus });
      return new Response(null, { status: 301, headers: { Location: `${shard}/` } });
    }
    if (url === `${root}.well-known/caldav`) {
      assert.equal(options.method, 'PROPFIND');
      return new Response(null, { status: 301, headers: { Location: `${shard}/` } });
    }
    if (url === `${shard}/`) {
      assert.match(options.body, /current-user-principal/);
      return multistatus(item('/', '<D:current-user-principal><D:href>/4321/principal/</D:href></D:current-user-principal>'));
    }
    if (url === `${shard}/4321/principal/`) {
      assert.match(options.body, /calendar-home-set/);
      return multistatus(item('/4321/principal/', `<C:calendar-home-set><D:href>${homePath}</D:href></C:calendar-home-set>`));
    }
    if (url === `${shard}${homePath}`) {
      assert.equal(options.headers.Depth, '1');
      return multistatus(...calendars);
    }
    return handler(url, options);
  };
  const context = { env: { ...baseEnv, ...env }, fetch };
  return { ...context, requests, call: (name, args = {}) => callIcloudCalendar(name, args, context) };
}

// Stateful test transport: the collection URL and HTTP precondition determine which
// resource is read or written, just as they do on a CalDAV server.
export function ordinaryEventFixture({ intercept, collections } = {}) {
  const calendars = { personal: target, lab: second };
  const resources = new Map();
  let revision = 0;
  const transport = fixture((url, options) => {
    const intercepted = intercept?.(url, options, resources);
    if (intercepted !== undefined) return intercepted;
    if (options.method === 'REPORT' && Object.values(calendars).includes(url)) {
      return multistatus(...[...resources].filter(([key]) => new URL('.', key).href === url)
        .map(([key, record]) => item(key, `<D:getetag>${record.etag}</D:getetag><C:calendar-data><![CDATA[${record.body}]]></C:calendar-data>`)));
    }
    assert(Object.values(calendars).includes(new URL('.', url).href));
    const current = resources.get(url);
    if (options.method === 'GET') {
      return current ? new Response(current.body, { headers: { 'Content-Type': 'text/calendar', ETag: current.etag } })
        : new Response(null, { status: 404 });
    }
    if (options.method === 'DELETE') {
      if (!current) return new Response(null, { status: 404 });
      if (options.headers['If-Match'] !== current.etag) return new Response(null, { status: 412 });
      resources.delete(url);
      return new Response(null, { status: 204 });
    }
    assert.equal(options.method, 'PUT');
    if (options.headers['If-None-Match'] === '*' ? !!current : current?.etag !== options.headers['If-Match']) {
      return new Response(null, { status: 412 });
    }
    resources.set(url, { body: options.body, etag: '"rev-' + ++revision + '"' });
    return new Response(null, { status: current ? 204 : 201 });
  }, { calendars: collections ?? [collection(target, '个人'), collection(second, '实验室')], env: { ICLOUD_CALENDAR_ID: '*' } });
  return { ...transport, calendars, resources };
}

export { root, homePath, target, second, baseEnv, account, password, authorization, collection, fixture, multistatus, ics, vevent, reportItem, item };
