import { TempMailoError, errorFor } from './errors.js';

export const VERSION = '0.1.0';
export const DEFAULT_BASE_URL = 'https://tempmailo.co/api/v2';
const LIFETIMES = [600, 3600];

const realSleep = (ms) => new Promise((done) => setTimeout(done, ms));

function intOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isInteger(number) ? number : null;
}

function clean(object) {
  const result = {};
  for (const [key, value] of Object.entries(object ?? {})) {
    if (value !== undefined && value !== null) result[key] = String(value);
  }
  return result;
}

/**
 * A client for the TempMailo API v2 (https://tempmailo.co/api/).
 * The API sends no CORS headers: use it from Node, Deno, Bun, Workers or tests, not from a web page.
 */
export class TempMailo {
  constructor({
    apiKey = globalThis.process?.env?.TEMPMAILO_API_KEY,
    baseUrl = DEFAULT_BASE_URL,
    timeout = 30_000,
    maxRetries = 2,
    maxRetryWait = 60,
    userAgent = `tempmailo-js/${VERSION}`,
    fetch: fetchImpl = globalThis.fetch,
  } = {}) {
    if (!apiKey) throw new TypeError('an API key is needed: pass apiKey or set TEMPMAILO_API_KEY');
    if (typeof fetchImpl !== 'function') throw new TypeError('no fetch() here: pass one in the fetch option');
    Object.defineProperty(this, 'apiKey', { value: apiKey, enumerable: false });
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeout = timeout;
    this.maxRetries = Math.max(0, Math.trunc(maxRetries));
    this.maxRetryWait = maxRetryWait;
    this.userAgent = userAgent;
    this.lastRateLimit = null;
    this._fetch = fetchImpl;
    this._sleep = realSleep;
    this._now = () => Date.now();
  }

  // transport

  async _request(http, method, { token, params, form, binary = false } = {}) {
    const headers = { 'X-Api-Key': this.apiKey, 'User-Agent': this.userAgent, Accept: 'application/json' };
    if (token !== undefined) {
      if (!token) throw new TypeError('the mailbox token is empty');
      headers.Authorization = `Bearer ${token}`;
    }
    let body;
    if (form !== undefined) {
      body = new URLSearchParams(clean(form)).toString();
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }
    const query = new URLSearchParams(clean(params)).toString();
    const url = `${this.baseUrl}/${method}/` + (query ? `?${query}` : '');

    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        response = await this._fetch(url, { method: http, headers, body, signal: AbortSignal.timeout(this.timeout) });
      } catch (error) {
        if (http === 'GET' && attempt < this.maxRetries) {
          await this._sleep(Math.min(2 ** (attempt + 1), this.maxRetryWait) * 1000);
          continue;
        }
        throw new TempMailoError('network', 0, { message: `network error: ${error?.message ?? error}` });
      }

      this._rememberLimits(response.headers);
      const retryAfter = intOrNull(response.headers.get('retry-after'));
      const retryable = response.status === 429 || (response.status === 503 && http === 'GET');
      if (retryable && attempt < this.maxRetries) {
        const wait = retryAfter ?? 2 ** (attempt + 1);
        if (wait <= this.maxRetryWait) {
          await response.body?.cancel();
          await this._sleep(Math.max(wait, 0) * 1000);
          continue;
        }
      }

      const type = response.headers.get('content-type') ?? '';
      if (binary && response.status === 200 && !type.includes('json')) {
        return new Uint8Array(await response.arrayBuffer());
      }

