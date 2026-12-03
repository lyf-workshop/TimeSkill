import { action, esc, field, ico } from './ui.mjs';
import { workbenchBookmark } from '../shared/web-workspace.mjs';

const storageKey = 'timeagent.workbench-bookmark.v1';

export function saveWorkbenchBookmark(value) {
  const address = value ? workbenchBookmark(value) : '';
  try {
    if (address) localStorage.setItem(storageKey, address);
    else localStorage.removeItem(storageKey);
  } catch {
    throw new Error('浏览器未允许保存地址。可以使用浏览器自带的书签。');
  }
}

export function workspaceChoices({ personalSite, personal, browserOnly, canCopyShared }) {
  const pageAddress = location.origin + location.pathname;
  const browserHome = browserOnly ? '#home' : '?workspace=browser#home';
  const browserBookmark = pageAddress + '?workspace=browser#home';
  const sharedBookmark = pageAddress + '#home';
  const sharedHome = personal ? '#home' : sharedBookmark;
  const prompt = '打开我的工作台。';
  let saved = '';
  try {
    const value = localStorage.getItem(storageKey);
    if (value) saved = workbenchBookmark(value);
  } catch {}
  return `<div class="workspace-choices">
    ${saved ? `<div class="saved-workbench"><a class="text-link" href="${esc(saved)}" rel="noreferrer" referrerpolicy="no-referrer">打开已保存的工作台 ${ico('arrowUp',13)}</a><small>${esc(saved)}</small></div>` : ''}
    ${personalSite ? `<section><h3>${ico('home',18)}当前个人服务</h3><p>进入此服务，与已授权的 Agent 共用日程和任务。</p>
      <div class="workspace-choice-actions"><a class="btn small" href="${esc(sharedHome)}">打开 Agent 工作台 ${ico('right',13)}</a>${canCopyShared ? action('copy','复制 Agent 工作台链接','copy','small',`data-text="${esc(sharedBookmark)}"`) : ''}</div></section>` : ''}
    <section><h3>${ico('terminal',18)}部署在自己的电脑</h3>
      <p>在与自己 Codex 或 OpenClaw 的对话中说“打开我的工作台”。在这台电脑上点开链接，就能看到 Agent 刚才安排的日程。</p>
      <div class="workspace-choice-actions">${action('copy','复制打开指令','copy','small',`data-text="${esc(prompt)}"`)}
        <a class="text-link" href="#install">本机安装指南 ${ico('right',12)}</a></div></section>
    <section><h3>${ico('layers',18)}部署在服务器</h3>
      <p>同样对 Agent 说“打开我的工作台”，在手机或电脑点开它给你的一次性链接。没有固定域名时，服务会按需建立临时 HTTPS 连接。</p>
      <div class="workspace-choice-actions">${action('copy','复制打开指令','copy','small',`data-text="${esc(prompt)}"`)}</div>
      <details class="workspace-address"${saved ? '' : ' open'}><summary>已有工作台地址</summary>
        <form data-form="workspace-bookmark">
          ${field('工作台地址','address','text',saved,'required inputmode="url" autocomplete="off" placeholder="https://time.example.edu/"')}
          <div class="form-error" role="alert"></div>
          <div class="workspace-choice-actions"><button class="btn primary small" type="submit" value="open">保存并打开</button><button class="btn small" type="submit">保存地址</button>${saved ? action('forget-workbench','移除书签','','small') : ''}</div>
          <small>地址仅保存在当前浏览器。一次性解锁链接请直接在浏览器地址栏打开。</small>
        </form></details>
      <a class="text-link" href="./guide/hosted.md" target="_blank" rel="noopener">服务器部署指南 ${ico('arrowUp',12)}</a></section>
    <section><h3>${ico('sidebar',18)}仅用当前浏览器</h3>
      <p>无需部署，日程和待办保存在这台设备的当前浏览器。</p>
      <div class="workspace-choice-actions"><a class="btn small" href="${browserHome}">打开浏览器工作台 ${ico('right',13)}</a>
        ${browserOnly ? action('copy','复制工作台链接','copy','small',`data-text="${esc(browserBookmark)}"`) : ''}</div></section>
  </div>`;
}
