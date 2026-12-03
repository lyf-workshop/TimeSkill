import assert from 'node:assert/strict';
import test from 'node:test';
import {createState, runScenario, runTool} from '../../src/shared/timeagent.mjs';

const day = '2027-03-10'; // Wednesday, Beijing time
const at = time => day + 'T' + time;
const blank = () => createState({sample: false, today: day});
const call = (state, tool, args = {}) => runTool(state, tool, args, {source: '规则验收', now: day + 'T00:00:00Z'});
const hard = {name: '周三晚排练', kind: 'weekly_block', weekdays: [3], startTime: '18:00', endTime: '21:00'};
const focus = {name: '代码专注', kind: 'focus_preference', keywords: ['代码', '编程'], minutes: 90};
const makeTask = (state, title, estimateMinutes, due) => call(state,'create_task',{title, estimateMinutes, dueAt:at(due)});
const occupy = (state, start, end) => call(state,'create_event',{title:'固定安排', start:at(start), end:at(end)}).state;
const plan = (state, from) => call(state,'plan_tasks',{from:at(from)});
const times = blocks => blocks.map(({start,end,minutes}) => ({start,end,minutes}));

test('weekly rules reserve only specified evenings without synthetic events, and disabling restores ordinary plans', () => {
  const task = makeTask(blank(),'论证材料',90,'21:00');
  const baseline = plan(task.state,'16:00');
  const rule = call(baseline.state,'save_planning_rule',hard);
  assert.deepEqual(rule.state.blocks,baseline.state.blocks);
  assert.equal(rule.result.rule.enabled,true);
  const next = plan(rule.state,'16:00');
  assert(next.result.blocks.length > 0);
  assert(next.result.blocks.every(block => block.end <= at('18:00')));
  assert(next.result.ruleNotes.some(note => note.ruleId === rule.result.rule.id && note.status === 'excluded'));
  const lookup = (state, day) => call(state,'find_free_time',{start:day+'T17:00',end:day+'T22:00',minutes:60}).result;
  const nextWeek = '2027-03-17';
  assert.deepEqual(times(lookup(rule.state,nextWeek).slots), [
    {start:nextWeek+'T17:00',end:nextWeek+'T18:00',minutes:60},
    {start:nextWeek+'T21:00',end:nextWeek+'T22:00',minutes:60},
  ]);
  const nextDay = '2027-03-18';
  assert.deepEqual(lookup(rule.state,nextDay).slots.map(slot => slot.minutes), [300]);
  assert.equal(call(rule.state,'list_events',{start:nextWeek,end:nextDay}).result.events.length,0);
  const conflicts = call(rule.state,'check_conflicts',{start:nextWeek+'T19:00',end:nextWeek+'T20:00'}).result;
  assert(conflicts.ruleWindows.some(window => window.ruleId === rule.result.rule.id));
  assert.equal(conflicts.events.length,0);
  const off = call(next.state,'save_planning_rule',{id:rule.result.rule.id,enabled:false});
  assert.deepEqual(times(plan(off.state,'16:00').result.blocks),times(baseline.result.blocks));
  assert.equal(lookup(off.state,nextWeek).slots[0].minutes,300);
  const undo = call(off.state,'undo_action',{id:off.entry.id});
  assert.equal(undo.state.planningRules[0].enabled,true);
});

