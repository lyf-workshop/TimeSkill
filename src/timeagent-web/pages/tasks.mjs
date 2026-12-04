import { action, dayName, empty, esc, field, hm, ico, jump, md, pretty, priorities, select, shift } from '../components/ui.mjs';
import { planRemaining } from '../shared/timeagent-model.mjs';
import { planningStart } from '../shared/timeagent-scenarios.mjs';
import { ruleNotesHtml } from './rules.mjs';

function duration(minutes) {
  if (minutes >= 60 && minutes % 60 === 0) return (minutes / 60) + ' 小时';
  return minutes + ' 分钟';
}

function taskCard(task, expanded) {
  const steps = task.subtasks || [];
  const progress = Number(task.progress) || 0;
  const priorityTone = {high:'rose', medium:'blue', low:'green'}[task.priority] || 'blue';
  return `<article class="planner-task-shell"><details class="planner-task" data-task-card="${esc(task.id)}" ${expanded ? 'open' : ''}>
    <summary><span class="planner-chevron" aria-hidden="true">${ico('right', 16)}</span>
      <span class="planner-task-name"><strong>${esc(task.title)}</strong><small><span class="planner-due">${ico('calendar', 13)} 截止于 ${pretty(task.dueAt)}</span>
        <span class="planner-priority ${priorityTone}">${esc(priorities[task.priority] || '中优先')}</span></small></span>
      <span class="planner-progress"><progress max="100" value="${progress}" aria-label="任务进度"></progress><b>${progress}%</b></span>
    </summary>
    <div class="planner-task-detail">
      ${steps.length ? `<ul class="planner-steps">${steps.map(step => `<li>
        <button type="button" data-act="toggle-step" data-id="${esc(task.id)}" data-step="${esc(step.id)}" aria-pressed="${Boolean(step.done)}">
          <span class="step-check">${step.done ? ico('check', 12) : ''}</span><span>${esc(step.title)}</span><small>${duration(step.minutes)}</small></button>
        </li>`).join('')}</ul>` : ''}
      <div class="planner-task-actions"><small>${ico('clock', 13)}预计 ${duration(task.estimateMinutes)}</small>
        ${action('split', steps.length ? '编辑拆解' : '拆分子任务', 'list', 'small', `data-id="${esc(task.id)}"`)}</div>
    </div></details><button type="button" class="task-edit-icon" data-act="task" data-id="${esc(task.id)}" aria-label="编辑任务：${esc(task.title)}" title="编辑任务">${ico('edit',15)}</button></article>`;
}

function focusSessions(blocks) {
  const slots = [];
  for (const block of blocks) {
    const previous = slots.at(-1);
    if (block.sessionId && previous?.sessionId === block.sessionId && previous.end === block.start) {
      previous.end = block.end;
      previous.minutes += block.minutes;
      previous.steps.push(block.subtaskId);
    } else slots.push({...block,steps:[block.subtaskId]});
  }
  return slots;
}

function suggestion(state, openTasks) {
  if (!openTasks.length) return empty('没有待规划的任务', '添加任务和截止时间后，可在这里预览可用时段。');
  const from = planningStart(state.today);
  let plan;
  try {
    plan = planRemaining(state, from);
  } catch (error) {
    return empty('暂时无法生成建议', error.message);
  }
  const future = plan.blocks.filter(block => block.end > from);
  const scheduled = new Set(future.map(block => block.taskId));
  const notes = plan.ruleNotes || [];
  const matchedTask = notes.find(note => note.status === 'split' || note.status === 'unscheduled')
    || notes.find(note => note.taskId);
  const task = openTasks.find(task => task.id === matchedTask?.taskId)
    || openTasks.find(task => scheduled.has(task.id)) || openTasks[0];
  const slots = focusSessions(future.filter(b => b.taskId === task.id));
  const missing = plan.unscheduled.find(item => item.taskId === task.id);
  const slot = block => `<li><i></i><div><strong>${md(block.start)} · ${dayName(block.start.slice(0,10))}</strong>
    <span>${hm(block.start)} – ${hm(block.end)}</span>
    <small>${esc(block.steps.map(id => task.subtasks?.find(step => step.id === id)?.title).filter(Boolean).join('、') || task.title)} · ${duration(block.minutes)}</small></div></li>`;
  const otherMissing = plan.unscheduled.filter(item => item.taskId !== task.id);
  return `<p class="suggestion-intro">按截止时间及日历空档，预览<strong>「${esc(task.title)}」</strong>的安排。</p>
    ${slots.length ? `<ol class="suggested-slots">${slots.slice(0,3).map(slot).join('')}</ol>` : ''}
    ${slots.length > 3 ? `<details class="more-slots"><summary>其余 ${slots.length - 3} 个时段</summary><ol class="suggested-slots">${slots.slice(3).map(slot).join('')}</ol></details>` : ''}
    ${missing ? `<p class="suggestion-warning">${ico('warn',16)}<span>${missing.reason === 'deadline_passed' ? '截止时间已过' : '截止前的空闲时间不足'}，还有 ${duration(missing.remainingMinutes)} 未能排入。</span></p>` : ''}
    ${otherMissing.length ? `<p class="suggestion-warning">${ico('warn',16)}<span>另有 ${otherMissing.length} 项任务无法在截止前排完。</span></p>` : ''}
    ${ruleNotesHtml(notes)}
    ${future.length ? action('plan','应用规划到日历','calendar','primary apply-plan')
      : action('task','调整任务','edit','apply-plan',`data-id="${esc(task.id)}"`)}`;
}

