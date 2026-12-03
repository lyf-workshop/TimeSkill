import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { CalendarInputError, connectCalendar, discoverIcloud, openIcloudCalendar } from '../../scripts/lifepilot-connect-calendar.mjs';

const account = 'calendar-test@example.invalid';

test('checking authorization before calendar selection never opens a window', async () => {
  const result = await openIcloudCalendar({ statusOnly: true, loadSelection: async () => undefined,
    sync: assert.fail, openBrowser: assert.fail, launch: assert.fail });
  assert.equal(result.status, 'not-connected');
});

test('checking an authorized calendar returns the real sync count without a new prompt', async () => {
  const result = await openIcloudCalendar({ statusOnly: true, loadSelection: async () => 'calendar-id',
    sync: async id => {
      assert.equal(id, 'calendar-id');
      return { calendarName: '教学', eventsSynced: 8 };
    }, openBrowser: assert.fail, launch: assert.fail });
  assert.deepEqual(result, { status: 'connected', calendarName: '教学', eventsSynced: 8 });
});
const password = 'synthetic-hidden-password';

// Each question opens its own readline interface in raw mode. Deliver input
// after the prompt is attached and cancel unexpected prompts with Ctrl+C.
function terminal(answers) {
  const input = new PassThrough();
  const chunks = [];
  const output = new Writable({
    write(chunk, encoding, done) { chunks.push(chunk.toString()); done(); },
  });
  input.isTTY = output.isTTY = true;
  output.columns = 120;
  input.setRawMode = enabled => {
    input.isRaw = enabled;
    if (enabled) {
      const answer = answers.shift();
      setImmediate(() => input.write(answer === undefined ? '\x03' : answer + '\r'));
    }
    return input;
  };
  return { input, output, transcript: () => chunks.join(''), hasSavedAccount: async () => false,
    loadSavedAccount: assert.fail, openAccountPage: assert.fail };
}

test('pasting a password proceeds directly; pressing Enter can request the Apple account page once', async () => {
  const tty = terminal([account, '', '', password]);
  const opened = [];
  await connectCalendar('icloud', { ...tty, openAccountPage: async url => { opened.push(url); return false; },
    discover: async () => [{ id: 'only' }], persist: async () => {}, sync: async () => ({ calendarName: '课程', eventsSynced: 1 }) });
  assert.deepEqual(opened, ['https://account.apple.com/']);
  assert.match(tty.transcript(), /请在浏览器打开 https:\/\/account\.apple\.com/);
  assert(!tty.transcript().includes(password));
});

test('reselecting a calendar uses credentials only after the local choice and preserves the selected target', async () => {
  const choices = [{ id: 'old', name: '旧日历' }, { id: 'new', name: '新日历' }];
  const tty = terminal(['1', '2']);
  const actions = [];
  await connectCalendar('icloud', { ...tty, hasSavedAccount: async () => true, loadSavedAccount: async () => {
    assert.match(tty.transcript(), /输入 1 同意/);
    actions.push('local-reuse');
    return { env: { ICLOUD_CALENDAR_USERNAME: account, ICLOUD_CALENDAR_APP_PASSWORD: password, ICLOUD_CALENDAR_ID: 'old' } };
  }, discover: async credentials => {
    assert.deepEqual(credentials, { ICLOUD_CALENDAR_USERNAME: account, ICLOUD_CALENDAR_APP_PASSWORD: password });
    actions.push('discover'); return choices;
  }, persist: async (_, credentials) => { actions.push('save:' + credentials.ICLOUD_CALENDAR_ID); },
  sync: async id => { actions.push('sync:' + id); return { calendarName: '新日历', eventsSynced: 1 }; } });
  assert.deepEqual(actions, ['local-reuse', 'discover', 'save:new', 'sync:new']);
  assert(!tty.transcript().includes(password));

  const fresh = terminal([account, 'newpassword']);
  await connectCalendar('icloud', { ...fresh, hasSavedAccount: async () => true, loadSavedAccount: assert.fail,
    discover: async credentials => { assert.equal(credentials.ICLOUD_CALENDAR_APP_PASSWORD, 'newpassword'); return [choices[0]]; },
    persist: async () => {}, sync: async () => ({ calendarName: '新日历', eventsSynced: 1 }) });
  assert(!fresh.transcript().includes('newpassword'));
});

