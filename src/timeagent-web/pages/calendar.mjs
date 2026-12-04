import {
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
  calendarCategory,
  variants,
  action,
  iconBtn,
  empty,
  pill,
  field,
} from '../components/ui.mjs';
import { calendarBooks, isWritableCalendar, listEvents } from '../shared/timeagent.mjs';
import { addMinutes, epoch, MINUTE, weeklyRuleWindows } from '../shared/timeagent-model.mjs';
function range(anchor, view) {
  if (view === 'day') return { start: anchor, end: shift(anchor, 1) };
  if (view === 'month') {
    const d = dt(anchor);
    d.setUTCDate(1);
    const start = monday(dateKey(d));
    return { start, end: shift(start, 42) };
  }
  const start = monday(anchor);
  return { start, end: shift(start, 7) };
}
const calendarTypes = Object.entries(typeNames).filter(([type]) => type !== 'task');
const showsType = (filter, type) => filter === 'all' || filter === type || (Array.isArray(filter) && filter.includes(type));
const calendarColors = ['#4276c9', '#a4518b', '#288263', '#bc7326', '#8060b5', '#338590', '#b95450'];
const providerNames = { local:'工作台', 'icloud-calendar':'iCloud', 'google-calendar':'Google 日历', demo:'示例' };

function calendarSources(state, ui) {
  const catalog = calendarBooks(state);
  const hidden = new Set(ui.hiddenCalendars || []);
  const byId = new Map();
  const groups = new Map();
  for (const item of catalog) {
    if (!groups.has(item.provider)) groups.set(item.provider, []);
    groups.get(item.provider).push(item);
  }
  for (const group of groups.values()) {
    for (const item of group) {
      const peers = group.filter(other => other.name === item.name && other.id !== item.id);
      const shortId = item.id.slice(-6);
      const suffix = peers.some(other => other.id.endsWith(shortId)) ? item.id : shortId;
      const label = peers.length ? item.name + ' · ' + suffix : item.name;
      let hash = 0;
      for (const char of item.id) hash = (31 * hash + char.charCodeAt(0)) >>> 0;
      byId.set(item.id, { label, color: calendarColors[hash % calendarColors.length] });
    }
  }
  function visibleSource(event) {
    const ids = event.calendarIds?.length ? event.calendarIds : [event.calendarId || 'local'];
    for (const id of ids) {
      const sourceId = byId.has(id) ? id : 'local';
      if (!hidden.has(sourceId)) return byId.get(sourceId);
    }
    return undefined;
  }
  return { groups, byId, hidden, visibleSource };
}

const fullCalendarViews = { day: 'timeGridDay', week: 'timeGridWeek', month: 'dayGridMonth' };
const firstDate = '1900-01-01';
const lastDate = '2199-12-31';
function queryRange({start, end}) {
  return { start: start < firstDate ? firstDate : start, end: end > lastDate ? lastDate + 'T23:59' : end };
}

function calendarEntries(state, ui) {
  const window = queryRange(range(ui.anchor, ui.view));
  const sources = calendarSources(state, ui);
  const entries = [];
  for (const event of listEvents(state, window)) {
    const source = sources.visibleSource(event);
    const category = calendarCategory(state, event);
    if (!source || !showsType(ui.filter, category.key)) continue;
    entries.push({
      id: event.id, title: event.title, allDay: Boolean(event.allDay),
      start: event.allDay ? event.start.slice(0, 10) : event.start,
      end: event.allDay ? event.end.slice(0, 10) : event.end,
      classNames: ['workbench-event', category.color],
      extendedProps: { record: event, source },
    });
  }
  if (sources.hidden.has('local')) return entries;
  for (const rule of weeklyRuleWindows(state, window)) {
    entries.push({
      title: '留空 · ' + rule.ruleName, start: rule.start, end: rule.end,
      classNames: ['workbench-rule'], url: '#rules',
    });
  }
  return entries;
}

function dayLink(link, date) {
  if (!link) return;
  link.dataset.act = 'pick-day';
  link.dataset.date = date;
  link.href = '#calendar';
  link.setAttribute('aria-label', date + '，打开日视图');
}

