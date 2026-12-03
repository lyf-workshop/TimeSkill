import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isAgentClient } from '../shared/agent-clients.mjs';

export const registerPath = '/_lifepilot_onboarding/calendar-ticket';
export const progressPath = registerPath + '/progress';
export const exchangePath = '/api/onboarding/calendar/icloud/session';
export const skipPath = '/api/onboarding/calendar/icloud/skip';
const cookiePath = '/api/onboarding/calendar/icloud/';
const ticketLife = 3 * 60_000;
const sessionLife = 20 * 60_000;
const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const sign = (key, payload) => createHmac('sha256', key).update('register-calendar-ticket:' + payload).digest('hex');
const authorizationPattern = /^LifePilot (([a-z0-9-]{1,32})\.(\d{13})\.([a-f0-9]{64}))\.([a-f0-9]{64})$/;

// Only the digest travels to the registration endpoint. The browser receives the ticket in its fragment.
export function prepareCalendarHandoff(client, key, now = Date.now()) {
  if (!isAgentClient(client)) throw new Error('日历连接客户端无效。');
  const ticket = random();
  const payload = [client, now + ticketLife, digest(ticket)].join('.');
  return { ticket, authorization: 'LifePilot ' + payload + '.' + sign(key, payload) };
}

export function createCalendarBrowserSessions(key, now = Date.now) {
  const tickets = new Map();
  const sessions = new Map();
  const cookieName = 'timeagent-calendar-' + randomBytes(8).toString('hex');
  function prune(records) {
    for (const [id, record] of records) if (record.expires <= now()) records.delete(id);
  }
  function idFor(req) {
    const value = (req.headers.cookie ?? '').split(';').map(v => v.trim()).find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const record = sessions.get(value);
    return record && record.expires > now() ? value : null;
  }
  function cookie(value, seconds) {
    return cookieName + '=' + value + '; HttpOnly; SameSite=Strict; Path=' + cookiePath + '; Max-Age=' + seconds;
  }
  return {
    idFor,
    allows: req => Boolean(idFor(req)),
    clientFor: req => sessions.get(idFor(req))?.client,
    setSaving(req, value) {
      const session = sessions.get(idFor(req));
      if (session) session.saving = value;
    },
    finish(req, res, skipped = false) {
      const session = idFor(req);
      if (!session) return false;
      const entry = sessions.get(session);
      if (skipped && entry.saving) return false;
      const registration = tickets.get(entry.identifier);
      if (registration) registration.progress = skipped ? 'skipped' : 'saved';
      sessions.delete(session);
      res.setHeader('Set-Cookie', cookie('', 0));
      return true;
    },
    progress(header) {
      const identifier = authorizationPattern.exec(header ?? '')?.[4];
      const record = tickets.get(identifier);
      return record && record.expires > now() && digest(header) === record.receipt ? record.progress : null;
    },
    register(header) {
      const match = authorizationPattern.exec(header ?? '');
      if (!match || !isAgentClient(match[2])) return false;
      const [, payload, client, expiry, identifier, signature] = match;
      const expires = Number(expiry);
      if (expires <= now() || expires > now() + ticketLife || !timingSafeEqual(Buffer.from(sign(key, payload)), Buffer.from(signature))) return false;
      prune(tickets);
      if (tickets.has(identifier) || tickets.size >= 64) return false;
      tickets.set(identifier, { client, expires, receipt: digest(header), progress: 'waiting' });
      return true;
    },
    exchange(header, res) {
      const match = /^TimeAgent-Calendar ([A-Za-z0-9_-]{43})$/.exec(header ?? '');
      if (!match) return false;
      const identifier = digest(match[1]);
      const record = tickets.get(identifier);
      if (!record || record.progress !== 'waiting' || record.expires <= now()) return false;
      prune(sessions);
      if (sessions.size >= 64) return false;
      record.progress = 'opened';
      record.expires = now() + sessionLife;
      const session = random();
      sessions.set(session, { client: record.client, identifier, expires: record.expires });
      res.setHeader('Set-Cookie', cookie(session, sessionLife / 1000));
      return true;
    },
  };
}
