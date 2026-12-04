import { addMinutes, changedItems, dateTime, epoch, freeWindows, invalid, listEvents, MINUTE, shiftDay, wall } from './timeagent-model.mjs';

const fieldTime = (key,label,value) => ({key,label,type:'datetime-local',value});
const fieldMinutes = (key,label,value,max = 600) => ({key,label,type:'number',value,min:1,max});
const pretty = value => value.replace('T',' ');
const prompts = {
  meeting:p => '老师发来通知，' + pretty(p.start) + ' 开临时实验室组会，预计 ' + p.minutes + ' 分钟，帮我记进日历。',
  report:p => '实验报告要在 ' + pretty(p.dueAt) + ' 前交，大约需要 ' + p.minutes + ' 分钟。请拆解并安排到日历。',
  conflict:p => '老师临时约我在 ' + pretty(p.start) + ' 讨论 ' + p.minutes + ' 分钟。检查会不会撞课，并给出处理方案。',
  revision:p => '老师更新了论文阅读会通知，改到 ' + pretty(p.start) + '，时长 ' + p.minutes + ' 分钟。请修改原日程。',
  availability:p => '从 ' + pretty(p.start) + ' 到 ' + pretty(p.end) + '，有哪些至少连续 ' + p.minutes + ' 分钟的空闲时间？',
  replan:p => '我要在 ' + pretty(p.start) + ' 参加 ' + p.minutes + ' 分钟的志愿活动，帮我调整剩余学习任务。'
};

export function renderScenarioPrompt(id,params) {
  if (!Object.hasOwn(prompts,id)) invalid('找不到此体验场景。',404);
  return prompts[id](params);
}

export function planningStart(day, now = new Date()) {
  const campusTime = wall(now.getTime() + 480 * MINUTE);
  return campusTime.slice(0, 10) === day ? campusTime : day + 'T08:00';
}

export function scenarioCatalog(state) {
  const day = state.today, weekStart = shiftDay(day,-((new Date(epoch(day)).getUTCDay()+6)%7));
  const next = shiftDay(day,1), until = shiftDay(day,8);
  const slots = freeWindows(state,{start:day+'T13:00',end:until});
  const open = slots.find(s => s.end - s.start >= 60*MINUTE);
  const meeting = open ? wall(open.start) : next+'T17:00';
  const course = listEvents(state,{start:day,end:until,type:'course'})[0];
  const block = state.blocks.find(b => b.start >= day+'T08:00');
  const original = state.events.find(e => e.sourceKey === 'teacher:reading-seminar');
  const scenarios = [
    {id:'meeting',title:'临时组会',description:'把一条老师通知写入日历。',fields:[fieldTime('start','开始时间',meeting),fieldMinutes('minutes','组会时长（分钟）',45)]},
    {id:'report',title:'实验报告倒排',description:'拆解实验报告，按截止时间安排专注时段。',fields:[fieldTime('dueAt','提交截止',shiftDay(day,3)+'T18:00'),fieldMinutes('minutes','预计用时（分钟）',180,10080)]},
    {id:'conflict',title:'临时通知撞课',description:'识别已有安排，寻找可以改约的空档。',fields:[fieldTime('start','拟约时间',course?.start ?? next+'T09:00'),fieldMinutes('minutes','讨论时长（分钟）',60)]},
    {id:'revision',title:'老师修改通知',description:'按原通知标识找到日程并更新。',fields:[fieldTime('start','修改后的时间',original ? addMinutes(original.start,90) : next+'T18:30'),fieldMinutes('minutes','新时长（分钟）',50)]},
    {id:'availability',title:'寻找连续空档',description:'查询本周能够连续学习的空闲时间。',fields:[fieldTime('start','起始时间',weekStart+'T08:00'),fieldTime('end','结束时间',shiftDay(weekStart,6)+'T22:00'),fieldMinutes('minutes','最短空档（分钟）',120,840)]},
    {id:'replan',title:'临时活动重排',description:'添加临时活动，重新安排未完成任务。',fields:[fieldTime('start','活动时间',block?.start ?? next+'T16:00'),fieldMinutes('minutes','活动时长（分钟）',60)]}
  ];
  return scenarios.map(s => ({...s,prompt:renderScenarioPrompt(s.id,Object.fromEntries(s.fields.map(f => [f.key,f.value])))}));
}