function bindCalendarControls(board) {
  if (!board || board.dataset.keysReady) return;
  board.dataset.keysReady = 'true';
  board.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const key = event.key;
    const target = event.target;
    if (key === ' ' && target.matches('a.workbench-event[data-act="event"]')) {
      event.preventDefault();
      if (!event.repeat) target.click();
      return;
    }
    const views = target.closest('.segmented');
    if (views && ['ArrowLeft','ArrowRight','Home','End'].includes(key)) {
      const buttons = [...views.querySelectorAll('button')];
      const index = buttons.indexOf(target);
      if (index < 0) return;
      event.preventDefault();
      const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1
        : (index + (key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
      if (next !== index) buttons[next].click();
      return;
    }
    const dates = target.closest('.mini-days, .calendar-week-strip');
    const date = target.dataset.date;
    if (!dates || !date) return;
    const weekday = (new Date(date + 'T12:00Z').getUTCDay() + 6) % 7;
    const offsets = {ArrowLeft:-1,ArrowRight:1,Home:-weekday,End:6-weekday};
    const mini = dates.classList.contains('mini-days');
    if (mini) Object.assign(offsets,{ArrowUp:-7,ArrowDown:7});
    if (!Object.hasOwn(offsets,key)) return;
    event.preventDefault();
    const next = shift(date, offsets[key]);
    if (next < firstDate || next > lastDate) return;
    let group = dates;
    const selector = 'button[data-date="' + next + '"]';
    if (mini && !group.querySelector(selector)) {
      board.querySelector('[data-period="mini-month"][data-act="' + (next < date ? 'prev' : 'next') + '"]')?.click();
      group = document.querySelector('.calendar-window .mini-days');
    }
    const button = group?.querySelector(selector);
    if (button && !button.disabled) {
      group.querySelector('button[tabindex="0"]')?.setAttribute('tabindex','-1');
      button.tabIndex = 0;
      button.focus({preventScroll:true});
    }
  });
  board.addEventListener('click', event => {
    if (event.detail || !event.target.closest('[data-act="pick-day"],[data-act="locate-event"]')) return;
    const mini = !!event.target.closest('.mini-days');
    queueMicrotask(() => {
      if (board.isConnected) return;
      const day = document.querySelector('.calendar-window');
      const selector = mini && !day?.querySelector('.calendar-side')?.hidden ? '.mini-days .current'
        : matchMedia('(max-width: 700px)').matches ? '.calendar-week-strip [aria-pressed="true"]' : '.calendar-period h1';
      day?.querySelector(selector)?.focus({preventScroll:true});
    });
  });
}

function bindDayOverflow(popover, trigger) {
  const close = popover.querySelector('.fc-popover-close');
  if (!close || !trigger?.button) return;
  popover.setAttribute('role','dialog');
  close.setAttribute('role','button');
  close.setAttribute('aria-label','关闭更多日程');
  close.tabIndex = 0;
  close.addEventListener('click', () => trigger.button.focus({preventScroll:true}));
  popover.addEventListener('keydown', event => {
    if (event.key !== 'Escape' && !(event.target === close && ['Enter',' '].includes(event.key))) return;
    event.preventDefault();
    event.stopPropagation();
    close.click();
  });
  if (trigger.keyboard) close.focus({preventScroll:true});
}

// FullCalendar is in UTC so its ISO strings use the same wall clock as the saved campus events.
function calendarWallTime(value) {
  return value.length === 10 ? value + 'T00:00' : value.slice(0, 16);
}

function bindDaySwipe(body, release) {
  if (!body) return;
  let start;
  body.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    if (event.touches.length !== 1 || event.target.closest('.fc-event, a, button, .fc-timegrid-axis')) {
      start = null;
      return;
    }
    start = { id:touch.identifier, x:touch.clientX, y:touch.clientY, scrolled:false,
      edge:touch.clientX < 32 || touch.clientX > window.innerWidth - 32 };
  }, { passive:true });
  body.addEventListener('touchmove', event => {
    if (!start || event.touches.length !== 1) { start = null; return; }
    const touch = event.touches[0];
    const dy = Math.abs(touch.clientY - start.y), dx = Math.abs(touch.clientX - start.x);
    if (dy > 16 && dy > dx) start.scrolled = true;
  }, { passive:true });
  body.addEventListener('touchend', event => {
    const point = start;
    start = null;
    if (!point || event.touches.length) return;
    const touch = Array.from(event.changedTouches).find(t => t.identifier === point.id);
    if (!touch) return;
    const dx = touch.clientX - point.x, dy = Math.abs(touch.clientY - point.y);
    if (!point.scrolled && Math.abs(dx) < 12 && dy < 12) return;
    const horizontal = !point.edge && !point.scrolled && Math.abs(dx) >= 64 && Math.abs(dx) > dy * 1.7;
    if (!horizontal) { release(event,0); return; }
    if (event.cancelable) event.preventDefault();
    release(event, dx < 0 ? 1 : -1);
  }, { capture:true, passive:false });
  body.addEventListener('touchcancel', event => { start = null; release(event,0); }, { capture:true, passive:true });
}

