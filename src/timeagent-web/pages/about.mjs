import { ico } from '../components/ui.mjs';
import { projectResource } from '../components/project-resources.mjs';

export function aboutContent() {
  const flow = [
    ['terminal', '外部 Agent', '理解校园通知'],
    ['plug', 'TimeSkill', '提供日程工具'],
    ['layers', '个人服务', '授权与排程'],
    ['calendar', '工作台', '查看结果'],
  ];
  return `<div class="about-project">
    <header class="about-intro"><span>Qoder 高校创造力大赛参赛作品</span>
      <h3>TimeSkill · 日程管理 Skill</h3>
      <p>把老师的改期通知发给自己的 Codex 或 OpenClaw。它会调用 TimeSkill 查课表、核对冲突并调整安排，你可以在个人工作台查看结果。</p>
    </header>
    <ol class="about-flow" aria-label="个人工作区的调用流程">${flow.map(([icon, title, detail]) => `<li><span class="about-flow-icon">${ico(icon, 18)}</span><span><strong>${title}</strong><small>${detail}</small></span></li>`).join('')}</ol>
    <dl class="about-data">
      <div><dt>${ico('calendar', 16)}浏览器日历</dt><dd>日、周、月视图采用 <a href="https://github.com/fullcalendar/fullcalendar" target="_blank" rel="noopener noreferrer">FullCalendar Standard</a>，按 <a href="./vendor/fullcalendar/LICENSE.txt" target="_blank" rel="noopener">MIT 许可</a>使用。</dd></div>
      <div><dt>${ico('flask', 16)}体验沙盒</dt><dd>预设场景在浏览器运行，数据保存在当前浏览器。</dd></div>
      <div><dt>${ico('shield', 16)}个人工作区</dt><dd>获授权的 Agent 和网页使用同一份日程。工作区可部署在自己的电脑、服务器或容器中，日程与任务存入 SQLite。</dd></div>
      <div><dt>${ico('sliders', 16)}个人排程规则</dt><dd>每周三给排练留空，写代码优先排连续 90 分钟。你可以随时修改规则，并查看每次排程怎样采用它。</dd></div>
    </dl>
    <div class="about-links">
      <a href="#playground" class="btn primary">${ico('play', 15)}进入 Skill 体验</a>
      <a href="#rules" class="btn">${ico('sliders',15)}体验排程规则</a>
      <button type="button" data-act="real-trace" class="btn">${ico('history', 15)}真实调用实录</button>
      <a href="${projectResource('./source/index.html')}" rel="noreferrer" class="about-source">${ico('code', 15)}浏览源码${ico('arrowUp', 12)}</a>
    </div>
  </div>`;
}
