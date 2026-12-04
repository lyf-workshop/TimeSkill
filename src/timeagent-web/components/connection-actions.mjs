import { action, esc, ico } from './ui.mjs';
import { campusDay } from '../shared/timeagent-model.mjs';

const providers = new Set(['gmail', 'notion', 'github', 'feishu', 'google-tasks']);
const reads = new WeakMap();
const volatileRequests = new Map();
const names = {
  query:'搜索关键词', title:'标题', description:'说明', content:'笔记正文', body:'正文', notes:'备注', due:'截止日期',
  owner:'仓库所有者', repo:'仓库名称', state:'Issue 状态', to:'收件人', subject:'邮件主题', draftId:'草稿 ID',
  expectedTo:'草稿收件人', expectedSubject:'草稿主题', expectedBody:'草稿全文',
};
const states = { open:'未关闭', closed:'已关闭', all:'全部', completed:'已完成', needsAction:'未完成' };
const itemTool = (item, name) => item?.configured && providers.has(item.id) && item.tools?.find(tool => tool.name === name);
const attr = (id, name) => `data-id="${esc(id)}" data-tool="${esc(name)}"`;

export function applicationOperations(item, labels, view) {
  if (!item.configured || !providers.has(item.id)) return null;
  if (!item.tools?.length) return '<p>当前授权没有开放操作。</p>';
  const receipt = view.lastProposal;
  return `<div class="connection-operations">${item.tools.map(tool =>
    `<button type="button" data-act="connection-tool" ${attr(item.id,tool.name)}>
      <span>${esc(labels[tool.name] || tool.description)}</span><small>${tool.mode === 'write' ? '需审批' : '读取'}</small>${ico('right',14)}</button>`).join('')}</div>
    ${receipt?.provider === item.id ? `<a class="text-link connection-receipt" href="#approvals/${esc(encodeURIComponent(receipt.id))}">查看上次提交的审批 ${ico('right',14)}</a>` : ''}`;
}

function operationField(key, spec, required, tool) {
  let title = names[key] || spec.description || key;
  const datetime = key === 'due' && tool.name === 'feishu_tasks_create';
  if (datetime) title = '截止时间（设备本地时间）';
  if (key === 'to' || key === 'expectedTo') title += '（多个地址用逗号分隔）';
  if (key === 'query' && tool.name === 'gmail_search') title = 'Gmail 搜索条件';
  const attrs = `name="${esc(key)}"${required ? ' required' : ''}${spec.maxLength ? ' maxlength="' + Number(spec.maxLength) + '"' : ''}`;
  let input;
  if (spec.enum) input = `<select ${attrs}>${spec.enum.map(value => `<option value="${esc(value)}">${esc(states[value] || value)}</option>`).join('')}</select>`;
  else if (['body','expectedBody','notes','description','content'].includes(key)) input = `<textarea ${attrs} rows="4"></textarea>`;
  else input = `<input ${attrs} type="${datetime ? 'datetime-local' : key === 'due' ? 'date' : 'text'}"${key === 'query' && tool.name === 'gmail_search' ? ' placeholder="如 is:unread"' : ''}>`;
  return `<label class="field">${esc(title)}${required ? '' : '（选填）'}${input}</label>`;
}

function operationForm(id, tool) {
  const required = tool.schema?.required || [];
  const fields = Object.entries(tool.schema?.properties || {}).filter(([key]) => key !== 'pageToken');
  const render = ([key,spec]) => operationField(key,spec,required.includes(key),tool);
  const repo = fields.filter(([key]) => ['owner','repo'].includes(key) && !required.includes(key));
  return `<form data-form="connection-action" ${attr(id,tool.name)} autocomplete="off">
    ${fields.filter(entry => !repo.includes(entry)).map(render).join('')}
    ${repo.length ? `<details class="connection-repo"><summary>指定仓库（默认使用连接配置）</summary>${repo.map(render).join('')}</details>` : ''}
    <div class="form-error" role="alert"></div>
    <div class="form-actions">${action('cancel','关闭')}<button type="submit" class="btn primary">${tool.mode === 'write' ? '提交审批' : '查询'}</button></div>
    <small data-operation-status role="status"></small>
    <div class="connection-output" data-operation-output aria-live="polite"></div></form>`;
}

