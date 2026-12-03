import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { createCanvas, PDFDocument } from '@napi-rs/canvas';
import { parseIntake } from '../../src/server/intake.mjs';
import { inferIntake } from '../../src/server/intake-parse.mjs';
import { pdfRows, textOf } from '../../src/server/intake-layout.mjs';

const clock = { now: new Date('2026-11-27T17:00:00Z'), timeZone: 'America/Chicago', env: {} };
const odds = [1, 3, 5, 7, 9, 11, 13, 15];
const file = (bytes, name, mimeType) => ({ name, mimeType, dataBase64: bytes.toString('base64') });

function makePdf(draw, width = 1000, height = 320) {
  const document = new PDFDocument();
  const context = document.beginPage(width, height);
  draw(context);
  document.endPage();
  return document.close();
}

function drawSchedule(context) {
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 1320, 300);
  context.fillStyle = '#000';
  context.font = 'bold 49px sans-serif';
  context.fillText('TIMETABLE', 58, 83);
  context.font = 'bold 40px sans-serif';
  context.fillText('Linear Algebra', 58, 186);
  context.fillText('Monday', 405, 186);
  context.fillText('1-2 periods', 635, 186);
  context.fillText('Weeks 1-16 odd', 955, 186);
}

test('notice intake identifies preparation, requirements, a location, and a dated deadline', async () => {
  const text = [
    '【创业赛事材料提交】',
    '请于2026年12月5日17:30前提交纸质材料。',
    '提交要求：报名表需盖章',
    '准备材料：报名表、项目计划书、证件复印件',
    '提交地点：创新楼 A101',
  ].join('\n');
  const preview = await parseIntake({ text }, clock);
  assert.equal(preview.kind, 'notice');
  assert.equal(preview.source.method, 'text');
  assert.equal(preview.reviewRequired, true);
  assert.equal(preview.ambiguities.length, 0);
  assert.match(preview.textDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual(preview.tasks[0], {
    title: '创业赛事材料提交', dueAt: '2026-12-05T17:30:00', priority: 'medium',
    requirements: ['报名表需盖章'], materials: ['报名表', '项目计划书', '证件复印件'], location: '创新楼 A101',
  });
  const relative = await parseIntake({ kind: 'notice', text: '请在明天下午五点前提交报告。' }, clock);
  assert.equal(relative.tasks[0].dueAt, '2026-11-28T17:00:00');
  const disputed = await parseIntake({ text: '提交截止 12月2日；补交截止 12月5日。' }, clock);
  assert.equal(disputed.tasks[0].dueAt, undefined);
  assert.equal(disputed.ambiguities.find(item => item.field === 'dueAt').alternatives.length, 2);
  const multiline = await parseIntake({ text: '请于明天前提交课表截图。\n提交材料：\n1. 课表截图\n2. 签名表\n提交地点：教务处' }, clock);
  assert.equal(multiline.kind, 'notice');
  assert.deepEqual(multiline.tasks[0].materials, ['课表截图', '签名表']);
});

test('PDF text layer yields course rows with odd and even teaching weeks', async () => {
  const bytes = makePdf(context => {
    context.font = '18px sans-serif';
    context.fillText('Course | Day | Periods | Weeks | Teacher | Room', 50, 75);
    context.fillText('Linear Algebra | Monday | 1-2 | 1-16 odd | Dr Wang | A101', 50, 115);
    context.fillText('Modern Physics | Friday | 3-4 | 2-12 even | Dr Li | Lab B', 50, 155);
  });
  const preview = await parseIntake({ kind: 'schedule', file: file(bytes, 'catalog.pdf', 'application/pdf') }, clock);
  assert.equal(preview.source.method, 'pdf-text');
  assert.equal(preview.source.pages, 1);
  assert.equal(preview.courses.length, 2);
  assert.deepEqual(preview.courses[0], {
    title: 'Linear Algebra', weekday: 1, startSlot: 1, endSlot: 2, weeks: odds,
    teacher: 'Dr Wang', location: 'A101',
  });
  assert.equal(preview.courses[1].weekday, 5);
  assert.deepEqual(preview.courses[1].weeks, [2, 4, 6, 8, 10, 12]);
});

test('PDF course matrix reads weekday columns from actual text coordinates', async () => {
  const bytes = makePdf(context => {
    context.font = '18px sans-serif';
    context.fillText('Timetable', 50, 34);
    for (const [column, name] of ['Monday', 'Tuesday', 'Wednesday', 'Thursday'].entries()) {
      context.fillText(name, 160 + column * 190, 74);
    }
    context.fillText('1-2', 40, 115);
    context.fillText('Algorithms', 160, 115);
    context.fillText('Weeks 1-16 odd', 160, 145);
    context.fillText('Room: A12', 160, 175);
    context.fillText('Networks', 540, 115);
    context.fillText('Weeks 2-16 even', 540, 145);
  });
  const preview = await parseIntake({ kind: 'schedule', file: file(bytes, 'matrix.pdf', 'application/pdf') }, clock);
  assert.equal(preview.courses.length, 2);
  assert.equal(preview.courses[0].title, 'Algorithms');
  assert.equal(preview.courses[0].weekday, 1);
  assert.deepEqual(preview.courses[0].weeks, odds);
  assert.equal(preview.courses[1].title, 'Networks');
  assert.equal(preview.courses[1].weekday, 3);
  assert.deepEqual(preview.courses[1].weeks, [2, 4, 6, 8, 10, 12, 14, 16]);
});

test('transposed PDF separates overlapping text cells and verifies continuation weekday positions', () => {
  const item = (x, y, str, width = 95) => ({ str, width, height: 10, transform: [1, 0, 0, 1, x, y] });
  const day = (y, name) => item(45, y, name, 25);
  const row = (x, y, title, metadata, teacher = '示例教师') => [
    item(x, y, title), item(x + 12, y, metadata), item(x + 24, y, `/教师:${teacher}/教学班:仅保留在原文`), item(x + 36, y, '/学分:2'),
  ];
  const axis = (y, a, b) => [item(65, y, a, 5), item(125, y, b, 8)];
  const pages = [
    pdfRows([
      day(400, '星期三'), day(300, '星期二'), day(200, '星期一'),
      ...row(70, 170, '数据工程*', '(1-2节)1-8周(单周)/校区:示例校区/场地:A1'),
      ...row(120, 170, '课程设计*', '(3-4节)2周,10周/场地:B2', '课程老师'),
      item(70, 270, '系统'), ...row(82, 270, '实验*', '(5-6节)2-8周(双)/教室:C3'),
      ...axis(100, '1', '2'),
    ]),
    pdfRows([
      ...row(70, 270, '产品研讨*', '(9-10节)3-9周/教室:D4'),
      ...row(70, 225, '无对应星期*', '(9-10节)3-9周/教室:E5'),
      ...axis(100, '9', '1 0'),
    ]),
    pdfRows(row(70, 270, '无节次轴的附表*', '(9-10节)3-9周/教室:E5')),
  ];
  const result = inferIntake(pages.map(textOf).join('\n'), 'schedule', { matrix: pages });
  assert.equal(result.courses.length, 4);
  assert.deepEqual(result.courses.map(({ title, weekday, startSlot, endSlot, weeks, teacher, location }) =>
    [title, weekday, startSlot, endSlot, weeks, teacher, location]), [
    ['系统实验', 2, 5, 6, [2, 4, 6, 8], '示例教师', 'C3'],
    ['数据工程', 1, 1, 2, [1, 3, 5, 7], '示例教师', 'A1'],
    ['课程设计', 1, 3, 4, [2, 10], '课程老师', 'B2'],
    ['产品研讨', 2, 9, 10, [3, 4, 5, 6, 7, 8, 9], '示例教师', 'D4'],
  ]);
  assert.equal(result.courses[1].campus, '示例校区');
});

test('the bundled demonstration PDF reads as four reviewed courses with distinct week patterns', async () => {
  const bytes = await readFile(new URL('../../public/examples/course-schedule.pdf', import.meta.url));
  const preview = await parseIntake({ file: file(bytes, 'course-schedule.pdf', 'application/pdf') }, clock);
  assert.equal(preview.kind, 'schedule');
  assert.deepEqual(preview.courses.map(course => course.weeks.length), [8, 8, 16, 4]);
  assert.deepEqual(preview.ambiguities, []);
  assert.equal(preview.reviewRequired, true);
});

test('offline OCR yields a schedule from a raster screenshot and a scanned PDF', async () => {
  const screenshot = createCanvas(1320, 300);
  drawSchedule(screenshot.getContext('2d'));
  const png = screenshot.toBuffer('image/png');
  const image = await parseIntake({ kind: 'schedule', file: file(png, 'image.png', 'image/png') }, clock);
  assert.equal(image.source.method, 'ocr');
  assert(image.source.ocrConfidence > 0);
  assert.equal(image.courses[0].title, 'Linear Algebra');
  assert.equal(image.courses[0].weekday, 1);
  assert.deepEqual(image.courses[0].weeks, odds);

  const raster = makePdf(context => { context.drawImage(screenshot, 0, 0, 1320, 300); }, 1320, 300);
  const scanned = await parseIntake({ kind: 'schedule', file: file(raster, 'scan.pdf', 'application/pdf') }, clock);
  assert.equal(scanned.source.type, 'pdf');
  assert.equal(scanned.source.method, 'ocr');
  assert.equal(scanned.courses[0].title, 'Linear Algebra');
  assert.deepEqual(scanned.courses[0].weeks, odds);
});

test('uninterpretable scheduling input exposes uncertainty and incompatible uploads are rejected', async () => {
  const preview = await parseIntake({ kind: 'schedule', text: '有一门实验课，老师待定。' }, clock);
  assert.equal(preview.courses.length, 0);
  assert.equal(preview.confidence, 0);
  assert.equal(preview.ambiguities[0].field, 'courses');
  await assert.rejects(parseIntake({ file: file(Buffer.from('definitely not a file'), 'dummy.png', 'image/png') }, clock), { status: 415 });
});

test('an optional configured model can extract grounded candidates for a non-tabular schedule', async (t) => {
  const source = '机器学习在周一上午连续上第一和第二节，第一至第六教学周仅单周开课。';
  let invoked = false;
  const model = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString());
    invoked = req.url === '/v1/chat/completions' && JSON.stringify(request.messages).includes(source);
    const real = { title: '机器学习', weekday: 1, startSlot: 1, endSlot: 2, weeks: [1, 3, 5], evidence: source };
    const fabricated = { ...real, title: '虚构课程', evidence: '从未提交的原文。' };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      id: 'mock-intake-model', model: 'mock', choices: [
        { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ courses: [real, fabricated] }) } },
      ],
    }));
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  t.after(() => new Promise(resolve => model.close(resolve)));
  const env = { AGENT_MODEL_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, AGENT_MODEL: 'mock' };
  const result = await parseIntake({ kind: 'schedule', text: source }, { ...clock, env });
  assert(invoked);
  assert.equal(result.source.interpretation, 'model');
  assert.equal(result.reviewRequired, true);
  assert.deepEqual(result.courses, [{ title: '机器学习', weekday: 1, startSlot: 1, endSlot: 2, weeks: [1, 3, 5] }]);
});
