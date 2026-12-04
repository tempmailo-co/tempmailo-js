// Checking TempMailo webhook requests. TempMailo signs them in the Standard Webhooks format
// (https://www.standardwebhooks.com): headers webhook-id, webhook-timestamp and
// webhook-signature "v1,<base64 HMAC-SHA256 of '<id>.<timestamp>.<raw body>'>", keyed with the
// bytes of the secret after "whsec_", decoded from base64. Web Crypto only, so it runs in Node,
// Deno, Bun and Cloudflare Workers.
import { WebhookVerificationError } from './errors.js';

/** Seconds a webhook timestamp may differ from your clock. */
export const DEFAULT_TOLERANCE = 300;

const encoder = new TextEncoder();

function header(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    const value = headers.get(name);
    if (value !== null && value !== undefined) return String(value);
  }
  const entries = typeof headers.entries === 'function' && !Array.isArray(headers)
    ? headers.entries()
    : Array.isArray(headers) ? headers : Object.entries(headers);
  for (const [key, value] of entries) {
    if (String(key).toLowerCase() === name) {
      return Array.isArray(value) ? value.join(' ') : String(value);
    }
  }
  return null;
}

function fromBase64(text) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new TypeError('not base64');
  }
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function secretBytes(secret) {
  if (secret instanceof Uint8Array) return secret;
  const value = String(secret).trim().replace(/^whsec_/, '');
  try {
    return fromBase64(value);
  } catch {
    throw new TypeError('the webhook secret must look like whsec_<base64>');
  }
}

function bodyBytes(body) {
  if (typeof body === 'string') return encoder.encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  throw new TypeError('the body must be the raw request body: a string, Buffer, Uint8Array or ArrayBuffer');
}

function signedContent(id, timestamp, body) {
  const head = encoder.encode(`${id}.${timestamp}.`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  return all;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', secretBytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

/** The webhook-signature value TempMailo would send. Handy for tests of your own receiver. */
export async function sign(secret, id, timestamp, body) {
  const key = await hmacKey(secret);
  const digest = await crypto.subtle.sign('HMAC', key, signedContent(id, Math.trunc(timestamp), bodyBytes(body)));
  return 'v1,' + toBase64(new Uint8Array(digest));
}

/**
 * Checks a webhook request and returns its event (the parsed JSON body).
 * `headers`: a Headers object, Node's req.headers or any plain object (any letter case).
 * `body`: the raw request body exactly as it came, before JSON parsing.
 * Throws WebhookVerificationError when the request is not from TempMailo or is too old or too new.
 */
export async function verifyWebhook(secret, headers, body, { tolerance = DEFAULT_TOLERANCE, now } = {}) {
  const id = header(headers, 'webhook-id');
  const stamp = header(headers, 'webhook-timestamp');
  const signatures = header(headers, 'webhook-signature');
  if (!id || !stamp || !signatures) {
    throw new WebhookVerificationError('missing webhook-id, webhook-timestamp or webhook-signature header');
  }
  if (!/^\d+$/.test(stamp.trim())) {
    throw new WebhookVerificationError('webhook-timestamp is not a number');
  }
  const timestamp = Number(stamp);
  const current = now ?? Date.now() / 1000;
  if (Math.abs(current - timestamp) > tolerance) {
    throw new WebhookVerificationError('webhook-timestamp is too old or too new');
  }

  const raw = bodyBytes(body);
  const key = await hmacKey(secret);
  const content = signedContent(id, timestamp, raw);
  let matched = false;
  for (const part of signatures.split(' ')) {
    const [version, value] = part.split(',', 2);
    if (version !== 'v1' || !value) continue;
    let given;
    try {
      given = fromBase64(value);
    } catch {
      continue;
    }
    if (await crypto.subtle.verify('HMAC', key, given, content)) {
      matched = true;
      break;
    }
  }
  if (!matched) throw new WebhookVerificationError('no matching signature');

  let event;
  try {
    event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    throw new WebhookVerificationError('the body is not JSON');
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new WebhookVerificationError('the body is not an event object');
  }
  return event;
}
