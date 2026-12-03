import { pathToFileURL } from 'node:url';
import { ensureOnboardingService, OnboardingError } from './lifepilot-onboarding.mjs';
import { runSkillCommand } from './skill-client.mjs';

async function connectClient(client, options) {
  if (!['codex', 'openclaw'].includes(client)) throw new OnboardingError('请选择 codex 或 openclaw。');
  const { url, settings } = await ensureOnboardingService(options);
  process.env.LIFEPILOT_URL = url;
  process.env.LIFEPILOT_SKILL_TOKEN = settings.clients[client];
}

export async function startConnectedMcp(client, options = {}) {
  await connectClient(client, options);
  await import('./lifepilot-mcp.mjs');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [flag, client, ...rest] = process.argv.slice(2);
  try {
    if (flag !== '--client' || (rest.length && (rest[0] !== '--call' || !rest[1])))
      throw new OnboardingError('用法：lifepilot-connected-mcp.mjs --client codex|openclaw [--call TOOL …]');
    if (rest.length) {
      await connectClient(client);
      await runSkillCommand(rest.slice(1));
    } else {
      await startConnectedMcp(client);
    }
  } catch (error) {
    const message = error instanceof OnboardingError || rest[0] === '--call' ? error.message : '无法启动 LifePilot MCP。';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
