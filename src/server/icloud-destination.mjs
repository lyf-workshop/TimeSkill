import { RequestError } from './workspace.mjs';

export function resolveIcloudCalendar(calendars, { calendarId, calendarName }) {
  if (calendarId) {
    const calendar = calendars.find(item => item.id === calendarId);
    if (!calendar) throw new RequestError('找不到此编号对应的目标日历，请重新查询。', 409);
    if (calendarName !== undefined && calendar.name !== calendarName)
      throw new RequestError('指定的日历名称和编号不匹配，请按用户原话重新选择。', 409);
    return calendar;
  }
  if (!calendarName) throw new RequestError('请提供用户点名的日历名称，或已确认的精确日历编号。');
  const matches = calendars.filter(item => item.name === calendarName);
  if (!matches.length) throw new RequestError('没有与指定名称完全匹配的日历，请查询当前账户的日历。', 409);
  if (matches.length > 1) throw new RequestError('存在同名日历，请列出候选供用户区分，再使用选定的日历编号。', 409);
  return matches[0];
}
