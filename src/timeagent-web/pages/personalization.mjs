import { action, esc, field, hm, ico, iconBtn, pretty, priorities, select, shift, typeNames } from '../components/ui.mjs';
import { shortcutTemplates } from '../shared/timeagent-shortcuts.mjs';
import { listEvents, weeklyRuleWindows } from '../shared/timeagent-model.mjs';
import { ruleNotesHtml } from './rules.mjs';

const colors = {blue:'蓝色', purple:'紫色', green:'绿色', ochre:'橙色', rose:'玫红', cyan:'青色'};
const eventTypes = Object.fromEntries(Object.entries(typeNames).filter(([type]) => type !== 'task' && type !== 'focus'));
const presetId = 'debate-prep';
const debateCategory = '@create-debate';
const attr = (name, value) => `data-${name}="${esc(value)}"`;
const errorArea = '<div class="form-error" role="alert"></div>';
const newKey = () => crypto.randomUUID();

function stepCounts(steps) {
  const events = steps.filter(step => step.kind === 'event').length;
  const tasks = steps.filter(step => step.kind === 'task').length;
  return [events && `${events} 个日程`, tasks && `${tasks} 项任务`, steps.some(step => step.kind === 'plan') && '自动倒排'].filter(Boolean).join(' · ');
}

function runRow(run, paused) {
  return `<div class="custom-run-row">${ico('calendar',15)}<div class="custom-ident"><strong>${esc(run.title || run.date)}</strong>
    <small>${esc(run.date)} ${esc(run.time || '')}</small></div>
    ${action('custom-reschedule',paused ? '预览场次' : '再次运行 / 改期',paused ? 'search' : 'edit','small',attr('id',run.id))}</div>`;
}

function shortcutCard(shortcut, runs) {
  const sessions = runs.filter(run => run.shortcutId === shortcut.id).reverse();
  return `<article class="custom-shortcut"><div class="custom-card-head"><span class="custom-card-icon">${ico('flow',18)}</span>
    <div class="custom-ident"><strong>${esc(shortcut.name)}</strong><small>${stepCounts(shortcut.steps)}</small></div>
    <div class="custom-commands">${iconBtn('custom-template-edit','编辑快捷功能','edit',attr('id',shortcut.id))}
    ${shortcut.archived ? action('custom-template-restore','恢复使用','reset','small',attr('id',shortcut.id))
      : action('custom-run',sessions.length ? '新一轮' : '运行','play','small',attr('id',shortcut.id))}</div></div>
    ${sessions.length ? `<details class="custom-run-list" open><summary>已应用场次（${sessions.length}）</summary>${sessions.map(run => runRow(run,shortcut.archived)).join('')}</details>` : ''}</article>`;
}

function categoryRow(category) {
  const color = Object.hasOwn(colors,category.color) ? category.color : 'purple';
  return `<div class="custom-category"><i class="custom-dot custom-swatch-${color}" aria-hidden="true"></i><div class="custom-ident"><strong>${esc(category.name)}</strong>${category.defaultMinutes ? `<small>默认 ${Number(category.defaultMinutes)} 分钟</small>` : ''}</div>
    ${category.archived ? action('custom-category-restore','恢复','reset','small',attr('id',category.id))
      : iconBtn('custom-category-edit','编辑类型 '+category.name,'edit',attr('id',category.id))}</div>`;
}

function starterSteps(steps) {
  const examples = steps.filter(step => step.kind !== 'plan').sort((a,b) =>
    (a.dayOffset || 0) - (b.dayOffset || 0) || (a.time || '').localeCompare(b.time || ''));
  return `<ol class="custom-starter-steps">${examples.slice(0,4).map(step => {
    const offset = step.dayOffset || 0;
    const day = offset === 0 ? '当天' : offset < 0 ? `提前 ${-offset} 天` : `${offset} 天后`;
    return `<li><span>${ico(step.kind === 'event' ? 'calendar' : 'tasks',13)}${day}</span><strong>${esc(step.title)}</strong></li>`;
  }).join('')}</ol>`;
}