test('title and unfinished subtask matches select an available continuous 90-minute window; unmatched work uses ordinary allocation', () => {
  const calendar = occupy(blank(),'18:30','20:00');
  for (const [title, subtask] of [['改进编程实现',null], ['实验报告','整理代码']]) {
    let work = makeTask(calendar,title,90,'20:30');
    if (subtask) work = call(work.state,'save_subtasks',{id:work.result.task.id,subtasks:[{title:subtask,minutes:90}]});
    const assigned = call(work.state,'save_planning_rule',focus);
    const result = plan(assigned.state,'16:00').result;
    assert.deepEqual(times(result.blocks),[{start:at('17:00'),end:at('18:30'),minutes:90}]);
    assert(result.ruleNotes.some(note => note.status === 'met' && note.taskId === work.result.task.id));
  }
  const unrelated = makeTask(calendar,'检查报告文献',90,'20:30');
  const withRule = call(unrelated.state,'save_planning_rule',focus);
  const original = plan(unrelated.state,'16:00').result;
  const result = plan(withRule.state,'16:00').result;
  assert.deepEqual(times(result.blocks), times(original.blocks));
  assert(result.blocks.every(block => block.minutes <= 60));
  assert(!result.ruleNotes.some(note => note.taskId === unrelated.result.task.id));
  const steps = call(withRule.state,'save_subtasks',{id:unrelated.result.task.id,subtasks:[
    {title:'编程记录',minutes:30,done:true},{title:'整理参考资料',minutes:90,done:false}
  ]});
  const pending = plan(steps.state,'16:00').result;
  assert(pending.blocks.every(block => block.minutes <= 60));
  assert(!pending.ruleNotes.some(note => note.taskId === unrelated.result.task.id));
});

test('matched tasks split around fixed events only when needed and explain shorter work or missing capacity', () => {
  let calendar = occupy(blank(),'18:45','19:00');
  calendar = call(calendar,'save_planning_rule',focus).state;
  const work = makeTask(calendar,'代码走查',90,'19:45');
  const result = plan(work.state,'18:00').result;
  assert.deepEqual(result.blocks.map(block => block.minutes),[45,45]);
  assert.equal(result.unscheduled.length,0);
  const note = result.ruleNotes.find(note => note.taskId === work.result.task.id);
  assert.equal(note.status,'split');
  assert(note.message.trim());
  const noRoom = plan(occupy(work.state,'18:00','19:45'),'18:00').result;
  assert.equal(noRoom.unscheduled.find(item => item.taskId === work.result.task.id).remainingMinutes,90);
  assert(noRoom.ruleNotes.find(item => item.status === 'unscheduled').message.trim());
  const small = makeTask(calendar,'代码格式检查',30,'19:45');
  const shorter = plan(small.state,'18:00').result;
  assert.deepEqual(shorter.blocks.map(block => block.minutes), [30]);
  assert(shorter.ruleNotes.some(item => item.taskId === small.result.task.id && item.status === 'short_task'));
});

test('older workspaces initialize empty rules and invalid rule edits leave saved policies intact', () => {
  const old = blank();
  delete old.planningRules;
  assert.deepEqual(call(old,'list_planning_rules').result.rules,[]);
  const saved = call(old,'save_planning_rule',hard);
  assert.equal(saved.state.planningRules.length,1);
  for (const invalid of [
    {...hard,weekdays:[]}, {...hard,weekdays:[0]}, {...hard,startTime:'20:00',endTime:'20:00'},
    {...focus,keywords:[]}, {...focus,minutes:0},
  ]) {
    assert.throws(() => call(saved.state,'save_planning_rule',invalid),error => error.status === 400);
  }
  assert.equal(saved.state.planningRules.length,1);
  const edited = call(saved.state,'save_planning_rule',{id:saved.result.rule.id,startTime:'17:30'});
  assert.equal(edited.result.rule.startTime,'17:30');
  assert.equal(edited.result.rule.endTime,'21:00');
  assert.deepEqual(edited.result.rule.weekdays,[3]);
});

test('automatic meeting and replanning scenarios suggest another time for weekly holds while explicit event entry remains available', () => {
  const state = call(blank(),'save_planning_rule',hard).state;
  for (const scene of ['meeting','conflict','replan']) {
    const run = runScenario(state,scene,{start:at('19:00'),minutes:45});
    assert.equal(run.state.events.length,0,scene);
    assert(run.result.alternatives?.length > 0,scene);
    assert(run.result.alternatives.every(slot => slot.end <= at('18:00') || slot.start >= at('21:00')));
  }
  const booked = call(state,'create_event',{title:'排练实况',start:at('19:00'),end:at('20:00')});
  assert.equal(booked.result.event.title,'排练实况');
});