      const text = await response.text();
      let answer;
      try {
        answer = text ? JSON.parse(text) : {};
      } catch {
        throw new TempMailoError('bad_response', response.status, {
          message: `the API answered HTTP ${response.status} without JSON`,
        });
      }
      if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
        throw new TempMailoError('bad_response', response.status, { message: 'the API answer is not a JSON object' });
      }
      if (response.status >= 400 || !answer.ok) throw errorFor(response.status, answer, retryAfter);
      if (binary) throw new TempMailoError('bad_response', 200, { message: 'the API answered JSON instead of the file' });
      return answer;
    }
  }

  _rememberLimits(headers) {
    const limits = {};
    for (const name of ['limit', 'remaining', 'reset']) {
      const value = intOrNull(headers.get(`x-ratelimit-${name}`));
      if (value !== null) limits[name] = value;
    }
    if (Object.keys(limits).length) this.lastRateLimit = limits;
  }

  // account

  /** Domains you may pass to create(), the allowed lifetimes and the rules for your own login. */
  domains() {
    return this._request('GET', 'domains');
  }

  /** Your plan, your limits and how much of each is used. */
  usage() {
    return this._request('GET', 'usage');
  }

  // mailboxes

  /** Creates an address that lives `lifetime` seconds (600 or 3600). The result carries its `token`. */
  async create({ lifetime = 3600, domain, login, client } = {}) {
    if (!LIFETIMES.includes(Number(lifetime))) throw new RangeError('lifetime must be 600 or 3600 seconds');
    const answer = await this._request('POST', 'create', {
      form: { lifetime: Number(lifetime), domain, login, client: client ?? `tempmailo-js ${VERSION}` },
    });
    return { ...answer.mailbox, token: answer.token, quota: answer.quota ?? null };
  }

  /** The address of the token, whether it is still active, and its total and unread counts. */
  async status(token) {
    const { mailbox, active, count, unread } = await this._request('GET', 'status', { token });
    return { mailbox, active, count, unread };
  }

  /** Messages of the address, newest first, up to 100. `after` keeps only ids greater than it. */
  async messages(token, { after } = {}) {
    const answer = await this._request('GET', 'messages', { token, params: { after: after || undefined } });
    return answer.messages ?? [];
  }

  /** One message in full: text, HTML, recipients and attachments. Marks it as read. */
  async message(token, id) {
    const answer = await this._request('GET', 'message', { token, params: { id } });
    return answer.message;
  }

  /** The raw source of a message (RFC 5322 text). */
  async source(token, id) {
    const answer = await this._request('GET', 'source', { token, params: { id } });
    return answer.raw ?? '';
  }

  /** The file of attachment `index` of a message, as a Uint8Array. */
  attachment(token, id, index) {
    return this._request('GET', 'attachment', { token, params: { id, index }, binary: true });
  }

  /** Deletes the address, its mail and the token. */
  async delete(token) {
    await this._request('POST', 'delete', { token, form: {} });
  }

  /**
   * Polls the address until a message arrives (and passes `match`), then returns it in full.
   * `interval` and `timeout` are in milliseconds. 5 seconds or more keeps you far from the request limit.
   */
  async waitForMessage(token, { timeout = 120_000, interval = 5_000, match, after } = {}) {
    const deadline = this._now() + timeout;
    let seen = Number(after ?? 0);
    for (;;) {
      const rows = await this.messages(token, { after: seen || undefined });
      for (const row of [...rows].sort((a, b) => a.id - b.id)) {
        if (row.id <= seen) continue;
        seen = row.id;
        if (!match || (await match(row))) return this.message(token, row.id);
      }
      if (this._now() + interval > deadline) {
        throw new TempMailoError('timeout', 0, { message: `no matching message within ${timeout / 1000} seconds` });
      }
      await this._sleep(interval);
    }
  }

  // webhook

  /** The webhook of your account (`webhook` is null when there is none), its limits and last deliveries. */
  webhook() {
    return this._request('GET', 'webhook');
  }

  /** Sets the HTTPS address for new mail. A new webhook's answer holds `secret`, shown only this once. */
  setWebhook(url) {
    return this._request('POST', 'webhook', { form: { action: 'set', url } });
  }

  /** Sends a webhook.test event now; `delivery` in the answer says what your server replied. */
  testWebhook() {
    return this._request('POST', 'webhook', { form: { action: 'test' } });
  }

  /** Makes a new signing secret (in `secret`); the old one stops working at once. */
  rotateWebhookSecret() {
    return this._request('POST', 'webhook', { form: { action: 'rotate' } });
  }

  /** Removes the webhook and its queue. */
  async deleteWebhook() {
    await this._request('POST', 'webhook', { form: { action: 'delete' } });
  }
}
