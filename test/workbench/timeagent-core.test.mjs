import assert from 'node:assert/strict';
import test from 'node:test';
import {addSampleCalendars,createState,listEvents,runScenario,runTool,scenarioCatalog} from '../../src/shared/timeagent.mjs';

const today = '2026-11-30';
const fixtures = () => createState({sample:false,today});
const at = t => today + 'T' + t;
const origin = {source:'test-client',now:at('04:00') + ':00Z'};
const call = (s,tool,args = {}) => runTool(s,tool,args,origin);

test('older demo calendars retain edited seed events and keep user-created events in the workbench', () => {
  const old = createState({today});
  delete old.calendars;
  for (const event of old.events) delete event.calendarId;
  const lunch = old.events.find(e => e.id === 'lunch');
  lunch.title = '和朋友吃午饭';
  const custom = {...lunch,id:'my-event'};
  old.events.push(custom);
  addSampleCalendars(old);
  assert.equal(lunch.calendarId, 'demo-personal');
  assert.equal(custom.calendarId, undefined);
  assert.equal(old.calendars.length, 3);
  const result = call(old,'update_event',{id:lunch.id,title:'一起午餐'});
  assert.equal(result.result.event.calendarId, 'demo-personal');
  assert.equal(result.state.events.find(e => e.id === 'my-event').title,'和朋友吃午饭');
});

test('ICS keeps local category assignments and resolves portable categories by name', () => {
  const name = '辩论,校队';
  const local = call(fixtures(),'create_category',{name,color:'ochre'}).state;
  const classified = call(local,'create_event',{title:'模辩',start:at('18:00'),end:at('20:00'),categoryId:local.categories[0].id}).state;
  const text = call(classified,'export_ics').result.text;
  const home = call(classified,'import_ics',{text});
  assert.equal(home.result.unchanged,1);
  const other = call(fixtures(),'create_category',{name,color:'purple'}).state;
  const matched = call(other,'import_ics',{text});
  assert.equal(matched.state.events[0].categoryId,other.categories[0].id);
  const plain = text.replace(/^X-TIMEAGENT-CATEGORY-ID:.*\r?\n/gmi,'').replace(/^CATEGORIES:.*\r?\n/gmi,'');
  assert.equal(call(matched.state,'import_ics',{text:plain}).state.events[0].categoryId,other.categories[0].id);
  const unknown = call(fixtures(),'import_ics',{text});
  assert.deepEqual(unknown.result.unmatchedCategories,[name]);
  assert.equal(unknown.state.categories.length,0);
});

test('calendar series, touching intervals, multiple-day absences and lossless guarded undo', () => {
  const first = call(fixtures(),'create_event',{title:'晚间观测',start:at('22:00'),end:'2026-12-01T01:00',
    repeat:'weekly',until:'2026-12-07',sourceKey:'observatory',type:'course'});
  const {event} = first.result;
  const second = call(first.state,'update_event',{id:event.id,title:'天文观测'});
  const a = listEvents(second.state,{start:'2026-12-01',end:'2026-12-02'});
  assert.equal(a.length,1); assert.equal(a[0].seriesId,event.id);
  assert.equal(listEvents(second.state,{start:'2026-12-08T01:00',end:'2026-12-10'}).length,0);
  assert.equal(call(second.state,'get_timetable',{start:today,end:'2026-12-10'}).result.events.length,2);
  assert.throws(() => call(second.state,'undo_action',{id:first.entry.id}), e => e.status === 409 && e.entry.status === 'error');
  const reverted = call(second.state,'undo_action',{id:second.entry.id});
  assert.equal(reverted.state.events[0].title,'晚间观测');
  const removed = call(reverted.state,'delete_event',{id:event.id});
  assert.equal(removed.state.events.length,0);
  assert.deepEqual(call(removed.state,'undo_action',{id:removed.entry.id}).state.events,[event]);
  const replacement=call(removed.state,'create_event',{sourceKey:'observatory',title:'新通知',start:at('12:00'),end:at('13:00')});
  assert.throws(() => call(replacement.state,'undo_action',{id:removed.entry.id}),e => e.status===409);
  assert.equal(first.state.events[0].title,'晚间观测');
  assert.throws(() => call(fixtures(),'create_event',{title:'坏日期',start:'2026-02-30T10:00',end:at('14:00')}),/有效/);
});

