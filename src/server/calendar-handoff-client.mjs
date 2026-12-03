export async function beginCalendarSession() {
  const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket');
  if (ticket === null) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error('连接页已失效，请让 Agent 重新打开。');
  const response = await fetch('/api/onboarding/calendar/icloud/session', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { Authorization: 'TimeAgent-Calendar ' + ticket },
  });
  if (!response.ok) throw new Error('此连接页已使用或过期，请让 Agent 重新打开。');
}
