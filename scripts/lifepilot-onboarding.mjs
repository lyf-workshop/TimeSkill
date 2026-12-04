import { spawn, execFile } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, link, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as reservePort } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { agentClients, isAgentClient } from '../src/shared/agent-clients.mjs';
import { createCalendarBrowserSessions, registerPath, progressPath, exchangePath, skipPath } from '../src/server/calendar-handoff.mjs';
import { parsePublicOrigin, isPublicWorkbenchHost, isWorkbenchNavigation } from '../src/server/request-origin.mjs';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const script = fileURLToPath(import.meta.url);
const host = '127.0.0.1';
const controlPath = '/_lifepilot_onboarding';
const activationFile = 'runtime-activation.json';
const additionalTools = [
  'get_agenda', 'get_timetable', 'get_plan', 'list_tasks', 'list_goals', 'list_memories',
  'get_briefing', 'list_notices', 'get_learning', 'get_workload', 'simulate_change',
  'parse_intake', 'create_task', 'update_task', 'create_goal_plan', 'save_memory', 'apply_intake',
  'sync_calendar', 'icloud_calendar_discover', 'icloud_calendar_list', 'icloud_calendar_create', 'icloud_calendar_update', 'icloud_calendar_shift', 'icloud_calendar_delete_event', 'confirm_icloud_event_proposal',
  'icloud_calendar_list_preferences', 'icloud_calendar_save_preference', 'icloud_calendar_remove_preference',
  'publish_calendar_plan', 'publish_course_calendar',
];
const calendarKeys = Object.freeze({
  google: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', 'GOOGLE_CALENDAR_ID', 'GOOGLE_ACCESS_TOKEN'],
  icloud: ['ICLOUD_CALENDAR_USERNAME', 'ICLOUD_CALENDAR_APP_PASSWORD', 'ICLOUD_CALENDAR_ID'],
});
const oauthKeys = prefix => ['CLIENT_ID', 'CLIENT_SECRET', 'REFRESH_TOKEN'].map(key => `${prefix}_${key}`);
const managed = Object.freeze({
  gmail: {
    keys: [...oauthKeys('GMAIL'), 'GMAIL_ACCESS_TOKEN'],
    tools: ['gmail_search', 'gmail_get_draft', 'gmail_create_draft', 'gmail_send_draft'],
  },
  'google-tasks': {
    keys: [...oauthKeys('GOOGLE_TASKS'), 'GOOGLE_TASKS_ACCESS_TOKEN', 'GOOGLE_TASKLIST_ID'],
    tools: ['google_tasks_list', 'google_tasks_create'],
  },
  notion: { keys: ['NOTION_TOKEN', 'NOTION_PARENT_PAGE_ID'], tools: ['notion_search', 'notion_create_page'] },
  feishu: {
    keys: [...oauthKeys('FEISHU'), 'FEISHU_USER_ACCESS_TOKEN', 'FEISHU_ACCESS_EXPIRES_AT'],
    tools: ['feishu_tasks_list', 'feishu_tasks_create'],
  },
  github: { keys: ['GITHUB_TOKEN', 'GITHUB_OWNER', 'GITHUB_REPO'], tools: ['github_issues_list', 'github_issue_create'] },
});
const originalClients = ['codex', 'openclaw'];
const tokenValid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const newToken = () => randomBytes(32).toString('base64url');
const starts = new Map();

export class OnboardingError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function readConfig(path, message) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new OnboardingError(message);
  }
}

async function prepareStateDir(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    await chmod(path, 0o700);
    return;
  }
  const run = promisify(execFile);
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  try {
    const { stdout } = await run(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true });
    const sid = stdout.match(/\bS-1-(?:\d+-)+\d+\b/)?.[0];
    if (!sid) throw new Error();
    await run(join(system, 'icacls.exe'), [path, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], { windowsHide: true });
  } catch {
    throw new OnboardingError('无法保护 LifePilot 私人工作区目录，请使用支持文件权限的本机目录。');
  }
}