let previousCalendarViewport;
function mountBrowserCalendar(node, state, ui, onCreate, onReschedule, onNavigateDay) {
  if (node || ui?.page === 'calendar') bindCalendarControls(node?.closest('.calendar-window') || document.querySelector('.calendar-window'));
  if (!node) return null;
  if (!globalThis.FullCalendar?.Calendar) {
    node.textContent = '日历组件未能加载，请刷新页面。';
    return null;
  }
  const desktop = !matchMedia('(pointer: coarse)').matches;
  const editableIds = new Set(state.events.filter(event => !event.readOnly && !event.taskId
    && (!event.repeat || event.repeat === 'none')).map(event => event.id));
  const entries = calendarEntries(state, ui).map(entry => ({
    ...entry, editable: desktop && !!onReschedule && editableIds.has(entry.extendedProps?.record?.id),
  }));
  let viewportKey = ui.view + '/' + ui.anchor;
  const viewport = previousCalendarViewport?.key === viewportKey ? previousCalendarViewport : null;
  const timeScroller = () => node.querySelector('.fc-timegrid-body')?.closest('.fc-scroller');
  const outerScroller = () => node.closest('.browser-calendar-scroll');
  let selectedGesture, overflowTrigger;
  function proposeMove({ event, revert }) {
    const { id, startStr, endStr, allDay } = event;
    revert();
    if (onReschedule && editableIds.has(id) && startStr && endStr)
      onReschedule(id, { start: calendarWallTime(startStr), end: calendarWallTime(endStr), allDay });
  }
  const now = new Date(Date.now() + 8 * 3600000);
  const initialHour = ui.view === 'day' && ui.anchor === state.today ? Math.max(0, now.getUTCHours() - 1) : 7;
  const focusTime = ui.calendarFocusTime;
  const locateTime = ui.view === 'day' && /^([01]\d|2[0-3]):[0-5]\d$/.test(focusTime || '');
  const scrollTime = locateTime
    ? String(Math.max(0,Number(focusTime.slice(0,2)) - 1)).padStart(2,'0') + ':' + focusTime.slice(3)
    : String(initialHour).padStart(2,'0') + ':00';
  ui.calendarFocusTime = '';
  const calendar = new globalThis.FullCalendar.Calendar(node, {
    locale: 'zh-cn', timeZone: 'UTC', firstDay: 1,
    initialDate: ui.anchor, initialView: fullCalendarViews[ui.view],
    validRange: { start: '1900-01-01', end: '2200-01-01' },
    now: () => new Date(Date.now() + 8 * 3600000),
    headerToolbar: false, height: ui.view === 'month' ? 'auto' : 'var(--calendar-grid-height,clamp(460px,72vh,800px))',
    dayHeaders: ui.view !== 'day', fixedWeekCount: true, dayMaxEvents: 3,
    displayEventEnd: ui.view !== 'month', slotEventOverlap: false,
    slotMinTime: '00:00', slotMaxTime: '24:00', slotDuration: '00:30', snapDuration: '00:15',
    scrollTime, slotLabelInterval: '01:00', nowIndicator: true,
    selectable: desktop, selectMirror: true, selectMinDistance: 6, eventDragMinDistance: 6,
    eventResizableFromStart: true, allDayMaintainDuration: true, forceEventDuration: true,
    allDayText: '全天', moreLinkText: count => '+' + count + ' 项',
    closeHint: '关闭更多日程', moreLinkHint: count => '查看另外 ' + count + ' 项日程',
    moreLinkClick({jsEvent}) {
      overflowTrigger = {button:jsEvent.target.closest('.fc-more-link'), keyboard:jsEvent.type === 'keydown' || jsEvent.detail === 0};
      return 'popover';
    },
    moreLinkDidMount({el}) { el.setAttribute('role','button'); el.setAttribute('aria-haspopup','dialog'); },
    dayHeaderFormat: ui.view === 'month' ? { weekday: 'short' } : { weekday: 'short', day: 'numeric' },
    dayHeaderContent({ date, text }) {
      if (ui.view !== 'week') return text;
      return { html: `<span class="fc-week-label">${dayName(dateKey(date))}</span><b class="fc-week-number">${date.getUTCDate()}</b>` };
    },
    slotLabelFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    eventTimeFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    events: entries,
    dayHeaderDidMount({ el, date }) {
      if (ui.view !== 'month') dayLink(el.querySelector('.fc-col-header-cell-cushion'), dateKey(date));
    },
    dayCellDidMount({ el, date }) {
      if (el.classList.contains('fc-popover')) bindDayOverflow(el,overflowTrigger);
      if (ui.view === 'month') dayLink(el.querySelector('.fc-daygrid-day-number'), dateKey(date));
    },
    dateClick({ dateStr, allDay, jsEvent }) {
      if (jsEvent.target.closest('[data-act], .fc-event, a[href]')) return;
      const start = calendarWallTime(dateStr);
      // A short mouse drag inside one cell can report both dateClick and select on the same release.
      setTimeout(() => {
        if (jsEvent !== selectedGesture && node.isConnected) onCreate(start, allDay);
      }, 0);
    },
    select({ startStr, endStr, allDay, jsEvent }) {
      selectedGesture = jsEvent;
      calendar.unselect();
      onCreate(calendarWallTime(startStr), allDay, calendarWallTime(endStr));
    },
    eventDrop: proposeMove,
    eventResize: proposeMove,
    eventContent({ event, view }) {
      if (view.type === 'dayGridMonth' || event.allDay || !event.end || event.end - event.start > 30 * 60000) return true;
      return {html: `<div class="fc-compact-event"><span class="fc-event-time">${esc(hm(event.startStr))}</span>
        <span class="fc-event-title">${esc(event.title)}</span></div>`};
    },
    viewWillUnmount() {
      previousCalendarViewport = { key: viewportKey, top: timeScroller()?.scrollTop ?? 0, left: outerScroller()?.scrollLeft ?? 0 };
    },
    eventDidMount({ el, event }) {
      const entry = event.extendedProps.record;
      if (!entry) {
        el.title = event.title;
        return;
      }
      const source = event.extendedProps.source;
      el.style.setProperty('--calendar-source-color', source.color);
      const title = entry.title + ' · ' + pretty(entry.start) + '–' + pretty(entry.end) + ' · ' + source.label;
      el.title = title;
      el.setAttribute('aria-label', title);
      el.setAttribute('role','button');
      el.setAttribute('aria-haspopup','dialog');
      el.dataset.act = 'event';
      el.dataset.id = entry.seriesId || entry.id;
      el.dataset.occ = entry.start;
      el.href = '#calendar';
    },
  });
  calendar.render();
  if (!desktop && ui.view === 'day' && onNavigateDay) {
    bindDaySwipe(node.querySelector('.fc-timegrid-body'), (event, offset) => {
      selectedGesture = event;
      if (!offset) return;
      const next = shift(ui.anchor,offset);
      if (next < firstDate || next > lastDate) return;
      // Let FullCalendar finish its touch release before replacing the active view.
      setTimeout(() => {
        if (!node.isConnected) return;
        viewportKey = 'day/' + next;
        onNavigateDay(offset);
      },0);
    });
  }
  if (viewport && !locateTime) {
    const scroller = timeScroller();
    if (scroller) scroller.scrollTop = viewport.top;
    const outer = outerScroller();
    if (outer) outer.scrollLeft = viewport.left;
  }
  return calendar;
}

