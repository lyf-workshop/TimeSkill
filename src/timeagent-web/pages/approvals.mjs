import { action, esc, ico } from '../components/ui.mjs';

const labels = {
  pending: '待确认', executing: '执行中', approved: '已执行', rejected: '已拒绝',
  partial: '部分完成', uncertain: '结果待核对', failed: '失败',
  done: '已完成', undoing: '正在撤销', undone: '已撤销',
};
const appleOperations = {
  icloud_calendar_create: {name:'新增', effect:'删除这条新建的日程'},
  icloud_calendar_update: {name:'改期', effect:'恢复改期前的日程'},
  icloud_calendar_shift: {name:'改期', effect:'恢复改期前的日程'},
  icloud_calendar_delete_event: {name:'删除', effect:'恢复已删除的原日程'},
};
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function time(value) {
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? `<time datetime="${esc(value)}">${esc(dateFormat.format(instant))}</time>` : '';
}

function status(value, label = labels[value]) {
  return `<span class="approval-status" data-status="${esc(value)}">${esc(label || value)}</span>`;
}

function proposalStatus(item, withdrawn) {
  return withdrawn ? status('undone','已撤回') : status(item.status);
}

function row(item, selectedId, withdrawn) {
  const source = item.requestedBy || '个人工作台';
  return `<li><a href="#approvals/${encodeURIComponent(item.id)}" ${item.id === selectedId ? 'aria-current="true"' : ''}>
    <span class="approval-row-title"><strong>${esc(item.title)}</strong>${proposalStatus(item,withdrawn)}</span>
    <small>${esc(source)} · ${time(item.createdAt)}</small></a></li>`;
}

function decisionAttributes(id, act, busy) {
  const pending = busy?.id === id && busy.act === act;
  return `data-id="${esc(id)}" ${busy ? 'disabled' : ''} ${pending ? 'data-pending aria-busy="true"' : ''}`;
}

function undoControl(item, busy, proposal) {
  if (!item.undoable || item.undone || item.status !== 'done') return '';
  const operation = appleOperations[proposal?.tool];
  const label = operation ? '撤回' + operation.name : '撤销本次操作';
  const {title, calendarName} = proposal?.readback || {};
  const target = title ? [calendarName, '「' + title + '」'].filter(Boolean).join(' · ') : proposal?.title;
  return `<details ${busy?.act === 'approval-undo' && busy.id === item.id ? 'open' : ''}><summary>${label}</summary>
    ${operation ? `<p>${esc(target)}<br>确认后将${operation.effect}。</p>` : ''}
    ${action('approval-undo',operation ? '确认' + label : '确认撤销','reset','small',decisionAttributes(item.id,'approval-undo',busy))}</details>`;
}

function receiptRows(entries, busy, proposal) {
  return `<ul class="approval-receipts">${entries.map(item => `<li>
    <div class="approval-row-title"><strong>${esc(item.title)}</strong>${item.undone && appleOperations[proposal?.tool] ? status('undone','已撤回') : status(item.undone ? 'undone' : item.status)}</div>
    <p>${esc(item.detail)}</p><small>${time(item.createdAt)}</small>
    ${undoControl(item,busy,proposal)}
  </li>`).join('')}</ul>`;
}

function receiptFields(value) {
  const fields = {title:'标题', calendarName:'日历', start:'开始', end:'结束', location:'地点', deleted:'已删除', verified:'已核实',
    accountId:'账户编号', calendarId:'日历编号', resourceId:'原记录编号', uid:'事件 UID', etag:'事件版本', eventId:'事件编号',
    id:'记录编号',number:'Issue 编号',draftId:'草稿编号',messageId:'邮件编号',threadId:'会话编号',subject:'主题',to:'收件人',due:'截止',url:'来源链接'};
  return `<dl class="approval-fields">${Object.entries(value).filter(([,v]) => v != null && v !== '').map(([key,v]) => {
    const url = key === 'url' && URL.parse(v);
    const content = url?.protocol === 'https:' && !url.username && !url.password
      ? `<a href="${esc(url.href)}" rel="noreferrer" target="_blank">打开原记录</a>` : esc(v);
    return `<div><dt>${esc(fields[key] || key)}</dt><dd>${typeof v === 'boolean' ? (v ? '是' : '否') : content}</dd></div>`;
  }).join('')}</dl>`;
}