async function writeConfig(path, data, createOnly = false) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    if (createOnly) await link(temporary, path);
    else await rename(temporary, path);
  } catch (error) {
    if (!createOnly || error.code !== 'EEXIST') throw new OnboardingError('无法保存 LifePilot 私人工作区配置。');
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

function listen(server, port) {
  return new Promise((fulfill, reject) => {
    server.once('error', reject);
    server.listen({ host, port, exclusive: true }, () => {
      server.removeListener('error', reject);
      fulfill(server.address().port);
    });
  });
}

async function choosePort(preferred) {
  const reservation = reservePort();
  let port;
  try {
    port = await listen(reservation, preferred);
  } catch (error) {
    if (!['EADDRINUSE', 'EACCES'].includes(error.code) || !preferred) throw error;
    port = await listen(reservation, 0);
  }
  await new Promise(fulfill => reservation.close(fulfill));
  return port;
}

const settingsInvalid = 'LifePilot 私人工作区配置无法读取或已损坏。';

export async function getOnboardingState({ root = defaultRoot, port = 4313 } = {}) {
  root = await realpath(resolve(root));
  const stateDir = join(root, 'data', 'onboarding');
  const file = join(stateDir, 'settings.json');
  let settings = await readConfig(file, settingsInvalid);
  if (settings === undefined) {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new OnboardingError('LifePilot 服务端口无效。');
    await prepareStateDir(stateDir);
    await writeConfig(file, { version: 1, port: await choosePort(port), workbenchToken: newToken(),
      clients: Object.fromEntries(agentClients.map(client => [client, newToken()])) }, true);
    settings = await readConfig(file, settingsInvalid);
  }
  if (settings?.version !== 1 || !Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535
      || !tokenValid(settings.workbenchToken) || originalClients.some(client => !tokenValid(settings.clients?.[client]))) {
    throw new OnboardingError(settingsInvalid);
  }
  // An existing workspace keeps its credentials and port. Atomic, create-only files
  // give simultaneous installers the same new credential without rewriting settings.json.
  for (const client of agentClients) {
    if (Object.hasOwn(settings.clients, client)) continue;
    const tokenFile = join(stateDir, 'client-' + client + '.json');
    let record = await readConfig(tokenFile, settingsInvalid);
    if (record === undefined) {
      await writeConfig(tokenFile, { token: newToken() }, true);
      record = await readConfig(tokenFile, settingsInvalid);
    }
    settings.clients[client] = record?.token;
  }
  const tokens = [settings.workbenchToken, ...agentClients.map(client => settings.clients[client])];
  if (tokens.some(token => !tokenValid(token)) || new Set(tokens).size !== tokens.length) throw new OnboardingError(settingsInvalid);
  return { root, stateDir, url: `http://${host}:${settings.port}`, settings };
}

function normalizeCalendar(provider, credentials) {
  if (!Object.hasOwn(calendarKeys, provider) || !credentials || typeof credentials !== 'object' || Array.isArray(credentials)
      || Object.entries(credentials).some(([key, value]) => !calendarKeys[provider].includes(key)
          || typeof value !== 'string' || value.length > 8192 || /[\0\r\n]/.test(value))) {
    throw new OnboardingError('日历连接参数格式无效。');
  }
  const env = Object.fromEntries(calendarKeys[provider].filter(key => credentials[key]?.trim()).map(key => [key, credentials[key].trim()]));
  const requiredCount = calendarKeys[provider].slice(0, provider === 'google' ? 3 : 2).filter(key => env[key]).length;
  if (provider === 'google' ? requiredCount !== 3 && (requiredCount !== 0 || !env.GOOGLE_ACCESS_TOKEN) : requiredCount !== 2) {
    throw new OnboardingError('日历连接凭据不完整。');
  }
  return env;
}

function calendarFile(stateDir, provider) {
  return join(stateDir, `calendar-${provider}.json`);
}

async function readCalendar(stateDir, provider) {
  const value = await readConfig(calendarFile(stateDir, provider), '已保存的日历连接配置无法读取。');
  if (value === undefined) return null;
  if (typeof value?.revision !== 'string' || !/^[a-f0-9-]{36}$/.test(value.revision)) throw new OnboardingError('已保存的日历连接配置无效。');
  return { revision: value.revision, env: normalizeCalendar(provider, value.env) };
}

export async function readSavedIcloud({ root = defaultRoot } = {}) {
  const stateDir = join(await realpath(resolve(root)), 'data', 'onboarding');
  return readCalendar(stateDir, 'icloud');
}

export async function hasSavedIcloud({ root = defaultRoot } = {}) {
  const file = calendarFile(join(await realpath(resolve(root)), 'data', 'onboarding'), 'icloud');
  try { return (await stat(file)).isFile(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw new OnboardingError('无法检查已保存的日历账户。'); }
}

export async function loadSavedIcloudPassword(options) {
  return (await readSavedIcloud(options))?.env.ICLOUD_CALENDAR_APP_PASSWORD;
}

export async function loadSavedIcloudSelection(options) {
  return (await readSavedIcloud(options))?.env.ICLOUD_CALENDAR_ID;
}

async function readCalendarDefault(stateDir) {
  const value = await readConfig(join(stateDir, 'calendar-default.json'), '无法读取默认日历设置。');
  if (value === undefined) return null;
  if (value?.provider !== 'local' && !Object.hasOwn(calendarKeys, value?.provider ?? '')) throw new OnboardingError('默认日历设置无效，请重新选择。');
  return value.provider;
}

function savedSelection(provider, record) {
  if (!record) return null;
  return provider === 'google' ? record.env.GOOGLE_CALENDAR_ID || 'primary' : record.env.ICLOUD_CALENDAR_ID;
}

export async function readCalendarChoices({ root = defaultRoot } = {}) {
  const stateDir = join(await realpath(resolve(root)), 'data', 'onboarding');
  const [preferred, ...entries] = await Promise.all([readCalendarDefault(stateDir), ...Object.keys(calendarKeys).map(async provider => {
    const record = await readCalendar(stateDir, provider);
    return record && { provider, selection: savedSelection(provider, record), revision: record.revision };
  })]);
  return { preferred, choices: entries.filter(Boolean) };
}

export async function rememberCalendarDefault({ provider, revision }, options = {}) {
  const { stateDir } = await getOnboardingState(options);
  if (provider !== 'local') {
    if (!Object.hasOwn(calendarKeys, provider)) throw new OnboardingError('请选择已连接的日历。', 400);
    const record = await readCalendar(stateDir, provider);
    if (!savedSelection(provider, record) || record.revision !== revision) {
      throw new OnboardingError('日历连接在验证期间发生了变化，请刷新应用连接后重新选择。', 409);
    }
  }
  if (await readCalendarDefault(stateDir) !== provider) {
    await writeConfig(join(stateDir, 'calendar-default.json'), { provider });
  }
  if (options.reload !== false) await ensureOnboardingService(options);
}

export async function saveOnboardingCalendar(provider, credentials, options = {}) {
  const env = normalizeCalendar(provider, credentials);
  const { stateDir, url } = await getOnboardingState(options);
  // An older workspace may already have one authorized calendar and no preference file.
  // Preserve that choice when the user later connects a second service.
  const { preferred, choices } = await readCalendarChoices(options);
  const existing = choices.filter(choice => choice.selection);
  if (!preferred && existing.length === 1 && existing[0].provider !== provider) {
    await writeConfig(join(stateDir, 'calendar-default.json'), { provider: existing[0].provider }, true);
  }
  const previous = await readCalendar(stateDir, provider);
  if (JSON.stringify(previous?.env) !== JSON.stringify(env)) {
    await writeConfig(calendarFile(stateDir, provider), { revision: randomUUID(), env });
  }
  if (options.reload !== false) await ensureOnboardingService(options);
  return { stateDir, url };
}

export async function saveVerifiedGoogleCalendar(credentials, options = {}) {
  const env = normalizeCalendar('google', credentials);
  await verifyConnection('google-calendar', scopedCalendarEnv(env), options.fetch);
  return saveOnboardingCalendar('google', env, options);
}

function normalizeIntegration(provider, credentials) {
  const spec = Object.hasOwn(managed, provider) && managed[provider];
  if (!spec || !credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw new OnboardingError('连接器或凭据格式无效。', 400);
  }
  const env = {};
  for (const [key, value] of Object.entries(credentials)) {
    const expiry = key === 'FEISHU_ACCESS_EXPIRES_AT';
    const text = expiry && Number.isSafeInteger(value) ? String(value) : value;
    if (!spec.keys.includes(key) || typeof text !== 'string' || text.length > 8192 || /[\u0000-\u001f\u007f]/.test(text)) {
      throw new OnboardingError('连接器凭据字段格式无效。', 400);
    }
    if (text.trim()) env[key] = text.trim();
  }
  const ordered = Object.fromEntries(spec.keys.filter(key => env[key]).map(key => [key, env[key]]));
  if (['gmail', 'google-tasks', 'feishu'].includes(provider)) {
    const present = spec.keys.slice(0, 3).filter(key => ordered[key]).length;
    const access = ordered[spec.keys[3]];
    if ((present && present !== 3) || (!present && !access)
        || (provider === 'feishu' && present && (!access || !ordered.FEISHU_ACCESS_EXPIRES_AT))) {
      throw new OnboardingError('请提供完整的连接器授权凭据。', 400);
    }
    if (ordered.FEISHU_ACCESS_EXPIRES_AT && (!/^\d{10,16}$/.test(ordered.FEISHU_ACCESS_EXPIRES_AT)
        || !Number.isSafeInteger(Number(ordered.FEISHU_ACCESS_EXPIRES_AT)))) {
      throw new OnboardingError('飞书凭据过期时间格式无效。', 400);
    }
  } else if (!ordered[spec.keys[0]] || (provider === 'github' && (
    !/^[A-Za-z0-9_-]{1,100}$/.test(ordered.GITHUB_OWNER ?? '')
    || !/^[A-Za-z0-9_.-]{1,100}$/.test(ordered.GITHUB_REPO ?? '') || ['.', '..'].includes(ordered.GITHUB_REPO)))) {
    throw new OnboardingError('请提供连接凭据和有效的目标设置。', 400);
  }
  return ordered;
}

function integrationFile(stateDir, provider) {
  return join(stateDir, `integration-${provider}.json`);
}

async function readIntegration(stateDir, provider) {
  const value = await readConfig(integrationFile(stateDir, provider), '已保存的应用连接配置无法读取。');
  if (value === undefined) return null;
  if (typeof value?.revision !== 'string' || !/^[a-f0-9-]{36}$/.test(value.revision)) {
    throw new OnboardingError('已保存的应用连接配置无效。');
  }
  return { revision: value.revision, env: normalizeIntegration(provider, value.env) };
}

async function verifyConnection(provider, env, fetch) {
  const { verifyIntegrationConnection } = await import('../src/server/integrations.mjs');
  try { await verifyIntegrationConnection(provider, env, { fetch }); }
  catch { throw new OnboardingError('未能验证连接器读取权限，请检查授权、目标设置和网络后重试。', 502); }
}

export async function verifyOnboardingIntegration(provider, credentials, { fetch } = {}) {
  await verifyConnection(provider, normalizeIntegration(provider, credentials), fetch);
}

export async function saveOnboardingIntegration(provider, credentials, options = {}) {
  const env = normalizeIntegration(provider, credentials);
  await verifyConnection(provider, env, options.fetch);
  const { stateDir, url } = await getOnboardingState(options);
  const previous = await readIntegration(stateDir, provider);
  if (JSON.stringify(previous?.env) !== JSON.stringify(env)) {
    await writeConfig(integrationFile(stateDir, provider), { revision: randomUUID(), env });
  }
  if (options.reload !== false) await ensureOnboardingService(options);
  return { stateDir, url };
}

export async function listOnboardingIntegrations(options = {}) {
  const { stateDir } = await getOnboardingState(options);
  const saved = await Promise.all(Object.keys(managed).map(async provider => (
    await readIntegration(stateDir, provider) ? provider : null)));
  return saved.filter(Boolean);
}

function scopedCalendarEnv(env = {}) {
  return Object.fromEntries(Object.entries(env).map(([key, value]) => [
    key === 'GOOGLE_CALENDAR_ID' ? key : key.replace(/^GOOGLE_/, 'GOOGLE_CALENDAR_'), value,
  ]));
}

const publishedOriginFile = stateDir => join(stateDir, 'workbench-public.json');

export async function readWorkbenchOrigin(stateDir) {
  const record = await readConfig(publishedOriginFile(stateDir), '不能读取此实例的工作台域名。');
  if (record === undefined) return undefined;
  if (!record?.origin) throw new OnboardingError('工作台域名配置无效。');
  return parsePublicOrigin(record.origin);
}

export async function setWorkbenchOrigin(stateDir, origin) {
  if (origin) return writeConfig(publishedOriginFile(stateDir), { origin: parsePublicOrigin(origin) });
  await unlink(publishedOriginFile(stateDir)).catch(error => { if (error.code !== 'ENOENT') throw error; });
}

async function runtimeConfig(stateDir) {
  const [publicOrigin, preferred, google, icloud, ...records] = await Promise.all([
    readWorkbenchOrigin(stateDir), readCalendarDefault(stateDir), readCalendar(stateDir, 'google'), readCalendar(stateDir, 'icloud'),
    ...Object.keys(managed).map(provider => readIntegration(stateDir, provider)),
  ]);
  const connections = Object.fromEntries(Object.keys(managed).flatMap((provider, index) => records[index] ? [[provider, records[index]]] : []));
  const env = Object.assign(scopedCalendarEnv(google?.env), icloud?.env, ...records.map(record => record?.env));
  if (preferred) env.AGENT_DEFAULT_CALENDAR_PROVIDER = preferred === 'local' ? 'local' : preferred + '-calendar';
  if (preferred === 'local') env.AGENT_CALENDAR_SYNC_MINUTES = '0';
  const revisions = [google, icloud, ...records].map(record => record?.revision);
  const connectionRevision = JSON.stringify([publicOrigin, ...revisions]);
  if (preferred) revisions.push(preferred);
  if (publicOrigin) revisions.push(publicOrigin);
  const revision = createHash('sha256').update(JSON.stringify(revisions)).digest('hex');
  const calendarBindings = Object.fromEntries(Object.entries({google, icloud})
    .filter(([provider, record]) => savedSelection(provider, record))
    .map(([provider, record]) => [provider + '-calendar', record.revision]));
  return { revision, env, connections, publicOrigin, calendarBindings, connectionRevision };
}

async function managedFeishuAccess(stateDir, record) {
  if (!record?.env.FEISHU_REFRESH_TOKEN) return undefined;
  // Rotated tokens stay bound to the authorization that produced them. A refresh in
  // flight cannot overwrite a new connection installed by someone reauthorizing.
  const file = join(stateDir, `integration-feishu-tokens-${record.revision}.json`);
  const rotated = await readConfig(file, '飞书连接的刷新记录无法读取，请重新连接飞书。');
  let current = normalizeIntegration('feishu', { ...record.env, ...rotated });
  let unsaved;
  let pending;
  return fetch => {
    if (!pending) pending = (async () => {
      if (!unsaved && Number(current.FEISHU_ACCESS_EXPIRES_AT) <= Date.now() + 30_000) {
        const { refreshManagedFeishuToken } = await import('../src/server/integrations.mjs');
        unsaved = await refreshManagedFeishuToken(current, { fetch });
        current = { ...current, ...unsaved };
      }
      if (unsaved) {
        if ((await readIntegration(stateDir, 'feishu'))?.revision !== record.revision) {
          throw new OnboardingError('飞书连接已变更，请稍后重试。');
        }
        await writeConfig(file, unsaved);
        unsaved = undefined;
      }
      return current.FEISHU_USER_ACCESS_TOKEN;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}

function proof(token, values) {
  return createHmac('sha256', token).update(JSON.stringify(values)).digest('hex');
}

function proofMatches(actual, expected) {
  return typeof actual === 'string' && /^[a-f0-9]{64}$/.test(actual)
    && timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

const validVersion = value => typeof value === 'string' && /^\d+\.\d+\.\d+(?:[-+][\w.+-]{1,64})?$/.test(value);

async function installedVersion() {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  if (!validVersion(version)) throw new OnboardingError('无法识别已安装的 TimeSkill 运行时版本。');
  return version;
}

async function serviceProbe(state) {
  const nonce = randomBytes(18).toString('hex');
  try {
    const response = await fetch(`${state.url}${controlPath}/health?nonce=${nonce}`, { redirect: 'error', signal: AbortSignal.timeout(800) });
    if (!response.ok) return null;
    const { ready, revision, signature, runtime } = await response.json();
    if (typeof ready !== 'boolean' || typeof revision !== 'string' || revision.length > 73) return null;
    if (!proofMatches(signature, proof(state.settings.workbenchToken, ['health', nonce, ready, revision]))) return null;
    const token = state.settings.workbenchToken;
    if (validVersion(runtime?.version) && /^[a-f0-9]{36}$/.test(runtime.instance) && Number.isSafeInteger(runtime.pid) && runtime.pid > 0 &&
        proofMatches(runtime.signature, proof(token, ['runtime', nonce, ready, revision, runtime.version, runtime.instance, runtime.pid]))) {
      return { ready, revision, runtime: { version:runtime.version, instance:runtime.instance, pid:runtime.pid } };
    }
    return { ready, revision };
  } catch {
    return null;
  }
}

async function requestReload(state) {
  const nonce = randomBytes(18).toString('hex');
  const signature = proof(state.settings.workbenchToken, ['reload', nonce]);
  await fetch(`${state.url}${controlPath}/reload`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1800), headers: { Authorization: `LifePilot ${nonce}.${signature}` },
  }).then(response => response.body?.cancel()).catch(() => {});
}

async function startService(state, activating = false) {
  await runtimeConfig(state.stateDir);
  let spawned = false;
  let verified = false;
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const status = await serviceProbe(state);
    if (status) {
      verified = true;
      if (status.ready) {
        if (!/^[a-f0-9]{64}$/.test(status.revision)) {
          throw new OnboardingError('正在运行的 LifePilot 服务版本较旧，请重启该本机服务后重试。');
        }
        if (status.revision === (await runtimeConfig(state.stateDir)).revision) return state;
        await requestReload(state);
      }
    } else if (!spawned) {
      if (!activating && await readConfig(join(state.stateDir,activationFile), settingsInvalid)) {
        throw new OnboardingError('原工作区正在更新，请等待安装器恢复本机服务。');
      }
      spawned = true;
      const child = spawn(process.execPath, [script, activating ? '--serve-upgrade' : '--serve', state.root], {
        cwd: defaultRoot, detached: true, windowsHide: true, stdio: 'ignore',
      });
      child.on('error', () => {});
      child.unref();
    }
    await wait(180);
  }
  throw new OnboardingError(verified ? 'LifePilot 未能载入最新的连接配置，请稍后重试。'
    : `LifePilot 无法在端口 ${state.settings.port} 上验证服务，请检查本机服务或端口冲突。`);
}

export async function ensureOnboardingService(options = {}) {
  const state = await getOnboardingState(options);
  if (!starts.has(state.root)) {
    starts.set(state.root, startService(state).finally(() => starts.delete(state.root)));
  }
  return starts.get(state.root);
}

async function unusedPort(port) {
  const probe = reservePort();
  try { await listen(probe, port); }
  catch (error) { if (['EADDRINUSE','EACCES'].includes(error.code)) return false; throw error; }
  await new Promise(resolve => probe.close(resolve));
  return true;
}

async function retireService(state, instance) {
  const nonce = randomBytes(18).toString('hex');
  const signature = proof(state.settings.workbenchToken, ['retire', instance, nonce]);
  const response = await fetch(`${state.url}${controlPath}/retire`, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(4000),
    headers:{Authorization:`LifePilot ${nonce}.${signature}`},
  });
  await response.body?.cancel();
  return response.status;
}

function processExists(pid) {
  try { process.kill(pid,0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

// Suspending runs from staging, activating from the installed (or rolled-back)
// runtime. Checking an unused installation never starts or initializes a service.
async function manageUpgrade(root, suspend) {
  const version = await installedVersion();
  const stateDir = join(await realpath(resolve(root)), 'data', 'onboarding');
  const exists = async name => {
    try { return (await stat(join(stateDir,name))).isFile(); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };
  if (!await exists('settings.json')) {
    if (await exists('workspace.sqlite')) throw new OnboardingError('原工作区缺少连接配置，无法激活新版服务。');
    return {status:'inactive',version};
  }
  const state = await getOnboardingState({root});
  const marker = join(stateDir,activationFile);
  let intent = await readConfig(marker,settingsInvalid);
  if (intent && (!Number.isSafeInteger(intent.pid) || intent.pid <= 0)) throw new OnboardingError('升级恢复记录损坏，请核对原服务。');
  async function requireWorkspace() {
    if (!await exists('workspace.sqlite')) throw new OnboardingError('原工作区数据库不在原位置，无法安全切换服务。');
  }
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const status = await serviceProbe(state);
    if (!status) {
      if (await unusedPort(state.settings.port)) {
        if (!intent) return {status:'inactive',version};
        // A closed port can precede process exit. Windows retains loaded module
        // files until exit. Observe only the PID attested by the retiring process.
        if (!processExists(intent.pid)) {
          if (suspend) return {status:'suspended',version};
          await requireWorkspace();
          await startService(state,true);
        }
      } else if (!intent) {
        throw new OnboardingError(`端口 ${state.settings.port} 已占用，无法验证是原工作区服务，未执行重启。`);
      }
    } else if (!status.runtime) {
      if (suspend) return {status:'restart-required',version};
      throw new OnboardingError('文件已更新，已验证正在运行的是原工作区旧服务，但它不支持安全排空与退出。请在部署设备上结束原托管服务一次并重新连接，以加载新版。');
    } else if (!suspend && status.ready && status.runtime.version === version) {
      await unlink(marker).catch(error => { if (error.code !== 'ENOENT') throw error; });
      return {status:'running',version};
    } else if (status.ready) {
      // Leave an intent before the old listener closes. If the updater itself
      // exits in between, retrying will restart the same workspace and port.
      await requireWorkspace();
      if (intent?.pid !== status.runtime.pid) {
        intent = {pid:status.runtime.pid};
        await writeConfig(marker,intent);
      }
      const result = await retireService(state,status.runtime.instance).catch(() => null);
      if (result !== null && ![200,409,401].includes(result)) {
        throw new OnboardingError('原服务未能安全退出；文件已更新，请核对服务后重新激活。');
      }
    }
    await wait(180);
  }
  throw new OnboardingError(suspend ? '原服务仍有操作或尚未退出，暂缓更换运行时。请在操作完成后重试更新。'
    : '文件已更新，新版工作区服务尚未就绪。请在当前操作完成后重试激活。');
}

export const suspendOnboardingUpgrade = ({root = defaultRoot} = {}) => manageUpgrade(root,true);
export const activateOnboardingUpgrade = ({root = defaultRoot} = {}) => manageUpgrade(root,false);

export async function verifyOnboardingClient(state, client, {identity = false} = {}) {
  if (!isAgentClient(client)) throw new OnboardingError('不支持的 Agent 客户端。');
  const status = await serviceProbe(state);
  if (!status?.ready) throw new OnboardingError('LifePilot 私人工作区服务尚未就绪。');
  try {
    const response = await fetch(`${state.url}/api/skill/v1`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
      headers: { Authorization: `Bearer ${state.settings.clients[client]}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'list_tools', arguments: {} }),
    });
    if ((response.status === 401 || response.status === 403) && !originalClients.includes(client)) {
      await response.body?.cancel();
      throw new OnboardingError('工作台未识别当前客户端的凭据。若刚升级 TimeSkill，请重启原工作区的本机服务后重试。');
    }
    const body = await response.json();
    if (!response.ok || body.clientId !== client || body.result?.apiVersion !== 1 || !Array.isArray(body.result.tools)) throw new Error();
    if (!body.result.tools.some(tool => tool.name === 'timeagent_list_events')) {
      throw new OnboardingError('当前服务未提供 TimeSkill 日程工具。请启用 TimeSkill 技能，或重启旧版本机服务后重试。');
    }
    return identity ? {workspaceId:body.result.workspaceId,tools:body.result.tools,
      ...(body.result.workbenchUrl && {workbenchUrl:body.result.workbenchUrl})} : body.result.tools;
  } catch (error) {
    if (error instanceof OnboardingError) throw error;
    throw new OnboardingError('LifePilot Skill 的客户端认证或工具校验失败。');
  }
}

async function serve(root, activating = false) {
  const state = await getOnboardingState({ root });
  if (!activating && await readConfig(join(state.stateDir,activationFile),settingsInvalid)) return;
  const version = await installedVersion();
  const instance = randomBytes(18).toString('hex');
  const { requestOriginAllowed } = await import('../src/server/demo.mjs');
  const { isManagedOAuthCallback } = await import('../src/server/onboarding-integrations.mjs');
  const operatorSession = newToken();
  const calendarBrowserSessions = createCalendarBrowserSessions(state.settings.workbenchToken);
  const onboardingIntegrations = {
    attempts: new Map(),
    calendarBrowserSessions,
    hasSavedIcloud: () => hasSavedIcloud({ root }),
    loadIcloud: async () => (await readSavedIcloud({ root }))?.env,
    saveIcloud: credentials => saveOnboardingCalendar('icloud', credentials, { root, reload: false }),
    saveGoogleCalendar: credentials => saveVerifiedGoogleCalendar(credentials, { root, reload: false }),
    rememberCalendarDefault: choice => rememberCalendarDefault(choice, { root, reload: false }),
    list: () => listOnboardingIntegrations({ root }),
    save: (provider, credentials) => saveOnboardingIntegration(provider, credentials, { root, reload: false }),
    reload: () => ensureOnboardingService({ root }),
  };
  let application;
  let config;
  let active = 0;
  let reloading = false;
  const respond = (response, status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
  };
  async function serveWorkspace(request, response) {
    if (!application || reloading) return respond(response, 503, {});
    active++;
    try { await application.handleRequest(request, response); }
    finally { active--; }
  }
  const server = createServer(async (request, response) => {
    // Public requests use the application's hosted route policy, never the local management endpoints.
    if (isPublicWorkbenchHost(request, config?.publicOrigin)) return serveWorkspace(request, response);
    const viaProxy = Object.keys(request.headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-'));
    if (viaProxy || !requestOriginAllowed(request, state.settings.port, undefined, { allowCrossSite: isManagedOAuthCallback(request) || isWorkbenchNavigation(request) })) {
      return respond(response, 403, {});
    }
    let url;
    try { url = new URL(request.url, state.url); }
    catch { return respond(response, 400, {}); }
    if (url.pathname === progressPath && request.method === 'POST') {
      const progress = calendarBrowserSessions.progress(request.headers.authorization);
      return progress ? respond(response, 200, { progress }) : respond(response, 403, {});
    }
    if (url.pathname === skipPath && request.method === 'POST') {
      if (!calendarBrowserSessions.allows(request)) return respond(response, 403, { ok: false });
      if (!calendarBrowserSessions.finish(request, response, true)) return respond(response, 409, { error: '正在保存所选日历。' });
      return respond(response, 200, { ok: true });
    }
    if (request.method === 'POST' && (url.pathname === registerPath || url.pathname === exchangePath)) {
      const ok = url.pathname === registerPath ? calendarBrowserSessions.register(request.headers.authorization)
        : calendarBrowserSessions.exchange(request.headers.authorization, response);
      return respond(response, ok ? 200 : 403, { ok });
    }
    if (url.pathname === `${controlPath}/health` && request.method === 'GET') {
      const nonce = url.searchParams.get('nonce');
      if (!/^[a-f0-9]{36}$/.test(nonce ?? '')) return respond(response, 400, {});
      const ready = Boolean(application && !reloading);
      const revision = config?.revision ?? '';
      const signature = proof(state.settings.workbenchToken, ['health', nonce, ready, revision]);
      const runtime = {version,instance,pid:process.pid,signature:proof(state.settings.workbenchToken, ['runtime',nonce,ready,revision,version,instance,process.pid])};
      return respond(response, 200, { ready, revision, signature, runtime });
    }
    if (url.pathname === `${controlPath}/retire` && request.method === 'POST') {
      const auth = /^LifePilot ([a-f0-9]{36})\.([a-f0-9]{64})$/.exec(request.headers.authorization ?? '');
      if (!auth || !proofMatches(auth[2], proof(state.settings.workbenchToken, ['retire',instance,auth[1]]))) return respond(response,401,{});
      if (reloading || active || !application) return respond(response,409,{});
      reloading = true;
      try {
        await application.close();
        application = undefined;
      } catch { reloading = false; return respond(response,500,{}); }
      response.setHeader('Connection','close');
      respond(response,200,{});
      server.close();
      return;
    }
    if (url.pathname === `${controlPath}/reload` && request.method === 'POST') {
      const auth = /^LifePilot ([a-f0-9]{36})\.([a-f0-9]{64})$/.exec(request.headers.authorization ?? '');
      if (!auth || !proofMatches(auth[2], proof(state.settings.workbenchToken, ['reload', auth[1]]))) return respond(response, 401, {});
      if (reloading || active || !application) return respond(response, 409, {});
      reloading = true;
      try {
        const next = await runtimeConfig(state.stateDir);
        if (next.revision !== config.revision) {
          await application.close();
          application = undefined;
          const onlyDefaultChanged = next.connectionRevision === config.connectionRevision;
          application = await createWorkspace(next, !onlyDefaultChanged);
          config = next;
        }
        return respond(response, 200, {});
      } catch {
        if (!application && config) {
          try { application = await createWorkspace(config); } catch {}
        }
        return respond(response, 500, {});
      } finally {
        reloading = false;
      }
    }
    return serveWorkspace(request, response);
  });

  async function createWorkspace(settings, syncOnStart = true) {
    const { createApplication } = await import('../src/server/index.mjs');
    const { toolDefinitions } = await import('../src/shared/timeagent-tools.mjs');
    const tools = ['open_workbench', ...toolDefinitions.map(tool => 'timeagent_' + tool.name), ...additionalTools];
    for (const provider of Object.keys(settings.connections)) {
      tools.push(...managed[provider].tools.filter(name => name !== 'notion_create_page' || settings.env.NOTION_PARENT_PAGE_ID));
    }
    const feishuToken = await managedFeishuAccess(state.stateDir, settings.connections.feishu);
    const env = { ...settings.env, AGENT_MODE: 'personal', AGENT_SEED_DEMO: 'false',
      AGENT_TIME_ZONE: new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      AGENT_WORKBENCH_TOKEN: state.settings.workbenchToken,
      AGENT_SKILL_CLIENTS: JSON.stringify(agentClients.map(id => ({ id, token: state.settings.clients[id], tools }))),
      AGENT_MANAGED_PROVIDER_BINDINGS: Object.fromEntries(Object.entries(settings.connections).map(([id, record]) => [id, record.revision])),
      AGENT_MANAGED_CALENDAR_BINDINGS: settings.calendarBindings,
      ...(feishuToken && { AGENT_FEISHU_MANAGED_TOKEN: feishuToken }) };
    const workspace = createApplication({ env, mode: 'personal', file: join(state.stateDir, 'workspace.sqlite'), publicOrigin: settings.publicOrigin,
      localWorkbenchOrigin: state.url, onboardingIntegrations: { ...onboardingIntegrations, calendarBindings: settings.calendarBindings },
      operatorSession, syncOnStart });
    workspace.server.emit('listening');
    return { close: workspace.close, handleRequest: workspace.server.listeners('request')[0].bind(workspace.server) };
  }

  try {
    await listen(server, state.settings.port);
    config = await runtimeConfig(state.stateDir);
    application = await createWorkspace(config);
  } catch (error) {
    server.close();
    if (error.code !== 'EADDRINUSE') throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [command, root, ...rest] = process.argv.slice(2);
  if (['--activate-upgrade','--suspend-upgrade'].includes(command) && root && !rest.length) {
    try { console.log(JSON.stringify(await manageUpgrade(root,command === '--suspend-upgrade'))); }
    catch (error) { console.error(error instanceof OnboardingError ? error.message : '无法激活新版工作区服务。'); process.exitCode = 1; }
  } else if (!['--serve','--serve-upgrade'].includes(command) || !root || rest.length) process.exitCode = 1;
  else {
    try { await serve(root,command === '--serve-upgrade'); }
    catch { process.exitCode = 1; }
  }
}