function valuesFor(form, tool) {
  const args = {};
  for (const key of Object.keys(tool.schema?.properties || {})) {
    const input = form.elements.namedItem(key);
    if (!input || !input.value.trim()) continue;
    if (input.type === 'datetime-local') args[key] = new Date(input.value).toISOString();
    else args[key] = input.tagName === 'TEXTAREA' ? input.value : input.value.trim();
  }
  return args;
}

function resultLink(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? `<a class="text-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">打开原记录 ${ico('arrowUp',12)}</a>` : '';
  } catch { return ''; }
}

function stamp(value, dateOnly = false) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value);
  return dateOnly ? campusDay(date) : date.toLocaleString('zh-CN',{hour12:false});
}

function resultRow(row) {
  const title = (row.number ? '#' + row.number + ' ' : '') + (row.subject || row.title || '无标题');
  const flag = row.state || row.status;
  const meta = [row.from, flag && (states[flag] || flag), typeof row.completed === 'boolean' && (row.completed ? '已完成' : '未完成'),
    row.due && '截止 ' + stamp(row.due,row.dueDateOnly), stamp(row.date || row.createdAt)].filter(Boolean);
  const text = row.snippet || row.notes || row.description;
  return `<li><strong>${esc(title)}</strong>${meta.length ? `<small>${esc(meta.join(' · '))}</small>` : ''}
    ${text ? `<p>${esc(text)}</p>` : ''}${resultLink(row.url)}</li>`;
}

function showRead(form, item, tool, data, args) {
  const next = data?.nextPageToken;
  reads.set(form, { args, next, draft:tool.name === 'gmail_get_draft' ? data : null });
  let rows;
  if (tool.name === 'gmail_get_draft') {
    rows = `<dl class="connection-draft"><dt>收件人</dt><dd>${esc(data.to)}</dd><dt>主题</dt><dd>${esc(data.subject)}</dd>
      <dt>正文</dt><dd><pre>${esc(data.body)}</pre></dd></dl>
      ${itemTool(item, 'gmail_send_draft') ? action('connection-send-read-draft','提交发送审批','shield','small',attr(item.id,'gmail_send_draft')) : ''}`;
  } else {
    if (!Array.isArray(data?.items)) throw new Error('服务未返回预期的查询结果。');
    rows = data.items.length ? `<h3>本页 ${data.items.length} 条结果</h3><ul class="connection-result-list">${data.items.map(resultRow).join('')}</ul>`
      : '<p>没有查到符合条件的记录。</p>';
    if (next) rows += action('connection-next','下一页','right','small',attr(item.id,tool.name));
  }
  const output = form.querySelector('[data-operation-output]');
  output.innerHTML = rows;
  output.scrollIntoView({block:'nearest'});
}

function pendingRequest(key) {
  // Store only a content hash and an opaque request ID, never the form fields.
  const available = [];
  let id;
  for (const name of ['localStorage','sessionStorage']) {
    try {
      const storage = window[name];
      const stored = storage.getItem(key);
      available.push(storage);
      id ||= stored;
    } catch {}
  }
  id ||= volatileRequests.get(key) || crypto.randomUUID();
  volatileRequests.set(key,id);
  for (const storage of available) {
    try { storage.setItem(key,id); break; } catch {}
  }
  return {id, acknowledge() {
    if (volatileRequests.get(key) === id) volatileRequests.delete(key);
    for (const storage of available) {
      try { if (storage.getItem(key) === id) storage.removeItem(key); } catch {}
    }
  }};
}