test('a rejected saved password can be replaced without retyping the email; network errors preserve the connection', async () => {
  const options = { hasSavedAccount: async () => true, loadSavedAccount: async () => ({ env: {
    ICLOUD_CALENDAR_USERNAME: account, ICLOUD_CALENDAR_APP_PASSWORD: password,
  } }) };
  const tty = terminal(['1', 'replacement-secret']);
  let requests = 0;
  await connectCalendar('icloud', { ...tty, ...options, discover: async credentials => {
    assert.equal(credentials.ICLOUD_CALENDAR_USERNAME, account);
    if (++requests === 1) throw Object.assign(new CalendarInputError('凭据失效'), { httpStatus: 401 });
    assert.equal(credentials.ICLOUD_CALENDAR_APP_PASSWORD, 'replacement-secret');
    return [{ id: 'home' }];
  }, persist: async () => {}, sync: async () => ({ calendarName: '新日历', eventsSynced: 0 }) });
  assert.equal(requests, 2);
  assert(!tty.transcript().includes('replacement-secret'));
  const offline = terminal(['1']);
  await assert.rejects(connectCalendar('icloud', { ...offline, ...options, discover: async () => { throw new CalendarInputError('离线'); },
    persist: assert.fail, sync: assert.fail }), /离线/);
});

test('Google first setup verifies reading before saving and reports the subsequent sync only on success', async () => {
  const credentials = () => ['google-client', 'hidden-secret', 'hidden-refresh', ''];
  const rejected = terminal(credentials());
  await assert.rejects(connectCalendar('google', { ...rejected, verifyGoogle: async () => { throw Error('hidden-secret'); },
    persist: assert.fail, sync: assert.fail }), /未能读取 Google 日历/);
  const tty = terminal(credentials());
  const calls = [];
  await connectCalendar('google', { ...tty, verifyGoogle: async (provider, entry) => {
    assert.equal(provider, 'google-calendar');
    assert.equal(entry.GOOGLE_CALENDAR_ID, 'primary');
    calls.push('verified');
  }, persist: async provider => { calls.push(provider); },
  sync: async id => { calls.push(id); return { calendarName: '教学', eventsSynced: 0 }; } });
  assert.deepEqual(calls, ['verified', 'google', 'primary']);
  assert.match(tty.transcript(), /已连接「教学」.*0 条日程/);
  assert(![tty, rejected].some(session => /hidden-secret|hidden-refresh/.test(session.transcript())));
});

test('iCloud rejects failed account discovery before saving credentials', async () => {
  const tty = terminal([account, password]);
  const calls = [];
  let submitted;
  await assert.rejects(connectCalendar('icloud', {
    ...tty,
    discover: async credentials => {
      calls.push('discover');
      submitted = { ...credentials };
      throw Object.assign(new Error('iCloud 拒绝认证。'), { httpStatus: 401 });
    },
    persist: async () => { calls.push('persist'); },
  }), CalendarInputError);
  assert.deepEqual(calls, ['discover']);
  assert.equal(submitted.ICLOUD_CALENDAR_USERNAME, account);
  assert.equal(submitted.ICLOUD_CALENDAR_APP_PASSWORD, password);
  assert(!tty.transcript().includes(password));
});

test('first iCloud setup checks the email, masks the password, selects once and syncs immediately', async () => {
  const tty = terminal(['+8610000000000', account, password, '2']);
  const calendars = ['Alpha', 'Beta'].map(name => ({
    name, id: 'https://p01-caldav.icloud.com/100/calendars/' + name.toLowerCase() + '/', canWrite: true,
  }));
  const calls = [];
  await connectCalendar('icloud', {
    ...tty,
    discover: async credentials => {
      calls.push('discover');
      assert.equal(credentials.ICLOUD_CALENDAR_APP_PASSWORD, password);
      return calendars;
    },
    persist: async (provider, credentials) => {
      calls.push('persist');
      assert.equal(provider, 'icloud');
      assert.equal(credentials.ICLOUD_CALENDAR_ID, calendars[1].id);
      return { url: 'http://127.0.0.1:4313' };
    },
    sync: async id => {
      calls.push('sync');
      assert.equal(id, calendars[1].id);
      return { calendarName: 'Beta', eventsSynced: 3 };
    },
  });
  assert.deepEqual(calls, ['discover', 'persist', 'sync']);
  assert.match(tty.transcript(), /3 条日程/);
  for (const calendar of calendars) assert(tty.transcript().includes(calendar.name));
  assert(!tty.transcript().includes(password));
});