test('range conflicts and free time count contiguous campus windows and keep gap boundaries', () => {
  let state = fixtures();
  const add = (start,end) => {state=call(state,'create_event',{title:'占用',start:at(start),end:at(end)}).state;};
  add('09:00','10:00');add('10:00','10:30');add('10:15','13:00');
  const occupied = call(state,'check_conflicts',{start:at('09:00'),end:at('13:00')}).result;
  assert.equal(occupied.conflicts.length,1);
  assert.deepEqual([occupied.conflicts[0].start,occupied.conflicts[0].end],[at('10:15'),at('10:30')]);
  const free = call(state,'find_free_time',{start:at('08:00'),end:at('15:00'),minutes:120}).result;
  assert.deepEqual(free.slots,[{start:at('13:00'),end:at('15:00'),minutes:120}]);
});

test('reverse plan preserves exact ordered substep durations and reports insufficient deadline capacity', () => {
  const created = call(fixtures(),'create_task',{title:'写作',dueAt:at('16:00'),estimateMinutes:100});
  const id = created.result.task.id;
  const split = call(created.state,'save_subtasks',{id,subtasks:[{id:'done',title:'阅读',minutes:12,done:true},
    {id:'data',title:'分析',minutes:10},{id:'write',title:'写作',minutes:65}]});
  const plan = call(split.state,'plan_tasks',{from:at('08:00')});
  assert.equal(plan.result.blocks[0].start,at('14:45')); assert.equal(plan.result.blocks.at(-1).end,at('16:00'));
  assert.equal(plan.result.blocks.filter(b => b.subtaskId === 'data').reduce((n,b) => n+b.minutes,0),10);
  assert.equal(plan.result.blocks.filter(b => b.subtaskId === 'write').reduce((n,b) => n+b.minutes,0),65);
  const incoming = call(plan.state,'create_event',{title:'讲座',start:at('15:00'),end:at('16:00')});
  assert.ok(call(incoming.state,'check_conflicts',{start:at('15:00'),end:at('16:00')}).result.conflicts.some(c => c.title.includes('写作') || c.otherTitle.includes('写作')));
  const replanned = call(incoming.state,'plan_tasks',{from:at('14:30')});
  assert.equal(replanned.result.blocks.at(-1).end,at('15:00'));
  assert.equal(replanned.result.unscheduled[0].remainingMinutes,45);
  const done = call(replanned.state,'update_task',{id,progress:100});
  assert.equal(call(done.state,'list_deadlines').result.tasks.length,0);
  assert.equal(done.state.blocks.length,0);
  const past = call(created.state,'update_task',{id,dueAt:at('11:00')});
  assert.equal(call(past.state,'plan_tasks').result.unscheduled[0].remainingMinutes,100); // 04:00Z is campus noon
});

