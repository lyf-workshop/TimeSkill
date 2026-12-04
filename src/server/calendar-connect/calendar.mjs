import { beginCalendarSession } from './handoff.mjs';

const el = id => document.getElementById(id);
let attempt;
let hasSavedAccount;
let canSkip = false;
let busy = false;

async function api(action, data) {
  const response = await fetch('/api/onboarding/calendar/icloud/' + action, {
    method: data ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    ...(data && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '本机连接暂时不可用，请重试。');
  return result;
}
function show(id, intro) {
  for (const panel of ['saved', 'credentials', 'selection', 'completion', 'locked']) el(panel).hidden = panel !== id;
  el('skip').hidden = !canSkip || !['saved', 'credentials', 'selection'].includes(id);
  el('intro').textContent = intro;
  el('message').textContent = '';
}
function firstStep() {
  attempt = undefined;
  el('password').value = '';
  if (hasSavedAccount) show('saved', '本机已保存 Apple 授权，可以直接读取日历列表。');
  else show('credentials', '在这台电脑上验证一次，以后可以直接问 Agent 自己的安排。');
}
function showResult(result) {
  if (result.status === 'connected') {
    attempt = undefined;
    el('credentials').reset();
    el('choices').replaceChildren();
    show('completion', '已连接「' + result.calendarName + '」' + (result.readOnly ? '（只读）' : '') + '。');
    el('message').textContent = '已从 Apple 核对未来 24 小时的 ' + result.next24Hours + ' 条安排，连接已保存到本机。';
    return;
  }
  if (result.status !== 'choose-calendar' || !result.calendars?.length) throw new Error('没有收到可选日历，请重试。');
  attempt = result.attempt;
  el('password').value = '';
  const choices = [{ index: '*', name: '全部日历（汇总读取）' }, ...result.calendars];
  el('choices').replaceChildren(...choices.map(calendar => {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio'; radio.name = 'calendar'; radio.value = calendar.index; radio.required = true;
    label.append(radio, calendar.name + (calendar.readOnly ? '（只读）' : ''));
    return label;
  }));
  show('selection', '已从 Apple 读取到以下日历。选定后，下次会自动沿用。');
}
async function submit(action, data, trigger) {
  if (busy) return;
  busy = true;
  trigger?.setAttribute('aria-busy','true');
  document.querySelectorAll('button').forEach(button => { button.disabled = true; });
  el('message').textContent = action === 'skip' ? '' : action === 'discover' ? '正在向 Apple 读取日历…' : '正在验证所选日历…';
  try {
    const result = await api(action, data);
    if (action === 'skip' && result.ok) {
      el('credentials').reset();
      el('choices').replaceChildren();
      attempt = undefined;
      show('completion', '已跳过本次授权。Agent 可以按工作台已有记录继续。');
    } else showResult(result);
  }
  catch (error) { el('message').textContent = error.message; }
  finally {
    busy = false;
    document.querySelectorAll('button').forEach(button => { button.disabled = false; });
    trigger?.removeAttribute('aria-busy');
    if (document.activeElement === document.body) {
      const next = trigger && !trigger.closest('[hidden]') ? trigger :
        document.querySelector('#selection:not([hidden]) input') || document.querySelector('main > a.help-link');
      next?.focus({preventScroll:true});
    }
  }
}
el('reuse').onclick = event => submit('discover', { saved: true }, event.currentTarget);
el('skip').onclick = event => submit('skip', {}, event.currentTarget);
el('switch').onclick = () => { show('credentials', '输入要连接的 Apple 账户。'); el('email').focus(); };
el('back').onclick = firstStep;
el('credentials').onsubmit = event => {
  event.preventDefault();
  void submit('discover', { email: el('email').value.trim(), password: el('password').value }, event.submitter);
};
el('selection').onsubmit = event => {
  event.preventDefault();
  const selected = el('selection').querySelector('input:checked');
  if (selected && attempt) void submit('select', { attempt, ...(selected.value === '*' ? { scope: 'all' } : { index: Number(selected.value) }) }, event.submitter);
};
try {
  await beginCalendarSession();
  ({ hasSavedAccount, canSkip = false } = await api('status'));
  firstStep();
} catch (error) {
  show('locked', error.message || '请从 Agent 重新打开此页，或先解锁个人工作台。');
}
