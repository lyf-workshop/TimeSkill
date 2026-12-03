import { action, esc, field, hm, ico, select } from '../components/ui.mjs';
import { epoch, normalizeEvent, normalizeTask, planRemaining } from '../shared/timeagent-model.mjs';

const kinds = {weekly_block:'硬性留空', focus_preference:'连续专注偏好'};
const weekdays = ['一','二','三','四','五','六','日'];
const examples = {
  rehearsal:{name:'周三晚排练',kind:'weekly_block',weekdays:[3],startTime:'18:00',endTime:'21:00'},
  code:{name:'代码专注',kind:'focus_preference',keywords:['代码','编程'],minutes:90},
};
const statusLabels = {
  excluded:'已留空', met:'已满足', split:'已拆分', short_task:'任务较短', unscheduled:'未能排入',
};

function noteRow(note) {
  const status = String(note.status || '');
  const warning = status === 'split' || status === 'unscheduled';
  const fixed = note.kind === 'weekly_block';
  return `<li data-rule-status="${esc(status)}" class="${warning ? 'rule-note-caution' : ''}">
    <span class="rule-note-icon">${ico(warning ? 'warn' : fixed ? 'shield' : 'clock',14)}</span>
    <div><strong>${esc(note.ruleName)}</strong><span class="rule-note-status">${esc(statusLabels[status] || status)}</span>
    ${note.taskTitle ? `<small class="rule-note-task">${esc(note.taskTitle)}</small>` : ''}
    <p>${esc(note.message)}</p></div></li>`;
}

export function ruleNotesHtml(notes) {
  if (!Array.isArray(notes) || !notes.length) return '';
  const rank = {unscheduled:0,split:1,short_task:2,excluded:3,met:4};
  const ordered = [...notes].sort((a,b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5));
  return `<section class="rule-notes" data-plan-rules><h3>${ico('sliders',15)}规则执行情况</h3>
    <ul>${ordered.slice(0,3).map(noteRow).join('')}</ul>
    ${ordered.length > 3 ? `<details><summary>其余 ${ordered.length - 3} 条</summary><ul>${ordered.slice(3).map(noteRow).join('')}</ul></details>` : ''}
  </section>`;
}

function weekdaysLabel(values) {
  const selected = [...new Set(values || [])].sort((a,b) => a-b);
  return selected.length === 7 ? '每天' : selected.map(day => '周' + weekdays[day-1]).join('、');
}

function ruleDescription(rule) {
  if (rule.kind === 'weekly_block') return `${weekdaysLabel(rule.weekdays)} ${rule.startTime}–${rule.endTime} · 所有任务避开此时段`;
  return `匹配「${(rule.keywords || []).join('」「')}」· 尽量连续 ${rule.minutes} 分钟`;
}

function ruleRow(rule) {
  const hard = rule.kind === 'weekly_block';
  const active = rule.enabled !== false;
  const idAttr = `data-id="${esc(rule.id)}"`;
  return `<article class="rule-row ${hard ? 'rule-hard' : 'rule-soft'}" data-rule-id="${esc(rule.id)}">
    <span class="rule-type-icon">${ico(hard ? 'shield' : 'clock',19)}</span>
    <div class="rule-row-copy"><div><h3>${esc(rule.name)}</h3><span class="rule-kind">${hard ? '硬性留空' : '软偏好'}</span></div>
    <p>${esc(ruleDescription(rule))}</p></div>
    <div class="rule-row-actions">${action('rule-edit','编辑','edit','small',idAttr)}
    ${action(active ? 'rule-pause' : 'rule-resume',active ? '停用' : '恢复',active ? '' : 'reset','small',idAttr)}</div>
  </article>`;
}

function exampleCard(key) {
  const rule = examples[key];
  const hard = rule.kind === 'weekly_block';
  const title = hard ? '周三晚上留给排练' : '写代码尽量连续 90 分钟';
  const body = hard ? '每周三 18:00–21:00 留空，自动排程及空档查询都会避开。'
    : '任务或未完成子任务名称含「代码」或「编程」时，优先使用长时段。';
  return `<article class="rule-example ${hard ? 'rule-hard' : 'rule-soft'}">
    <span class="rule-kind">${ico(hard ? 'shield' : 'bolt',14)}${hard ? '硬性留空' : '软偏好'}</span>
    <h3>${title}</h3><p>${body}</p>${action('rule-example','使用示例','plus','small',`data-example="${key}"`)}</article>`;
}