test('ICS roundtrip preserves Unicode, all-day and recurrence bounds, ignores identical UIDs and rejects partial imports', () => {
  let state = call(fixtures(),'create_event',{title:'羽毛球, 训练',location:'一号馆; 东门',start:at('19:10'),
    end:at('20:30'),repeat:'weekly',until:'2026-12-28',type:'sport'}).state;
  state=call(state,'create_event',{title:'校庆',start:at('00:00'),end:'2026-12-01T00:00',allDay:true}).state;
  const file = call(state,'export_ics').result.text;
  const imported = call(fixtures(),'import_ics',{text:file});
  assert.deepEqual(imported.result,{count:2,created:2,updated:0,unchanged:0});
  assert.equal(imported.state.events[0].start,at('19:10'));
  assert.equal(imported.state.events[0].location,'一号馆; 东门');
  assert.equal(imported.state.events[0].until,'2026-12-28');
  assert.equal(imported.state.events[1].allDay,true);
  assert.equal(call(imported.state,'import_ics',{text:file}).result.unchanged,2);
  const edited = file.replace('羽毛球','社团羽毛球');
  const updated = call(imported.state,'import_ics',{text:edited});
  assert.equal(updated.result.updated,1);
  assert.equal(updated.state.events[0].id,imported.state.events[0].id);
  const other = edited.replace('SUMMARY:校庆','EXDATE;VALUE=DATE:20261130\r\nSUMMARY:校庆');
  assert.throws(() => call(imported.state,'import_ics',{text:other}), e => e.state.events[0].title === '羽毛球, 训练' && /例外/.test(e.message));
  const seeded = createState({today});
  assert.equal(call(seeded,'import_ics',{text:call(seeded,'export_ics').result.text}).entry.diff.length,0);
  const projected = {...state,events:state.events.map(e => ({...e,readOnly:true}))};
  assert.throws(() => call(projected,'import_ics',{text:edited}),e => e.status === 409);
  assert.equal(call(projected,'import_ics',{text:file}).result.unchanged,2);
});

test('transparent ICS stays visible and portable without affecting conflict, free-time or planning decisions', () => {
  const text = ['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:free-occasion','SUMMARY:纪念日',
    'DTSTART;VALUE=DATE:20261130','DTEND;VALUE=DATE:20261201','TRANSP:TRANSPARENT','END:VEVENT','END:VCALENDAR'].join('\r\n');
  const initial = call(fixtures(),'import_ics',{text}).state;
  const bounds = {start:at('08:00'),end:at('22:00')};
  assert.equal(call(initial,'list_events',bounds).result.events[0].title,'纪念日');
  assert.deepEqual(call(initial,'check_conflicts',bounds).result.events,[]);
  assert.equal(call(initial,'find_free_time',bounds).result.slots[0].minutes,840);
  const meeting = call(initial,'create_event',{title:'正常会议',start:at('14:00'),end:at('15:00')}).state;
  assert.deepEqual(call(meeting,'check_conflicts',bounds).result.conflicts,[]);
  assert.match(call(meeting,'export_ics').result.text,/TRANSP:TRANSPARENT/);
  assert.equal(call(call(meeting,'update_event',{id:initial.events[0].id,title:'纪念日更名'}).state,
    'check_conflicts',bounds).result.events.length,1);
});

test('UTC weekly BYDAY uses the source weekday and conflicts are clipped at both ends of the query', () => {
  const text = ['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:weekly','SUMMARY:周会',
    'DTSTART:20320411T203000Z','DTEND:20320411T213000Z','RRULE:FREQ=WEEKLY;COUNT=3;BYDAY=SU','END:VEVENT','END:VCALENDAR'].join('\r\n');
  const imported = call(fixtures(),'import_ics',{text}).state;
  assert.deepEqual(call(imported,'list_events',{start:'2032-04-01',end:'2032-05-01'}).result.events.map(event => event.start),
    ['2032-04-12T04:30','2032-04-19T04:30','2032-04-26T04:30']);
  const first = call(imported,'create_event',{title:'跨周甲',start:'2026-11-29T23:00',end:at('09:00')}).state;
  const both = call(first,'create_event',{title:'跨周乙',start:'2026-11-29T23:30',end:at('10:00')}).state;
  const bounds = {start:at('00:00'),end:at('07:00')};
  const [overlap] = call(both,'check_conflicts',bounds).result.conflicts;
  assert.equal(overlap.start,bounds.start);
  assert.equal(overlap.end,bounds.end);
});

