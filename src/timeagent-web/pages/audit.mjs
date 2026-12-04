import { action, empty, esc, ico, json, jump, pretty, shift } from '../components/ui.mjs';
import { changes } from '../components/tool-results.mjs';

const utcTime = (value) =>
  value
    ? new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Shanghai',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(value)) + ' UTC+8'
    : '—';

function auditStatus(entry) {
  const proposal = entry.result?.approvalId && entry.result.status;
  const labels = {pending:'待确认', executing:'正在执行', rejected:'已拒绝', failed:'失败', uncertain:'待核对', partial:'部分完成'};
  const failed = entry.status === 'error' || proposal === 'failed';
  const resultLabel = failed ? '失败' : labels[proposal] || (entry.result?.readback && proposal === 'approved' ? '已读回' : '成功');
  const waiting = ['pending', 'executing', 'uncertain', 'rejected', 'partial'].includes(proposal);
  return `<span class="agent-status ${failed ? 'error' : waiting ? 'pending' : ''}">${ico(failed ? 'warn' : waiting ? 'clock' : 'check', 12)}${resultLabel}</span>`;
}

function auditRows(history) {
  return `<div class="agent-table-wrap"><table class="agent-table"><thead><tr><th>时间 <small>UTC+8</small></th><th>Agent / 来源</th><th>工具调用</th><th>调用参数（摘要）</th><th>执行结果</th></tr></thead><tbody>${history.map((entry) => {
    const summary = Object.entries(entry.params || {}).slice(0, 2).map(([key, value]) =>
      key + '=' + (typeof value === 'object' ? JSON.stringify(value) : String(value))).join(' · ');
    return `<tr><td><time datetime="${esc(entry.time)}">${esc(utcTime(entry.time).replace(' UTC+8', ''))}</time></td><td><span class="agent-source">${ico(entry.source?.startsWith('Agent') ? 'terminal' : 'user', 14)}${esc(entry.source)}</span></td><td><button type="button" class="agent-tool-link" data-act="audit-detail" data-id="${esc(entry.id)}" aria-label="${esc('查看 ' + entry.source + ' 的 ' + entry.tool + ' 详情')}"><code>${esc(entry.tool)}</code><span class="agent-sr">${esc(entry.source)}</span></button></td><td><span class="audit-arguments" title="${esc(summary)}">${esc(summary || '—')}</span></td><td>${auditStatus(entry)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function auditFilter(key, title, choices, selected) {
  return `<label class="audit-filter"><span class="agent-sr">${esc(title)}</span><select aria-label="${esc(title)}" data-audit-filter="${esc(key)}">${choices.map(([value, label]) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;
}
export function auditProposalLink(entry, localPersonal) {
  const proposal = entry.result?.approvalId;
  return localPersonal && typeof proposal === 'string' && proposal
    ? `<a class="text-link" href="#approvals/${esc(encodeURIComponent(proposal))}">查看此提案与执行回执</a>` : '';
}

function inlineAudit(entry, localPersonal) {
  return `<section class="panel agent-inspection"><div class="agent-section-head"><h2>执行详情 <code>${esc(entry.externalTool || entry.tool)}</code></h2>${auditStatus(entry)}</div>${auditProposalLink(entry,localPersonal)}<div class="audit-inspector">
    ${[['args', '调用参数', `<pre>${json(entry.params || {})}</pre>`], ['result', '执行结果', `<pre>${json(entry.result)}</pre>`], ['diff', '数据变化', changes(entry.diff)]].map(([key, label, body], index) => `<input class="audit-radio" type="radio" name="audit-inspector-tab" id="audit-view-${key}" ${index === 0 ? 'checked' : ''}><label for="audit-view-${key}">${label}</label><div class="inspection-body">${body}</div>`).join('')}</div></section>`;
}
function publicExample(record) {
  if (!record?.verified) return '';
  const event = record.result?.event;
  if (!event) return '';
  return `<section class="panel"><div class="agent-section-head"><h2>${ico('terminal', 17)}公开实测记录</h2>
    <span class="agent-muted-label">${esc(utcTime(record.executedAt))}</span></div>
    <div class="audit-example"><p><strong>${esc(record.platform)}</strong> 在测试工作区创建了「${esc(event.title)}」。</p>
    <p>${esc(pretty(event.start))} – ${esc(event.end.slice(11))} · ${esc(event.location)}</p>
    ${action('real-trace', '查看实际调用', 'code', 'small')}</div></section>`;
}
export function auditPage(state, ui = {}, personal = false, localPersonal = false) {
  const source = ui.auditSource || 'all';
  const range = ui.auditRange || 'all';
  const history = state.history || [];
  const sources = [...new Set(history.map((entry) => entry.source))].sort();
  if (source !== 'all' && !sources.includes(source)) sources.push(source);
  const days = { today: 1, week: 7, month: 30 }[range];
  const now = Date.now();
  const campusDate = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const cutoff = days ? Date.parse(shift(campusDate, 1 - days) + 'T00:00:00+08:00') : -Infinity;
  const rows = history.filter((entry) => (source === 'all' || entry.source === source) && Date.parse(entry.time) >= cutoff);
  const selected = rows.find((entry) => entry.id === ui.auditSelected) || rows[0];
  const detail = selected ? inlineAudit(selected, localPersonal) : !personal && !history.length ? publicExample(ui.evidence) : '';
  const approvals = personal ? '<a class="text-link" href="#approvals">待确认事项</a>' : '';
  return `<div class="agent-audit"><section class="panel"><div class="agent-section-head audit-toolbar"><h2>Agent 执行记录</h2><div class="audit-filters">${approvals}${auditFilter('auditSource', '筛选 Agent 或来源', [['all', '全部 Agent'], ...sources.map((name) => [name, name])], source)}${auditFilter('auditRange', '筛选时间范围', [['all', '全部时间'], ['today', '今天'], ['week', '最近 7 天'], ['month', '最近 30 天']], range)}</div></div>${rows.length ? auditRows(rows) : `<div class="agent-audit-empty">${empty(history.length ? '没有符合筛选条件的调用' : '还没有工具调用', history.length ? '更改 Agent 或时间范围可查看其他记录。' : '在 Skill Playground 运行场景即可查看本次调用的参数和结果。')}${!history.length ? jump('playground', '打开 Skill Playground') : ''}</div>`}</section>${detail}</div>`;
}