function previewDemo(fragmented) {
  const day = '2026-12-02';
  const at = time => day+'T'+time;
  const discussion = normalizeEvent({id:'demo-discussion',title:'临时讨论',type:'meeting',start:at('16:25'),end:at('16:40')});
  const task = normalizeTask({id:'demo-code',title:'提交代码作业',dueAt:at('21:30'),estimateMinutes:90,priority:'high'});
  const state = {today:day,events:fragmented ? [discussion] : [],tasks:[task],blocks:[],
    planningRules:Object.entries(examples).map(([id,rule]) => ({...rule,id,enabled:true}))};
  const plan = planRemaining(state,at('15:00'));
  const start = epoch(at('15:00'));
  const window = epoch(at('22:00')) - start;
  const spans = [
    {kind:'rehearsal',start:at(examples.rehearsal.startTime),end:at(examples.rehearsal.endTime)},
    ...state.events.map(event => ({...event,kind:'discussion'})),
    ...plan.blocks.map(block => ({...block,kind:'code'})),
  ];
  const bars = spans.map(span => `<i class="rule-demo-${span.kind}" style="left:${100*(epoch(span.start)-start)/window}%;width:${100*(epoch(span.end)-epoch(span.start))/window}%"></i>`).join('');
  const toggle = (mode,label,on) => `<button type="button" data-act="rule-demo-switch" data-mode="${mode}" aria-pressed="${on}">${label}</button>`;
  return `<div class="rule-demo"><p>周三 15:00 开始规划，18:00–21:00 留给排练。代码作业需 90 分钟，21:30 截止。</p>
    <div class="rule-demo-toggle" role="group" aria-label="示例场景">${toggle('open','原有空档',!fragmented)}${toggle('fragmented','加入 15 分钟讨论',fragmented)}</div>
    ${fragmented ? '<p class="hint">临时讨论占用 16:25–16:40。</p>' : ''}
    <div class="rule-demo-chart" aria-hidden="true"><div class="rule-demo-bar">${bars}</div>
      <div class="rule-demo-axis"><span>15:00</span><span>18:00</span><span>21:00</span><span>22:00</span></div></div>
    <div class="rule-demo-legend"><span><i class="rule-demo-code"></i>写代码</span><span><i class="rule-demo-rehearsal"></i>排练留空</span>${fragmented ? '<span><i class="rule-demo-discussion"></i>临时讨论</span>' : ''}</div>
    <h3>排入的学习时段</h3><ul class="rule-demo-slots">${plan.blocks.map(block => `<li><strong>${hm(block.start)}–${hm(block.end)}</strong><small>${block.minutes} 分钟</small></li>`).join('')}</ul>
    ${ruleNotesHtml(plan.ruleNotes.filter(note => note.kind === 'focus_preference'))}
    <p class="hint">本次仅计算示例数据，结果留在预览中。</p></div>`;
}

export function rulesPage(state, ui) {
  const rules = state.planningRules || [];
  const active = rules.filter(rule => rule.enabled !== false);
  const paused = rules.filter(rule => rule.enabled === false);
  return `<div class="rules-workspace"><section class="panel rule-library">
    <header class="panel-head"><h2>${ico('sliders',18)}我的规则</h2>${action('rule-new','新建规则','plus','primary small')}</header>
    <div class="rule-group-head"><h3>已启用</h3><span>${active.length}</span></div>
    ${active.length ? `<div class="rule-list">${active.map(ruleRow).join('')}</div>` : `<div class="rules-empty">${ico('calendar',24)}<strong>尚未启用规则</strong><p>从示例开始，或为自己的固定安排与专注习惯新建规则。</p></div>`}
    ${paused.length ? `<details class="rule-paused" open><summary>已停用（${paused.length}）</summary><div class="rule-list">${paused.map(ruleRow).join('')}</div></details>` : ''}
    <footer class="rule-library-footer"><p>保存后，下次规划将使用当前规则。已排入日历的学习时段可在任务页重新安排。</p>
      <a href="#tasks" class="text-link">查看任务规划${ico('right',14)}</a></footer>
    </section><aside class="rule-examples"><header class="rule-examples-head"><h2>从示例开始</h2>${action('rule-try','试排一次','play','small')}</header>${exampleCard('rehearsal')}${exampleCard('code')}</aside></div>`;
}