test('an agent reuses a verified iCloud selection without opening a window or showing credentials', async () => {
  const result = await openIcloudCalendar({ platform: 'win32', loadSelection: async () => 'stored-id', openBrowser: assert.fail,
    sync: async id => {
      assert.equal(id, 'stored-id');
      return { calendarName: '个人', eventsSynced: 0, calendarId: id, token: password };
    },
    launch: () => assert.fail('The existing connection needed no window'),
  });
  assert.deepEqual(result, { status: 'connected', calendarName: '个人', eventsSynced: 0 });
  await assert.rejects(openIcloudCalendar({ loadSelection: async () => 'stored-id', openBrowser: assert.fail,
    sync: async () => { throw new Error(password); }, launch: () => assert.fail('Do not reset a failed connection'),
  }), error => error instanceof CalendarInputError && !error.message.includes(password) && error.message.includes('--reconnect'));
});

test('the first-run entry prefers the local browser and offers a terminal fallback', async () => {
  const fresh = { loadSelection: async () => undefined, sync: () => assert.fail('No choice to sync'), openBrowser: async () => null };
  let opened = 0;
  const launch = options => {
    opened++;
    assert.deepEqual(options.args, ['--calendar','icloud']);
    assert.match(options.script, /lifepilot-connect\.mjs$/);
    return true;
  };
  const browser = { status: 'awaiting-authorization', message: '浏览器已收到请求' };
  for (const platform of ['win32', 'linux', 'darwin']) {
    assert.deepEqual(await openIcloudCalendar({ ...fresh, platform, client: 'openclaw', launch: assert.fail,
      openBrowser: async ({ client }) => { assert.equal(client, 'openclaw'); return browser; } }), browser);
  }
  assert.equal((await openIcloudCalendar({ ...fresh, platform: 'win32', launch })).status, 'awaiting-authorization');
  for (const platform of ['linux','darwin']) {
    const result = await openIcloudCalendar({ ...fresh, platform, launch });
    assert.equal(result.status, 'needs-terminal');
    assert.equal(result.command, 'npm run connect -- --calendar icloud');
  }
  assert.equal((await openIcloudCalendar({ ...fresh, platform: 'win32', launch: () => false })).status, 'needs-terminal');
  assert.equal((await openIcloudCalendar({ ...fresh, reconnect: true, platform: 'win32', launch,
    loadSelection: () => assert.fail('Explicit replacement should not use old credentials'),
  })).status, 'awaiting-authorization');
  assert.equal(opened, 2);
});

test('a saved connection with an unsuccessful first sync never prints a success count', async () => {
  const tty = terminal([account, password]);
  let saves = 0;
  await assert.rejects(connectCalendar('icloud', { ...tty, discover: async () => [{id:'home',name:'Home'}],
    persist: async () => { saves++; }, sync: async () => { throw Error(password); },
  }), error => error instanceof CalendarInputError && /同步尚未完成/.test(error.message) && !error.message.includes(password));
  assert.equal(saves, 1);
  assert(!/条日程|同步成功/.test(tty.transcript()));
});

test('saved-password retry needs consent before credential access, discovery or writes', async () => {
  for (const answer of ['', 'N']) {
    const tty = terminal([answer]);
    const calls = [];
    await assert.rejects(connectCalendar('icloud', {
      ...tty, useSavedPasswordFor: account,
      loadSavedPassword: async () => { calls.push('read'); return password; },
      discover: async () => { calls.push('discover'); return []; },
      persist: async () => { calls.push('save'); },
      sync: async () => { calls.push('sync'); },
    }), CalendarInputError);
    assert.deepEqual(calls, []);
    assert(tty.transcript().includes(account));
  }
});

test('saved-password retry verifies the confirmed account, then saves and syncs only the chosen calendar', async () => {
  const calls = [];
  const tty = terminal(['Y', '2']);
  await connectCalendar('icloud', {
    ...tty, useSavedPasswordFor: account,
    loadSavedPassword: async () => { calls.push('read'); return password; },
    discover: async credentials => {
      calls.push('discover');
      assert.equal(credentials.ICLOUD_CALENDAR_USERNAME, account);
      assert.equal(credentials.ICLOUD_CALENDAR_APP_PASSWORD, password);
      return [{ id: 'first', name: 'Home' }, { id: 'second', name: 'Work' }];
    },
    persist: async (provider, credentials) => { calls.push('save:' + credentials.ICLOUD_CALENDAR_ID); },
    sync: async id => { calls.push('sync:' + id); return { calendarName: 'Work', eventsSynced: 0 }; },
  });
  assert.deepEqual(calls, ['read', 'discover', 'save:second', 'sync:second']);
  assert(!tty.transcript().includes(password));
  assert.match(tty.transcript(), /0 条日程/);
});

