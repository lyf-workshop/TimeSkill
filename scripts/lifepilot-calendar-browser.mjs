import { ensureOnboardingService } from './lifepilot-onboarding.mjs';
import { openDesktopUrl } from './lifepilot-local-window.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareCalendarHandoff, progressPath, registerPath } from '../src/server/calendar-handoff.mjs';

export async function openCalendarBrowser({ client = 'codex', wait = false, service = ensureOnboardingService, open = openDesktopUrl,
  verify = async () => (await import('./lifepilot-connect-calendar.mjs')).defaultCalendarStatus({ requestedProvider: 'icloud', client }) } = {}) {
  const { url, settings } = await service();
  const { ticket, authorization } = prepareCalendarHandoff(client, settings.workbenchToken);
  const response = await fetch(new URL(registerPath, url), {
    method: 'POST', redirect: 'error', headers: { Authorization: authorization }, signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return null;
  const target = new URL('/calendar-connect/', url);
  target.hash = 'ticket=' + ticket;
  if (!await open(target.href)) return null;
  if (wait) {
    const deadline = Date.now() + 20 * 60_000;
    try {
      while (Date.now() < deadline) {
        const result = await fetch(new URL(progressPath, url), { method: 'POST', redirect: 'error',
          headers: { Authorization: authorization }, signal: AbortSignal.timeout(3000) });
        if (!result.ok) break;
        const { progress } = await result.json();
        if (progress === 'saved') return await verify();
        if (progress === 'skipped') return { status: 'skipped', message: '用户这次跳过手机日历授权。请按已有工作台记录继续，并说明可核对的范围。' };
        await delay(1500);
      }
    } catch {
      return { status: 'unverified', message: '本机连接页已打开，暂未取得核验结果。请只读检查已选日历的状态。' };
    }
    return { status: 'unverified', message: '本次等待已结束。请先检查现有连接状态，仍未授权时可重新打开连接页。' };
  }
  return { status: 'awaiting-authorization', message: '已打开本机日历连接页。在页面里完成授权后，即可继续刚才的安排。' };
}