function ruleForm(rule = {}) {
  const kind = rule.kind || 'weekly_block';
  const hard = kind === 'weekly_block';
  return `<form class="rule-form" data-form="rule-save" data-id="${esc(rule.id || '')}">
    ${field('规则名称','name','text',rule.name || '','required maxlength="80" autofocus')}
    ${select('规则类型','kind',kinds,kind)}
    <fieldset data-rule-fields="weekly_block" ${hard ? '' : 'hidden disabled'}><legend>每周固定留空</legend>
      <div class="rule-weekdays" role="group" aria-label="星期">${weekdays.map((name,index) => `<label><input type="checkbox" name="weekdays" value="${index+1}"
        ${(rule.weekdays || [3]).includes(index+1) ? 'checked' : ''}><span>周${name}</span></label>`).join('')}</div>
      <div class="form-grid">${field('开始时间','startTime','time',rule.startTime || '18:00','required')}
      ${field('结束时间','endTime','time',rule.endTime || '21:00','required')}</div>
      <p class="rule-hint">${ico('shield',15)}<span>按北京时间重复。自动安排学习任务及查询空档时，这段时间始终留空。</span></p>
    </fieldset>
    <fieldset data-rule-fields="focus_preference" ${hard ? 'hidden disabled' : ''}><legend>优先安排连续时段</legend>
      ${field('任务关键词（用逗号分隔，最多 12 个）','keywords','text',(rule.keywords || []).join('，'),'required placeholder="代码，编程"')}
      ${field('目标连续时长（分钟）','minutes','number',rule.minutes ?? 90,'required min="1" max="840"')}
      <p class="rule-hint">${ico('clock',15)}<span>任务名称或未完成子任务名称命中任一关键词时生效。整段时间不足时可拆分，规划建议会说明原因。</span></p>
    </fieldset>
    <div class="form-error" role="alert"></div><div class="form-actions">${action('cancel','取消')}
      <button type="submit" class="btn primary">保存规则</button></div></form>`;
}

function openEditor(ctx, title, rule) {
  ctx.modal(title,ruleForm(rule));
  const form = document.querySelector('dialog form[data-form="rule-save"]');
  form.elements.kind.disabled = Boolean(rule?.id);
  form.elements.kind.addEventListener('change',() => {
    for (const fields of form.querySelectorAll('[data-rule-fields]')) {
      fields.hidden = fields.disabled = fields.dataset.ruleFields !== form.elements.kind.value;
    }
  });
}

function findRule(ctx,id) {
  const rule = (ctx.state.planningRules || []).find(item => item.id === id);
  if (!rule) throw new Error('此规则已不可用，请刷新页面。');
  return rule;
}

export async function rulesAction(name,button,ctx) {
  const id = button.dataset.id;
  switch (name) {
    case 'rule-try':
    case 'rule-demo-switch': {
      const fragmented = button.dataset.mode === 'fragmented';
      ctx.modal('示例预览',previewDemo(fragmented));
      if (name === 'rule-demo-switch') document.querySelector('dialog [data-act="rule-demo-switch"][aria-pressed="true"]')?.focus();
      break;
    }
    case 'rule-new': openEditor(ctx,'新建排程规则'); break;
    case 'rule-example': {
      const example = examples[button.dataset.example];
      if (!example) throw new Error('找不到此示例。');
      openEditor(ctx,'使用示例规则',example);
      break;
    }
    case 'rule-edit': openEditor(ctx,'编辑排程规则',findRule(ctx,id)); break;
    case 'rule-pause':
    case 'rule-resume': {
      await ctx.perform('save_planning_rule',{id,enabled:name === 'rule-resume'});
      ctx.render(); ctx.toast(name === 'rule-resume' ? '规则已恢复' : '规则已停用');
      break;
    }
    default: return false;
  }
  return true;
}

export async function rulesSubmit(form,ctx) {
  if (form.dataset.form !== 'rule-save') return false;
  const data = new FormData(form);
  const args = {name:data.get('name').trim(),kind:form.elements.kind.value};
  if (form.dataset.id) args.id = form.dataset.id;
  if (args.kind === 'weekly_block') {
    args.weekdays = data.getAll('weekdays').map(Number);
    if (!args.weekdays.length) throw new Error('请至少选择一个星期。');
    args.startTime = data.get('startTime');
    args.endTime = data.get('endTime');
    if (args.startTime >= args.endTime) throw new Error('结束时间须晚于同一天的开始时间。');
  } else {
    args.keywords = [...new Set(data.get('keywords').split(/[,，、;；\n]+/).map(word => word.trim()).filter(Boolean))];
    if (!args.keywords.length) throw new Error('请至少输入一个任务关键词。');
    if (args.keywords.length > 12 || args.keywords.some(word => word.length > 40)) throw new Error('最多可设 12 个关键词，每个限 40 个字。');
    args.minutes = Number(data.get('minutes'));
  }
  await ctx.perform('save_planning_rule',args);
  ctx.closeModal(); ctx.render(); ctx.toast('排程规则已保存');
  return true;
}