const agentPrompt = '请在我的 TimeAgent 个人工作区创建橙色「辩论」类型，默认 90 分钟。把整理辩题与论据、撰写立论与攻防提纲、队内演练保存为「准备模辩」，按比赛日期倒排。先预览下周五 19:00 的校队模辩。';
export function customizePage(state) {
  const categories = state.categories || [];
  const shortcuts = state.shortcuts || [];
  const activeShortcuts = shortcuts.filter(shortcut => !shortcut.archived);
  const pausedShortcuts = shortcuts.filter(shortcut => shortcut.archived);
  const runs = state.shortcutRuns || [];
  const debate = shortcuts.find(item => item.templateId === presetId);
  const showcase = debate || shortcutTemplates.find(item => item.id === presetId);
  const current = categories.filter(category => !category.archived);
  const archived = categories.filter(category => category.archived);
  return `<div class="custom-workspace">
    <section class="custom-starter"><span class="custom-starter-icon">${ico('bolt',25)}</span><div class="custom-starter-copy"><h2>${esc(showcase.name)}</h2>
      <p>${debate ? '选择场次日期，即可预览本次的日程与任务。' : '保存「辩论」类型和备赛步骤，再按比赛日期倒排练习时间。'}</p></div><div class="custom-commands">
      ${debate?.archived ? action('custom-template-restore','恢复准备模辩','reset','primary',attr('id',debate.id))
        : debate ? action('custom-run','开始新场次','play','primary',attr('id',debate.id))
        : action('custom-debate-save','保存准备模辩','plus','primary')}
      ${debate ? action('custom-template-edit','编辑模板','edit','',attr('id',debate.id)) : action('custom-preset-edit','自定义后保存','edit')}</div>
      ${starterSteps(showcase.steps)}</section>
    <div class="custom-layout"><section class="panel"><header class="panel-head"><h2>${ico('flow')}我的快捷功能</h2>${action('custom-template-new','新建快捷功能','plus','small')}</header>
      ${activeShortcuts.length ? `<div class="custom-list">${activeShortcuts.map(shortcut => shortcutCard(shortcut,runs)).join('')}</div>`
        : '<p class="custom-empty">保存「准备模辩」或新建快捷功能，就能为不同日期重复使用同一组步骤。</p>'}
      ${pausedShortcuts.length ? `<details class="custom-archived"><summary>已停用快捷功能（${pausedShortcuts.length}）</summary>${pausedShortcuts.map(shortcut => shortcutCard(shortcut,runs)).join('')}</details>` : ''}</section>
    <section class="panel"><header class="panel-head"><h2>${ico('layers')}我的类型</h2>${action('custom-category-new','新建类型','plus','small')}</header>
      ${current.length ? `<div class="custom-list">${current.map(categoryRow).join('')}</div>` : '<p class="custom-empty">创建类型后，可在日历中给日程分类。</p>'}
      ${archived.length ? `<details class="custom-archived"><summary>已归档类型（${archived.length}）</summary>${archived.map(categoryRow).join('')}</details>` : ''}
    </section></div>
    <section class="panel custom-agent-prompt"><header class="panel-head"><h2>${ico('terminal',18)}交给我的 Agent</h2><a class="text-link" href="#install">安装与连接${ico('right',13)}</a></header>
      <div><blockquote>${esc(agentPrompt)}</blockquote>
      <p class="hint">把这条指令发给接入个人工作区的 Agent，在个人工作台查看结果。</p>
      ${action('copy','复制指令','copy','small',attr('text',agentPrompt))}</div></section>
  </div>`;
}

function categoryForm(category) {
  return `<form class="custom-editor" data-form="custom-category" ${attr('id',category?.id || '')}>
    ${field('类型名称','name','text',category?.name || '','required maxlength="40" autofocus')}
    ${field('默认时长（分钟，可留空）','defaultMinutes','number',category?.defaultMinutes ?? '','min="1" max="1440"')}
    <fieldset><legend>标记颜色</legend><div class="custom-palette">${Object.entries(colors).map(([key,label]) =>
      `<label><input type="radio" name="color" value="${key}" ${key === (category?.color || 'purple') ? 'checked' : ''}>
      <i class="custom-dot custom-swatch-${key}"></i>${label}</label>`).join('')}</div></fieldset>
    ${errorArea}<div class="form-actions">${category ? action('custom-category-archive','归档类型','layers','',attr('id',category.id)) : ''}<span></span>${action('cancel','取消')}
    <button type="submit" class="btn primary">保存类型</button></div></form>`;
}

