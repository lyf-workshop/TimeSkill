import assert from 'node:assert/strict';
import test from 'node:test';
import { planSchedule } from '../../src/server/planner.mjs';

const at = time => `2026-11-30T${time}:00.000Z`;
const monday = { now: at('08:00'), horizonDays: 1, preferences: { timeZone: 'UTC' } };

test('an urgent dependent pulls its prerequisite forward and starts after it', () => {
  const plan = planSchedule({ ...monday, tasks: [
    { id: 'dependent', estimateMinutes: 15, dueAt: at('10:00'), dependsOn: ['prep'] },
    { id: 'competing', estimateMinutes: 45, dueAt: at('11:30'), priority: 'high' },
    { id: 'prep', estimateMinutes: 45 },
  ] });
  assert.deepEqual(plan.blocks.map(block => [block.taskId, block.start, block.end]), [
    ['prep', at('09:00'), at('09:45')], ['dependent', at('09:45'), at('10:00')], ['competing', at('10:00'), at('10:45')],
  ]);
  assert.equal(plan.summary.availableMinutes, 540);
});

test('published commitments remain visible and out-of-order minutes are not credited', () => {
  const plan = planSchedule({ ...monday, tasks: [
    { id: 'prep', estimateMinutes: 60 }, { id: 'dependent', estimateMinutes: 30, dependsOn: ['prep'] },
  ], committedBlocks: [
    { id: 'future-prep', taskId: 'prep', start: at('10:00'), end: at('11:00') },
    { id: 'early-dependent', taskId: 'dependent', start: at('09:00'), end: at('09:30') },
  ] });
  assert.deepEqual(plan.blocks.map(block => [block.id, block.start, block.creditedMinutes]), [
    ['early-dependent', at('09:00'), 0], ['future-prep', at('10:00'), 60], [`dependent@${at('11:00')}`, at('11:00'), undefined],
  ]);
  assert.equal(plan.summary.scheduledMinutes, 90);
  assert.equal(plan.summary.availableMinutes, 450);
});

test('unmet, missing, cyclic, and late dependencies leave distinct actionable reasons', () => {
  const plan = planSchedule({ ...monday, tasks: [
    { id: 'done', estimateMinutes: 60, status: 'done' },
    { id: 'first', estimateMinutes: 60, dueAt: at('09:30') },
    { id: 'blocked', estimateMinutes: 15, dependsOn: ['first'] },
    { id: 'ready', estimateMinutes: 30, priority: 'high', dependsOn: ['done'] },
    { id: 'missing', estimateMinutes: 15, dependsOn: ['unknown'] },
    { id: 'a', estimateMinutes: 15, dependsOn: ['b', 'c'] },
    { id: 'b', estimateMinutes: 15, dependsOn: ['a'] },
    { id: 'c', estimateMinutes: 15, dependsOn: ['b'] },
    { id: 'outside-cycle', estimateMinutes: 15, dependsOn: ['a'] },
    { id: 'dependency-at-deadline', estimateMinutes: 15, dependsOn: ['fixed'], dueAt: at('10:00') },
    { id: 'fixed', estimateMinutes: 30 },
  ], committedBlocks: [{ id: 'last-slot', taskId: 'fixed', start: at('09:30'), end: at('10:00') }] });
  assert(plan.blocks.some(block => block.taskId === 'ready'));
  const risks = new Map(plan.unscheduled.map(task => [task.taskId, task]));
  assert.equal(risks.get('first').remainingMinutes, 30);
  assert.equal(risks.get('blocked').reason, 'dependency_blocked');
  assert.deepEqual(risks.get('blocked').blockedBy, ['first']);
  assert.equal(risks.get('missing').reason, 'dependency_missing');
  for (const id of ['a', 'b', 'c']) assert.equal(risks.get(id).reason, 'dependency_cycle');
  assert.equal(risks.get('outside-cycle').reason, 'dependency_blocked');
  assert.equal(risks.get('dependency-at-deadline').reason, 'dependency_deadline');
});