async function runOperation(form, item, tool, args, view, ctx, labels) {
  const input = {provider:item.id, tool:tool.name, arguments:args};
  let pending;
  if (tool.mode === 'write') {
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(input)));
    const signature = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
    const key = 'timeskill.app-request.' + ctx.workspaceId + '.' + signature;
    pending = navigator.locks ? await navigator.locks.request(key,() => pendingRequest(key)) : pendingRequest(key);
    input.workspaceId = ctx.workspaceId;
    input.requestId = pending.id;
  }
  const status = form.querySelector('[data-operation-status]');
  status.textContent = tool.mode === 'write' ? '正在提交审批…' : '正在读取…';
  let response;
  try { response = await ctx.request('/api/timeagent/app-action',input); }
  finally { status.textContent = ''; }
  const visible = form.isConnected && form.closest('dialog')?.open;
  if (tool.mode === 'write') {
    if (response.kind !== 'proposal' || !response.approvalId) throw new Error('服务未返回审批编号，请重试。');
    view.lastProposal = { provider:item.id, id:response.approvalId };
    ctx.render();
    if (visible) {
      ctx.modal('已提交审批',`<p>${esc(item.name)} · ${esc(labels[tool.name] || tool.description)}</p>
        <a class="btn primary" href="#approvals/${esc(encodeURIComponent(response.approvalId))}">${ico('shield',16)}查看并核对提案</a>`);
      pending.acknowledge();
    }
    return;
  }
  if (response.kind !== 'read' || !response.data) throw new Error('服务未返回读取结果。');
  if (visible) showRead(form,item,tool,response.data,args);
}

export async function openApplicationOperation(button, view, ctx, labels) {
  const item = view.integrations.find(item => item.id === ctx.provider && item.id === button.dataset.id);
  const tool = itemTool(item, button.dataset.tool);
  if (!tool) throw new Error('该操作当前不可用，请刷新连接状态。');
  const getDraft = tool.name === 'gmail_send_draft' && itemTool(item, 'gmail_get_draft');
  if (button.dataset.act === 'connection-send-read-draft') {
    const form = button.closest('form');
    const draft = reads.get(form)?.draft;
    if (!draft || draft.id !== form.elements.namedItem('draftId')?.value.trim()) throw new Error('请先读取要发送的草稿。');
    return runOperation(form,item,tool,{draftId:draft.id, expectedTo:draft.to, expectedSubject:draft.subject, expectedBody:draft.body},view,ctx,labels);
  }
  const formTool = getDraft || tool;
  ctx.modal(getDraft ? '读取要发送的 Gmail 草稿' : labels[tool.name] || tool.description, operationForm(item.id, formTool));
  if (formTool.mode === 'read' && !Object.keys(formTool.schema?.properties || {}).some(key => key !== 'pageToken')) {
    const form = document.querySelector('dialog[open] form[data-form="connection-action"]');
    if (form) await runOperation(form,item,formTool,{},view,ctx,labels);
  }
}

export async function submitApplicationOperation(form, view, ctx, labels) {
  const item = view.integrations.find(item => item.id === ctx.provider && item.id === form.dataset.id);
  const tool = itemTool(item,form.dataset.tool);
  if (!tool) throw new Error('该操作当前不可用，请刷新连接状态。');
  await runOperation(form,item,tool,valuesFor(form,tool),view,ctx,labels);
}

export async function nextOperationPage(button, view, ctx, labels) {
  const form = button.closest('form');
  const saved = reads.get(form);
  const item = view.integrations.find(item => item.id === ctx.provider && item.id === button.dataset.id);
  const tool = itemTool(item,button.dataset.tool);
  if (!saved?.next || tool?.mode !== 'read') return;
  const current = valuesFor(form,tool);
  if (Object.keys(tool.schema.properties).some(key => key !== 'pageToken' && current[key] !== saved.args[key]))
    throw new Error('查询条件已更改，请重新查询。');
  await runOperation(form,item,tool,{...current,pageToken:saved.next},view,ctx,labels);
}
