import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ICAL from 'ical.js';
import { parseCourseFile, runIcloudCourseImport } from '../../scripts/lifepilot-import-icloud.mjs';

const home = 'https://p17-caldav.icloud.com.cn/900/calendars/';
const target = home+'personal/';
const dav = (...rows) => new Response('<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">'+rows.join('')+'</D:multistatus>',{status:207});
const props = (href,xml) => '<D:response><D:href>'+href+'</D:href><D:propstat><D:prop>'+xml+'</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>';
function event(i, extra=[]) {
  const d='202612'+String(i).padStart(2,'0');
  return ['BEGIN:VEVENT','UID:course-'+i+'@timeagent.course','DTSTAMP:20261101T000000Z','X-TIMEAGENT-TYPE:course',
    'SUMMARY:课程 '+i,'DTSTART:'+d+'T000000Z','DTEND:'+d+'T015000Z',...(i===1?[]:['LOCATION:B108']),
    'DESCRIPTION:第 14 教学周\\n授课教师：王老师',...extra,'END:VEVENT'].join('\r\n');
}
const book = (...events) => ['BEGIN:VCALENDAR','VERSION:2.0',...events,'END:VCALENDAR'].join('\r\n')+'\r\n';
async function fixture(t, text=book(event(1),event(2),event(3))) {
  const dir=await mkdtemp(join(tmpdir(),'timeagent-ics-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'课程.ics');
  await writeFile(file,text);
  const env={ICLOUD_CALENDAR_USERNAME:'synthetic@example.invalid',ICLOUD_CALENDAR_APP_PASSWORD:'fake-pass',ICLOUD_CALENDAR_ID:target};
  const state={ revision:'foo', env };
  const records=new Map(), writes=[], methods=[];
  const toggle={ failCourse:0, reportFails:false, changeBinding:false, redirect:null };
  const fetch=async(url,options)=>{
    methods.push(options.method);assert.equal(options.redirect,'manual');
    assert.equal(options.headers.Authorization,'Basic '+Buffer.from('synthetic@example.invalid:fake-pass').toString('base64'));
    assert(['https://caldav.icloud.com','https://p17-caldav.icloud.com.cn'].includes(new URL(url).origin));
    if(url==='https://caldav.icloud.com/'){
      if(toggle.redirect) return new Response(null,{status:301,headers:{Location:toggle.redirect}});
      return dav(props('/', '<D:current-user-principal><D:href>/900/principal/</D:href></D:current-user-principal>'));
    }
    if(url==='https://caldav.icloud.com/900/principal/') return dav(props('/900/principal/','<C:calendar-home-set><D:href>'+home+'</D:href></C:calendar-home-set>'));
    if(url===home) return dav(props(target,'<D:displayname>个人</D:displayname><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:current-user-privilege-set><D:privilege><D:write/></D:privilege></D:current-user-privilege-set>'));
    if(url===target && options.method==='REPORT'){
      if(toggle.reportFails && writes.length) throw Error('mock dropped readback');
      return dav(...[...records].map(([url,body])=>props(url,'<C:calendar-data><![CDATA['+body+']]></C:calendar-data>')));
    }
    assert.equal(options.method,'PUT');assert.equal(options.headers['If-None-Match'],'*');
    assert.match(url,/^https:\/\/p17-caldav\.icloud\.com\.cn\/900\/calendars\/personal\/[0-9a-f]{64}\.ics$/);
    const doc=new ICAL.Component(ICAL.parse(options.body));
    const items=doc.getAllSubcomponents('vevent');
    assert.equal(items.length,1);assert.equal(items[0].getFirstPropertyValue('x-timeagent-type'),'course');
    const uid=items[0].getFirstPropertyValue('uid');writes.push(uid);
    if(toggle.failCourse && uid==='course-'+toggle.failCourse+'@timeagent.course') return new Response(null,{status:503});
    if(records.has(url)) return new Response(null,{status:412});
    records.set(url,options.body);return new Response(null,{status:201});
  };
  const previews=[];
  const opts={readConnection:async()=>({...state}),fetch,confirm:async()=>true,print:s=>previews.push(s)};
  return {file,state,records,writes,methods,toggle,previews,
    run:(values={},override={})=>runIcloudCourseImport({file,...values},{...opts,...override})};
}
test('preview and open perform only read operations; one confirmation writes and verifies all courses; rerunning reuses them',async t=>{
  const f=await fixture(t);
  assert.equal((await f.run()).pending,3);
  let launched;
  const opened=await f.run({open:true},{openWindow:options=>{launched=options;return true}});
  assert.equal(opened.state,'window-opened');assert.deepEqual(launched.args,['--file',f.file,'--interactive']);
  assert.equal((await f.run({interactive:true},{confirm:async()=>false})).state,'cancelled');
  assert.equal(f.writes.length,0);
  const ok=await f.run({interactive:true});assert.equal(ok.state,'verified');assert.equal(ok.verified,3);
  assert.equal(f.writes.length,3);assert.equal(f.records.size,3);
  assert.match(f.previews[0],/个人.*2026-12-01 08:00/);
  const reopened=await f.run({open:true},{openWindow:()=>{throw Error('must not open')}});
  assert.equal(reopened.state,'verified');assert.equal(f.writes.length,3);
});
test('conflicting UID, duplicate equivalent event or different notes blocks bulk import',async t=>{
  const f=await fixture(t);
  f.records.set(target+'external.ics',book(event(1).replace('course-1@timeagent.course','externally-created')));
  assert.equal((await f.run({interactive:true})).state,'conflicts');
  f.records.set(target+'external.ics',book(event(1).replace('王老师','旧备注')));
  assert.equal((await f.run({interactive:true})).conflicts,1);
  f.records.set(target+'external.ics',book(event(1)));
  f.records.set(target+'copy.ics',book(event(1)));
  assert.equal((await f.run()).conflicts,1);assert.equal(f.writes.length,0);
});
test('reports partly successful batches and resumes just missing rows, including readback uncertainty',async t=>{
  const f=await fixture(t);
  f.toggle.failCourse=2;
  const partial=await f.run({interactive:true});assert.equal(partial.state,'partial');assert.equal(partial.verified,2);assert.equal(partial.pending,1);
  f.toggle.failCourse=0;f.toggle.reportFails=false;
  assert.equal((await f.run({interactive:true})).verified,3);
  assert.equal(f.writes.filter(id=>id==='course-1@timeagent.course').length,1);
  const g=await fixture(t);
  g.toggle.reportFails=true;
  assert.equal((await g.run({interactive:true})).state,'uncertain');
  g.toggle.reportFails=false;
  assert.equal((await g.run()).state,'verified');assert.equal(g.writes.length,3);
});
test('untrusted redirect, changed calendar consent and meetings in course files never trigger writes',async t=>{
  const f=await fixture(t);
  f.toggle.redirect='https://fake.example.invalid/';
  await assert.rejects(f.run({interactive:true}),/Apple HTTPS/);
  f.toggle.redirect=null;
  await assert.rejects(f.run({interactive:true},{confirm:async()=>{f.state.revision='new';return true}}),/已选日历连接发生变化/);
  assert.equal(f.writes.length,0);
  assert.throws(()=>parseCourseFile(book(event(1,['ATTENDEE:mailto:person@example.test']))),/邀请/);
  assert.throws(()=>parseCourseFile(book(event(1),event(1))),/重复/);
  assert.throws(()=>parseCourseFile(book(event(1).replace('T000000Z','T000000').replace(/DTSTART:([0-9]+)T000000Z/,'DTSTART:$1T000000'))),/时区|UTC/);
});

