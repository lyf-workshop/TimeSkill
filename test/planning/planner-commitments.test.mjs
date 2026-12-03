import assert from 'node:assert/strict';
import test from 'node:test';
import { planSchedule, simulateSchedule } from '../../src/server/planner.mjs';

const day = '2026-11-30';
const at = (time, date = day) => `${date}T${time}:00.000Z`;
const setup = { now: at('08:00'), horizonDays: 1, preferences: { timeZone: 'UTC' } };
const commitment = (id, taskId, start, end) => ({ id, taskId, title: id, start: at(start), end: at(end) });

test('published focus reserves time and satisfies the task only once', () => {
  const fixed = commitment('published', 'prep', '09:00', '10:00');
  const plan = planSchedule({
    ...setup, tasks: [{ id: 'prep', estimateMinutes: 90 }],
    events: [fixed], committedBlocks: [fixed, fixed],
  });
  assert.deepEqual(plan.blocks.map(({ id, start, end, minutes, creditedMinutes, committed }) => ({
    id, start, end, minutes, creditedMinutes, committed,
  })), [
    { id: fixed.id, start: fixed.start, end: fixed.end, minutes: 60, creditedMinutes: 60, committed: true },
    { id: `prep@${at('10:00')}`, start: at('10:00'), end: at('10:30'), minutes: 30, creditedMinutes: undefined, committed: undefined },
  ]);
  assert.equal(plan.summary.scheduledMinutes, 90);
  assert.equal(plan.conflicts.length, 0);
  assert.equal(plan.unscheduled.length, 0);
});

test('conflicts preserve fixed intervals but take their overlapping time out of estimates', () => {
  const fixed = commitment('published', 'prep', '09:00', '10:00');
  const other = commitment('another publication', 'review', '09:45', '10:30');
  const event = { id: 'meeting', title: '会议', start: at('09:15'), end: at('09:30') };
  const plan = planSchedule({ ...setup,
    tasks: [{ id: 'prep', estimateMinutes: 60 }, { id: 'review', estimateMinutes: 30 }],
    events: [event], committedBlocks: [fixed, other],
  });
  const commitments = plan.blocks.filter(block => block.committed);
  assert.deepEqual(commitments.map(({ id, start, end, creditedMinutes }) => ({ id, start, end, creditedMinutes })), [
    { id: fixed.id, start: fixed.start, end: fixed.end, creditedMinutes: 30 },
    { id: other.id, start: other.start, end: other.end, creditedMinutes: 30 },
  ]);
  const local = plan.blocks.filter(block => !block.committed);
  assert.equal(local.length, 1);
  assert.equal(local[0].start, at('10:30'));
  assert.equal(local[0].minutes, 30);
  assert.deepEqual(plan.conflicts.map(conflict => conflict.eventIds), [[fixed.id, event.id], [fixed.id, other.id]]);
  assert.equal(plan.summary.scheduledMinutes, 90);
});

test('completed and removed tasks remain busy while deadlines and the horizon constrain credit', () => {
  const completed = commitment('completed focus', 'completed', '09:00', '09:30');
  const orphan = commitment('old focus', 'removed', '09:30', '10:00');
  const beforeDue = commitment('deadline focus', 'due', '10:00', '11:00');
  const past = commitment('past', 'due', '07:00', '07:30');
  const later = { ...beforeDue, id: 'outside horizon', start: at('09:00', '2026-12-01'), end: at('10:00', '2026-12-01') };
  const plan = planSchedule({ ...setup,
    tasks: [{ id: 'completed', status: 'done', estimateMinutes: 30 }, { id: 'due', estimateMinutes: 30, dueAt: at('10:20') }],
    committedBlocks: [completed, orphan, beforeDue, past, later],
  });
  assert.deepEqual(plan.blocks.map(block => [block.id, block.creditedMinutes]), [
    [completed.id, 0], [orphan.id, 0], [beforeDue.id, 20],
  ]);
  assert.equal(plan.summary.scheduledMinutes, 20);
  assert.equal(plan.summary.scheduledTasks, 1);
  assert.equal(plan.unscheduled[0].remainingMinutes, 10);
});

test('ongoing publications remain anchored and removed publications do not survive a replan', () => {
  const fixed = commitment('published', 'prep', '09:00', '10:00');
  const inputs = { ...setup, tasks: [{ id: 'prep', estimateMinutes: 60 }], now: at('09:15') };
  const active = planSchedule({ ...inputs, committedBlocks: [fixed] });
  assert.equal(active.blocks.length, 1);
  assert.equal(active.blocks[0].creditedMinutes, 60);
  const deleted = planSchedule({ ...inputs, previousBlocks: active.blocks });
  assert.equal(deleted.blocks.length, 1);
  assert.equal(deleted.blocks[0].start, at('09:15'));
  assert.equal(deleted.blocks[0].committed, undefined);

  const expiredOverlap = commitment('overlap ended', 'previous', '09:00', '09:30');
  const late = planSchedule({ ...inputs, now: at('09:45'), committedBlocks: [fixed, expiredOverlap],
    tasks: [{ id: 'prep', estimateMinutes: 60, dueAt: at('10:00') }],
  });
  assert.equal(late.blocks.length, 1);
  assert.equal(late.blocks[0].creditedMinutes, 30);
  assert.equal(late.unscheduled[0].remainingMinutes, 30);
});

test('an overlap introduced by a simulation reduces credit when there is no replacement slot', () => {
  const fixed = commitment('published', 'prep', '09:00', '10:00');
  const result = simulateSchedule({ ...setup, tasks: [{ id: 'prep', estimateMinutes: 60, dueAt: at('10:00') }],
    committedBlocks: [fixed],
  }, { extraEvents: [{ id: 'urgent', start: at('09:30'), end: at('10:00') }] });
  assert.equal(result.baseline.blocks[0].creditedMinutes, 60);
  assert.equal(result.scenario.blocks[0].creditedMinutes, 30);
  assert.equal(result.impact.scheduledMinutesDelta, -30);
  assert.equal(result.impact.affectedTasks[0].type, 'reduced');
  assert.equal(result.impact.newConflicts.length, 1);
});