function miniMonth(anchor, today, shownMonth) {
  const month = (shownMonth || anchor).slice(0, 7);
  const start = monday(month + '-01');
  const days = Array.from({ length: 42 }, (_, i) => shift(start, i));
  while (days.at(-7).slice(0, 7) > month) days.splice(-7);
  const tabDate = days.includes(anchor) ? anchor : month + '-01';
  return `<section class="mini-calendar"><header><h2>${month.slice(0, 4)} 年 ${Number(month.slice(5, 7))} 月</h2><div>${iconBtn('prev', '上个月', 'left', 'data-period="mini-month"' + (month === firstDate.slice(0,7) ? ' disabled' : ''))}${iconBtn('next', '下个月', 'right', 'data-period="mini-month"' + (month === lastDate.slice(0,7) ? ' disabled' : ''))}</div></header>
    <div class="mini-days" role="group" aria-label="选择日期，方向键移动">${['一','二','三','四','五','六','日'].map(d => `<span aria-hidden="true">${d}</span>`).join('')}
    ${days.map(d => `<button type="button" class="${d.slice(0, 7) !== month ? 'outside' : ''} ${d === anchor ? 'current' : ''}" data-act="pick-day" data-date="${d}" tabindex="${d === tabDate ? 0 : -1}" aria-label="${d}，${dayName(d)}${d === today ? '，今天' : ''}" aria-pressed="${d === anchor}"${d === today ? ' aria-current="date"' : ''}${d < firstDate || d > lastDate ? ' disabled' : ''}>${Number(d.slice(8))}</button>`).join('')}</div></section>`;
}

