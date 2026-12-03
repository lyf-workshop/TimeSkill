import { action, esc, field, ico, json, pretty, variants } from '../components/ui.mjs';
import { changes } from '../components/tool-results.mjs';
import { renderScenarioPrompt, scenarioCatalog } from '../shared/timeagent.mjs';
import { ruleNotesHtml } from './rules.mjs';

function outcomeSummary(last) {
  const value = last.result || {},
    sections = [];
  function slots(title, rows) {
    if (!rows?.length) return;
    sections.push(
      `<h3>${esc(title)} <small>${rows.length}</small></h3><div class="outcome-rows">${rows.map((e) => `<div><i class="dot ${variants[e.type] || 'green'}"></i><span><b>${esc(e.title || '连续空闲')}</b><small>${pretty(e.start)} – ${pretty(e.end)}${e.minutes ? ' · ' + Number(e.minutes) + ' 分钟' : ''}</small>${e.location ? `<small class="outcome-place">${ico('pin', 11)}${esc(e.location)}</small>` : ''}</span></div>`).join('')}</div>`
    );
  }
  if (value.event) slots(value.created ? '新增的日程' : '执行后的日程', [value.event]);
  if (value.occupied) slots('冲突的安排', value.occupied);
  if (value.alternatives) slots('可改约时段', value.alternatives);
  if (value.slots) slots('满足条件的空闲时间', value.slots);
  if (value.blocks) {
    const saved = last.trace.find((e) => e.tool === 'save_subtasks')?.result?.task;
    if (saved?.subtasks?.length)
      sections.push(
        `<h3>任务拆解</h3><ol class="outcome-steps">${saved.subtasks.map((s) => `<li>${esc(s.title)} <small>${s.minutes} 分钟</small></li>`).join('')}</ol>`
      );
    slots('排入日历的学习时间', saved ? value.blocks.filter((b) => b.taskId === saved.id) : value.blocks);
    if (value.unscheduled?.length)
      sections.push(
        `<p class="hint">${value.unscheduled.map((t) => `${esc(t.title)} 仍差 ${Number(t.remainingMinutes)} 分钟`).join('；')}</p>`
      );
  }
  return sections.join('') + ruleNotesHtml(value.ruleNotes || last.trace.find(e => e.tool === 'check_conflicts')?.result?.ruleNotes);
}
function sceneConsole(last, scene) {
  const trace = last?.trace || [];
  const rows = trace.map((entry, index) => {
    const failed = entry.status === 'error' || entry.result?.error;
    return `<li><details ${index === trace.length - 1 ? 'open' : ''}>
      <summary><span class="console-check ${failed ? 'failed' : ''}">${ico(failed ? 'warn' : 'check', 13)}</span><code>${esc(entry.tool)}</code><span class="console-disclosure">${ico('right', 12)}</span></summary>
      <div class="console-data"><small>调用参数</small><pre>${json(entry.params)}</pre><details class="console-return"><summary>工具返回 ${ico('right', 12)}</summary><pre>${json(entry.result)}</pre></details></div>
    </details></li>`;
  }).join('');
  return `<section class="console-panel"><div class="console-heading"><h2>${ico('terminal', 16)} Agent 执行过程</h2>${action('real-trace', '实测记录', 'history', 'small console-evidence')}</div>
    <div class="console-body"><div class="console-caption"><span>[Skill]</span> TimeAgent / ${esc(scene.id)}</div>
    ${last ? `<div class="console-line"><span>›</span> ${esc(scene.title)}</div><ol class="trace">${rows}</ol><div class="console-summary">↳ ${trace.length} 次调用 · ${last.diff.length} 条数据变化</div>` : `<p class="console-ready"><span>›</span> 等待运行「${esc(scene.title)}」<i aria-hidden="true"></i></p>`}</div></section>`;
}
export function playPage(state, ui) {
  const scenes = scenarioCatalog(state);
  const scene = scenes.find((item) => item.id === ui.scene) || scenes[0];
  const last = ui.play?.id === scene.id ? ui.play.data : null;
  const values = Object.fromEntries(scene.fields.map((f) => [f.key, ui.params[scene.id]?.[f.key] ?? f.value]));
  const prompt = scene.fields.every((f) => values[f.key] !== '') ? renderScenarioPrompt(scene.id, values) : '填写完整参数后可预览指令。';
  const icons = { meeting: 'calendar', report: 'tasks', conflict: 'warn', revision: 'edit', availability: 'clock', replan: 'reset' };
  const fields = scene.fields.map((f) => field(f.label, f.key, f.type, values[f.key], `required ${f.min == null ? '' : 'min="' + esc(f.min) + '"'} ${f.max == null ? '' : 'max="' + esc(f.max) + '"'}`)).join('');
  const sceneList = scenes.map((item) => `<button type="button" data-act="scene" data-id="${esc(item.id)}" class="agent-scene ${item.id === scene.id ? 'chosen' : ''}" aria-pressed="${item.id === scene.id}"><span class="scene-icon scene-${esc(item.id)}">${ico(icons[item.id], 17)}</span><strong>${esc(item.title)}</strong></button>`).join('');
  const failed = last?.trace.some((entry) => entry.status === 'error' || entry.result?.error);
  const decision = last ? `<p class="result-decision ${failed ? 'failed' : ''}">${ico(failed ? 'warn' : 'check', 16)}<span>${esc(last.decision)}</span></p>${outcomeSummary(last)}<details class="result-json"><summary>完整场景结果</summary><pre>${json(last.result)}</pre></details>` : `<div class="agent-await">${ico('inbox', 24)}<strong>等待执行结果</strong><p>运行后可查看工具返回和安排详情。</p></div>`;
  return `<div class="agent-play-layout"><aside class="panel scenarios agent-scenes"><div class="agent-section-head"><h2>体验场景</h2></div><div class="agent-scene-list">${sceneList}</div></aside>
    <div class="agent-play-column"><section class="panel agent-instruction"><div class="agent-section-head"><h2>${ico('user', 16)} 用户指令</h2><span class="agent-muted-label">体验沙盒</span></div><div class="instruction-body"><p class="agent-prompt" data-prompt>${esc(prompt)}</p><form data-form="play" data-id="${esc(scene.id)}"><div class="scenario-fields">${fields}</div><div class="form-error" role="alert"></div><div class="agent-run-line"><small>预设指令 · 实时执行</small><button class="btn primary">${ico('play', 14)}运行场景</button></div></form></div></section>${sceneConsole(last, scene)}</div>
    <div class="agent-play-column"><section class="panel agent-results"><div class="agent-section-head"><h2 data-last-title>${last && last.prompt !== prompt ? '上次执行结果' : '执行结果'}</h2></div><div class="agent-result-body">${decision}</div></section><section class="panel agent-results"><div class="agent-section-head"><h2>执行前后对比</h2>${last?.diff.length ? `<span class="count">${last.diff.length}</span>` : ''}</div><div class="agent-changes">${last ? changes(last.diff) : '<p class="agent-idle-note">场景运行后可核对日程和任务的变化。</p>'}</div></section></div></div>`;
}