test('all six fixtures invoke real tools; changed parameters affect writes, availability and risk', (t) => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse(today + 'T00:00:00Z')});
  for (const day of [today,'2026-12-05','2026-12-06']) {
    const initial = createState({today:day});
    assert.equal(initial.history.length,0);
    const scenarios = scenarioCatalog(initial);
    assert.equal(scenarios.length,6);
    for (const s of scenarios) {
      const trial = runScenario(initial,s.id);
      assert.ok(trial.trace.length);
      assert.equal(trial.trace.length,trial.state.history.length);
      assert.equal(initial.history.length,0);
      if (s.id === 'meeting') assert.equal(trial.diff[0].after.title,'临时实验室组会');
      if (s.id === 'revision') {
        assert.equal(trial.diff[0].before.id,trial.diff[0].after.id);
        assert.equal(trial.state.events.length,initial.events.length);
      }
      if (s.id === 'replan') assert.ok(trial.diff.some(d => d.collection === 'blocks' && d.before));
      if (s.id === 'availability') assert.ok(trial.result.slots.every(s => s.minutes >= 120));
      if (s.id === 'conflict') {
        assert.equal(trial.result.occupied[0].type,'course');
        assert.ok(trial.result.alternatives.length);
        assert.deepEqual(trial.diff,[]);
      }
    }
  }
  const seed = createState({today});
  const overdue = runScenario(seed,'report',{minutes:241,dueAt:at('08:01')});
  assert.equal(overdue.result.unscheduled.find(t => t.title === '大学物理实验报告').remainingMinutes,240);
  const filtered = runScenario(seed,'availability',{minutes:840});
  assert.ok(filtered.result.slots.every(s => s.minutes === 840));
});

test('Playground plans from the current campus minute when the scenario date is today', (t) => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse(today + 'T06:39:00Z')});
  const report = runScenario(fixtures(),'report',{dueAt:at('10:00'),minutes:60});
  assert.deepEqual(report.result.blocks,[]);
  assert.equal(report.result.unscheduled[0].remainingMinutes,60);
  const future = call(fixtures(),'create_task',{title:'读书',dueAt:at('16:00'),estimateMinutes:100}).state;
  const replan = runScenario(future,'replan',{start:at('19:00'),minutes:60});
  assert.equal(replan.result.blocks[0].start,at('14:39'));
  assert.equal(replan.result.unscheduled[0].remainingMinutes,19);
});

test('audit keeps failed status, omits unknown fields and avoids embedding past audit records', () => {
  assert.throws(() => call(fixtures(),'create_event',{password:'never-store-me'}),error => {
    assert.equal(error.status,400);
    assert.ok(!JSON.stringify(error.entry).includes('never-store-me'));
    assert.equal(error.state.history[0].status,'error');
    return true;
  });
  let state = fixtures();
  for (let i=0;i<105;i++) state=call(state,'list_audit',{limit:2}).state;
  assert.equal(state.history.length,100);
  assert.equal(state.history[0].result.ids.length,2);
  assert.ok(!state.history[0].result.entries);
});

test('long recurring queries use a stable cursor on ties and plan against the entire range', () => {
  const state = fixtures();
  for (let i=0;i<120;i++) state.events.push({id:'e-'+i,title:'课',start:at('09:00'),end:at('10:00'),repeat:'daily',type:'course'});
  const bounds={start:today,end:'2027-03-01'};
  const page1=call(state,'list_events',bounds).result;
  assert.equal(page1.events.length,500);
  const page2=call(state,'list_events',{...bounds,cursor:page1.nextCursor}).result;
  assert.equal(new Set([...page1.events,...page2.events].map(e=>e.id)).size,1000);
  assert.equal(call(state,'find_free_time',{start:at('09:00'),end:at('10:00'),minutes:1}).result.slots.length,0);
  const conflict=call(state,'check_conflicts',bounds).result;
  assert.equal(conflict.truncated,true); assert.equal(conflict.conflicts.length,500);
});
