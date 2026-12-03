import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeBriefing, processDueJobs } from '../../src/server/proactive.mjs';
import { createStore, executeLocal, rebuildPlan, simWorkspace, undoLocal } from '../../src/server/workspace.mjs';

const env = { AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'UTC' };
const day = '2026-11-30';
const at = clock => new Date(`${day}T${clock}:00Z`);
const now = at('08:00');
const minutesFor = (state, taskId) => state.plan.blocks
  .filter(block => block.taskId === taskId)
  .reduce((minutes, block) => minutes + block.minutes, 0);

test('workspace persists completed transactions and rolls back failed writes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'compass-workspace-'));
  const database = join(directory, 'workspace.sqlite');
  let store;
  try {
    store = createStore(database, env, now);
    const task = store.mutate(state => executeLocal(state, 'create_task', { title: '准备周报' }).data);
    assert.throws(() => store.mutate(state => {
      state.tasks.length = 0;
      throw new Error('abort write');
    }), /abort write/);
    store.close();
    store = null;

    store = createStore(database, env, now);
    assert.deepEqual(store.get().tasks, [task]);
    assert.equal(store.get().profile.timeZone, 'UTC');
  } finally {
    store?.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${database}${suffix}`, { force: true });
    rmdirSync(directory);
  }
});

test('a calendar scenario moves planned time and reports conflicts without changing the workspace', t => {
  const store = createStore(':memory:', env, now);
  t.after(() => store.close());
  const task = store.mutate(state => {
    const goal = executeLocal(state, 'create_goal', { title: '完成作品集', targetAt: at('11:30').toISOString() }).data;
    const plannedTask = executeLocal(state, 'create_task', { title: '整理案例', estimateMinutes: 90, goalId: goal.id }).data;
    executeLocal(state, 'create_event', { title: '例会', start: at('09:30').toISOString(), end: at('10:00').toISOString() });
    rebuildPlan(state, { now });
    return plannedTask;
  });
  const state = store.get();
  const original = structuredClone(state);
  const extra = { title: '临时来访', start: at('09:00').toISOString(), end: at('10:15').toISOString() };
  const result = simWorkspace(state, extra, now);
  const repeat = simWorkspace(state, extra, now);
  const { affectedTasks, goals, newConflicts, scheduledMinutesDelta } = result.impact;
  assert.deepEqual(state, original);
  assert.deepEqual(store.get(), original);
  assert.deepEqual(result.scenario.blocks, repeat.scenario.blocks);
  assert.deepEqual(affectedTasks, repeat.impact.affectedTasks);
  assert.equal(scheduledMinutesDelta, -15);
  assert.equal(goals[0].remainingMinutesDelta, 15);
  assert.equal(goals[0].status, 'at_risk');
  assert.equal(affectedTasks[0].taskId, task.id);
  assert.equal(affectedTasks[0].delayMinutes, 75);
  assert.equal(newConflicts.length, 1);
  assert.deepEqual(newConflicts[0].titles, ['临时来访', '例会']);
  assert.equal(newConflicts[0].start, at('09:30').toISOString());
});

test('completion feedback creates a candidate, and undo restores the task and learning', t => {
  const store = createStore(':memory:', env, now);
  t.after(() => store.close());
  const first = store.mutate(state => executeLocal(state, 'create_task', { title: '第一项任务', estimateMinutes: 60 }).data);
  const completed = store.mutate(state => executeLocal(state, 'update_task', {
    taskId: first.id, status: 'done', actualMinutes: 120,
  }));
  const next = store.mutate(state => {
    const task = executeLocal(state, 'create_task', { title: '下一项任务', estimateMinutes: 60 }).data;
    rebuildPlan(state, { now });
    return task;
  });
  const learned = store.get();
  assert.equal(learned.feedback.general.factor, 1);
  assert.equal(learned.feedback.general.candidate, 1.33);
  assert.equal(learned.feedback.general.status, 'candidate');
  assert.equal(learned.learning.length, 1);
  assert.equal(minutesFor(learned, next.id), 60);

  store.mutate(state => {
    undoLocal(state, completed.undo);
    rebuildPlan(state, { now });
  });
  const restored = store.get();
  assert.deepEqual(restored.tasks.find(task => task.id === first.id), first);
  assert.deepEqual(restored.feedback, {});
  assert.deepEqual(restored.learning, []);
  assert.equal(minutesFor(restored, next.id), 60);
});

test('a held-out completion must improve on baseline before a strategy is adopted', t => {
  const store = createStore(':memory:', env, now);
  t.after(() => store.close());
  const third = store.mutate(state => {
    const ids = ['资料整理', '实验分析', '阅读提纲'].map(title => executeLocal(state, 'create_task', { title, estimateMinutes: 60 }).data.id);
    for (const id of ids) executeLocal(state, 'update_task', { taskId: id, status: 'done', actualMinutes: 120 });
    return ids.at(-1);
  });
  const { feedback } = store.get();
  assert.equal(feedback.general.factor, 1.5);
  assert.equal(feedback.general.validationCount, 1);
  assert.equal(feedback.general.baselineError, 60);
  assert.equal(feedback.general.candidateError, 30);
  store.mutate(state => executeLocal(state, 'update_task', { taskId: third, actualMinutes: 56 }));
  assert.equal(store.get().feedback.general.factor, 1);
});

test('workload simulation can add a new task without storing it', t => {
  const store = createStore(':memory:', env, now);
  t.after(() => store.close());
  const baseline = store.get();
  const simulation = simWorkspace(baseline, { newTask: { title: '临时同行评审', estimateMinutes: 45, priority: 'high' } }, now);
  assert.equal(simulation.baseline.summary.totalTasks, 0);
  assert.equal(simulation.scenario.summary.totalTasks, 1);
  assert.equal(simulation.impact.scheduledMinutesDelta, 45);
  assert.deepEqual(store.get(), baseline);
});

test('daily briefing is sent once at the preferred local time and can still be read manually', t => {
  const store = createStore(':memory:', env, now);
  t.after(() => store.close());
  assert.equal(store.mutate(state => processDueJobs(state, at('08:29'))).briefing, null);
  assert.match(store.mutate(state => processDueJobs(state, at('08:30'))).briefing, /今日到期/);
  assert.equal(store.mutate(state => processDueJobs(state, at('08:31'))).noticesAdded, 0);
  assert.match(store.mutate(state => makeBriefing(state, at('08:31'), { manual: true })), /今日到期/);
  assert.equal(store.get().notices.filter(notice => notice.type === 'briefing').length, 1);
});

test('course-style lead times and notice deadlines dedupe and stop once the task is complete', t => {
  const store = createStore(':memory:', env, now);
  t.after(() => store.close());
  store.mutate(state => {
    executeLocal(state, 'create_event', { title: '实验课复习', start: at('10:00').toISOString(), end: at('11:00').toISOString(), reminderMinutes: 30 });
    const due = new Date(at('17:00').getTime() + 3 * 86400000).toISOString();
    const task = executeLocal(state, 'create_task', { title: '补交资料', dueAt: due, category: 'notice' }).data;
    task.createdAt = at('08:00').toISOString();
    rebuildPlan(state, { now });
  });
  store.mutate(state => processDueJobs(state, at('09:29')));
  assert.equal(store.get().notices.filter(item => item.key?.startsWith('notice-deadline:')).length, 1);
  assert.equal(store.get().notices.filter(item => item.title.includes('即将开始') && item.detail.includes('实验课复习')).length, 0);
  store.mutate(state => processDueJobs(state, at('09:30')));
  store.mutate(state => processDueJobs(state, at('09:31')));
  assert.equal(store.get().notices.filter(item => item.title.includes('即将开始') && item.detail.includes('实验课复习')).length, 1);
  store.mutate(state => {
    state.tasks[0].status = 'done';
    state.notices = state.notices.filter(item => !item.key?.startsWith('notice-deadline:'));
    processDueJobs(state, at('09:32'));
  });
  assert.equal(store.get().notices.filter(item => item.key?.startsWith('notice-deadline:')).length, 0);
});