test('a failed retry leaves the previously saved iCloud connection intact', async () => {
  const calls = [];
  await assert.rejects(connectCalendar('icloud', {
    ...terminal(['Y']), useSavedPasswordFor: account,
    loadSavedPassword: async () => { calls.push('read'); return password; },
    discover: async () => { calls.push('discover'); throw new CalendarInputError('Apple 拒绝了此次日历查询。'); },
    persist: async () => { calls.push('save'); },
    sync: async () => { calls.push('sync'); },
  }), CalendarInputError);
  assert.deepEqual(calls, ['read', 'discover']);
});

test('the wizard reports the discovery step and a safe cause without saving failed attempts', async t => {
  const privateText = 'private-account-identifier';
  const dav = (content, propStatus = 200) => new Response(
    '<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response>'
    + '<d:propstat><d:prop>' + content + '</d:prop><d:status>HTTP/1.1 ' + propStatus + '</d:status></d:propstat>'
    + '</d:response></d:multistatus>', { status: 207 });
  const principal = () => dav('<d:current-user-principal><d:href>/' + privateText + '/</d:href></d:current-user-principal>');
  const home = () => dav('<c:calendar-home-set><d:href>/' + privateText + '/calendars/</d:href></c:calendar-home-set>');
  const denied = status => () => new Response(privateText, { status });
  const transportFailure = code => () => {
    throw new TypeError(privateText, { cause: Object.assign(new Error(password), { code }) });
  };
  const cases = [
    ['invalid credentials', [denied(401)], /【发现账户】.*HTTP 401.*App 专用密码/, 401],
    ['DNS', [transportFailure('ENOTFOUND')], /【发现账户】.*DNS/],
    ['certificate', [transportFailure('SELF_SIGNED_CERT_IN_CHAIN')], /【发现账户】.*TLS/],
    ['timeout', [transportFailure('UND_ERR_CONNECT_TIMEOUT')], /【发现账户】.*超时/],
    ['connection refused', [transportFailure('ECONNREFUSED')], /【发现账户】.*网络连接失败/],
    ['home permissions', [principal, denied(403)], /【读取日历主目录】.*HTTP 403/, 403],
    ['denied DAV property', [principal, () => dav('<c:calendar-home-set/>', 403)], /【读取日历主目录】.*HTTP 403/, 403],
    ['rate limit', [denied(429)], /【发现账户】.*HTTP 429.*稍后/, 429],
    ['no home', [principal, () => dav('')], /【读取日历主目录】.*未提供/],
    ['list unavailable', [principal, home, denied(503)], /【枚举日历】.*HTTP 503/, 503],
    ['unreadable XML', [principal, home, () => new Response('<' + privateText)], /【枚举日历】.*CalDAV XML/],
    ['unsafe redirect', [principal, home, () => new Response(null, { status: 302, headers: {
      Location: 'https://example.invalid/' + privateText,
    } })], /【枚举日历】.*Apple HTTPS/],
    ['empty list', [principal, home, () => dav('')], /【枚举日历】.*没有支持日程事件的日历/],
  ];
  for (const [name, replies, expected, httpStatus] of cases) {
    await t.test(name, async () => {
      const tty = terminal([account, password]);
      let calls = 0;
      let saved = false;
      const fetch = async () => replies[calls++]();
      await assert.rejects(connectCalendar('icloud', {
        ...tty,
        discover: credentials => discoverIcloud(credentials, { fetch }),
        persist: async () => { saved = true; },
      }), error => {
        assert(error instanceof CalendarInputError);
        assert.match(error.message, expected);
        assert.equal(error.httpStatus, httpStatus);
        for (const value of [account, password, privateText, 'https://', 'Authorization']) {
          assert(!error.message.includes(value));
        }
        return true;
      });
      assert.equal(calls, replies.length);
      assert.equal(saved, false);
      assert(!tty.transcript().includes(password));
    });
  }
});