export function executeScenario(initial,id,overrides,runTool) {
  const scenario = scenarioCatalog(initial).find(s => s.id === id);
  if (!scenario) invalid('找不到此体验场景。',404);
  const params = Object.fromEntries(scenario.fields.map(f => [f.key,overrides[f.key] ?? f.value]));
  for (const f of scenario.fields) {
    if (f.type === 'datetime-local') dateTime(params[f.key]);
    if (f.type === 'number') {
      params[f.key] = Number(params[f.key]);
      if (!Number.isInteger(params[f.key]) || params[f.key] < f.min || params[f.key] > f.max) invalid(f.label + '超出允许范围。');
    }
  }
  const trace = [];
  let state = initial;
  const invoke = (tool,args) => {
    const execution = runTool(state,tool,args,{source:'Skill Playground'});
    state = execution.state;
    trace.push({...execution.entry,result:execution.result});
    return execution.result;
  };
  const {start,minutes} = params;
  const end = start && id !== 'availability' ? addMinutes(start,minutes) : params.end;
  let result, decision;
  function writeEvent(sourceKey, title, type, location) {
    const prior = invoke('list_events',{start:initial.today,end:shiftDay(initial.today,120),sourceKey});
    // A notice can be moved outside the displayed horizon. The source key remains its identity.
    const existing = prior.events[0] ?? state.events.find(e => e.sourceKey === sourceKey);
    const fields = {title,type,start,end,location,sourceKey};
    return existing ? invoke('update_event',{id:existing.seriesId ?? existing.id,...fields}) : invoke('create_event',fields);
  }
  function alternatives(check,occupied) {
    const slots=invoke('find_free_time',{start,end:shiftDay(start.slice(0,10),7),minutes}).slots.slice(0,3);
    result={occupied,ruleWindows:check.ruleWindows,ruleNotes:check.ruleNotes,alternatives:slots};
    const clash=check.ruleWindows.length ? '命中每周留空规则「'+check.ruleWindows[0].ruleName+'」' : '与「'+occupied[0].title+'」时间重叠';
    decision=clash+'，保留原安排。'+(slots.length ? '已找到可改约的连续空档。' : '接下来七天没有满足时长的空档。');
  }
  if (id === 'meeting' || id === 'conflict') {
    const key = id === 'meeting' ? 'demo:incoming-lab' : 'demo:teacher-consult';
    const existing = state.events.find(e => e.sourceKey === key);
    const check = invoke('check_conflicts',{start,end,...(existing && {ignoreId:existing.id})});
    if (check.events.length || check.ruleWindows.length) {
      alternatives(check,check.events);
    } else {
      result = writeEvent(key,id === 'meeting' ? '临时实验室组会' : '导师答疑讨论','meeting','理科楼 B204');
      decision = '拟约时段可用，已将通知写入日历。';
    }
  } else if (id === 'revision') {
    const original = state.events.find(e => e.sourceKey === 'teacher:reading-seminar');
    const matches = invoke('list_events',{start:original?.start.slice(0,10) ?? initial.today,
      end:shiftDay(original?.start.slice(0,10) ?? initial.today,1),sourceKey:'teacher:reading-seminar'}).events;
    if (!matches.length) { result = {updated:false}; decision = '未找到原通知，请确认原日程后再修改。'; }
    else {
      const event = matches[0];
      const check = invoke('check_conflicts',{start,end,ignoreId:event.seriesId});
      if (check.ruleWindows.length) alternatives(check,check.events);
      else {
        result = invoke('update_event',{id:event.seriesId,start,end});
        decision = '已更新原通知对应的日程。' + (check.events.length ? '新时间与「' + check.events[0].title + '」重叠，需要协调。' : '新时间可用。');
      }
    }
  } else if (id === 'availability') {
    result = invoke('find_free_time',{start,end,minutes});
    decision = '已按课程、活动和专注时段计算，符合条件的连续空档有 ' + result.slots.length + ' 个。';
  } else if (id === 'report') {
    const sourceKey = 'demo:lab-report';
    const previous = invoke('list_tasks',{sourceKey}).tasks[0];
    const fields = {title:'大学物理实验报告',dueAt:params.dueAt,estimateMinutes:minutes,priority:'high',sourceKey};
    const {task} = previous ? invoke('update_task',{id:previous.id,...fields}) : invoke('create_task',fields);
    const names = ['整理实验数据','绘图与分析','撰写报告并校对'].slice(0,Math.min(3,minutes));
    const base = Math.floor(minutes/names.length);
    let remainder = minutes % names.length;
    const subtasks = names.map((title,index) => ({id:task.id+'-step-'+index,title,minutes:base+(remainder-- > 0 ? 1 : 0),
      done:task.subtasks.find(s => s.title === title)?.done ?? false}));
    invoke('save_subtasks',{id:task.id,subtasks});
    result = invoke('plan_tasks',{from:planningStart(initial.today)});
    const missing = result.unscheduled.find(x => x.taskId === task.id);
    decision = '已拆为 ' + names.length + ' 项工作。' + (missing ? '截止前还有 ' + missing.remainingMinutes + ' 分钟无法安排。' : '剩余工作均已排入截止前的空档。');
  } else {
    const check = invoke('check_conflicts',{start,end});
    const occupied=check.events.filter(e => !e.transparent && !e.taskId && e.sourceKey !== 'demo:volunteer');
    if (occupied.length || check.ruleWindows.length) {
      alternatives(check,occupied);
    } else {
      writeEvent('demo:volunteer','校园志愿活动','personal','学生活动中心');
      result = invoke('plan_tasks',{from:planningStart(initial.today)});
      decision = '已固定志愿活动时间，并重新计算剩余任务，' + result.changes.length + ' 条专注时段记录发生变化。';
    }
  }
  return {state,trace,decision,prompt:renderScenarioPrompt(id,params),diff:changedItems(initial,state),result};
}
