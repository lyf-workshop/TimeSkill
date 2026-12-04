const glyphs = {
  home: 'M3 10.5 12 3l9 7.5M5.5 9v11h5v-6h3v6h5V9',
  flask: 'M9 3h6m-5 0v6L4 19a1.4 1.4 0 0 0 1.2 2h13.6A1.4 1.4 0 0 0 20 19L14 9V3M7.5 14h9',
  activity: 'M4 5v15h17M8 15v-3m5 3V8m5 7V4',
  sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M9 4v16',
  campus: 'm2 8 10-5 10 5-10 5z M6 10v6c3 4 9 4 12 0v-6M22 8v7',
  sunrise: 'M2 18h20M4 21h16M6 16a6 6 0 0 1 12 0M12 3v3M2 11l2 1M20 12l2-1M5 6l2 2m10 0 2-2',
  crescent: 'M19 14a8 8 0 0 1-9-10 8.5 8.5 0 1 0 9 10zM18 3v4m-2-2h4',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  calendar: 'M4 5h16v16H4z M8 3v5m8-5v5M4 11h16',
  tasks: 'M8 5h11v16H5V7M9 3h6v4H9z M8 13l2 2 4-4',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  flow: 'M4 5h6v6H4z M14 14h6v6h-6z M7 11v5h7 M10 8h7v6',
  history: 'M3 10a9 9 0 1 1 1 7M3 4v6h6 M12 7v5l3 2',
  plug: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4',
  plus: 'M12 5v14M5 12h14',
  left: 'm14 5-7 7 7 7',
  right: 'm10 5 7 7-7 7',
  arrow: 'M4 12h15m-5-5 5 5-5 5',
  moon: 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12z',
  sun: 'M12 3v2m0 14v2M3 12h2m14 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  terminal: 'M3 4h18v16H3z M7 9l3 3-3 3m6 0h4',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2',
  pin: 'M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 0 1 14 0z M14 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  arrowUp: 'M6 18 18 6M8 6h10v10',
  warn: 'M12 3 2 20h20zM12 8v5m0 3v.2',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
  check: 'm4 12 5 5L20 6',
  reset: 'M3 10a9 9 0 1 1 1 7M3 4v6h6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 17v4h16v-4',
  close: 'm5 5 14 14M19 5 5 19',
  menu: 'M3 6h18M3 12h18M3 18h18',
  layers: 'm12 3 10 5-10 5L2 8z M2 12l10 5 10-5M2 16l10 5 10-5',
  copy: 'M8 8h13v13H8z M16 8V3H3v13h5',
  book: 'M3 5c3-1 6 0 9 2 3-2 6-3 9-2v14c-3-1-6 0-9 2-3-2-6-3-9-2zM12 7v14',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 7 7',
  shield: 'm12 3 8 3v6c0 5-5 8-8 10-3-2-8-5-8-10V6z M8 12l3 3 5-6',
  bolt: 'M13 2 4 14h7l-1 8 10-13h-7z',
  link: 'm10 14 4-4m-5 7-2 2a4 4 0 0 1-5-5l5-5a4 4 0 0 1 5 0m0 6a4 4 0 0 0 5 0l5-5a4 4 0 0 0-6-6l-2 2',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5m-3-14-4 18',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  edit: 'm4 16 11-11 4 4L8 20H4zM13 7l4 4',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 8 0 0 1 16 0v2',
  sliders: 'M3 6h7m4 0h7M3 17h11m4 0h3M10 3v6m4 5v6',
  inbox: 'm3 13 4-9h10l4 9v6H3z M3 13h5l2 3h4l2-3h5',
};
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
function ico(name, size = 18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${glyphs[name] || glyphs.clock}"/></svg>`;
}
const shortDays = ['日', '一', '二', '三', '四', '五', '六'];
const dt = (s) => new Date(String(s).slice(0, 10) + 'T12:00:00Z');
const dateKey = (d) => d.toISOString().slice(0, 10);
const shift = (s, n) => {
  const d = dt(s);
  d.setUTCDate(d.getUTCDate() + n);
  return dateKey(d);
};
const monday = (s) => shift(s, -((dt(s).getUTCDay() + 6) % 7));
const md = (s, zero = false) =>
  !s
    ? '—'
    : zero
      ? String(s).slice(5, 10).replace('-', '/')
      : Number(s.slice(5, 7)) + '月' + Number(s.slice(8, 10)) + '日';
const dayName = (s) => '周' + shortDays[dt(s).getUTCDay()];
const hm = (s) => String(s ?? '').slice(11, 16);
const pretty = (s) => (s ? `${md(s)} ${hm(s)}`.trim() : '—');
const typeNames = {
  course: '课程',
  meeting: '组会',
  sport: '运动',
  exam: '考试',
  personal: '个人',
  focus: '学习',
  task: '学习',
};
const priorities = { high: '高优先', medium: '中优先', low: '低优先' };
const variants = {
  course: 'blue',
  meeting: 'purple',
  sport: 'green',
  exam: 'rose',
  personal: 'ochre',
  focus: 'cyan',
  task: 'cyan',
};
function calendarCategory(state, event) {
  const category = event.categoryId && (state.categories || []).find(item => item.id === event.categoryId);
  if (category) return { key: category.id, label: category.name, color: category.color };
  return { key: event.type, label: typeNames[event.type] || '日程', color: variants[event.type] || 'ochre' };
}
const pill = (value, tone = 'neutral') => `<span class="tag ${esc(tone)}">${esc(value)}</span>`;
const action = (name, label, icon = '', cls = '', attrs = '') =>
  `<button type="button" class="btn ${cls}" data-act="${name}" ${attrs}>${icon ? ico(icon, 16) : ''}${esc(label)}</button>`;
const iconBtn = (name, label, icon, attrs = '') =>
  `<button type="button" class="icon-btn" title="${esc(label)}" aria-label="${esc(label)}" data-act="${name}" ${attrs}>${ico(icon, 17)}</button>`;
const empty = (label, sub = '') =>
  `<div class="empty">${ico('inbox', 24)}<strong>${esc(label)}</strong>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`;
const json = (value) => esc(JSON.stringify(value, null, 2));
const jump = (page, text, icon = 'right') =>
  `<a href="#${page}" class="text-link">${esc(text)}${ico(icon, 14)}</a>`;
function field(label, name, type, value = '', attrs = '') {
  return `<label class="field">${esc(label)}<input name="${esc(name)}" type="${esc(type)}" value="${esc(value)}" ${attrs}></label>`;
}
function select(label, name, options, value) {
  return `<label class="field">${esc(label)}<select name="${esc(name)}">${Object.entries(options)
    .map(([v, l]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`)
    .join('')}</select></label>`;
}
function toast(message, action) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  if (!action) {
    toast.timer = setTimeout(() => (el.hidden = true), 4000);
    return;
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'toast-action';
  button.textContent = action.label;
  button.addEventListener('click', () => {
    el.hidden = true;
    el.replaceChildren();
    action.run();
  }, {once:true});
  el.append(button);
}
export {
  calendarCategory,
  esc,
  ico,
  dt,
  dateKey,
  shift,
  monday,
  md,
  dayName,
  hm,
  pretty,
  typeNames,
  priorities,
  variants,
  pill,
  action,
  iconBtn,
  empty,
  json,
  jump,
  field,
  select,
  toast,
};