function detail(item, activities, busy, withdrawn) {
  const records = activities.filter(record => record.approvalId === item.id);
  const target = item.targetName || item.provider || '个人工作台';
  return `<article class="panel approval-detail" aria-label="提案详情">
    <header><div class="approval-row-title"><h2>${esc(item.title)}</h2>${proposalStatus(item,withdrawn)}</div>
      <p>由 ${esc(item.requestedBy || '个人工作台')} 提交 · ${time(item.createdAt)}</p></header>
    <dl class="approval-fields">
      <div><dt>目标应用</dt><dd>${esc(target)}</dd></div>
      <div><dt>工具</dt><dd><code>${esc(item.tool)}</code></dd></div>
      ${item.sourceRecord ? `<div><dt>来源记录</dt><dd>${esc(item.sourceRecord.provider)} · ${esc(item.sourceRecord.title)}<br><code>${esc(item.sourceRecord.id)}</code></dd></div>` : ''}
      ${item.sourceApprovalId ? `<div><dt>原提案</dt><dd><a href="#approvals/${encodeURIComponent(item.sourceApprovalId)}">查看原提案</a></dd></div>` : ''}
    </dl>
    <h3>操作内容</h3><div class="approval-snapshot">${esc(item.detail || item.title)}</div>
    ${item.status === 'pending' ? `<div class="approval-actions">${action('approval-approve','批准并执行','check','primary',decisionAttributes(item.id,'approval-approve',busy))}${action('approval-reject','拒绝','close','',decisionAttributes(item.id,'approval-reject',busy))}</div>` :
      `<h3>处理结果</h3><p>${withdrawn ? '本次日历操作已撤回。' : esc(item.message || labels[item.status])} ${!withdrawn && item.decidedAt ? time(item.decidedAt) : ''}</p>`}
    ${item.publication ? `<p>已发布 ${esc(item.publication.published)} / ${esc(item.publication.requested)} 项 · ${esc(item.publication.calendarId)}</p>` : ''}
    ${item.failure ? `<p class="approval-error">${esc(item.failure)}</p>` : ''}
    ${item.readback ? `<h3>${item.readback.deleted && item.readback.verified ? '已核实原日程从目标日历删除' : item.readback.etag && item.readback.uid ? '从目标日历读回' : '日历写入回执'}</h3>${receiptFields(item.readback)}` : ''}
    ${item.receipt ? `<h3>目标应用返回的记录</h3>${receiptFields(item.receipt)}` : ''}
    ${item.verification ? `<h3>待核对的原记录</h3>${receiptFields(item.verification)}` : ''}
    ${records.length ? `<h3>执行回执</h3>${receiptRows(records, busy, item)}` : ''}
    ${appleOperations[item.tool] && item.status === 'approved' && !withdrawn && !records.some(record => record.undoable || record.status === 'undoing')
      ? '<p>当前没有可用的撤回操作，请核对目标日历中的原记录。</p>' : ''}
  </article>`;
}

export function approvalsPage({data, selectedId, busy = false, error = '', local = false} = {}) {
  if (!local) return '<section class="panel approval-message">请在部署设备的本机个人工作台查看和处理待确认事项。</section>';
  const refresh = action('approval-refresh','刷新','reset','small',busy ? 'disabled' : '');
  const errorHtml = error ? `<p class="approval-error" role="alert">${esc(error)}</p>` : '';
  if (!data) return `<section class="panel approval-message">${errorHtml || '<p role="status">正在读取待确认事项…</p>'}${refresh}</section>`;
  const {items, activities} = data;
  const pending = items.filter(item => item.status === 'pending');
  const handled = items.filter(item => item.status !== 'pending');
  const selected = selectedId ? items.find(item => item.id === selectedId) : pending[0] || handled[0];
  const undoneIds = new Set(activities.filter(record => record.undone).map(record => record.approvalId));
  const withdrawn = item => (appleOperations[item.tool] || item.sourceRecord) && (undoneIds.has(item.id) || item.status === 'undone');
  const list = entries => `<ul class="approval-list">${entries.map(item => row(item, selected?.id, withdrawn(item))).join('')}</ul>`;
  const previous = activities.filter(item => !item.approvalId);
  return `<div class="approval-page">${errorHtml}
    <div class="approval-layout" ${selectedId ? 'data-deep-linked' : ''}><section class="panel approval-index"><header><h2>${ico('inbox',18)}待确认（${pending.length}）</h2>${refresh}</header>
      ${pending.length ? list(pending) : '<p>当前没有需要确认的提案。</p>'}
      ${handled.length ? `<h3>处理记录（${handled.length}）</h3>${list(handled)}` : ''}
    </section>
    ${selected ? detail(selected, activities, busy, withdrawn(selected)) : selectedId ? '<section class="panel approval-message">当前工作区找不到这项提案。 <a href="#approvals">查看全部事项</a></section>' : ''}
    </div>
    ${previous.length ? `<section class="panel approval-previous"><h2>历史执行回执</h2>${receiptRows(previous,busy)}</section>` : ''}
  </div>`;
}
