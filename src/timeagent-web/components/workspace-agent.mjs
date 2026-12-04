import { action, esc, ico } from './ui.mjs';
import { replayHtml } from './workflow-replay.mjs';

const states = {completed:'已完成',confirmation_required:'待确认',clarification:'需要补充',conflict:'时间冲突'};
const dateTime = value => typeof value === 'string' ? value.replace('T',' ') : '';
const json = value => {
  const raw = JSON.stringify(value ?? null,null,2);
  return esc(raw.length > 7000 ? raw.slice(0,7000) + '\n…（已截短）' : raw);
};

export function createAgentView() {
  return {capability:null,checking:false,busy:false,draft:'',error:'',result:null,replayOpen:null};
}

function eventSummary(event) {
  if (!event?.start || !event.end) return '';
  return `<div class="workspace-agent-event">${ico('calendar',16)}<span><strong>${esc(event.title)}</strong>
    <small>${esc(dateTime(event.start))} – ${esc(event.start.slice(0,10) === event.end.slice(0,10) ? event.end.slice(11,16) : dateTime(event.end))}${event.location ? ' · '+esc(event.location) : ''}</small></span></div>`;
}

function traceRows(trace) {
  if (!Array.isArray(trace) || !trace.length) return '';
  return `<details class="workspace-agent-trace" data-agent-trace><summary>工具调用（${trace.length}）</summary>
    ${trace.map(call => `<details><summary><code>${esc(call.tool)}</code></summary><small>参数</small><pre>${json(call.arguments)}</pre>
      <small>返回结果</small><pre>${json(call.result)}</pre></details>`).join('')}</details>`;
}

function resultHtml(result,busy) {
  if (!result) return '';
  const proposal = result.status === 'confirmation_required' && result.proposal;
  const rows = result.rows || [];
  return `<div class="workspace-agent-result" data-agent-result>
    <strong>${esc(states[result.status] || '运行结果')}</strong><p>${esc(result.reply)}</p>
    ${eventSummary(proposal?.event || result.readback)}
    ${rows.length ? `<ul>${rows.slice(0,4).map(row => `<li>${esc(row.title || '空闲')} · ${esc(dateTime(row.start))}–${esc(row.end?.slice(11,16))}</li>`).join('')}</ul>` : ''}
    ${proposal ? `<div class="workspace-agent-buttons">${action('agent-confirm',busy ? '正在写入…' : '确认写入日历','check','primary small',busy ? 'disabled aria-busy="true"' : '')}
      ${action('agent-dismiss','取消','','small',busy ? 'disabled' : '')}</div>` : ''}
    ${traceRows(result.trace)}</div>`;
}

export function workspaceAgentPanel(view,evidence,{personal,browser,hosted}) {
  const capability = view.capability;
  const available = !!capability?.available && !browser;
  const demo = !personal && !browser;
  const scope = personal ? '个人工作区' : '示例工作区';
  const modelName = available && capability.model ? String(capability.model) : '';
  const replay = evidence?.verified && replayHtml(evidence);
  const recording = !!document.querySelector('meta[name="timeagent-recording"][content="available"]');
  const status = browser ? '仅此浏览器' : view.checking ? '正在检查' : available ? '模型已连接' :
    hosted ? '模型未就绪' : '浏览器沙盒';
  let content;
  if (available) {
    const writePending = view.result?.status === 'confirmation_required';
    const example = '例如，帮我找明天下午能连续学习 90 分钟的空档。';
    content = `<form data-form="workspace-agent"><label class="workspace-agent-prompt" for="agent-instruction">日程指令</label>
      <textarea id="agent-instruction" name="instruction" rows="2" maxlength="1000" required placeholder="${example}" ${view.busy ? 'readonly' : ''}>${esc(view.draft)}</textarea>
      <div class="workspace-agent-submit"><small title="${esc(modelName)}">${esc(scope)}${modelName ? ' · '+esc(modelName) : ''}</small>
      <button type="submit" class="btn primary small" ${view.busy || writePending ? 'disabled' : ''}>${ico('arrow',14)}${writePending ? '等待确认' : view.busy ? '运行中…' : '运行指令'}</button></div></form>`;
  } else {
    const description = browser ? '这里的日程与任务保存在当前浏览器。与 Agent 共用的工作台保存在个人服务上，可以用 ICS 迁入这份日历里的日程。' :
      view.checking ? '正在检查本机服务的模型连接。' :
      hosted ? (capability?.reason || '当前服务的模型暂不可用。') : '下方是 OpenClaw 把一句组会通知写入个人日历的实测。连接自己的 Agent 后，就可以在对话里安排日程、导入课表。';
    content = `<p class="workspace-agent-empty">${esc(description)}</p>
      <div class="workspace-agent-unavailable"><a class="text-link" href="#install">连接自己的 Agent ${ico('right',12)}</a>
      ${hosted && !browser ? action('agent-status',view.checking ? '检查中…' : '重新检查','reset','small',view.checking ? 'disabled aria-busy="true"' : '') : ''}</div>`;
  }
  return `<section class="dash-panel workspace-agent" data-workspace-agent><header class="dash-head"><h2>${ico('terminal',18)}交给 Agent</h2>
    <span class="workspace-agent-state ${available ? 'ready' : ''}" data-agent-status role="status">${esc(status)}</span></header>
    <div class="workspace-agent-body">${content}
      ${view.error ? `<p class="workspace-agent-error" role="alert">${esc(view.error)}</p>` : ''}
      ${view.busy ? '<p class="workspace-agent-wait" role="status">正在处理指令，请稍候。</p>' : ''}
      ${resultHtml(view.result,view.busy)}
      ${replay || recording ? `<details class="workspace-agent-example" data-agent-example ${(view.replayOpen ?? (demo && !hosted)) ? 'open' : ''}>
        <summary>${ico('flow',14)}查看真实工作流${ico('right',12)}</summary>
        ${replay || ''}${recording ? action('agent-recording','观看 OpenClaw 工作流回放','play','small') : ''}</details>` : ''}
    </div></section>`;
}

