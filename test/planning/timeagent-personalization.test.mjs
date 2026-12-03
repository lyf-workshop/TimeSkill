import assert from 'node:assert/strict';
import test from 'node:test';
import {createState, runTool} from '../../src/shared/timeagent.mjs';

const today = '2027-03-08';
const start = {source: '个人工作台', now: today + 'T01:00:00Z'};
const call = (state, tool, args = {}) => runTool(state, tool, args, start);

test('new events respect optional category durations and paused shortcuts can only preview until restored', () => {
  const state = createState({sample:false,today});
  const initial = call(state, 'create_category', {name:'课外研讨',color:'purple',defaultMinutes:75});
  const categoryId = initial.result.category.id;
  const implicit = call(initial.state, 'create_event', {title:'第一次研讨',categoryId,start:today+'T20:00'});
  assert.equal(implicit.result.event.end, today+'T21:15');
  const explicit = call(implicit.state, 'create_event', {title:'简短研讨',categoryId,start:today+'T22:00',end:today+'T22:30'});
  assert.equal(explicit.result.event.end, today+'T22:30');
  const cleared = call(explicit.state, 'update_category', {id:categoryId,defaultMinutes:null});
  assert.throws(() => call(cleared.state,'create_event',{title:'未指定结束',categoryId,start:today+'T08:00'}));
  assert.equal(cleared.state.events.find(item => item.id === implicit.result.event.id).end, today+'T21:15');

  const args = {name:'准备模辩',templateId:'debate-prep'};
  const saved = call(cleared.state,'save_shortcut',args);
  const id = saved.result.shortcut.id;
  const paused = call(saved.state,'save_shortcut',{name:args.name,id,archived:true});
  assert.equal(paused.result.shortcut.archived,true);
  assert.throws(() => call(paused.state,'run_shortcut',{id,date:today}), error => error.status === 409);
  const preview = call(paused.state,'run_shortcut',{id,date:today,preview:true});
  assert.equal(preview.result.preview,true);
  assert.equal(preview.state.shortcutRuns.length,0);
  const restored = call(paused.state,'save_shortcut',{name:args.name,id,archived:false});
  assert.equal(call(restored.state,'run_shortcut',{id,date:today}).state.shortcutRuns.length,1);
});

test('legacy events retain their built-in type when categories are assigned, renamed and archived', () => {
  const original = createState({sample: false, today});
  for (const key of ['categories', 'shortcuts', 'shortcutRuns']) delete original[key];
  const event = call(original, 'create_event', {title: '原有会议', type: 'meeting', start: today + 'T10:00', end: today + 'T11:00'});
  const oldState = {...event.state};
  for (const key of ['categories', 'shortcuts', 'shortcutRuns']) delete oldState[key];
  assert.deepEqual(call(oldState, 'list_categories').result.categories, []);
  const saved = call(oldState, 'create_category', {name: '辩论', color: 'ochre'});
  const id = saved.result.category.id;
  const repeated = call(saved.state, 'create_category', {name: ' 辩论 ', color: 'ochre'});
  assert.equal(repeated.result.created, false);
  assert.equal(repeated.result.category.id, id);
  const tagged = call(repeated.state, 'update_event', {id: event.result.event.id, categoryId: id});
  assert.equal(tagged.result.event.type, 'meeting');
  const rename = call(tagged.state, 'update_category', {id, name: '辩论队'});
  const filtered = call(rename.state, 'list_events', {categoryId: id, start: today, end: today+'T12:00'});
  assert.deepEqual(filtered.result.events.map(item => item.title), ['原有会议']);
  const archived = call(rename.state, 'update_category', {id, archived: true});
  assert.throws(() => call(archived.state, 'create_event', {title:'新活动', categoryId:id, start:today+'T12:00', end:today+'T13:00'}), error => error.status === 409);
  const untagged = call(archived.state, 'update_event', {id:event.result.event.id, categoryId:null});
  assert(!untagged.result.event.categoryId);
});

test('reusing or rescheduling a shortcut occurrence keeps linked records and supports guarded undo', () => {
  const original = createState({sample: false, today});
  const saved = call(original, 'save_shortcut', {name: '准备模辩', templateId: 'debate-prep'});
  const id = saved.result.shortcut.id;
  const args = {id, occurrenceKey: '春季邀请赛', date: '2027-03-15', time:'19:00', title:'校际模辩'};
  const preview = call(saved.state, 'run_shortcut', {...args, preview:true});
  assert.equal(preview.result.preview, true);
  assert.deepEqual(preview.state.events, saved.state.events);
  assert.deepEqual(preview.state.tasks, saved.state.tasks);
  assert.deepEqual(preview.state.shortcutRuns, saved.state.shortcutRuns);
  const created = call(saved.state, 'run_shortcut', args);
  assert.equal(created.result.events[0].title, '校际模辩');
  assert.equal(created.result.tasks.length, 3);
  const again = call(created.state, 'run_shortcut', args);
  assert.deepEqual(again.result.run.records, created.result.run.records);
  assert.equal(again.state.events.length, 1);
  assert.equal(again.state.tasks.length, 3);
  const moved = call(again.state, 'run_shortcut', {...args, date:'2027-03-17',time:'18:30'});
  assert.deepEqual(moved.result.run.records, again.result.run.records);
  assert.equal(moved.result.events[0].start, '2027-03-17T18:30');
  assert.equal(moved.result.tasks[0].dueAt, '2027-03-14T20:00');
  const undo = call(moved.state, 'undo_action', {id:moved.entry.id});
  assert.equal(undo.state.events[0].start, '2027-03-15T19:00');
  assert.equal(undo.state.shortcutRuns[0].date, '2027-03-15');
  const another = call(undo.state, 'run_shortcut', {...args, occurrenceKey:'决赛'});
  assert.equal(another.state.shortcutRuns.length, 2);
  assert.equal(another.state.events.length, 2);
});

test('a later invalid shortcut step rolls back the full preview or committed batch', () => {
  const original = createState({sample:false, today});
  const category = call(original, 'create_category', {name:'模拟赛', color:'ochre'});
  const template = call(category.state, 'save_shortcut', {name:'模拟赛准备', steps:[
    {key:'read', kind:'task', title:'整理赛制', minutes:30},
    {key:'round', kind:'event', title:'模拟赛', categoryId:category.result.category.id},
  ]});
  const archived = call(template.state,'update_category',{id:category.result.category.id, archived:true});
  for (const preview of [true,false]) {
    assert.throws(() => call(archived.state,'run_shortcut',{id:template.result.shortcut.id,date:today,preview}), error => {
      assert.equal(error.status,409);
      assert.equal(error.state.tasks.length,0);
      assert.equal(error.state.events.length,0);
      assert.equal(error.state.shortcutRuns.length,0);
      assert.deepEqual(error.entry.diff,[]);
      return true;
    });
  }
});