function typeFilters(state, filter) {
  const referenced = new Set(state.events.map(event => event.categoryId));
  const filters = [
    ...calendarTypes.map(([key, label]) => ({ key, label, color: variants[key] })),
    ...(state.categories || []).filter(c => !c.archived || referenced.has(c.id))
      .map(c => ({ key: c.id, label: c.name + (c.archived ? '（已归档）' : ''), color: c.color }))
  ];
  return `<section class="plan-types"><header class="type-filter-head"><h2>日程类型</h2><a href="#customize" class="text-link" aria-label="管理自定义日程类型">管理</a></header><fieldset><legend class="sr-only">显示的日程类型</legend>
    ${filters.map(({key, label, color}) => `<label class="${esc(color)}"><input type="checkbox" value="${esc(key)}" data-calendar-type ${showsType(filter, key) ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('')}
  </fieldset></section>`;
}

function sourceFilters(sources) {
  const { groups, byId, hidden } = sources;
  const showAll = [...byId.keys()].some(id => hidden.has(id))
    ? '<button type="button" class="text-link" data-act="show-all-calendars">显示全部</button>' : '';
  const sections = [...groups].map(([provider, items]) => {
    const heading = providerNames[provider];
    const rows = items.map(({id}) => {
      const { label, color } = byId.get(id);
      const only = byId.size > 1 ? `<button type="button" class="calendar-only" data-act="only-calendar" data-id="${esc(id)}" aria-label="只看${esc(label)}">只看</button>` : '';
      return `<div class="calendar-source-row"><label style="--mark:${color}"><input type="checkbox" data-calendar-source value="${esc(id)}"${hidden.has(id) ? '' : ' checked'}><span>${esc(label)}</span></label>${only}</div>`;
    }).join('');
    return `<fieldset><legend${heading ? '' : ' class="sr-only"'}>${esc(heading || '本地日历')}</legend>${rows}</fieldset>`;
  });
  return `<section class="plan-types calendar-sources" aria-label="我的日历"><header class="type-filter-head"><h2>我的日历</h2><button type="button" class="text-link calendar-new-book" data-act="new-calendar">${ico('plus',14)}新建日历本</button></header>${sections.join('')}${showAll}</section>`;
}

function weekStrip(state, anchor, filter, sources) {
  const start = monday(anchor);
  const events = listEvents(state, queryRange({start, end:shift(start, 7)}))
    .filter(event => sources.visibleSource(event) && showsType(filter, calendarCategory(state, event).key));
  const days = Array.from({length:7}, (_, i) => {
    const date = shift(start, i);
    const end = shift(date, 1) + 'T00:00';
    const busy = events.some(event => event.start < end && event.end > date + 'T00:00');
    const today = date === state.today;
    return `<button type="button" data-act="pick-day" data-date="${date}" tabindex="${date === anchor ? 0 : -1}" aria-pressed="${date === anchor}"${today ? ' aria-current="date"' : ''}${date < firstDate || date > lastDate ? ' disabled' : ''}
      aria-label="${date}，${dayName(date)}${today ? '，今天' : ''}${busy ? '，有日程' : ''}">
      <small>${dayName(date).slice(1)}</small><b>${Number(date.slice(8))}</b><i aria-hidden="true" class="${busy ? 'has-events' : ''}"></i></button>`;
  });
  return `<div class="calendar-week-strip" role="group" data-calendar-week-strip aria-label="选择本周日期">${days.join('')}</div>`;
}

function nearbyOccurrence(event, anchor) {
  if (event.repeat !== 'daily' && event.repeat !== 'weekly') return event;
  const first = event.start.slice(0,10);
  const pivot = anchor < first ? first : event.until && anchor > event.until ? event.until : anchor;
  // Every supported series has an occurrence within seven days of its active range's endpoints.
  const window = queryRange({ start: shift(pivot,-7), end: shift(pivot,8) });
  const occurrences = listEvents({ events:[event], blocks:[] },window);
  return occurrences.find(item => item.end > anchor + 'T00:00') || occurrences.at(-1);
}

function searchTime(event) {
  const fullDate = value => value.slice(0,4) + '年' + md(value);
  const start = event.start.slice(0,10);
  const last = event.allDay ? shift(event.end,-1) : event.end.slice(0,10);
  if (event.allDay) return fullDate(start) + (last > start ? ' – ' + fullDate(last) : '') + ' · 全天';
  return fullDate(start) + ' ' + hm(event.start) + '–' + (last === start ? '' : fullDate(last) + ' ') + hm(event.end);
}

function calendarSearch(state, ui, window, sources) {
  const fold = text => String(text || '').normalize('NFKC').toLowerCase();
  const needle = fold(ui.search.trim());
  const matches = event => {
    const category = calendarCategory(state,event);
    return sources.visibleSource(event) && showsType(ui.filter,category.key) &&
      [event.title,event.location,category.label].some(value => fold(value).includes(needle));
  };
  const events = state.events.filter(matches);
  const blocks = state.blocks.filter(matches);
  const current = listEvents({events,blocks},queryRange(window));
  const visible = new Set(current.map(event => event.seriesId || event.id));
  const other = [...events,...blocks].filter(event => !visible.has(event.id))
    .map(event => nearbyOccurrence(event,ui.anchor)).filter(Boolean);
  const pivot = ui.anchor + 'T00:00';
  other.sort((a,b) => {
    const pastA = a.end <= pivot, pastB = b.end <= pivot;
    if (pastA !== pastB) return pastA ? 1 : -1;
    return pastA ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start);
  });
  function group(label, items) {
    if (!items.length) return '';
    const rows = items.map(event => {
      const category = calendarCategory(state,event);
      const source = sources.visibleSource(event);
      const when = searchTime(event);
      const date = event.start.slice(0,10);
      return `<div class="calendar-search-row"><button type="button" class="list-line" data-act="event" data-id="${esc(event.seriesId || event.id)}"
        data-occ="${esc(event.start)}" aria-label="${esc('查看' + event.title + '，' + when)}">
        ${pill(category.label,category.color)}<span class="search-copy"><strong>${esc(event.title)}</strong>
        <small class="search-place">${esc(source.label)}${event.location ? ' · ' + esc(event.location) : ''}</small></span><span class="search-when">${esc(when)}</span></button>
        <button type="button" class="btn small search-locate" data-act="locate-event" data-date="${esc(date)}" ${event.allDay ? '' : `data-time="${esc(hm(event.start))}"`}
          aria-label="${esc('定位' + event.title + '，' + date)}">${ico('calendar',14)}定位</button></div>`;
    }).join('');
    return `<section><h3>${label} · ${items.length}</h3>${rows}</section>`;
  }
  const groups = group('当前视图',current) + group('其他日期',other);
  return `<div class="search-results" aria-label="日历搜索结果">${groups || empty('没有匹配的日程','可更换关键词，或调整已勾选的日历和日程类型。')}</div>`;
}

function calendarPage(state, ui) {
  const { anchor, view, filter } = ui;
  const { start, end } = range(anchor, view);
  const last = shift(end, -1);
  const year = view === 'week' && start.slice(0, 4) !== last.slice(0, 4)
    ? `${start.slice(0,4)} – ${last.slice(0,4)} 年` : `${anchor.slice(0,4)} 年`;
  const title = view === 'day' ? md(anchor) : view === 'month' ? `${Number(anchor.slice(5,7))}月`
    : `${md(start)} – ${start.slice(0,7) === last.slice(0,7) ? Number(last.slice(8)) + '日' : md(last)}`;
  const sideOpen = ui.calendarSideOpen !== false;
  const views = Object.entries({day:'日', week:'周', month:'月'}).map(([key, label]) =>
    `<button type="button" data-act="view" data-view="${key}" tabindex="${view === key ? 0 : -1}" aria-pressed="${view === key}" class="${view === key ? 'selected' : ''}">${label}</button>`).join('');
  const fileActions = [['import','导入 ICS','upload'],['export','导出 ICS','download']].map(([key, label, icon]) =>
    `<button type="button" class="btn small" data-act="${key}" aria-label="${label}" title="${label}">${ico(icon,16)}<span>${label}</span></button>`).join('');
  const sources = calendarSources(state, ui);
  const search = ui.search.trim() ? calendarSearch(state,ui,{start,end},sources) : '';
  const allHidden = [...sources.byId.keys()].every(id => sources.hidden.has(id));
  const periodName = {day:'天',week:'周',month:'月'}[view];
  return `<div class="calendar-workspace"><div class="calendar-window">
    <header class="calendar-commandbar">
      <div class="calendar-heading">${iconBtn('calendar-sidebar',sideOpen ? '收起日历侧栏' : '展开日历侧栏','sidebar',`aria-controls="calendar-side" aria-expanded="${sideOpen}"`)}
        <div class="calendar-period"><small>${year}</small><h1 tabindex="-1" aria-label="日历，${year}${title}${view === 'day' ? '，' + dayName(anchor) : ''}">${title}${view === 'day' ? `<span>${dayName(anchor)}</span>` : ''}</h1></div>
      </div>
      <div class="calendar-navigation" role="group" aria-label="切换日历日期">${iconBtn('prev','上一' + periodName,'left',start <= firstDate ? 'disabled' : '')}${action('today','今天','','small')}${iconBtn('next','下一' + periodName,'right',last >= lastDate ? 'disabled' : '')}</div>
      <div class="segmented" role="group" aria-label="日历视图">${views}</div>
      <button type="button" class="btn primary calendar-add" data-act="new-event" aria-label="新建日程" aria-haspopup="dialog">${ico('plus',17)}<span>新建日程</span></button>
    </header>
    <div class="calendar-body" data-side-open="${sideOpen}">
      <aside class="calendar-side" id="calendar-side"${sideOpen ? '' : ' hidden'}>${miniMonth(anchor,state.today,ui.miniMonth)}${sourceFilters(sources)}${typeFilters(state, filter)}
        <label class="calendar-jump"><span>前往日期</span><input type="date" aria-label="前往日期" data-calendar-jump min="${firstDate}" max="${lastDate}" value="${esc(anchor)}"></label>
      </aside>
      ${sideOpen ? '<button type="button" class="calendar-scrim" data-act="calendar-sidebar" aria-label="关闭日历侧栏"></button>' : ''}
      <section class="calendar-sheet" aria-label="日历视图内容">
        <div class="calendar-lookup"><label class="search-input">${ico('search',15)}<input type="search" aria-label="在所选日历中搜索日程、地点或类型" data-search placeholder="搜索日程、地点或类型" value="${esc(ui.search)}"></label>
          <div class="calendar-lookup-actions"><small class="calendar-zone">北京时间</small>${action('free','查询空闲','clock','small')}
            <details class="calendar-more"><summary aria-label="更多日历操作" title="更多日历操作"><svg aria-hidden="true" width="20" height="16" viewBox="0 0 20 16" fill="currentColor"><circle cx="3" cy="8" r="1.55"/><circle cx="10" cy="8" r="1.55"/><circle cx="17" cy="8" r="1.55"/></svg></summary><div class="calendar-exchange"><small class="calendar-menu-zone">北京时间（GMT+8）</small>${fileActions}</div></details>
          </div></div>
        ${view === 'day' ? weekStrip(state, anchor, filter, sources) : ''}
        ${allHidden ? '<p class="calendar-selection-note" role="status">当前没有勾选日历。可在侧栏选择要显示的日历。</p>' : ''}
        <div data-calendar-content>${search || '<div class="browser-calendar-scroll"><div class="browser-calendar" data-browser-calendar data-view-kind="' + view + '" aria-label="北京时间日历"></div></div>'}</div>
      </section>
    </div></div></div>`;
}
function eventTimeFields(start, end, allDay) {
  const bounds = allDay ? `min="${firstDate}" max="${lastDate}" required` : `min="${firstDate}T00:00" max="${lastDate}T23:59" required`;
  if (!allDay) return field('开始时间', 'start', 'datetime-local', start, bounds) + field('结束时间', 'end', 'datetime-local', end, bounds);
  const lastDay = end && end.endsWith('T00:00') && end > start ? shift(end, -1) : end.slice(0, 10);
  return field('开始日期', 'start', 'date', start.slice(0, 10), bounds) + field('结束日期（含当天）', 'end', 'date', lastDay, bounds);
}

function formEventRange(form) {
  const { start, end, allDay } = form.elements;
  if (!allDay.checked) return { start: start.value, end: end.value, allDay: false };
  return { start: start.value && start.value + 'T00:00', end: end.value && shift(end.value, 1) + 'T00:00', allDay: true };
}

function toggleAllDay(form) {
  const { start, end, allDay } = form.elements;
  const from = start.value, to = end.value;
  const times = form.querySelector('[data-event-times]');
  if (allDay.checked) {
    if (from && to) {
      form.dataset.timedStart = from.slice(11);
      form.dataset.timedEnd = to.slice(11);
      form.dataset.endsAtMidnight = String(to.endsWith('T00:00') && to > from);
    }
    times.innerHTML = eventTimeFields(from, to, true);
  } else {
    const endDate = to && form.dataset.endsAtMidnight === 'true' ? shift(to,1) : to;
    const timedStart = from && from + 'T' + (form.dataset.timedStart || '09:00');
    const timedEnd = endDate && endDate + 'T' + (form.dataset.timedEnd || '10:00');
    times.innerHTML = eventTimeFields(timedStart, timedStart && timedEnd && timedEnd <= timedStart ? addMinutes(timedStart,60) : timedEnd, false);
  }
}

const durationPresets = [[30,'30 分钟'],[60,'1 小时'],[120,'2 小时']];
const boundEditors = new WeakSet();

function durationText(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '—';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  return [days && days + ' 天', hours && hours + ' 小时', minutes % 60 && minutes % 60 + ' 分钟'].filter(Boolean).join(' ');
}

function syncEventEditor(form) {
  const {start,end,allDay} = formEventRange(form);
  const minutes = start && end ? (epoch(end) - epoch(start)) / MINUTE : NaN;
  const summary = form.querySelector('[data-duration-summary]');
  if (summary) summary.textContent = durationText(minutes);
  const presets = form.querySelector('[data-duration-presets]');
  if (presets) {
    presets.hidden = allDay;
    for (const button of presets.querySelectorAll('button')) {
      const preset = Number(button.dataset.eventDuration);
      button.setAttribute('aria-pressed',String(preset === minutes));
      button.disabled = allDay || !start || !form.elements.start.validity.valid || addMinutes(start,preset) > form.elements.end.max;
    }
  }
  form.dataset.eventColor = form.elements.type.selectedOptions[0]?.dataset.color || 'blue';
}

function bindEventEditor(form) {
  if (boundEditors.has(form)) return;
  boundEditors.add(form);
  const modifier = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl';
  form.querySelector('[type="submit"]').title = '保存日程（' + modifier + ' + Enter）';
  form.addEventListener('focusin', event => {
    if (event.target.name) form.dataset.lastField = event.target.name;
  });
  form.addEventListener('click', event => {
    const button = event.target.closest('[data-event-duration]');
    if (!button || button.disabled || form.elements.allDay.checked) return;
    const start = form.elements.start;
    if (!start.value || !start.validity.valid) return;
    form.elements.end.value = addMinutes(start.value,Number(button.dataset.eventDuration));
    form.elements.end.dispatchEvent(new Event('input',{bubbles:true}));
  });
}

function editorSelect(label,icon,name,items,selected) {
  return `<label class="field editor-field"><span>${ico(icon,15)}${label}</span><select name="${name}">
    ${items.map(([value,text,color]) => `<option value="${esc(value)}" ${color ? `data-color="${esc(color)}"` : ''} ${value === selected ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
}

function eventForm(state, anchor, event, slotStart, allDay = false, slotEnd, hiddenCalendars = []) {
  const start = slotStart || anchor + 'T09:00';
  const e = event || {
    title: '',
    start,
    end: slotEnd || addMinutes(start, allDay ? 1440 : 60),
    allDay,
    type: 'personal',
    repeat: 'none',
    fixed: true,
  };
  const options = calendarTypes.filter(([key]) => key !== 'focus' || e.type === 'focus').map(([key,name]) => [key,name,variants[key]]);
  for (const category of state.categories || []) {
    if (!category.archived || category.id === e.categoryId) options.push([category.id,category.name,category.color]);
  }
  const type = e.categoryId || e.type;
  const color = options.find(([value]) => value === type)?.[2] || 'blue';
  const writable = calendarBooks(state).filter(book => isWritableCalendar(book,state));
  const visible = writable.filter(book => !hiddenCalendars.includes(book.id));
  const target = event ? event.calendarId || 'local' : visible.find(book => book.id === 'local')?.id || visible[0]?.id || 'local';
  const destinations = writable.map(book => [book.id,book.name + (book.provider === 'demo' ? '（示例）' : '')]);
  const minutes = (epoch(e.end) - epoch(e.start)) / MINUTE;
  return `<form class="calendar-editor" data-form="event" data-id="${esc(event?.id || '')}" data-event-color="${esc(color)}" ${slotEnd ? 'data-manual-end="true"' : ''}>
    <div class="editor-fields">
      <label class="editor-title"><span class="editor-label">日程名称</span><input type="text" name="title" value="${esc(e.title)}" placeholder="添加日程名称" required maxlength="180" autofocus></label>
      <section class="editor-time" aria-label="日程时间"><div class="editor-time-head">
        <div>${ico('clock',17)}<strong>时间</strong><small>北京时间</small></div>
        <label class="editor-switch"><span>全天</span><input type="checkbox" name="allDay" ${e.allDay ? 'checked' : ''}></label></div>
        ${event?.repeat && e.repeat !== 'none' ? '<p class="editor-series-note">下方显示首场的起止时间，修改或删除会应用到整组重复日程。</p>' : ''}
        <div class="editor-time-fields" data-event-times>${eventTimeFields(e.start,e.end,e.allDay)}</div>
        <div class="editor-duration"><span>时长 <output data-duration-summary>${durationText(minutes)}</output></span>
          <div class="editor-presets" role="group" aria-label="快捷时长" data-duration-presets ${e.allDay ? 'hidden' : ''}>
            ${durationPresets.map(([value,label]) => `<button type="button" data-event-duration="${value}" aria-pressed="${minutes === value}">${label}</button>`).join('')}</div>
        </div></section>
      <div class="event-conflicts" role="status"></div>
      ${editorSelect('保存到日历本','calendar','calendarId',destinations,target)}
      <label class="field editor-field editor-location"><span>${ico('pin',15)}地点</span><input type="text" name="location" value="${esc(e.location)}" maxlength="180" placeholder="添加地点或会议链接"></label>
      <div class="editor-options">${editorSelect('日程类型','layers','type',options,type)}
        ${editorSelect('重复','reset','repeat',[['none','不重复'],['daily','每天'],['weekly','每周']],e.repeat || 'none')}</div>
      <label class="field editor-field" data-repeat-field ${!e.repeat || e.repeat === 'none' ? 'hidden' : ''}><span>${ico('calendar',15)}重复截止日期</span><input type="date" name="until" value="${esc(e.until)}" min="${firstDate}" max="${lastDate}"></label>
      <label class="editor-switch editor-fixed"><span>${ico('shield',16)}固定安排</span><input type="checkbox" name="fixed" ${e.fixed ? 'checked' : ''}></label>
    </div>
    <footer class="editor-footer"><div class="form-error" role="alert"></div><div class="form-actions">
      ${event ? action('delete-event','删除日程','trash','danger',`data-id="${esc(e.id)}"`) : ''}<span></span>${action('cancel','取消')}
      <button type="submit" class="btn primary" aria-keyshortcuts="Control+Enter Meta+Enter">${ico('check',16)}保存日程</button></div></footer></form>`;
}
export { calendarPage, mountBrowserCalendar, eventForm, formEventRange, toggleAllDay, bindEventEditor, syncEventEditor };
