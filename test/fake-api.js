// A small local stand-in for the TempMailo API v2, so the tests never call the real service.
import { createServer } from 'node:http';

export const KEY = 'tmk_' + '0123456789abcdef'.repeat(2) + '01234567';
export const TOKEN = 'a2b66f7ea8618fcfe56512421f14ab3b';
export const NOW = 1796112000;

const MAILBOX = {
  email: 'ed9qfemu@example.org',
  login: 'ed9qfemu',
  domain: 'example.org',
  created: NOW,
  expired: NOW + 3600,
  lifetime: 3600,
};

export async function startFakeApi() {
  const api = { requests: [], queued: [], letters: [], webhook: null, expired: false };

  const reply = (res, status, body, headers = {}) => {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers, 'Content-Length': data.length });
    res.end(data);
  };
  const fail = (res, status, error) => reply(res, status, { ok: false, time: NOW, error });
  const ok = { ok: true, time: NOW };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const form = Object.fromEntries(new URLSearchParams(raw));
    const params = Object.fromEntries(url.searchParams);
    const method = url.pathname.replace(/^\/api\/v2\//, '').replace(/\/$/, '');
    api.requests.push({ http: req.method, method, params, form, headers: req.headers });

    if (api.queued.length) {
      const [status, body, headers] = api.queued.shift();
      return reply(res, status, body, headers);
    }
    if (req.headers['x-api-key'] !== KEY) return fail(res, 401, 'bad_key');

    const needsToken = ['status', 'messages', 'message', 'source', 'attachment', 'delete'].includes(method);
    if (needsToken && req.headers.authorization !== `Bearer ${TOKEN}`) return fail(res, 401, 'bad_token');
    if (needsToken && api.expired && !['status', 'delete'].includes(method)) return fail(res, 410, 'expired');

    switch (method) {
      case 'create':
        if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed');
        return reply(res, 200, { ...ok, token: TOKEN, mailbox: MAILBOX, quota: { create_day: { used: 1, limit: 100, reset: NOW + 86400 } } });
      case 'domains':
        return reply(res, 200, { ...ok, domains: ['example.org'], lifetimes: [600, 3600], lifetime: 3600, login: { min: 5, max: 32, chars: 'a-z 0-9 . _ -' } });
      case 'status':
        return reply(res, 200, { ...ok, mailbox: MAILBOX, active: !api.expired, count: api.letters.length, unread: api.letters.length });
      case 'messages': {
        const after = Number(params.after ?? 0);
        const rows = [...api.letters]
          .sort((a, b) => b.id - a.id)
          .filter((item) => item.id > after)
          .map((item) => ({ id: item.id, from: 'noreply@app.example', from_name: 'Example App', subject: item.subject, preview: 'Enter this code to sign in.', date: NOW + 22, unread: true, attachments: 1 }));
        return reply(res, 200, { ...ok, mailbox: MAILBOX, messages: rows });
      }
      case 'message': {
        const item = api.letters.find((letter) => String(letter.id) === params.id);
        if (!item) return fail(res, 404, 'message_not_found');
        return reply(res, 200, {
          ...ok,
          message: {
            id: item.id, from: 'noreply@app.example', from_name: 'Example App', to: [{ email: MAILBOX.email, name: '' }],
            cc: [], reply_to: [], subject: item.subject, date: NOW + 22, unread: true,
            plain: 'Your code is 418 507', html: '<p>Your code is <b>418 507</b></p>',
            attachments: [{ index: 0, name: 'report.txt', size: 5, type: 'text/plain' }],
          },
        });
      }
      case 'source':
        return reply(res, 200, { ...ok, id: Number(params.id), raw: 'Subject: hi\r\n\r\nhello' });
      case 'attachment':
        return reply(res, 200, Buffer.from('hello'), { 'Content-Type': 'text/plain' });
      case 'delete':
        return reply(res, 200, ok);
      case 'usage':
        return reply(
          res, 200,
          { ...ok, plan: 'free', key: { last4: KEY.slice(-4), created: NOW - 100 }, limits: { create_day: 100, create_hour: 100, requests_minute: 60, lifetimes: [600, 3600] }, usage: { create_day: { used: 1, limit: 100, reset: NOW + 86400 } } },
          { 'X-RateLimit-Limit': '60', 'X-RateLimit-Remaining': '59', 'X-RateLimit-Reset': '40' },
        );
      case 'webhook': {
        const action = req.method === 'POST' ? form.action ?? 'set' : 'get';
        if (action === 'get') return reply(res, 200, { ...ok, webhook: api.webhook, limits: {}, usage: {}, deliveries: [] });
        if (action === 'set') {
          api.webhook = { url: form.url, active: true, secret_last4: 'Qx9a' };
          return reply(res, 200, { ...ok, webhook: api.webhook, secret: 'whsec_' + 'A'.repeat(32) });
        }
        if (!api.webhook) return fail(res, 404, 'webhook_not_found');
        if (action === 'test') return reply(res, 200, { ...ok, delivery: { status: 'delivered', code: 200, error: null, ms: 41 } });
        if (action === 'rotate') return reply(res, 200, { ...ok, webhook: api.webhook, secret: 'whsec_' + 'B'.repeat(32) });
        api.webhook = null;
        return reply(res, 200, { ...ok, webhook: null });
      }
      default:
        return fail(res, 404, 'unknown_method');
    }
  });

  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  api.baseUrl = `http://127.0.0.1:${server.address().port}/api/v2`;
  api.queue = (status, body, headers = {}) => api.queued.push([status, body, headers]);
  api.addLetter = (id, subject) => api.letters.push({ id, subject });
  api.close = () => new Promise((done) => server.close(done));
  return api;
}
