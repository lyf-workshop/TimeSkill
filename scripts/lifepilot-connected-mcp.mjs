import { pathToFileURL } from 'node:url';
import { ensureOnboardingService, OnboardingError, verifyOnboardingClient } from './lifepilot-onboarding.mjs';
import { agentClients, isAgentClient } from '../src/shared/agent-clients.mjs';
import { runSkillCommand } from './skill-client.mjs';

async function connectClient(client, options) {
  if (!isAgentClient(client)) throw new OnboardingError('不支持的 Agent 客户端。');
  const state = await ensureOnboardingService(options);
  await verifyOnboardingClient(state, client);
  process.env.LIFEPILOT_URL = state.url;
  process.env.LIFEPILOT_SKILL_TOKEN = state.settings.clients[client];
}

export async function startConnectedMcp(client, options = {}) {
  await connectClient(client, options);
  const { runMcp } = await import('./lifepilot-mcp.mjs');
  const { managedUpdateSession } = await import('./lifepilot-update-session.mjs');
  await runMcp({ updates: await managedUpdateSession() });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [flag, client, ...rest] = process.argv.slice(2);
  try {
    if (flag !== '--client' || (rest.length && (rest[0] !== '--call' || !rest[1])))
      throw new OnboardingError('用法：lifepilot-connected-mcp.mjs --client ' + agentClients.join('|') + ' [--call TOOL …]');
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