function categoryNames(categories, step, offerDebate) {
  const options = {'':'不指定'};
  for (const category of categories) if (!category.archived || step.categoryId === category.id) {
    options[category.id] = category.name + (category.archived ? '（已归档）' : '');
  }
  if (offerDebate) options[debateCategory] = '创建并使用「辩论」（橙色）';
  return options;
}

function editorStep(step, categories, opened = false, offerDebate = false) {
  const event = step.kind === 'event';
  const label = event ? '日程' : '相对任务';
  return `<details class="custom-step" data-step-kind="${step.kind}" ${attr('key',step.key)} ${opened ? 'open' : ''}>
    <summary>${esc(step.title || (event ? '新日程' : '新任务'))}<small>${label}</small></summary><div>
    ${field(label+'名称','step-title','text',step.title || '','required maxlength="120"')}
    <div class="form-grid">${field('相对天数（提前填负数）','offset','number',step.dayOffset ?? 0,'required min="-365" max="365"')}
    ${field(event ? '开始时间' : '截止时间','clock','time',step.time || (event ? '19:00':'18:00'),'required')}</div>
    <div class="form-grid">${field(event ? '持续分钟' : '预计用时（分钟）','minutes','number',step.minutes ?? 60,'required min="1" max="10080"')}
    ${event ? select('日程类别','type',eventTypes,step.type || 'personal') : select('任务优先级','priority',priorities,step.priority || 'medium')}</div>
    ${event ? `${select('自定义类型','category',categoryNames(categories,step,offerDebate),step.categoryId || '')}
      <label class="check-field"><input type="radio" name="anchor" value="${esc(step.key)}" ${step.anchor ? 'checked' : ''}>主日程（相对天数为 0，可在运行时改名改时）</label>` : ''}
    <div class="custom-step-controls">${action('custom-step-up','上移','', 'small')}${action('custom-step-down','下移','','small')}${action('custom-step-delete','移除步骤','trash','small')}</div>
    </div></details>`;
}

function templateForm(shortcut, categories, isPreset = false) {
  const plan = shortcut.steps.find(step => step.kind === 'plan');
  const steps = shortcut.steps.filter(step => step.kind !== 'plan');
  return `<form class="custom-editor" data-form="custom-template" ${attr('id',isPreset ? '' : shortcut.id || '')}
    ${attr('template',shortcut.templateId || (isPreset ? presetId : ''))} ${attr('plan-key',plan?.key || '')}>
    ${field('快捷功能名称','name','text',shortcut.name || '','required maxlength="80" autofocus')}
    <fieldset><legend>执行步骤</legend><div data-custom-steps>${steps.map((step,index) => editorStep(step,categories,index === 0,isPreset && step.kind === 'event' && step.anchor)).join('')}</div>
    <div class="custom-commands">${action('custom-step-event','添加日程','plus','small')}${action('custom-step-task','添加相对任务','plus','small')}</div></fieldset>
    <label class="check-field"><input type="radio" name="anchor" value="" ${steps.some(step => step.anchor) ? '' : 'checked'}>不设置主日程</label>
    <label class="check-field"><input type="checkbox" name="plan" ${plan ? 'checked' : ''}>按截止时间倒排学习时段</label>
    ${errorArea}<div class="form-actions">${shortcut.id && !isPreset && !shortcut.archived ? action('custom-template-pause','停用快捷功能','', '',attr('id',shortcut.id)) : ''}<span></span>${action('cancel','取消')}<button type="submit" class="btn primary">保存快捷功能</button></div></form>`;
}

function collectSteps(form) {
  const steps = [...form.querySelectorAll('[data-step-kind]')].map(row => {
    const value = name => row.querySelector(`[name="${name}"]`).value;
    const step = {key:row.dataset.key,kind:row.dataset.stepKind,title:value('step-title').trim(),dayOffset:Number(value('offset')),time:value('clock'),minutes:Number(value('minutes'))};
    if (step.kind === 'event') {
      step.type = value('type');
      if (value('category')) step.categoryId = value('category');
      if (row.querySelector('[name=anchor]').checked) step.anchor = true;
    } else step.priority = value('priority');
    return step;
  });
  if (form.elements.plan.checked) steps.push({key:form.dataset.planKey || newKey(),kind:'plan'});
  return steps;
}

