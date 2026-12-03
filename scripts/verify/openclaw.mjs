import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createApplication } from '../../src/server/index.mjs';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const executable = process.env.OPENCLAW_ENTRY;
if (!executable) throw new Error('Set OPENCLAW_ENTRY to an installed openclaw executable or openclaw.mjs.');
const model = process.env.TIMEAGENT_TEST_MODEL || 'gemma4:e4b';
const ollama = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
const available = await fetch(new URL('/api/tags', ollama)).then((response) => response.json());
if (!available.models?.some((item) => item.name === model))
  throw new Error('The selected local Ollama model is unavailable.');
const work = await mkdtemp(join(tmpdir(), 'timeagent-agent-'));
const workspace = join(work, 'workspace');
await mkdir(join(workspace, 'skills'), { recursive: true });
await cp(join(root, '.agents', 'skills', 'timeagent'), join(workspace, 'skills', 'timeagent'), { recursive: true });
const token = () => randomBytes(32).toString('base64url');
const operator = token();
const key = token();
const tool = 'timeagent_create_event';
const permitted = [tool, 'timeagent_list_events', 'timeagent_check_conflicts'];
const client = 'openclaw-verification';
const app = createApplication({
  mode: 'personal',
  file: join(work, 'test.sqlite'),
  startJobs: false,
  env: {
    AGENT_SEED_DEMO: 'false',
    AGENT_TIME_ZONE: 'Asia/Shanghai',
    AGENT_WORKBENCH_TOKEN: operator,
    AGENT_SKILL_CLIENTS: JSON.stringify([{ id: client, token: key, tools: permitted }]),
  },
});
await new Promise((yes, no) => {
  app.server.once('error', no);
  app.server.listen(0, '127.0.0.1', yes);
});
try {
  const url = 'http://127.0.0.1:' + app.server.address().port;
  const bridge = join(root, 'scripts', 'lifepilot-mcp.mjs');
  const config = {
    agents: {
      defaults: { workspace, skipBootstrap: true, model: { primary: 'ollama/' + model }, timeoutSeconds: 280 },
    },
    gateway: { mode: 'local', bind: 'loopback', auth: { mode: 'token', token: '${OPENCLAW_GATEWAY_TOKEN}' } },
    models: {
      providers: {
        ollama: {
          baseUrl: ollama,
          api: 'ollama',
          apiKey: 'ollama-local',
          timeoutSeconds: 270,
          models: [{ id: model, name: model, input: ['text'], contextTokens: 16384, params: { num_ctx: 16384 } }],
        },
      },
    },
    skills: { allowBundled: [] },
    tools: { allow: ['read', 'lifepilot__*'], toolSearch: false },
    mcp: {
      servers: {
        lifepilot: {
          command: process.execPath,
          args: [bridge],
          cwd: root,
          env: { LIFEPILOT_URL: url, LIFEPILOT_SKILL_TOKEN: '${LIFEPILOT_SKILL_TOKEN}' },
          toolFilter: { include: ['list_tools', ...permitted] },
        },
      },
    },
  };
  const configFile = join(work, 'openclaw.json');
  await writeFile(configFile, JSON.stringify(config));
  const title = '材料实验组会';
  const start = '2026-12-03T15:00';
  const end = '2026-12-03T16:00';
  const prompt =
    '帮我记一下：北京时间 2026 年 12 月 3 日下午三点到四点，在材料楼 302 有个「材料实验组会」。';
  const args = [
    'agent',
    '--local',
    '--agent',
    'main',
    '--session-id',
    randomUUID(),
    '--thinking',
    'off',
    '--timeout',
    '280',
    '--message',
    prompt,
    '--json',
  ];
  const js = /\.[cm]?js$/i.test(executable);
  const { stdout } = await run(js ? process.execPath : executable, js ? [resolve(executable), ...args] : args, {
    cwd: workspace,
    windowsHide: true,
    timeout: 330000,
    maxBuffer: 8_000_000,
    env: {
      ...process.env,
      OPENCLAW_STATE_DIR: work,
      OPENCLAW_CONFIG_PATH: configFile,
      OPENCLAW_GATEWAY_TOKEN: token(),
      LIFEPILOT_SKILL_TOKEN: key,
      OPENCLAW_DISABLE_BONJOUR: '1',
    },
  });
  const unlock = await fetch(url + '/api/workbench/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: operator }),
  });
  const { state } = await fetch(url + '/api/timeagent/state', {
    headers: { cookie: unlock.headers.get('set-cookie').split(';')[0] },
  }).then((response) => response.json());
  const matches = state.events.filter((item) =>
    item.title === title && item.start === start && item.end === end && item.location === '材料楼 302');
  const [event] = matches;
  const entry = state.history.find(
    (item) =>
      item.source === 'Agent · ' + client && item.tool === 'create_event' && item.status === 'success' &&
      item.diff.some((change) => change.collection === 'events' && change.id === event?.id && change.before === null),
  );
  if (matches.length !== 1 || !entry)
    throw new Error(
      'The model turn did not produce the requested workspace event and its authenticated audit entry. Inspect this isolated test run in ' +
        work,
    );
  const output = {
    verified: true,
    platform: 'OpenClaw',
    model,
    executedAt: entry.time,
    source: client,
    prompt,
    tool: 'lifepilot__' + tool,
    arguments: entry.params || entry.arguments,
    result: entry.result,
    steps: [{ tool: 'create_event', before: null, after: event, entryId: entry.id }],
    note: '独立测试工作区。真实本机模型经 OpenClaw、stdio MCP 和已授权 REST 接口执行；服务端读回新增日程及审计记录。',
  };
  if (!output.arguments || !output.result) throw new Error('Missing argument/result audit payload.');
  const outputFile = process.argv[2];
  if (outputFile) await writeFile(resolve(outputFile), JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(
    JSON.stringify({
      verified: true,
      tool: output.tool,
      entry: entry.id,
      event: event.title,
      model,
      agentOutputBytes: stdout.length,
      outputFile,
    }),
  );
} finally {
  await app.close();
}
