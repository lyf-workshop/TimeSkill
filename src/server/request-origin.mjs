import { isIP } from 'node:net';

export function parsePublicOrigin(value) {
  if (!value) return undefined;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || ![url.origin, url.origin + '/'].includes(value))
    throw new Error('公开工作台地址需要完整的 HTTPS 源，只包含协议、域名及可选端口。');
  return url.origin;
}

export function isPublicWorkbenchHost(req, origin) {
  return Boolean(origin && req.headers.host === new URL(origin).host);
}

function addressKey(value) {
  if (!value) return '';
  if (value.startsWith('::ffff:') && isIP(value.slice(7)) === 4) return value.slice(7);
  return isIP(value) === 6 ? new URL('http://[' + value + ']').hostname : value;
}

export function parseTrustedProxyIp(value) {
  if (!value) return undefined;
  if (!isIP(value) || value.includes('%')) throw new Error('AGENT_TRUSTED_PROXY_IP 需要直接反向代理的单一 IP 地址。');
  return addressKey(value);
}

export function isTrustedWorkbenchPeer(req, trustedProxyIp) {
  const peer = addressKey(req.socket.remoteAddress);
  return peer === '127.0.0.1' || peer === '[::1]' || Boolean(trustedProxyIp && peer === trustedProxyIp);
}

export function isTrustedHttpsProxy(req, trustedProxyIp) {
  return Boolean(req.socket.encrypted || (req.headers['x-forwarded-proto'] === 'https' && isTrustedWorkbenchPeer(req, trustedProxyIp)));
}

// A link from another site may open the application shell. API requests still require a same-site context.
export function isWorkbenchNavigation(req) {
  if (req.method !== 'GET' || req.headers['sec-fetch-mode'] !== 'navigate' || req.headers['sec-fetch-dest'] !== 'document') return false;
  const url = URL.parse(req.url, 'http://localhost');
  return Boolean(url && (url.pathname === '/' || url.pathname === '/index.html') && !url.searchParams.has('connect'));
}

export function requestOriginAllowed(req, port, publicOrigin, { allowCrossSite = false } = {}) {
  const host = req.headers.host;
  const loopback = ['127.0.0.1', 'localhost', '[::1]'];
  const local = loopback.some(name => host === name + ':' + port || (port === 80 && host === name));
  const expected = isPublicWorkbenchHost(req, publicOrigin) ? publicOrigin : local ? new URL(`http://${host}`).origin : null;
  return Boolean(expected && (allowCrossSite || req.headers['sec-fetch-site'] !== 'cross-site') &&
    (!req.headers.origin || req.headers.origin === expected));
}
