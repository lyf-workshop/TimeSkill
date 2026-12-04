import assert from 'node:assert/strict';
import test from 'node:test';
import {createState,runTool} from '../../src/shared/timeagent.mjs';

const today = '2026-11-30';
const meeting = {title:'讨论',start:today+'T09:00',end:today+'T10:00',sourceKey:'notice:12'};
const call = (state,tool,args = {}) => runTool(state,tool,args,{source:'test',now:today+'T00:00:00Z'});

test('calendar creation preserves older workbenches and resolves duplicate local names separately from external names', () => {
  const old = createState({sample:false,today});
  delete old.calendars;
  const defaultBook = call(old,'list_calendars').result.calendars[0];
  assert.equal(defaultBook.id,'local');
  const external = {id:'source-7',name:'实验室',provider:'icloud-calendar'};
  const state = {...old,calendars:[defaultBook,external]};
  const created = call(state,'create_calendar',{name:' 实验室 '});
  assert.equal(created.result.created,true);
  const book = created.result.calendar;
  assert.deepEqual(book,{id:book.id,name:'实验室',provider:'local'});
  assert.match(book.id,/^book-/);
  assert.deepEqual(created.entry.diff.map(change => change.id),[book.id]);
  const again = call(created.state,'create_calendar',{name:'实验室'});
  assert.equal(again.result.created,false);
  assert.equal(again.result.calendar.id,book.id);
  assert.equal(again.entry.undoable,false);
  assert.deepEqual(call(again.state,'list_calendars').result.calendars,[defaultBook,external,book]);
  assert.equal(call(old,'create_calendar',{name:'工作台日历'}).result.created,false);
  assert.throws(() => call(old,'create_calendar',{name:'   '}), /名称不能为空/);
  assert.throws(() => call(created.state,'create_event',{...meeting,calendarId:external.id}), /同步日历/);
  assert.throws(() => call(created.state,'create_event',{...meeting,calendarId:'missing'}), /未找到/);
});

test('book membership survives category edits, ICS reimport, retries, and protects cross-book undo', () => {
  const created = call(createState({sample:false,today}),'create_calendar',{name:'实验室'});
  const book = created.result.calendar.id;
  const category = call(created.state,'create_category',{name:'科研',color:'blue'});
  const args = {...meeting,calendarId:book,categoryId:category.result.category.id};
  const saved = call(category.state,'create_event',args);
  const id = saved.result.event.id;
  assert.equal(call(saved.state,'create_event',args).result.created,false);
  assert.throws(() => call(saved.state,'create_event',{...args,calendarId:'local'}), /已经存在/);
  const imported = call(saved.state,'import_ics',{text:call(saved.state,'export_ics').result.text});
  assert.equal(imported.result.unchanged,1);
  assert.equal(imported.state.events[0].calendarId,book);
  const query = (state,calendarId) => call(state,'list_events',{start:today,end:'2026-12-01',calendarId}).result.events.map(e => e.id);
  assert.deepEqual(query(imported.state,book),[id]);
  assert.deepEqual(query(imported.state,'local'),[]);
  assert.throws(() => call(imported.state,'undo_action',{id:created.entry.id}), /仍有日程/);
  const moved = call(imported.state,'update_event',{id,calendarId:'local',expected:{calendarId:book}});
  assert.equal(moved.result.event.categoryId,args.categoryId);
  assert.deepEqual(query(moved.state,'local'),[id]);
  assert.deepEqual(query(moved.state,book),[]);
  const removed = call(moved.state,'undo_action',{id:created.entry.id});
  assert.equal(call(removed.state,'list_calendars').result.calendars.length,1);
  assert.throws(() => call(removed.state,'undo_action',{id:moved.entry.id}), /原日历本已不存在/);
});
