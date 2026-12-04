import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import {
  AuthError,
  ExpiredError,
  NotFoundError,
  RateLimitError,
  TempMailo,
  TempMailoError,
  VERSION,
} from '../src/index.js';
import { KEY, NOW, TOKEN, startFakeApi } from './fake-api.js';

let api;
let client;
let waits;

beforeEach(async () => {
  api = await startFakeApi();
  client = new TempMailo({ apiKey: KEY, baseUrl: api.baseUrl, timeout: 5000 });
  waits = [];
  client._sleep = async (ms) => {
    waits.push(ms);
  };
});

afterEach(() => api.close());

test('needs a key', () => {
  const saved = process.env.TEMPMAILO_API_KEY;
  delete process.env.TEMPMAILO_API_KEY;
  try {
    assert.throws(() => new TempMailo(), TypeError);
  } finally {
    if (saved !== undefined) process.env.TEMPMAILO_API_KEY = saved;
  }
});

test('reads the key from the environment and hides it', () => {
  process.env.TEMPMAILO_API_KEY = KEY;
  try {
    const fromEnv = new TempMailo({ baseUrl: api.baseUrl });
    assert.equal(fromEnv.apiKey, KEY);
    assert.ok(!JSON.stringify(fromEnv).includes(KEY));
  } finally {
    delete process.env.TEMPMAILO_API_KEY;
  }
});

test('create sends the key, the form and the client name', async () => {
  const box = await client.create({ lifetime: 600, login: 'mytest' });
  assert.equal(box.email, 'ed9qfemu@example.org');
  assert.equal(box.token, TOKEN);
  assert.equal(box.quota.create_day.limit, 100);
  const sent = api.requests.at(-1);
  assert.equal(sent.http, 'POST');
  assert.equal(sent.method, 'create');
  assert.equal(sent.headers['x-api-key'], KEY);
  assert.equal(sent.headers['user-agent'], `tempmailo-js/${VERSION}`);
  assert.equal(sent.headers.authorization, undefined);
  assert.deepEqual(sent.form, { lifetime: '600', login: 'mytest', client: `tempmailo-js ${VERSION}` });
});

test('create checks the lifetime', async () => {
  await assert.rejects(client.create({ lifetime: 1800 }), RangeError);
  assert.equal(api.requests.length, 0);
});

