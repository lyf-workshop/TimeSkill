import { esc, ico, json, action, pill } from '../components/ui.mjs';
import { projectRepository, projectResource } from '../components/project-resources.mjs';
import { isLocalWorkbenchAddress, webWorkspace } from '../shared/web-workspace.mjs';
const platforms = {
  Codex: {
    cmd: 'npm run connect -- --agent codex',
    desc: '安装器注册本机服务，将 Skill 安装到当前用户的技能目录，日常可以从其他项目发起查询。',
    path: '~/.agents/skills/timeskill/',
  },
  OpenClaw: {
    cmd: 'npm run connect -- --agent openclaw',
    desc: '先完成 OpenClaw 的模型与网关配置，再在项目根目录运行安装器。可为便携客户端指定 --cli。',
    path: 'skills/timeskill/',
  },
  Qoder: {
    cmd: 'qoderclicn mcp add --scope project timeagent node ./scripts/lifepilot-mcp.mjs',
    desc: '将 Skill 文件夹放入项目，再配置个人服务地址与授权令牌。Qoder 云端模型的端到端调用仍待验证。',
    path: '.qoder/skills/timeskill/',
  },
};
function evidenceHtml(ev) {
  if (!ev?.verified) return '<p class="hint">此部署尚未载入已核验的调用记录。</p>';
  return `<div class="evidence"><div class="inline">${pill('实测记录', 'green')}<strong>${esc(ev.platform)}</strong></div><p>${esc(ev.prompt)}</p><small>${esc(ev.model)} · ${esc(ev.executedAt)}</small><details><summary>查看实际调用</summary><p>${esc(ev.note || '')}</p><pre>${json({ tool: ev.tool, arguments: ev.arguments, result: ev.result, ...(ev.steps ? { steps: ev.steps } : {}) })}</pre></details></div>`;
}
function installStep(number, title, body) {
  return `<div class="agent-step"><span>${number}</span><div><h3>${esc(title)}</h3>${body}</div></div>`;
}
function platformSteps(platform, personal) {
  const archivePath = projectResource('./downloads/timeskill-source.zip');
  const source = `<a download href="${archivePath}" rel="noreferrer">项目源码包（ZIP）</a>`;
  if (platform === 'quick') {
    const skillPath = projectResource('./downloads/timeskill.zip');
    const archive = new URL(skillPath, location.origin + location.pathname).href;
    const workspace = webWorkspace(location.search, document.querySelector('meta[name=timeagent-mode]')?.content === 'personal');
    const personalSite = workspace.personal;
    const homeHref = personalSite || workspace.browser ? '#home' : './?workspace=browser#home';
    const loopback = ['localhost','127.0.0.1','[::1]'].includes(location.hostname) && !archivePath.startsWith('https://');
    const sourceHint = loopback ? '首次安装可使用我提供的 Skill 安装包。' : `首次安装请从 ${archive} 下载并安装 Skill。`;
    const firstMessage = `帮我安装日程管理 Skill「TimeSkill」，然后打开我的工作台。请沿用已有的个人工作区，给我可以在自己浏览器点开的链接。${sourceHint}`;
    return `${installStep(1, '给自己的 Agent 安装 TimeSkill', `<p>把这句话发给自己的 OpenClaw 或 Codex。首次安装也可以直接把<a download href="${skillPath}" rel="noreferrer">Skill 安装包</a>交给 Agent，包内附有个人服务。</p>${command(firstMessage, '复制首次使用指令')}`)}
      ${installStep(2, '从浏览器进入自己的工作台', `${command('打开我的工作台。')}<p>在与自己 Agent 的私聊中点开登录链接，即可看到刚才的日程。也可以说「打开我的日历」直达课表。</p><p>浏览器与服务同机时可直接访问。跨设备时，Agent 使用已有私人网址，或按需建立临时 HTTPS 连接。一次性链接默认在一分钟内有效。需要更长时间时，可以请 Agent 生成 15 分钟内有效的链接。</p><a class="text-link" href="./guide/hosted.md" target="_blank" rel="noopener">跨设备访问与固定网址 ${ico('arrowUp',12)}</a>`)}
      ${installStep(3, '把附件发给 Agent', `${command('把这个 ICS 附件导入我的个人工作台，导完后告诉我新增了哪几项。')}<p>可以用<a download href="./evidence/study-week.ics">两项实验安排的示例附件</a>试一次。要写入手机日历，再指定目标账户和日历。</p>`)}
      ${installStep(ico('calendar', 14), personalSite ? '与 Agent 共用的工作台' : '仅在浏览器使用', `<p>${personalSite ? '这里的日程和任务由网页与已授权的 Agent 共同读写。' : '在浏览器工作台直接管理日程与待办，数据保存在当前浏览器。日程可用 ICS 迁入个人服务。'}</p><a class="btn small" href="${homeHref}">${ico('sidebar',15)}打开${personalSite ? '个人' : '浏览器'}工作台</a>`)}
      <div class="client-shortcuts" aria-label="各客户端的安装命令">${Object.keys(platforms).map((name) => action('install-client', name + ' 安装命令', 'terminal', 'small', `data-id="${name}"`)).join('')}</div>`;
  }
  const setup = platforms[platform];
  const qoder = platform === 'Qoder';
  return `${installStep(1, '准备项目', `<p>解压${source}，进入项目根目录。${qoder ? '将 Skill 文件夹放入 <code>.qoder/skills/timeskill/</code>。' : '在此目录安装依赖。'}</p>${command('npm ci')}`)}
    ${installStep(2, '连接 ' + platform, `<p>${esc(setup.desc)}${qoder ? '依照<a href="./guide/installation.md" target="_blank" rel="noopener">手工配置说明</a>启动个人服务并设置客户端令牌，再注册 MCP。' : ''}</p>${command(setup.cmd)}<p class="step-path">技能目录 <code>${esc(setup.path)}</code></p>`)}
    ${installStep(3, qoder ? '核对项目配置' : '试用一次日常查询', qoder ? `<p>从同一个项目启动 Qoder，在新会话通过 <code>/skills</code> 核对技能。</p>${command('qoderclicn mcp get --scope project --json timeagent')}` : `<p>把这句话发给 Agent，即可读取工作台里的待办。</p>${command('看看我还有哪些待办。')}`)}
    ${installStep(4, qoder ? '在 Agent 中验证' : '打开个人工作台', qoder ? `<p>发出一次查询，在${personal ? '当前' : '个人'}工作台的执行记录中核对返回值。</p>${command('本周有哪些课？')}` : `<p>在私聊中发送下面这句话，点开 Agent 给你的个人链接。</p>${command('打开我的工作台。')}`)}`;
}
function installPage(personal, connections, ui) {
  const platform = Object.hasOwn(platforms, ui.platform) ? ui.platform : 'quick';
  const localApi = personal && isLocalWorkbenchAddress(location);
  const tabs = [['quick', '快速开始'], ...Object.keys(platforms).map((name) => [name, name + ' 安装'])];
  const guideTabs = tabs.map(([key, label]) => `<button type="button" aria-pressed="${key === platform}" class="${key === platform ? 'active' : ''}" data-act="platform" data-id="${key}">${esc(label)}</button>`).join('');
  const evidence = ui.evidence?.verified;
  return `<div class="agent-install"><div class="install-guide-tabs" aria-label="选择安装指南">${guideTabs}<a href="./guide/tools.md" target="_blank" rel="noopener">接口文档 ${ico('arrowUp', 12)}</a></div>
    <div class="agent-install-layout"><div class="agent-install-main"><section class="panel agent-guide" aria-label="${esc(platform === 'quick' ? '快速开始' : platform + ' 安装')}">${platformSteps(platform, personal)}</section><section class="panel"><div class="agent-section-head"><h2>${ico('terminal', 17)} 真实 Agent 调用</h2><a class="text-link" href="./evidence/agent.json" target="_blank" rel="noopener">查看 JSON ${ico('arrowUp', 12)}</a></div>${evidenceHtml(ui.evidence)}</section></div>
    <aside class="agent-install-aside"><section class="panel"><div class="agent-section-head"><h2>Skill 简介</h2></div><div class="agent-aside-body"><p>为你的 Agent 提供校园日程、任务规划与通知处理工具。</p><ul class="skill-capabilities">${['管理课程、活动与重复日程', '拆解任务，安排学习时段', '查找空闲时间并检测冲突', '导入与导出 ICS 日历'].map((item) => `<li>${ico('check', 15)}${item}</li>`).join('')}</ul></div></section>
    <section class="panel"><div class="agent-section-head"><h2>Agent 会把事项记在哪里？</h2></div><div class="agent-aside-body"><p>有起止时间的安排放进日历，可勾选的事项放进待办清单。提前提醒跟随具体日程，每周留空和专注偏好保存在工作台。</p><p>可以告诉 Agent“以后组会放科研日历”。新建时按偏好选一本可写的 iCloud 日历，改期时更新原日历中的那一条。Apple 提醒事项需要单独支持该清单的连接。</p><a class="text-link" href="#rules">查看排程规则 ${ico('right',14)}</a></div></section>
    <section class="panel"><div class="agent-section-head"><h2>支持的 Agent</h2></div><div class="client-support">${[['Codex', '工具发现'], ['OpenClaw', evidence ? '写入已验证' : '可配置'], ['Qoder', '配置已验证']].map(([name, status]) => `<button type="button" data-act="install-client" data-id="${name}"><span>${ico('terminal', 15)} ${name}</span><small>${esc(status)}</small></button>`).join('')}</div></section>
    <section class="panel"><div class="agent-section-head"><h2>接口与授权</h2>${ico('shield', 16)}</div><div class="agent-aside-body">${localApi ? `<p>当前个人服务地址</p><code class="endpoint">${esc(location.origin)}/api/skill/v1</code>` : '<p>Agent 使用安装器返回的个人服务地址。工作台顶部可打开或保存自己的浏览器入口。</p>'}<p>手工接入使用 <code>LIFEPILOT_URL</code> 和 <code>LIFEPILOT_SKILL_TOKEN</code>。</p>${localApi ? action('test-connection', '测试授权连接', 'plug', 'small') : action('test-guide', '查看连接测试命令', 'terminal', 'small')}${personal ? `<small>已配置 ${connections.length} 个客户端</small>` : ''}</div></section>
    <section class="panel"><div class="agent-section-head"><h2>项目资源</h2></div><div class="resource-list"><a download href="${projectResource('./downloads/timeskill-source.zip')}" rel="noreferrer">${ico('download', 16)}项目源码 ZIP${ico('download', 14)}</a><a download href="${projectResource('./downloads/timeskill.zip')}" rel="noreferrer">${ico('plug', 16)}TimeSkill 安装包（含个人服务）${ico('download', 14)}</a><a href="./guide/installation.md" target="_blank" rel="noopener">${ico('book', 16)}完整安装指南 ${ico('arrowUp', 14)}</a><a href="${projectResource('./source/index.html')}" rel="noreferrer">${ico('code', 16)}浏览本版源码 ${ico('right', 14)}</a>${repositoryLink()}</div></section></aside></div></div>`;
}
function repositoryLink() {
  const base = document.querySelector('meta[name=timeagent-repository]')?.content || projectRepository;
  try {
    const url = new URL(base);
    if (url.href === new URL(projectResource('./source/index.html'), location.href).href) return '';
    if (url.protocol === 'https:')
      return `<a data-repository href="${esc(url.href)}" target="_blank" rel="noopener">${ico('code')}GitHub 仓库 ${ico('arrowUp', 15)}</a>`;
  } catch {}
  return '';
}
function command(s, label = '复制') {
  return `<div class="command"><code>${esc(s)}</code>${action('copy', label, 'copy', 'small', `data-text="${esc(s)}"`)}</div>`;
}
export { installPage, command, evidenceHtml };