function presetWithCategory(state) {
  const preset = shortcutTemplates.find(item => item.id === presetId);
  const active = (state.categories || []).find(category => category.name === '辩论' && !category.archived);
  return {...preset,steps:preset.steps.map(step => step.kind === 'event' && step.anchor
    ? {...step,categoryId:active?.id || debateCategory} : {...step})};
}

async function saveShortcut(ctx, args) {
  if (args.steps.some(step => step.categoryId === debateCategory)) {
    let category = (ctx.state.categories || []).find(item => item.name === '辩论');
    if (!category) category = (await ctx.perform('create_category',{name:'辩论',color:'ochre'})).category;
    if (category.archived) category = (await ctx.perform('update_category',{id:category.id,archived:false})).category;
    args = {...args,steps:args.steps.map(step => step.categoryId === debateCategory ? {...step,categoryId:category.id} : step)};
  }
  await ctx.perform('save_shortcut',args);
  ctx.closeModal();
  ctx.render();
  ctx.toast('快捷功能已保存');
}

function savedShortcut(state, id) {
  const item = (state.shortcuts || []).find(shortcut => shortcut.id === id);
  if (!item) throw new Error('此快捷功能已不可用，请刷新页面。');
  return item;
}

function runForm(state, shortcut, previous, values = {}) {
  const anchor = (previous?.steps || shortcut.steps).find(step => step.anchor);
  const date = values.date || previous?.date || shift(state.today,7);
  const time = values.time || previous?.time || anchor?.time || '19:00';
  const title = values.title || previous?.title || anchor?.title || shortcut.name;
  return `<form class="custom-editor" data-form="custom-preview" ${attr('id',shortcut.id)} ${attr('occurrence',values.occurrenceKey || previous?.occurrenceKey || newKey())}>
    <p class="custom-target"><strong>${esc(shortcut.name)}</strong> · ${previous ? '更新这个场次，保留原日程和任务的标识。' : '新建独立场次，先核对日程和任务。'}</p>
    ${field(anchor ? '主日程名称' : '场次名称','title','text',title,'required maxlength="180"')}
    ${field(anchor ? '开始时间（北京时间）' : '基准日期（北京时间）','start',anchor ? 'datetime-local' : 'date',anchor ? date+'T'+time : date,'required')}
    ${errorArea}<div class="form-actions">${action('cancel','取消')}<button class="btn primary" type="submit">${ico('search',15)}预览安排</button></div></form>`;
}

function resultList(title, rows) {
  return !rows.length ? '' : `<section class="custom-outcome"><h3>${title}（${rows.length}）</h3><ul>
    ${rows.map(([name,detail]) => `<li><strong>${esc(name)}</strong><small>${esc(detail)}</small></li>`).join('')}</ul></section>`;
}

function interval(record) {
  if (!record) return '';
  const end = record.end.slice(0,10) === record.start.slice(0,10) ? hm(record.end) : pretty(record.end);
  return `${pretty(record.start)} – ${end}`;
}

function conflictsPreview(state, events) {
  const proposedIds = new Set(events.map(event => event.id));
  const rows = [];
  for (const [index, event] of events.entries()) {
    const fixed = listEvents(state,{start:event.start,end:event.end,includeBlocks:false})
      .filter(item => item.fixed !== false && !proposedIds.has(item.id) && !proposedIds.has(item.seriesId));
    const sameRun = events.slice(index+1).filter(item => item.start < event.end && event.start < item.end);
    for (const item of [...fixed,...sameRun]) rows.push([event.title + ' 与 ' + item.title, interval(item)]);
  }
  return rows.length ? `<div class="custom-conflicts">${resultList('时间冲突',rows)}</div>` : '';
}

function otherBlockChanges(changes, ownTasks) {
  const others = (changes || []).filter(change => change.collection === 'blocks'
    && !ownTasks.has((change.after || change.before)?.taskId));
  if (!others.length) return '';
  const rows = others.slice(0,20).map(({before,after}) => {
    const status = before && after ? '调整' : after ? '新增' : '移出';
    const slots = [interval(before),interval(after)].filter(Boolean).join(' → ');
    return `<li><strong>${status} · ${esc((after || before).title)}</strong><small>${esc(slots)}</small></li>`;
  }).join('');
  return `<details class="custom-outcome"><summary>其他任务的时段变动（${others.length}）</summary>
    <ul>${rows}</ul>${others.length > 20 ? '<p class="hint">此处显示前 20 项。</p>' : ''}</details>`;
}

