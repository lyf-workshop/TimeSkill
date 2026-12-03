import { catalogNameKey, identifier, invalid } from './timeagent-model.mjs';

export function savePlanningRule(state, args) {
  const previous = args.id && state.planningRules.find(rule => rule.id === args.id);
  if (args.id && !previous) invalid('未找到排程规则。',404);
  if (previous && Object.keys(args).length === 1) invalid('请选择要修改的规则属性。');
  if (previous && args.kind && args.kind !== previous.kind) invalid('已有规则的类型不能更改。');
  const kind = args.kind ?? previous?.kind;
  if (!kind) invalid('请选择排程规则类型。');
  const name = (args.name ?? previous?.name ?? '').trim();
  if (!name) invalid('请填写规则名称。');
  const rule = {id:previous?.id ?? identifier('rule'),name,kind,enabled:args.enabled ?? previous?.enabled ?? true};
  if (kind === 'weekly_block') {
    if (args.keywords || args.minutes !== undefined) invalid('每周留空规则仅接受星期和起止时间。');
    const days = args.weekdays ?? previous?.weekdays;
    const startTime = args.startTime ?? previous?.startTime, endTime = args.endTime ?? previous?.endTime;
    if (!days?.length || !startTime || !endTime || startTime >= endTime)
      invalid('请选择星期和同一天内有效的起止时间。');
    Object.assign(rule,{weekdays:[...new Set(days)].sort((a,b) => a-b),startTime,endTime});
  } else {
    if (args.weekdays || args.startTime || args.endTime) invalid('连续专注偏好仅接受关键词和时长。');
    const terms = args.keywords ?? previous?.keywords;
    const minutes = args.minutes ?? previous?.minutes;
    if (!terms?.length || !minutes || terms.some(keyword => !keyword.trim()))
      invalid('请填写有效的关键词和连续专注分钟数。');
    const unique = new Map(terms.map(term => [catalogNameKey(term),term.trim()]));
    Object.assign(rule,{keywords:[...unique.values()],minutes});
  }
  const same = state.planningRules.find(item => catalogNameKey(item.name) === catalogNameKey(name));
  if (same && same.id !== previous?.id) {
    if (!previous && JSON.stringify({...rule,id:same.id}) === JSON.stringify(same)) return {rule:same,created:false};
    invalid('已有同名规则，请使用其 ID 修改或另选名称。',409);
  }
  if (previous) state.planningRules[state.planningRules.indexOf(previous)] = rule;
  else state.planningRules.push(rule);
  return {rule,created:!previous};
}
