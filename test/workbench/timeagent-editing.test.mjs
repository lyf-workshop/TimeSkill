import test from 'node:test';
import assert from 'node:assert/strict';
import {createState,runTool,runScenario} from '../../src/shared/timeagent.mjs';
import {shortcutTemplates} from '../../src/shared/timeagent-shortcuts.mjs';

const date = '2027-03-01';
const now = '2027-02-28T10:00:00.000Z';
const empty = () => createState({sample:false,today:date});
const call = (state,tool,args) => runTool(state,tool,args,{now});

test('event and task edits merge independent fields and reject divergent changes at write time', () => {
  for (const [kind,fields,key,newValue] of [
    ['event',{start:date+'T11:00',end:date+'T12:00'},'location','图书馆'],
    ['task',{dueAt:date+'T18:00',estimateMinutes:60},'priority','high'],
  ]) {
    let outcome = call(empty(),'create_'+kind,{title:'原题',...fields});
    const original = outcome.result[kind], id = original.id;
    outcome = call(outcome.state,'update_'+kind,{id,title:'Agent 修改'});
    outcome = call(outcome.state,'update_'+kind,{id,[key]:newValue,expected:{[key]:original[key]}});
    assert.equal(outcome.result[kind].title,'Agent 修改');
    assert.equal(outcome.result[kind][key],newValue);
    assert.throws(() => call(outcome.state,'update_'+kind,{id,title:'不同修改',expected:{title:'原题'}}),
      error => error.status === 409 && error.state[kind+'s'][0].title === 'Agent 修改');
    assert.equal(call(outcome.state,'update_'+kind,{id,title:'Agent 修改',expected:{title:'原题'}}).entry.diff.length,0);
  }
});

test('checkbox changes recalculate once, keep incomplete tasks scheduled and undo all fields together', () => {
  const created = call(empty(),'create_task',{title:'旧名称',dueAt:date+'T16:00',estimateMinutes:60});
  const id = created.result.task.id;
  const split = call(created.state,'save_subtasks',{id,subtasks:[{id:'a',title:'上',minutes:30},{id:'b',title:'下',minutes:30}]});
  const initial = call(split.state,'plan_tasks',{from:date+'T08:00'}).state;
  assert.equal(initial.blocks.length,2);
  const changed = call(initial,'update_task',{id,title:'新名称',progress:100,completedSteps:[{id:'a',done:true}]});
  assert.equal(changed.entry.tool,'update_task');
  assert.equal(changed.result.task.progress,50);
  assert.deepEqual(changed.state.blocks,initial.blocks);
  const undone = call(changed.state,'undo_action',{id:changed.entry.id}).state;
  assert.deepEqual(undone.tasks,initial.tasks);
  assert.deepEqual(undone.blocks,initial.blocks);
  const finished = call(changed.state,'update_task',{id,completedSteps:[{id:'b',done:true}]});
  assert.equal(finished.result.task.progress,100);
  assert.equal(finished.state.blocks.length,0);
  assert.throws(() => call(initial,'update_task',{id,title:'不应保存',completedSteps:[{id:'已移除',done:true}]}),
    error => error.state.tasks[0].title === '旧名称');
});

test('undo cannot restore future focus blocks over completed tasks or a new weekly hold', () => {
  const fresh = call(empty(),'create_task',{title:'任务',dueAt:date+'T12:00',estimateMinutes:30});
  const planned = call(fresh.state,'plan_tasks',{from:date+'T10:00'});
  const rule = call(planned.state,'save_planning_rule',{name:'硬性留空',kind:'weekly_block',weekdays:[1],startTime:'08:00',endTime:'22:00'});
  const cleared = call(rule.state,'plan_tasks',{from:date+'T10:00'});
  assert.equal(cleared.state.blocks.length,0);
  assert.throws(() => call(cleared.state,'undo_action',{id:cleared.entry.id}),/原学习时段/);
  const released = call(cleared.state,'save_planning_rule',{id:rule.result.rule.id,enabled:false});
  const completed = call(released.state,'update_task',{id:fresh.result.task.id,progress:100});
  assert.throws(() => call(completed.state,'undo_action',{id:cleared.entry.id}),error =>
    error.status === 409 && error.state.blocks.length === 0 && error.state.tasks[0].progress === 100);
  assert.deepEqual(call(released.state,'undo_action',{id:cleared.entry.id}).state.blocks,planned.state.blocks);
});

test('template category and shortcut commit and undo as one operation, including failures', () => {
  const preset = shortcutTemplates[0];
  const args = {templateId:preset.id,name:preset.name,steps:preset.steps.map(step => step.anchor ? {...step,categoryId:'@create-debate'} : step)};
  const existing = call(empty(),'save_shortcut',{name:preset.name,steps:[preset.steps[0]]});
  assert.throws(() => call(existing.state,'save_shortcut',args),error => error.status === 409 && error.state.categories.length === 0);
  const saved = call(empty(),'save_shortcut',args);
  assert.equal(saved.state.categories.length,1);
  assert.equal(saved.result.shortcut.steps[0].categoryId,saved.state.categories[0].id);
  const undone = call(saved.state,'undo_action',{id:saved.entry.id}).state;
  assert.deepEqual([undone.categories.length,undone.shortcuts.length],[0,0]);
});

test('the volunteering scenario respects fixed focus events while generated task blocks remain movable', () => {
  const start = date+'T20:00', end = date+'T21:00';
  const fixed = call(empty(),'create_event',{title:'固定学习',type:'focus',start,end,fixed:true});
  assert.equal(runScenario(fixed.state,'replan',{start,minutes:60}).state.events.length,1);
  const task = call(empty(),'create_task',{title:'可排任务',dueAt:end,estimateMinutes:60});
  const planned = call(task.state,'plan_tasks',{from:date+'T08:00'});
  assert.equal(planned.state.blocks[0].start,start);
  assert.ok(runScenario(planned.state,'replan',{start,minutes:60}).state.events.some(e => e.sourceKey === 'demo:volunteer'));
});