export function recordingDialog() {
  return `<div class="workspace-recording"><video controls playsinline preload="metadata" tabindex="0" poster="./media/timeagent-demo-poster.jpg"
    src="./media/timeagent-demo.mp4" aria-label="OpenClaw 调用日程管理 Skill 写入日历的实测回放">
    <track kind="captions" label="简体中文" srclang="zh-CN" src="./media/timeagent-demo.zh.vtt" default>
    </video><div><span>录制时的名称为 TimeAgent · 普通话旁白 · 中文字幕</span><a class="text-link" href="./guide/recording.md" target="_blank" rel="noopener">录制分镜${ico('arrowUp',12)}</a></div></div>`;
}

function occupied(invoke,event) {
  const check = invoke('check_conflicts',{start:event.start,end:event.end});
  return [...(check.events || []),...(check.ruleWindows || []).map(window => ({...window,title:window.ruleName || window.name || '每周留空'}))];
}

export function demoIntent(action,invoke) {
  const args = action?.arguments;
  if (!args || typeof args !== 'object') throw new Error('模型未返回有效的操作参数。');
  if (action.tool === 'find_free_time' || action.tool === 'list_events') {
    const result = invoke(action.tool,args);
    const free = action.tool === 'find_free_time';
    const rows = free ? result.slots : result.events;
    const reply = rows.length ? `在当前工作区找到 ${rows.length} ${free ? '段符合条件的空档' : '项日程'}。` :
      free ? '当前工作区的日历在所查范围内没有符合条件的空档。' : '当前工作区在所查范围内没有记录日程。';
    return {status:'completed',reply,rows};
  }
  if (action.tool !== 'create_event' || !args.title || !args.start || !args.end) throw new Error('模型返回了此工作台不支持的操作。');
  const event = {title:args.title,start:args.start,end:args.end,type:'meeting',...(args.location && {location:args.location})};
  const rows = occupied(invoke,event);
  if (rows.length) return {status:'conflict',reply:'拟定时段已被占用，请选择其他时间。',rows};
  return {status:'confirmation_required',reply:'请核对日程内容，确认后写入当前示例日历。',
    proposal:{id:crypto.randomUUID(),event}};
}

export function confirmDemo(proposal,invoke) {
  const event = proposal.event;
  const rows = occupied(invoke,event);
  if (rows.length) return {status:'conflict',reply:'确认时发现新的时间冲突，请换一个时段再安排。',rows};
  const sourceKey = 'workbench-agent:'+proposal.id;
  const saved = invoke('create_event',{...event,sourceKey}).event;
  const {events} = invoke('list_events',{start:event.start,end:event.end,sourceKey,includeBlocks:false});
  const readback = events.find(row => row.id === saved.id || row.seriesId === saved.id);
  if (!readback) throw new Error('未读回本次日程，已取消本次写入。');
  return {status:'completed',reply:'已写入并读回当前示例工作区的日程。',readback};
}
