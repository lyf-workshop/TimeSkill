import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { RequestError } from './workspace.mjs';

const prefix = '/api/onboarding/integrations';
const callbackPattern = /^\/api\/onboarding\/integrations\/([a-z-]+)\/callback$/;
const browserCookieName = 'lifepilot-app-oauth=';
const token = () => randomBytes(32).toString('base64url');
const fiveMinutes = 5 * 60_000;
const field = (key, label, options = {}) => ({ key, label, ...options });
const link = (label, url) => ({ label, url });

const googleClient = key => [field(`${key}_CLIENT_ID`, 'OAuth Client ID'), field(`${key}_CLIENT_SECRET`, 'OAuth Client Secret', { secret: true })];
const google = (key, scopes, fields = []) => ({
  authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
  exchange: 'https://oauth2.googleapis.com/token',
  keys: googleClient(key).map(item => item.key),
  refreshKey: `${key}_REFRESH_TOKEN`,
  scopes: scopes.map(scope => `https://www.googleapis.com/auth/${scope}`),
  fields: [...googleClient(key), ...fields],
  options: { access_type: 'offline', prompt: 'consent' },
  help: '启用对应的 Google API，使用「桌面应用」类型 OAuth 客户端。如果应用处于测试状态，请将自己的 Google 账号加入测试用户。',
});

