import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const directory = fileURLToPath(new URL('../', import.meta.url));
const receipt = join(directory, 'references', 'local-install.json');

async function locateProject() {
  try {
    const binding = JSON.parse(await readFile(receipt, 'utf8'));
    if (!isAbsolute(binding.projectRoot || '')) throw new Error('Skill 的安装收据缺少原工作区路径。');
    return binding.projectRoot;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const checkout = resolve(directory, '../../..');
  if (resolve(checkout, '.agents/skills/timeskill') === resolve(directory)) {
    try {
      if (JSON.parse(await readFile(join(checkout, 'package.json'), 'utf8')).name === 'lifepilot') return checkout;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const personal = join(homedir(), '.timeagent', 'personal');
  try { if ((await lstat(join(personal, '.timeagent-bootstrap-v1'))).isFile()) return personal; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  throw new Error('这份 Skill 尚未绑定个人运行时，请先按首次接入流程安装。');
}

try {
  const project = await locateProject();
  const entry = join(project, 'scripts', 'lifepilot-skill-update.mjs');
  const { updateCommand } = await import(pathToFileURL(entry).href);
  console.log(JSON.stringify(await updateCommand(process.argv.slice(2), { project, skillDirectory: directory })));
} catch (error) { console.error(error.message); process.exitCode = 1; }
