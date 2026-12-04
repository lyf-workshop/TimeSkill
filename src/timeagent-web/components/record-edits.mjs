import {editFieldValue} from '../shared/timeagent.mjs';

const labels = {title:'名称',start:'开始时间',end:'结束时间',type:'类型',categoryId:'日程类别',calendarId:'日历本',allDay:'全天',
  fixed:'固定安排',repeat:'重复',until:'重复截止',location:'地点',dueAt:'截止时间',priority:'优先级',progress:'完成进度',estimateMinutes:'预计用时'};

function displayValue(form,key,value) {
  if (value == null || value === '') return '未设置';
  if (typeof value === 'boolean') return value ? '是' : '否';
  const select = form.elements.namedItem(key === 'categoryId' ? 'type' : key);
  return [...(select?.options || [])].find(option => option.value === value)?.textContent || String(value);
}

function showConflict(form, current, base, patch) {
  const area = form.querySelector('.form-error');
  const changed = Object.keys(patch.expected).filter(key => editFieldValue(current,key) !== patch.expected[key] &&
    editFieldValue(current,key) !== patch[key]);
  if (!changed.length) { area.textContent = '记录又有更新，请重新保存以核对。'; return; }
  const heading = document.createElement('strong');
  heading.textContent = '同一字段已有其他修改，请核对后再保存。';
  const list = document.createElement('ul');
  for (const key of changed) {
    const row = document.createElement('li');
    row.textContent = labels[key] + '：已保存「' + displayValue(form,key,editFieldValue(current,key)) + '」，你的修改「' + displayValue(form,key,patch[key]) + '」';
    list.append(row);
  }
  const keep = document.createElement('button');
  keep.type = 'button';
  keep.className = 'btn small';
  keep.textContent = '保留我的修改并保存';
  keep.addEventListener('click',() => {
    for (const key of changed) base[key] = editFieldValue(current,key);
    form.dataset.editBase = JSON.stringify(base);
    area.replaceChildren();
    const submit = form.querySelector('button[type="submit"],.form-actions button.primary');
    if (submit) form.requestSubmit(submit);
    else form.requestSubmit();
  });
  area.replaceChildren(heading,list,keep);
}

// The server applies the patch and compares its expected values inside the same workspace transaction.
export async function saveFormRecord(form, values, perform, latest) {
  const {form:kind,id} = form.dataset;
  if (!id) { await perform('create_' + kind,values,form); return true; }
  if (!form.dataset.editBase) throw new Error('此记录已有变更，请重新打开后核对。');
  const base = JSON.parse(form.dataset.editBase);
  const patch = {id,expected:{}};
  for (const [key,value] of Object.entries(values)) {
    if (key === 'completedSteps') { patch.completedSteps = value; continue; }
    const old = editFieldValue(base,key);
    if (value !== old) { patch[key] = value; patch.expected[key] = old; }
  }
  if (!Object.keys(patch.expected).length && !patch.completedSteps) return true;
  try { await perform('update_' + kind,patch,form); return true; }
  catch (error) {
    if (error.status !== 409 || !error.message.startsWith('编辑冲突')) throw error;
    const current = await latest(kind,id);
    if (!current) throw new Error('这条记录已被移除，表单仍保留你的修改。');
    showConflict(form,current,base,patch);
    return false;
  }
}