const taskList = field('GOOGLE_TASKLIST_ID', '任务清单 ID', { optional: true, placeholder: '@default' });
const providers = {
  feishu: {
    name: '飞书任务', description: '授权后读取飞书任务，创建任务需在工作台确认。',
    fields: [field('FEISHU_USER_ACCESS_TOKEN', '已有用户访问令牌', { secret: true })],
    oauth: {
      authorization: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize',
      exchange: 'https://accounts.feishu.cn/oauth/v3/token',
      fields: [field('FEISHU_CLIENT_ID', '飞书 App ID'), field('FEISHU_CLIENT_SECRET', '飞书 App Secret', { secret: true })],
      keys: ['FEISHU_CLIENT_ID', 'FEISHU_CLIENT_SECRET'], refreshKey: 'FEISHU_REFRESH_TOKEN',
      scopes: ['task:task:write', 'offline_access'],
      help: '请先在飞书开发者后台开通任务读写权限、发布或启用测试，并把下方地址添加到应用的重定向 URL。',
    },
    help: [link('飞书自建应用流程', 'https://open.feishu.cn/document/home/introduction-to-custom-app-development/self-built-application-development-process'),
      link('飞书 OAuth 授权说明', 'https://open.feishu.cn/document/common-capabilities/sso/api/obtain-oauth-code')],
  },
  gmail: {
    name: 'Gmail', description: '搜索邮件，按审批创建或发送纯文本草稿。',
    oauth: google('GMAIL', ['gmail.readonly', 'gmail.compose']),
    fields: [field('GMAIL_ACCESS_TOKEN', '已有 Gmail 访问令牌', { secret: true })],
    help: [link('Gmail 授权范围', 'https://developers.google.com/workspace/gmail/api/auth/scopes'),
      link('Google 桌面应用授权', 'https://developers.google.com/identity/protocols/oauth2/native-app')],
  },
  'google-tasks': {
    name: 'Google Tasks', description: '读取选定的任务清单，按审批新建待办。',
    oauth: google('GOOGLE_TASKS', ['tasks'], [taskList]),
    fields: [field('GOOGLE_TASKS_ACCESS_TOKEN', '已有 Google Tasks 访问令牌', { secret: true }), taskList],
    help: [link('Google Tasks 授权范围', 'https://developers.google.com/workspace/tasks/auth'),
      link('Google 桌面应用授权', 'https://developers.google.com/identity/protocols/oauth2/native-app')],
  },
  notion: {
    name: 'Notion', description: '搜索授权的页面。在指定父页面下创建笔记需确认。',
    fields: [field('NOTION_TOKEN', 'Notion 内部集成令牌', { secret: true }), field('NOTION_PARENT_PAGE_ID', '父页面 ID（留空仅搜索）', { optional: true })],
    help: [link('Notion 内部集成与页面授权', 'https://developers.notion.com/guides/authorization/overview')],
  },
  github: {
    name: 'GitHub', description: '读取选定仓库的 Issue，提交新的 Issue 需确认。',
    fields: [field('GITHUB_TOKEN', '细粒度访问令牌（选定仓库、Issues 读写）', { secret: true }), field('GITHUB_OWNER', '仓库所有者'), field('GITHUB_REPO', '仓库名')],
    help: [link('创建 GitHub 细粒度令牌', 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token')],
  },
};

export const managedIntegrationIds = Object.keys(providers);

const calendarId = field('GOOGLE_CALENDAR_ID', '目标日历 ID（留空使用主日历）', { optional: true, placeholder: 'primary' });
const googleCalendar = {
  name: 'Google 日历', description: '授权并选择要同步的 Google 日历。可在 Google 日历的「设置和共享 → 集成日历」查看目标 ID。',
  fields: [...googleClient('GOOGLE'), field('GOOGLE_REFRESH_TOKEN', '已有 Refresh Token', { secret: true }), calendarId],
  oauth: google('GOOGLE', ['calendar.events'], [calendarId]),
  help: [link('Google Calendar API 授权范围', 'https://developers.google.com/workspace/calendar/api/auth'),
    link('Google 桌面应用授权', 'https://developers.google.com/identity/protocols/oauth2/native-app')],
};
function providerDefinition(id) {
  return id === 'google-calendar' ? googleCalendar : Object.hasOwn(providers, id) ? providers[id] : undefined;
}

export function isManagedOAuthCallback(req) {
  if (req.method !== 'GET') return false;
  const id = callbackPattern.exec(String(req.url).split('?', 1)[0])?.[1];
  return Boolean(id && providerDefinition(id)?.oauth);
}

function credentialsFor(fields, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RequestError('应用授权参数无效。');
  const values = {};
  for (const { key, label, optional } of fields) {
    const value = input[key];
    if (optional && (value == null || value === '')) continue;
    if (typeof value !== 'string' || !value.trim() || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) {
      throw new RequestError(`请填写有效的${label}。`);
    }
    values[key] = value.trim();
  }
  return values;
}

function callbackUrl(origin, id) {
  return `${origin}${prefix}/${id}/callback`;
}

function proofCookie(redirectUri, value, maxAge = 300) {
  const url = new URL(redirectUri);
  return `${browserCookieName}${value}; HttpOnly; SameSite=Lax; Path=${url.pathname}; Max-Age=${maxAge}${url.protocol === 'https:' ? '; Secure' : ''}`;
}

function sameSecret(left, right) {
  return /^[A-Za-z0-9_-]{43}$/.test(left) && timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

async function exchangeOAuth(id, oauth, attempt, code, fetch) {
  const [idKey, secretKey] = oauth.keys;
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: attempt.credentials[idKey],
    client_secret: attempt.credentials[secretKey], redirect_uri: attempt.redirectUri, code, code_verifier: attempt.verifier });
  const response = await fetch(oauth.exchange, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error('OAuth token exchange failed');
  const result = await response.json();
  if ((id === 'feishu' && result.code !== 0) || typeof result.access_token !== 'string' || typeof result.refresh_token !== 'string') {
    throw new Error('OAuth token response invalid');
  }
  const credentials = { ...attempt.credentials, [oauth.refreshKey]: result.refresh_token };
  if (id === 'feishu') {
    const expiresIn = Number(result.expires_in);
    if (!Number.isFinite(expiresIn) || expiresIn < 1) throw new Error('OAuth token expiry invalid');
    credentials.FEISHU_USER_ACCESS_TOKEN = result.access_token;
    credentials.FEISHU_ACCESS_EXPIRES_AT = String(Date.now() + Math.floor(expiresIn * 1000));
  }
  return credentials;
}

export function createManagedIntegrationRoutes({ list, save, saveGoogleCalendar, reload, fetch = globalThis.fetch, attempts = new Map() }) {
  const persist = (id, credentials) => id === 'google-calendar' ? saveGoogleCalendar(credentials) : save(id, credentials);
  return {
    async describe(origin, { googleCalendarConfigured } = {}) {
      const connected = new Set(await list());
      const ids = [...managedIntegrationIds];
      if (saveGoogleCalendar && typeof googleCalendarConfigured === 'boolean') {
        ids.push('google-calendar');
        if (googleCalendarConfigured) connected.add('google-calendar');
      }
      return ids.map(id => {
        const { name, description, fields, help, oauth } = providerDefinition(id);
        return { id, name, description, fields, help, configured: connected.has(id), primary: oauth ? 'oauth' : 'credential',
          ...(oauth && { oauthFields: oauth.fields, redirectUri: callbackUrl(origin, id), oauthHelp: oauth.help }) };
      });
    },
    reloadAfter(res) {
      res.once('finish', () => { void reload().catch(() => {}); });
    },
    async start(id, input, origin, res) {
      const provider = providerDefinition(id);
      if (!provider || (id === 'google-calendar' && !saveGoogleCalendar)) throw new RequestError('找不到该应用引导。', 404);
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RequestError('应用授权参数无效。');
      const { fields, oauth } = provider;
      if (input.oauth !== true) {
        await persist(id, credentialsFor(fields, input.credentials));
        this.reloadAfter(res);
        return { configured: true };
      }
      if (!oauth) throw new RequestError('该应用使用专用令牌授权。');
      for (const [state, attempt] of attempts) if (attempt.expiresAt <= Date.now()) attempts.delete(state);
      if (attempts.size >= 24) throw new RequestError('等待完成的授权过多，请稍后重试。', 429);
      const credentials = credentialsFor(oauth.fields, input.credentials);
      const state = token();
      const verifier = token();
      const browser = token();
      const redirectUri = callbackUrl(origin, id);
      const authorization = new URL(oauth.authorization);
      authorization.search = new URLSearchParams({ response_type: 'code', client_id: credentials[oauth.keys[0]],
        redirect_uri: redirectUri, scope: oauth.scopes.join(' '), state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), ...oauth.options }).toString();
      attempts.set(state, { id, credentials, browser, verifier, redirectUri, returnToConnections: input.returnTo === 'connections', expiresAt: Date.now() + fiveMinutes });
      res.setHeader('Set-Cookie', proofCookie(redirectUri, browser));
      return { authorizationUrl: authorization.href };
    },
    async handleCallback(req, res, url) {
      const id = callbackPattern.exec(url.pathname)[1];
      const state = url.searchParams.get('state') ?? '';
      const attempt = attempts.get(state);
      const cookie = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(browserCookieName))?.slice(browserCookieName.length) ?? '';
      let connected = false;
      if (attempt?.id === id && attempt.expiresAt > Date.now() && sameSecret(cookie, attempt.browser)) {
        attempts.delete(state);
        res.setHeader('Set-Cookie', proofCookie(attempt.redirectUri, '', 0));
        const code = url.searchParams.get('code');
        if (code && code.length <= 4096 && !url.searchParams.has('error')) {
          try {
            const credentials = await exchangeOAuth(id, providerDefinition(id).oauth, attempt, code, fetch);
            await persist(id, credentials);
            connected = true;
            this.reloadAfter(res);
          } catch { /* The workbench shows a retry message and no remote credentials. */ }
        }
      }
      const destination = attempt?.returnToConnections && attempt.id === id ? 'connections/' + id : 'integrations';
      res.writeHead(303, { Location: `/?${connected ? 'connected' : 'connectError'}=${id}#${destination}`, 'Cache-Control': 'no-store' });
      res.end();
    },
  };
}
