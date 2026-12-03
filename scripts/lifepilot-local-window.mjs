import { spawnSync } from 'node:child_process';
import { isAbsolute, join } from 'node:path';

// ProcessStartInfo.Arguments on Windows PowerShell 5 takes one native command line.
// Escape literal quotes and backslashes before a closing quote per CommandLineToArgvW.
function nativeArgument(value) {
  return '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"';
}

const encodeCommand = code => Buffer.from(code, 'utf16le').toString('base64');

export const appleAccountPage = 'https://account.apple.com/';

/** Open calendar setup or a one-time personal workbench link in the desktop browser. */
export function openDesktopUrl(value, { platform = process.platform, env = process.env, spawn = spawnSync } = {}) {
  let url;
  try { url = new URL(value); } catch { return false; }
  const workbenchLaunch = url.pathname === '/' && !url.search && /^#open-(?:calendar|workbench)=[A-Za-z0-9_-]{43}$/.test(url.hash);
  const local = url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    && (url.pathname === '/calendar-connect/' || workbenchLaunch) && !url.username && !url.password;
  if (!local && url.href !== appleAccountPage) return false;
  const options = { windowsHide: true, timeout: 8000, stdio: ['ignore', 'ignore', 'ignore'] };
  if (platform === 'win32') {
    const shell = join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const open = "$ErrorActionPreference = 'Stop'\nif ([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { exit 1 }\nStart-Process -FilePath ([Console]::In.ReadToEnd())";
    // Keep the URL, including a possible local setup ticket, out of shell code and process arguments.
    return spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(open)],
      { ...options, input: url.href, stdio: ['pipe', 'ignore', 'ignore'] }).status === 0;
  }
  if (platform === 'darwin') return spawn('/usr/bin/open', [url.href], options).status === 0;
  if (platform === 'linux' && (env.DISPLAY || env.WAYLAND_DISPLAY)) {
    const result = spawn('gio', ['open', url.href], options);
    if (result.error?.code === 'ENOENT') return spawn('xdg-open', [url.href], options).status === 0;
    return result.status === 0;
  }
  return false;
}

/** Open an interactive local Node CLI. Pass nonsecret arguments only. */
export function openWindowsTerminal({ title, script, args = [] }, { platform = process.platform, spawn = spawnSync } = {}) {
  if (platform !== 'win32') return false;
  if (typeof title !== 'string' || /[\p{Cc}\p{Cf}]/u.test(title)
      || typeof script !== 'string' || !isAbsolute(script) || !Array.isArray(args)
      || [script, ...args].some(value => typeof value !== 'string' || value.includes('\0'))) return false;
  const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const spec = Buffer.from(JSON.stringify({ title, node: process.execPath, arguments: [script, ...args].map(nativeArgument).join(' ') }), 'utf8').toString('base64');
  const prompt = [
    "$spec = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + spec + "')) | ConvertFrom-Json",
    '$Host.UI.RawUI.WindowTitle = $spec.title',
    '$start = New-Object System.Diagnostics.ProcessStartInfo',
    '$start.FileName = $spec.node',
    '$start.Arguments = $spec.arguments',
    '$start.UseShellExecute = $false',
    '$child = [Diagnostics.Process]::Start($start)',
    '$child.WaitForExit()',
    "$null = Read-Host '按回车关闭此窗口'",
  ].join('\n');
  // Start-Process supplies a separate interactive console when the Agent itself
  // uses piped stdio. All dynamic values are data, never PowerShell source.
  const launcher = [
    "$ErrorActionPreference = 'Stop'",
    'if ([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { exit 1 }',
    "$p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -WindowStyle Normal -PassThru -ArgumentList @('-NoLogo', '-NoProfile', '-EncodedCommand', '" + encodeCommand(prompt) + "')",
    "if ($p.Id -gt 0) { Write-Output 'started' }",
  ].join('\n');
  const result = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(launcher)], {
    windowsHide: true, timeout: 10000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
  return result.status === 0 && result.stdout?.trim() === 'started';
}