function renderResult(result, ctx, args) {
  const categories = ctx.state.categories || [];
  const preview = result.preview;
  const paused = (ctx.state.shortcuts || []).find(shortcut => shortcut.id === args.id)?.archived;
  const run = result.run;
  const tasks = result.tasks || [];
  const taskIds = new Set(tasks.map(task => task.id));
  const events = (result.events || []).map(event => {
    const category = categories.find(item => item.id === event.categoryId);
    return [event.title, interval(event) + (category ? ' · ' + category.name : '')];
  });
  const blocks = (result.plan?.blocks || []).filter(block => taskIds.has(block.taskId));
  const missing = (result.plan?.unscheduled || []).filter(item => taskIds.has(item.taskId));
  const hasChanges = Boolean(result.changes?.length);
  const info = preview ? (paused ? '此快捷功能已停用，恢复后可应用。' : '核对后再应用到工作区。') : (result.changes && !hasChanges ? '场次已存在，本次无需更改。' : '本场次已写入工作区。');
  const summary = `<p class="custom-target"><strong>${esc(run.title)}</strong> · ${esc(run.date)} ${esc(run.time || '')}<br>${info}</p>
    ${resultList('日程',events)}
    ${preview ? conflictsPreview(ctx.state,result.events || []) : ''}
    ${preview ? (result.events || []).flatMap(event => weeklyRuleWindows(ctx.state,event).map(window => `<p class="custom-warning">${esc(event.title)} 占用了「${esc(window.ruleName)}」的固定留空时段，可在应用前调整。</p>`)).join('') : ''}
    ${resultList('准备任务',tasks.map(task => [task.title,`${pretty(task.dueAt)} 截止 · ${task.estimateMinutes} 分钟`]))}
    ${result.plan ? `<details class="custom-outcome"><summary>本场学习时段（${blocks.length}）</summary>
      ${blocks.length ? `<ul>${blocks.map(block => `<li><strong>${esc(block.title)}</strong><small>${esc(pretty(block.start))} – ${esc(hm(block.end))}</small></li>`).join('')}</ul>` : '<p class="hint">本场暂无可排入的学习时段。</p>'}
      </details>${ruleNotesHtml(result.plan.ruleNotes)}${otherBlockChanges(result.changes,taskIds)}` : ''}
    ${missing.map(item => `<p class="custom-warning">${esc(item.title)} 尚有 ${Number(item.remainingMinutes)} 分钟待安排。</p>`).join('')}`;
  const contextAttrs = attr('args',JSON.stringify(args));
  const controls = preview ? `${action('custom-preview-back','调整参数','edit','',contextAttrs)}
    ${paused ? action('cancel','关闭') : action('custom-apply','确认应用','check','primary',contextAttrs)}`
    : `${action('pick-day','查看日历','calendar','primary',attr('date',run.date))}<a class="btn" href="#tasks">${ico('tasks',15)}查看任务</a>
      ${action('custom-reschedule','再次运行 / 改期','edit','small',attr('id',run.id))}
      ${action('custom-run','新一轮','plus','small',attr('id',run.shortcutId))}`;
  ctx.modal(preview ? '运行预览' : '运行结果',summary + `<div class="custom-result-actions">${controls}</div>`);
}

function selectRun(state, runId) {
  const run = (state.shortcutRuns || []).find(item => item.id === runId);
  if (!run) throw new Error('此场次已不可用，请刷新页面。');
  return run;
}