test('mailbox methods send the token', async () => {
  api.addLetter(3, 'Your code is 418 507');
  const status = await client.status(TOKEN);
  assert.equal(status.active, true);
  assert.equal(status.count, 1);
  const rows = await client.messages(TOKEN);
  assert.deepEqual(rows.map((row) => row.id), [3]);
  const letter = await client.message(TOKEN, 3);
  assert.equal(letter.plain, 'Your code is 418 507');
  assert.equal(letter.to[0].email, 'ed9qfemu@example.org');
  assert.ok((await client.source(TOKEN, 3)).startsWith('Subject: hi'));
  const file = await client.attachment(TOKEN, 3, 0);
  assert.ok(file instanceof Uint8Array);
  assert.equal(new TextDecoder().decode(file), 'hello');
  await client.delete(TOKEN);
  for (const sent of api.requests) assert.equal(sent.headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(api.requests[2].params, { id: '3' });
  assert.deepEqual(api.requests[4].params, { id: '3', index: '0' });
  assert.equal(api.requests.at(-1).http, 'POST');
});

test('messages after an id', async () => {
  api.addLetter(3, 'one');
  api.addLetter(4, 'two');
  const rows = await client.messages(TOKEN, { after: 3 });
  assert.deepEqual(rows.map((row) => row.id), [4]);
  assert.deepEqual(api.requests.at(-1).params, { after: '3' });
});

test('waitForMessage polls until a match', async () => {
  let calls = 0;
  client._sleep = async () => {
    calls++;
    if (calls === 1) api.addLetter(5, 'Welcome');
    if (calls === 2) api.addLetter(6, 'Your code is 418 507');
  };
  const letter = await client.waitForMessage(TOKEN, { interval: 10, timeout: 5000, match: (row) => row.subject.includes('code') });
  assert.equal(letter.id, 6);
  const polls = api.requests.filter((sent) => sent.method === 'messages');
  assert.deepEqual(polls.map((sent) => sent.params.after), [undefined, undefined, '5']);
});

test('waitForMessage times out', async () => {
  let clock = 0;
  client._now = () => (clock += 10_000);
  await assert.rejects(client.waitForMessage(TOKEN, { timeout: 25_000, interval: 5_000 }), (error) => {
    assert.ok(error instanceof TempMailoError);
    assert.equal(error.code, 'timeout');
    return true;
  });
});

test('a wrong key', async () => {
  const stranger = new TempMailo({ apiKey: 'tmk_' + 'f'.repeat(40), baseUrl: api.baseUrl });
  await assert.rejects(stranger.usage(), (error) => {
    assert.ok(error instanceof AuthError);
    assert.equal(error.code, 'bad_key');
    assert.equal(error.status, 401);
    return true;
  });
});

test('a wrong token', async () => {
  await assert.rejects(client.messages('b'.repeat(32)), (error) => error instanceof AuthError && error.code === 'bad_token');
});

test('an expired address', async () => {
  api.expired = true;
  await assert.rejects(client.messages(TOKEN), ExpiredError);
  assert.equal((await client.status(TOKEN)).active, false);
});

test('not found', async () => {
  await assert.rejects(client.message(TOKEN, 99), (error) => error instanceof NotFoundError && error.code === 'message_not_found');
});

test('a short rate limit is waited out and retried', async () => {
  api.queue(429, { ok: false, time: NOW, error: 'rate_limited', limit: { scope: 'requests_minute', limit: 60, reset: NOW + 3 } }, { 'Retry-After': '3' });
  const usage = await client.usage();
  assert.equal(usage.plan, 'free');
  assert.deepEqual(waits, [3000]);
  assert.deepEqual(client.lastRateLimit, { limit: 60, remaining: 59, reset: 40 });
});

test('a long rate limit is thrown at once', async () => {
  api.queue(429, { ok: false, time: NOW, error: 'rate_limited', limit: { scope: 'create_day', limit: 100, reset: NOW + 50000 } }, { 'Retry-After': '50000' });
  await assert.rejects(client.create(), (error) => {
    assert.ok(error instanceof RateLimitError);
    assert.deepEqual([error.scope, error.limit, error.reset, error.retryAfter], ['create_day', 100, NOW + 50000, 50000]);
    return true;
  });
  assert.equal(api.requests.length, 1);
});

test('POST is not retried on 503, GET is', async () => {
  api.queue(503, { ok: false, time: NOW, error: 'dberror' });
  await assert.rejects(client.create(), (error) => error.code === 'dberror' && error.status === 503);
  assert.equal(api.requests.length, 1);
  api.queue(503, { ok: false, time: NOW, error: 'dberror' });
  assert.ok((await client.domains()).domains.length);
  assert.equal(api.requests.length, 3);
});

test('an answer without JSON', async () => {
  api.queue(502, Buffer.from('<html>Bad gateway</html>'), { 'Content-Type': 'text/html' });
  await assert.rejects(client.create(), (error) => error.code === 'bad_response' && error.status === 502);
});

test('a network error', async () => {
  const offline = new TempMailo({ apiKey: KEY, baseUrl: 'http://127.0.0.1:9/api/v2', timeout: 1000, maxRetries: 0 });
  await assert.rejects(offline.domains(), (error) => error instanceof TempMailoError && error.code === 'network');
});

test('webhook methods', async () => {
  assert.equal((await client.webhook()).webhook, null);
  await assert.rejects(client.testWebhook(), NotFoundError);
  const created = await client.setWebhook('https://example.com/hooks/mail');
  assert.ok(created.secret.startsWith('whsec_'));
  assert.deepEqual(api.requests.at(-1).form, { action: 'set', url: 'https://example.com/hooks/mail' });
  assert.equal((await client.testWebhook()).delivery.code, 200);
  assert.ok((await client.rotateWebhookSecret()).secret.startsWith('whsec_'));
  await client.deleteWebhook();
  assert.equal((await client.webhook()).webhook, null);
});