function scheduledBlocks(state) {
  const blocks = [...state.blocks].sort((a,b) => a.start.localeCompare(b.start));
  const row = block => `<li><i></i><button type="button" data-act="event" data-id="${esc(block.id)}" data-occ="${esc(block.start)}">
    <strong>${esc(block.title)}</strong><small>${pretty(block.start)}–${hm(block.end)} · ${duration(block.minutes)}</small></button></li>`;
  return `<section class="panel planned-blocks"><header><h2>已排入日历</h2>${jump('calendar','查看日历')}</header>
    ${blocks.length ? `<ul>${blocks.slice(0,3).map(row).join('')}</ul>
    ${blocks.length > 3 ? `<details class="more-slots"><summary>其余 ${blocks.length - 3} 个时段</summary><ul>${blocks.slice(3).map(row).join('')}</ul></details>` : ''}`
    : empty('还没有学习时间块')}</section>`;
}

export function tasksPage(state, ui) {
  const sorted = [...state.tasks].sort((a,b) =>
    Number(a.progress === 100) - Number(b.progress === 100) || a.dueAt.localeCompare(b.dueAt));
  const pending = sorted.filter(task => task.progress < 100);
  const shown = ui.taskFilter === 'all' ? sorted : ui.taskFilter === 'done' ? sorted.filter(task => task.progress === 100) : pending;
  const expanded = shown.find(task => task.id === ui.expandedTask)
    || shown.find(task => task.progress < 100 && task.subtasks?.length) || shown[0];
  const counts = { all: sorted.length, open: pending.length, done: sorted.length - pending.length };
  return `<div class="planning-workspace"><div class="planning-tabs" role="group" aria-label="筛选任务">
    ${Object.entries({all:'全部任务',open:'进行中',done:'已完成'}).map(([key,label]) =>
      `<button type="button" data-act="task-filter" data-value="${key}" aria-pressed="${ui.taskFilter === key}" class="${ui.taskFilter === key ? 'current' : ''}">${label}<span class="task-count" aria-hidden="true">${counts[key]}</span></button>`).join('')}
    </div><div class="planning-body"><section class="planner-task-list" aria-label="任务清单">
      ${shown.length ? shown.map(t => taskCard(t,t.id === expanded?.id)).join('') : empty('当前筛选下没有任务')}
    </section><aside class="planner-side"><section class="panel planner-suggestion">
      <header class="suggestion-head"><h2><span class="suggestion-icon">${ico('bolt',18)}</span>智能规划建议</h2>${jump('rules','排程规则')}</header>${suggestion(state,pending)}
    </section>${scheduledBlocks(state)}</aside></div></div>`;
}

export function taskStepsForm(t) {
  const steps = t.subtasks || [];
  return `<section class="task-editor-steps" aria-labelledby="task-steps-title">
    <header><h3 id="task-steps-title">子任务</h3>${action('split','编辑拆解','list','small',`data-id="${esc(t.id)}"`)}</header>
    ${steps.map(step => `<label class="check-field"><input type="checkbox" name="sub-done" value="${esc(step.id)}" data-minutes="${Number(step.minutes)}" ${step.done ? 'checked' : ''}>
      <span>${esc(step.title)}</span><small>${Number(step.minutes)} 分钟</small></label>`).join('')}
    ${steps.length ? '<p class="hint">更改勾选时，预计用时和进度按各子任务的分钟数汇总。</p>' : ''}</section>`;
}

export function syncTaskTotals(form) {
  const steps = [...form.querySelectorAll('[name="sub-done"]')];
  const changed = steps.some(step => step.checked !== step.defaultChecked);
  const total = steps.reduce((sum,step) => sum + Number(step.dataset.minutes),0);
  const completed = steps.reduce((sum,step) => sum + (step.checked ? Number(step.dataset.minutes) : 0),0);
  for (const [name,value] of [['estimateMinutes',total],['progress',total ? Math.floor(100 * completed / total) : 0]]) {
    const input = form.elements.namedItem(name);
    if (!input) continue;
    if (changed) {
      if (!input.readOnly) input.dataset.manualValue = input.value;
      input.value = String(value);
    } else if (input.readOnly) {
      input.value = input.dataset.manualValue ?? input.defaultValue;
      delete input.dataset.manualValue;
    }
    input.readOnly = changed;
  }
}

export function taskForm(state, t) {
  const due = t?.dueAt || shift(state.today, 3) + 'T18:00';
  return `<form data-form="task" data-id="${esc(t?.id || '')}">
    ${field('任务名称','title','text',t?.title || '','required maxlength="180" autofocus')}
    ${field('截止时间','dueAt','datetime-local',due,'required')}
    <div class="form-grid task-editor-pair">
      ${field('预计用时（分钟）','estimateMinutes','number',t?.estimateMinutes || 90,'required min="1" max="10080"')}
      ${select('优先级','priority',priorities,t?.priority || 'medium')}
    </div>
    ${t ? field('完成进度（%）','progress','number',t.progress,'min="0" max="100" required') : ''}
    ${t ? taskStepsForm(t) : ''}<div class="form-error" role="alert"></div>
    <div class="form-actions">${action('cancel','取消')}<button type="submit" class="btn primary">保存任务</button></div></form>`;
}
