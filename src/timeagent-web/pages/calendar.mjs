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
  select,
} from '../components/ui.mjs';
import { listEvents } from '../shared/timeagent.mjs';
import { addMinutes, weeklyRuleWindows } from '../shared/timeagent-model.mjs';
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
const fullCalendarViews = { day: 'timeGridDay', week: 'timeGridWeek', month: 'dayGridMonth' };

function calendarEntries(state, ui) {
  const window = range(ui.anchor, ui.view);
  const entries = listEvents(state, window)
    .filter(event => showsType(ui.filter, calendarCategory(state, event).key))
    .map(event => ({
      id: event.id, title: event.title, allDay: Boolean(event.allDay),
      start: event.allDay ? event.start.slice(0, 10) : event.start,
      end: event.allDay ? event.end.slice(0, 10) : event.end,
      classNames: ['workbench-event', calendarCategory(state, event).color],
      extendedProps: { record: event },
    }));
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

function mountBrowserCalendar(node, state, ui, onCreate) {
  if (!node) return null;
  if (!globalThis.FullCalendar?.Calendar) {
    node.textContent = '日历组件未能加载，请刷新页面。';
    return null;
  }
  // TimeAgent stores Shanghai wall times. UTC mode preserves those clock labels in any browser time zone.
  const calendar = new globalThis.FullCalendar.Calendar(node, {
    locale: 'zh-cn', timeZone: 'UTC', firstDay: 1,
    initialDate: ui.anchor, initialView: fullCalendarViews[ui.view],
    now: () => new Date(Date.now() + 8 * 3600000),
    headerToolbar: false, height: ui.view === 'month' ? 'auto' : 'clamp(480px, 70vh, 780px)',
    fixedWeekCount: true, dayMaxEvents: 3, displayEventEnd: true, slotEventOverlap: false,
    slotDuration: '00:30', scrollTime: '07:45', slotLabelInterval: '01:00',
    allDayText: '全天', moreLinkText: count => '+' + count + ' 项',
    dayHeaderFormat: ui.view === 'month' ? { weekday: 'short' } : { weekday: 'short', day: 'numeric' },
    slotLabelFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    eventTimeFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    events: calendarEntries(state, ui),
    dayHeaderDidMount({ el, date }) {
      if (ui.view !== 'month') dayLink(el.querySelector('.fc-col-header-cell-cushion'), dateKey(date));
    },
    dayCellDidMount({ el, date }) {
      if (ui.view === 'month') dayLink(el.querySelector('.fc-daygrid-day-number'), dateKey(date));
    },
    dateClick({ dateStr, allDay, jsEvent }) {
      if (jsEvent.target.closest('[data-act], .fc-event, a[href]')) return;
      onCreate(allDay ? dateStr.slice(0, 10) + 'T00:00' : dateStr.slice(0, 16), allDay);
    },
    eventDidMount({ el, event }) {
      const entry = event.extendedProps.record;
      if (!entry) {
        el.title = event.title;
        return;
      }
      const title = entry.title + ' · ' + pretty(entry.start) + '–' + pretty(entry.end);
      el.title = title;
      el.setAttribute('aria-label', title);
      el.dataset.act = 'event';
      el.dataset.id = entry.seriesId || entry.id;
      el.dataset.occ = entry.start;
      el.href = '#calendar';
    },
  });
  calendar.render();
  return calendar;
}

function miniMonth(anchor, today) {
  const month = anchor.slice(0, 7);
  const start = monday(month + '-01');
  const days = Array.from({ length: 42 }, (_, i) => shift(start, i));
  while (days.at(-7).slice(0, 7) > month) days.splice(-7);
  return `<section class="panel mini-calendar"><header><h2>${anchor.slice(0, 4)} 年 ${Number(anchor.slice(5, 7))} 月</h2><div>${iconBtn('prev', '上个月', 'left', 'data-period="month"')}${iconBtn('next', '下个月', 'right', 'data-period="month"')}</div></header>
    <div class="mini-days">${['一','二','三','四','五','六','日'].map(d => `<span>${d}</span>`).join('')}
    ${days.map(d => `<button type="button" class="${d.slice(0, 7) !== month ? 'outside' : ''} ${d === anchor ? 'current' : ''}" data-act="pick-day" data-date="${d}" aria-label="${d}${d === today ? '，今天' : ''}" aria-pressed="${d === anchor}"${d === today ? ' aria-current="date"' : ''}>${Number(d.slice(8))}</button>`).join('')}</div></section>`;
}

function typeFilters(state, filter) {
  const referenced = new Set(state.events.map(event => event.categoryId));
  const filters = [
    ...calendarTypes.map(([key, label]) => ({ key, label, color: variants[key] })),
    ...(state.categories || []).filter(c => !c.archived || referenced.has(c.id))
      .map(c => ({ key: c.id, label: c.name + (c.archived ? '（已归档）' : ''), color: c.color }))
  ];
  return `<section class="panel plan-types"><header class="type-filter-head"><h2>日程类型</h2><a href="#customize" class="text-link" aria-label="管理自定义日程类型">管理</a></header><fieldset><legend class="sr-only">显示的日程类型</legend>
    ${filters.map(({key, label, color}) => `<label><i class="category-swatch ${esc(color)}"></i><span>${esc(label)}</span><input type="checkbox" value="${esc(key)}" data-calendar-type ${showsType(filter, key) ? 'checked' : ''}></label>`).join('')}
  </fieldset></section>`;
}
function calendarPage(state, ui) {
  const { anchor, view, filter } = ui;
  const { start, end } = range(anchor, view);
  const title =
    view === 'day'
      ? `${md(anchor)} · ${dayName(anchor)}`
      : view === 'month'
        ? `${anchor.slice(0, 4)} 年 ${Number(anchor.slice(5, 7))} 月`
        : `${md(start)} — ${md(shift(end, -1))}`;
  const matches = ui.search
    ? listEvents(state, { start, end }).filter(
        (e) =>
          showsType(filter, calendarCategory(state, e).key) &&
          [e.title, e.location, calendarCategory(state, e).label].some((x) =>
            String(x || '')
              .toLowerCase()
              .includes(ui.search.toLowerCase())
          )
      )
    : [];
  const views = Object.entries({day:'日', week:'周', month:'月'}).map(([key, label]) =>
    `<button data-act="view" data-view="${key}" aria-pressed="${view === key}" class="${view === key ? 'selected' : ''}">${label}</button>`).join('');
  const fileActions = [['import','导入 ICS','upload'],['export','导出 ICS','download']].map(([key, label, icon]) =>
    `<button type="button" class="btn small" data-act="${key}" aria-label="${label}" title="${label}">${ico(icon,16)}<span>${label}</span></button>`).join('');
  const search = `<div class="search-results">${matches.length ? matches.map(e =>
    `<button class="list-line" data-act="event" data-id="${esc(e.seriesId || e.id)}" data-occ="${esc(e.start)}">${pill(calendarCategory(state, e).label, calendarCategory(state, e).color)}<strong>${esc(e.title)}</strong><span>${pretty(e.start)}</span></button>`).join('') : empty('没有匹配的日程')}</div>`;
  return `<div class="calendar-workspace"><div class="calendar-body"><section class="panel calendar-sheet">
    <div class="calendar-commandbar">
      <div class="calendar-range"><div class="calendar-period"><h2>${title}</h2><small>北京时间</small></div>
        <div class="calendar-navigation">${iconBtn('prev','上一段日期','left')}${action('today','今天','','small')}${iconBtn('next','下一段日期','right')}</div>
      </div>
      <div class="segmented" role="group" aria-label="日历视图">${views}</div>
    </div>
      <div class="calendar-lookup"><label class="search-input">${ico('search',16)}<input type="search" aria-label="搜索当前视图日程" data-search placeholder="搜索当前视图" value="${esc(ui.search)}"></label>
      <div class="calendar-lookup-actions">${action('free','查询空闲','clock','small')}
        <div class="calendar-exchange">${fileActions}</div>
      </div></div>
  <div data-calendar-content>${ui.search ? search : '<div class="browser-calendar-scroll"><div class="browser-calendar" data-browser-calendar data-view-kind="' + view + '" aria-label="北京时间日历"></div></div>'}</div>
    </section><aside class="calendar-side">${miniMonth(anchor,state.today)}${typeFilters(state, filter)}</aside></div></div>`;
}
function eventTimeFields(start, end, allDay) {
  if (!allDay) return field('开始时间', 'start', 'datetime-local', start, 'required') + field('结束时间', 'end', 'datetime-local', end, 'required');
  const lastDay = end && end.endsWith('T00:00') && end > start ? shift(end, -1) : end.slice(0, 10);
  return field('开始日期', 'start', 'date', start.slice(0, 10), 'required') + field('结束日期（含当天）', 'end', 'date', lastDay, 'required');
}

function formEventRange(form) {
  const { start, end, allDay } = form.elements;
  if (!allDay.checked) return { start: start.value, end: end.value, allDay: false };
  return { start: start.value && start.value + 'T00:00', end: end.value && shift(end.value, 1) + 'T00:00', allDay: true };
}

function toggleAllDay(form) {
  const { start, end, allDay } = form.elements;
  const from = start.value, to = end.value;
  form.querySelector('[data-event-times]').innerHTML = allDay.checked
    ? eventTimeFields(from, to, true)
    : eventTimeFields(from && from + 'T10:00', to && to + 'T11:00', false);
}

function eventForm(state, anchor, event, slotStart, allDay = false) {
  const e = event || {
    title: '',
    start: slotStart ?? anchor + 'T10:00',
    end: slotStart ? addMinutes(slotStart, allDay ? 1440 : 60) : anchor + 'T11:00',
    allDay,
    type: 'personal',
    repeat: 'none',
    fixed: true,
  };
  const options = Object.fromEntries(calendarTypes.filter(([key]) => key !== 'focus'));
  for (const category of state.categories || []) {
    if (!category.archived || category.id === e.categoryId) options[category.id] = category.name;
  }
  return `<form data-form="event" data-id="${esc(event?.id || '')}">${field('日程名称', 'title', 'text', e.title, 'required maxlength="180" autofocus')}${field('地点', 'location', 'text', e.location || '', 'maxlength="180"')}<label class="check-field"><input type="checkbox" name="allDay" ${e.allDay ? 'checked' : ''}>全天</label><div class="form-grid" data-event-times>${eventTimeFields(e.start, e.end, e.allDay)}</div><div class="form-grid">${select('类型', 'type', options, e.categoryId || e.type)}${select('重复', 'repeat', { none: '不重复', daily: '每天', weekly: '每周' }, e.repeat || 'none')}</div><label class="field" data-repeat-field ${!e.repeat || e.repeat === 'none' ? 'hidden' : ''}>重复截止日期<input type="date" name="until" value="${esc(e.until || '')}"></label><label class="check-field"><input type="checkbox" name="fixed" ${e.fixed ? 'checked' : ''}>固定安排</label><div class="event-conflicts" role="status"></div>${event?.repeat && e.repeat !== 'none' ? '<p class="hint">修改与删除将应用到整个重复系列。</p>' : ''}<div class="form-error" role="alert"></div><div class="form-actions">${event ? action('delete-event', '删除日程', 'trash', 'danger', `data-id="${esc(e.id)}"`) : ''}<span></span>${action('cancel', '取消')}<button class="btn primary">保存日程</button></div></form>`;
}
export { calendarPage, mountBrowserCalendar, eventForm, formEventRange, toggleAllDay };
