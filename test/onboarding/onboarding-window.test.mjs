import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appleAccountPage, openDesktopUrl, openWindowsTerminal } from '../../scripts/lifepilot-local-window.mjs';

test('the desktop browser launcher accepts the local guide, private calendar ticket and Apple account', () => {
  const ticket = 'c'.repeat(43);
  for (const invalid of ['https://example.com/', 'https://account.apple.com/anything', 'javascript:1', 'http://example.com/calendar-connect/',
    'http://user@127.0.0.1/calendar-connect/', 'http://127.0.0.1/classic/', 'http://127.0.0.1/#open-calendar=short',
    'http://example.com/#open-calendar=' + ticket, 'http://127.0.0.1/?mode=demo#open-calendar=' + ticket,
    'http://example.com/#open-workbench=' + ticket, 'http://127.0.0.1/#open-workbench=short']) {
    assert.equal(openDesktopUrl(invalid, { platform: 'win32', spawn: assert.fail }), false);
  }
  const guide = 'http://127.0.0.1:4300/calendar-connect/#ticket-for-ui-test';
  assert(openDesktopUrl(guide, { platform: 'win32', spawn: (file, args, options) => {
    assert.match(file, /powershell\.exe$/);
    assert.equal(options.input, guide);
    assert(!args.join(' ').includes('ticket-for-ui-test'));
    assert(!Buffer.from(args.at(-1), 'base64').toString('utf16le').includes('ticket-for-ui-test'));
    return { status: 0 };
  } }));
  for (const route of ['open-calendar','open-workbench']) {
    const link = 'http://127.0.0.1:4300/#'+route+'='+ticket;
    assert(openDesktopUrl(link, { platform: 'win32', spawn: (_file, args, options) => {
      assert.equal(options.input, link);
      assert(!args.join(' ').includes(ticket));
      return { status: 0 };
    } }));
  }
  assert.equal(openDesktopUrl(appleAccountPage, { platform: 'linux', env: {}, spawn: assert.fail }), false);
  assert(openDesktopUrl(appleAccountPage, { platform: 'darwin', spawn: (file, args) => {
    assert.equal(file, '/usr/bin/open'); assert.deepEqual(args, [appleAccountPage]); return { status: 0 };
  } }));
});

test('Windows local wizard preserves exact paths, quoted arguments and literal shell syntax', { skip: process.platform !== 'win32' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "timeagent ’引导' "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, '参数 $(exit 9) & 捕获.mjs');
  const capturedFile = join(dir, 'received.json');
  await writeFile(script, "import fs from 'node:fs'; fs.writeFileSync(process.argv[2], JSON.stringify(process.argv.slice(3)));");
  const args = ["C:\\教务\\李老师 ’单引号' $(exit 17) & 课程.ics", '内含"双引号"', 'ends in \\', ''];
  const ok = openWindowsTerminal({ title: "测试 ’; exit 7; '", script, args: [capturedFile, ...args] }, {
    spawn(shell, argv, options) {
      const launcher = Buffer.from(argv.at(-1), 'base64').toString('utf16le');
      assert.match(launcher, /Start-Process .* -WindowStyle Normal /);
      const match = launcher.match(/'-EncodedCommand', '([A-Za-z0-9+/=]+)'/);
      assert(match);
      // Exercise the generated child script in a hidden noninteractive terminal.
      // The two desktop-only statements would require a user's foreground window.
      const program = Buffer.from(match[1], 'base64').toString('utf16le').split('\n')
        .filter(line => !line.startsWith('$Host.UI.RawUI.') && !line.startsWith('$null = Read-Host')).join('\n');
      assert(!program.includes(script));
      const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(program, 'utf16le').toString('base64')], options);
      assert.equal(result.status, 0);
      return { status: 0, stdout: 'started\r\n' };
    },
  });
  assert(ok);
  assert.deepEqual(JSON.parse(await readFile(capturedFile, 'utf8')), args);
});
