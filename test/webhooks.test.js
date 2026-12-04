import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WebhookVerificationError, sign, verifyWebhook } from '../src/index.js';

// The test vector of the Standard Webhooks specification.
const SPEC = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  time: 1614265330,
  body: '{"test": 2432232314}',
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};

// A webhook.test event and its signature, made by the TempMailo server code.
const SERVER = {
  secret: 'whsec_bG9jYWwtc3RhbmQtc2VjcmV0LTAxMjM0NTY3',
  id: 'evt_test_1',
  time: 1796112000,
  body:
    '{"type":"webhook.test","id":"evt_test_1","created":1796112000,"mailbox":{"email":"ed9qfemu@example.org",' +
    '"login":"ed9qfemu","domain":"example.org","created":1796111940,"expired":1796115540},"message":{"id":0,' +
    '"from":"noreply@app.example","from_name":"Example App","to":[{"email":"ed9qfemu@example.org","name":""}],' +
    '"cc":[],"reply_to":[],"subject":"Your code is 418 507","date":1796112000,' +
    '"plain":"This is a test event from TempMailo.\\nYour code is 418 507.",' +
    '"html":"<p>This is a test event from TempMailo.</p><p>Your code is <b>418 507</b>.</p>",' +
    '"truncated":false,"attachments":[]}}',
  signature: 'v1,uQImEVps5BPGcU2ywn9smswzU3JnCzJu9skX6Vghn6U=',
};

const serverHeaders = (signature = SERVER.signature, stamp = SERVER.time) => ({
  'webhook-id': SERVER.id,
  'webhook-timestamp': String(stamp),
  'webhook-signature': signature,
});

test('sign matches the specification', async () => {
  assert.equal(await sign(SPEC.secret, SPEC.id, SPEC.time, SPEC.body), SPEC.signature);
});

test('sign matches the server', async () => {
  assert.equal(await sign(SERVER.secret, SERVER.id, SERVER.time, SERVER.body), SERVER.signature);
});

test('verify returns the event from a Buffer body and a plain header object', async () => {
  const event = await verifyWebhook(SERVER.secret, serverHeaders(), Buffer.from(SERVER.body), { now: SERVER.time + 30 });
  assert.equal(event.type, 'webhook.test');
  assert.equal(event.id, SERVER.id);
  assert.equal(event.mailbox.email, 'ed9qfemu@example.org');
  assert.equal(event.message.to[0].email, 'ed9qfemu@example.org');
});

test('verify works with a Headers object, mixed case and several signatures', async () => {
  const headers = new Headers({
    'Webhook-Id': SERVER.id,
    'Webhook-Timestamp': String(SERVER.time),
    'Webhook-Signature': 'v1,AAAA ' + SERVER.signature,
  });
  const event = await verifyWebhook(SERVER.secret, headers, SERVER.body, { now: SERVER.time });
  assert.equal(event.message.id, 0);
});

test('verify works with an ArrayBuffer body and uppercase object keys', async () => {
  const headers = { 'Webhook-ID': SERVER.id, 'WEBHOOK-TIMESTAMP': String(SERVER.time), 'Webhook-Signature': SERVER.signature };
  const body = new TextEncoder().encode(SERVER.body).buffer;
  assert.equal((await verifyWebhook(SERVER.secret, headers, body, { now: SERVER.time })).id, SERVER.id);
});

const refusals = [
  ['a changed signature', serverHeaders('v1,vQImEVps5BPGcU2ywn9smswzU3JnCzJu9skX6Vghn6U='), SERVER.body, SERVER.time],
  ['another version', serverHeaders('v2,' + SERVER.signature.slice(3)), SERVER.body, SERVER.time],
  ['a changed body', serverHeaders(), SERVER.body + ' ', SERVER.time],
  ['an old request', serverHeaders(), SERVER.body, SERVER.time + 301],
  ['a request from the future', serverHeaders(), SERVER.body, SERVER.time - 301],
  ['a changed timestamp', serverHeaders(SERVER.signature, SERVER.time + 1), SERVER.body, SERVER.time],
  ['no signature', { 'webhook-id': SERVER.id, 'webhook-timestamp': String(SERVER.time) }, SERVER.body, SERVER.time],
  ['a timestamp that is not a number', { ...serverHeaders(), 'webhook-timestamp': 'soon' }, SERVER.body, SERVER.time],
  ['a signature that is not base64', serverHeaders('v1,***'), SERVER.body, SERVER.time],
];

for (const [name, headers, body, now] of refusals) {
  test(`verify refuses ${name}`, async () => {
    await assert.rejects(verifyWebhook(SERVER.secret, headers, body, { now }), WebhookVerificationError);
  });
}

test('verify refuses another secret', async () => {
  await assert.rejects(verifyWebhook(SPEC.secret, serverHeaders(), SERVER.body, { now: SERVER.time }), WebhookVerificationError);
});

test('verify refuses a body that is not an event', async () => {
  const body = '[1,2]';
  const headers = { 'webhook-id': 'evt_1', 'webhook-timestamp': '100', 'webhook-signature': await sign(SERVER.secret, 'evt_1', 100, body) };
  await assert.rejects(verifyWebhook(SERVER.secret, headers, body, { now: 100 }), WebhookVerificationError);
});

test('a secret that is not base64', async () => {
  await assert.rejects(sign('whsec_not base64!', 'evt_1', 100, '{}'), TypeError);
});
