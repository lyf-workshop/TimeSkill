import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { skillCatalog } from '../src/server/skill-catalog.mjs';

for (const skill of skillCatalog) {
  // TimeAgent has a versioned, hand-authored workflow; its HTTP transport stays shared.
  if (skill.id === 'timeagent') {
    const scriptDir = new URL('../.agents/skills/timeagent/scripts/', import.meta.url);
    await mkdir(scriptDir, { recursive: true });
    await copyFile(new URL('./skill-client.mjs', import.meta.url), new URL('lifepilot.mjs', scriptDir));
    continue;
  }
  const root = new URL(`../.agents/skills/${skill.id}/`, import.meta.url);
  await mkdir(new URL('scripts/', root), { recursive: true });
  await copyFile(new URL('./skill-client.mjs', import.meta.url), new URL('scripts/lifepilot.mjs', root));
  await writeFile(new URL('SKILL.md', root), `---
name: ${skill.id}
description: ${JSON.stringify(`Use LifePilot for ${skill.name}. ${skill.description}`)}
---

# LifePilot ${skill.name}

${skill.workflow}

## 调用

通过首次引导接入后，优先调用 LifePilot MCP 中的同名工具。OpenClaw 使用 \`lifepilot__<工具名>\`。

独立运行下方脚本时，在能访问 LifePilot 实例的进程中注入 \`LIFEPILOT_SKILL_TOKEN\`。默认访问 \`http://127.0.0.1:4310\`，可通过 \`LIFEPILOT_URL\` 选择端口。

从本技能目录运行 \`node scripts/lifepilot.mjs list_tools\`，读取当前授权的参数和可写状态。此技能涉及 ${skill.tools.map(tool => `\`${tool}\``).join('、')}。结构化参数通过 \`--stdin\` 提交。解析文件时通过 \`--file\` 传入用户提供的路径，可用 \`--kind schedule\` 或 \`--kind notice\` 指定用途。

写入使用 \`--request-id\` 携带唯一请求号。传输未返回时使用同一请求号和参数查回原提案。\`pending\` 表示待用户确认，使用 \`get_proposal_status\` 查询状态。外部写入的撤销由工作台执行。请依据实际工具返回说明结果。

常驻提醒和外部同步由 LifePilot 服务运行。服务不可用或凭据权限不足时，说明具体阻塞。
`, 'utf8');
}
