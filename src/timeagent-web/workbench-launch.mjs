const ticketPattern = /^[A-Za-z0-9_-]{43}$/;
let pending;
export let launchNotice = '';

export function hasLaunchTicket() { return Boolean(pending); }
export function clearLaunchTicket() { pending = undefined; }

function launchTarget(fragment) {
  const match = fragment.match(/^#open-(calendar|workbench)=([^&]*)(?:&view=(approvals(?:\/[\w-]{1,80})?|connections(?:\/[a-z][a-z-]{0,39})?))?$/);
  if (!match || (match[3] && match[1] !== 'workbench')) return;
  return {destination: match[3] || (match[1] === 'calendar' ? 'calendar' : 'home'), ticket: match[2]};
}

function readLogin(value) {
  const input = value.trim();
  if (ticketPattern.test(input)) return { destination: location.hash === '#calendar' ? 'calendar' : 'home', ticket: input };
  let address;
  try { address = new URL(input); } catch {}
  if (!address || address.origin !== location.origin || address.username || address.password || address.pathname !== '/')
    throw new Error('请粘贴这份工作台的完整登录链接，或 Agent 给你的 43 位一次性登录码。');
  const target = launchTarget(address.hash);
  if (!target || !ticketPattern.test(target.ticket)) throw new Error('链接缺少完整的登录信息。请从 Agent 的原消息复制完整链接或一次性登录码。');
  return target;
}

export async function enterWorkbench(value) {
  if (value) pending = readLogin(value);
  if (!pending) throw new Error('请粘贴 Agent 给你的登录链接或一次性登录码。');
  let response;
  try {
    response = await fetch('/api/workbench/calendar-launch/redeem', {
      method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
      cache: 'no-store', priority: 'high', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: pending.ticket }),
    });
  } catch {
    throw new Error('暂时连不上工作台。请检查网络后再点一次。');
  }
  if (response.status === 401) {
    clearLaunchTicket();
    throw new Error('这条登录链接已使用或已过期。请向 Agent 要一条新链接。');
  }
  if (!response.ok) throw new Error(response.status === 403 ? '登录请求未通过，请用系统浏览器打开完整链接。' : '工作台暂时无法登录，请稍后重试。');
  const destination = pending.destination;
  clearLaunchTicket();
  launchNotice = '';
  return destination;
}

// Run before the dashboard loads so a short-lived ticket can be exchanged promptly.
async function redeemLaunch() {
  if (!/^#open-(calendar|workbench)=/.test(location.hash)) return;
  const launch = launchTarget(location.hash);
  const page = launch?.destination || 'home';
  const ticket = launch?.ticket;
  history.replaceState(history.state, '', location.pathname + location.search + '#' + page);
  const workspace = new URLSearchParams(location.search).get('workspace');
  if (document.querySelector('meta[name=timeagent-mode]')?.content !== 'personal' || ['demo', 'browser'].includes(workspace)) return;
  if (!ticketPattern.test(ticket)) {
    launchNotice = '链接中的登录信息不完整。请从 Agent 的原消息复制完整链接或登录码。';
    return false;
  }
  pending = { destination: page, ticket };
  if (/MicroMessenger/i.test(navigator.userAgent) && location.protocol === 'https:') {
    // The temporary-access meta tag may follow this async script in the head.
    if (document.readyState === 'loading') await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    if (document.querySelector('meta[name=timeagent-access]')?.content === 'temporary') return;
  }
  if (document.prerendering) await new Promise(resolve => document.addEventListener('prerenderingchange', resolve, { once: true }));
  try { await enterWorkbench(); return true; }
  catch (error) { launchNotice = error.message; return false; }
}

export const workbenchLaunch = redeemLaunch();