export async function customizeAction(name, button, ctx) {
  const { state, modal } = ctx;
  const id = button.dataset.id;
  const categories = state.categories || [];
  switch (name) {
    case 'custom-category-new':
      modal('新建类型',categoryForm());
      break;
    case 'custom-category-edit': {
      const category = categories.find(item => item.id === id);
      if (!category) throw new Error('找不到这个类型。');
      modal('编辑类型',categoryForm(category));
      break;
    }
    case 'custom-category-archive':
    case 'custom-category-restore':
      await ctx.perform('update_category',{id,archived:name === 'custom-category-archive'});
      ctx.closeModal(); ctx.render(); ctx.toast(name === 'custom-category-archive' ? '类型已归档' : '类型已恢复');
      break;
    case 'custom-debate-save': {
      const preset = presetWithCategory(state);
      await saveShortcut(ctx,{name:preset.name,templateId:presetId,steps:preset.steps});
      break;
    }
    case 'custom-preset-edit':
      modal('自定义准备模辩',templateForm(presetWithCategory(state),categories,true));
      break;
    case 'custom-template-new':
      modal('新建快捷功能',templateForm({steps:[{key:newKey(),kind:'event',anchor:true}]},categories));
      break;
    case 'custom-template-edit':
      modal('编辑快捷功能',templateForm(savedShortcut(state,id),categories));
      break;
    case 'custom-template-pause':
    case 'custom-template-restore': {
      const shortcut = savedShortcut(state,id);
      const paused = name === 'custom-template-pause';
      await ctx.perform('save_shortcut',{id,name:shortcut.name,archived:paused});
      ctx.closeModal(); ctx.render(); ctx.toast(paused ? '快捷功能已停用' : '快捷功能已恢复');
      break;
    }
    case 'custom-step-event':
    case 'custom-step-task': {
      const list = button.form.querySelector('[data-custom-steps]');
      const stepCount = list.children.length + Number(button.form.elements.plan.checked);
      if (stepCount >= 20) throw new Error('每个快捷功能最多包含 20 个步骤。');
      const kind = name === 'custom-step-event' ? 'event' : 'task';
      list.insertAdjacentHTML('beforeend',editorStep({key:newKey(),kind},categories,true));
      list.lastElementChild.querySelector('input').focus();
      break;
    }
    case 'custom-step-delete':
      button.closest('[data-step-kind]').remove();
      break;
    case 'custom-step-up':
    case 'custom-step-down': {
      const row = button.closest('[data-step-kind]');
      if (name === 'custom-step-up') row.previousElementSibling?.before(row);
      else row.nextElementSibling?.after(row);
      break;
    }
    case 'custom-run':
      modal('运行快捷功能',runForm(state,savedShortcut(state,id)));
      break;
    case 'custom-reschedule': {
      const previous = selectRun(state,id);
      modal('再次运行 / 改期',runForm(state,savedShortcut(state,previous.shortcutId),previous));
      break;
    }
    case 'custom-preview-back': {
      const args = JSON.parse(button.dataset.args);
      const previous = (state.shortcutRuns || []).find(run => run.shortcutId === args.id && run.occurrenceKey === args.occurrenceKey);
      modal('运行快捷功能',runForm(state,savedShortcut(state,args.id),previous,args));
      break;
    }
    case 'custom-apply': {
      const args = JSON.parse(button.dataset.args);
      const result = await ctx.perform('run_shortcut',{...args,preview:false});
      ctx.render(); renderResult(result,ctx,args);
      break;
    }
    default: return false;
  }
  return true;
}

export async function customizeSubmit(form, ctx) {
  const formData = new FormData(form);
  const id = form.dataset.id;
  switch (form.dataset.form) {
    case 'custom-category': {
      const minutes = formData.get('defaultMinutes');
      const args = {name:formData.get('name').trim(),color:formData.get('color'),defaultMinutes:minutes ? Number(minutes) : null};
      const result = await ctx.perform(id ? 'update_category' : 'create_category',id ? {...args,id} : args);
      ctx.closeModal(); ctx.render();
      ctx.toast(!id && !result.created ? '这个名称的类型已存在' : '类型已保存');
      break;
    }
    case 'custom-template': {
      const steps = collectSteps(form);
      if (!steps.some(step => step.kind !== 'plan')) throw new Error('请添加至少一个日程或任务。');
      if (steps.length > 20) throw new Error('每个快捷功能最多包含 20 个步骤。');
      if (steps.some(step => step.anchor && step.dayOffset !== 0)) throw new Error('主日程的相对天数应为 0。');
      const args = {name:formData.get('name').trim(),steps};
      if (id) args.id = id;
      if (form.dataset.template) args.templateId = form.dataset.template;
      await saveShortcut(ctx,args);
      break;
    }
    case 'custom-preview': {
      const start = formData.get('start');
      const args = {id,title:formData.get('title').trim(),date:start.slice(0,10),occurrenceKey:form.dataset.occurrence};
      if (start.includes('T')) args.time = start.slice(11,16);
      const result = await ctx.perform('run_shortcut',{...args,preview:true});
      renderResult(result,ctx,args);
      break;
    }
    default: return false;
  }
  return true;
}
