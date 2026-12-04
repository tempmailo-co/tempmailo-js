/**
 * The API answered with `ok: false`, or the request got no usable answer.
 * `code` is the API error code (`bad_key`, `expired`, ...) or `network` / `bad_response`.
 */
export class TempMailoError extends Error {
  constructor(code, status = 0, { message, response, retryAfter } = {}) {
    super(message ?? (status ? `${code} (HTTP ${status})` : code));
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.response = response ?? {};
    this.retryAfter = retryAfter ?? null;
  }
}

/** 401 or 403: no key, a wrong or replaced key, a blocked account, or a wrong mailbox token. */
export class AuthError extends TempMailoError {}

/** 410: the address lifetime is over. */
export class ExpiredError extends TempMailoError {}

/** 404: no such message, attachment, webhook or method. */
export class NotFoundError extends TempMailoError {}

/** 429: a limit is used up. `scope`, `limit` and `reset` come from the API answer. */
export class RateLimitError extends TempMailoError {
  get scope() {
    return this.response.limit?.scope ?? null;
  }

  get limit() {
    return this.response.limit?.limit ?? null;
  }

  get reset() {
    return this.response.limit?.reset ?? null;
  }
}

/** A webhook request failed the signature or timestamp check. Answer it with 400 and ignore the body. */
export class WebhookVerificationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WebhookVerificationError';
  }
}

export function errorFor(status, response, retryAfter) {
  const code = String(response?.error || 'http_error');
  let Kind = TempMailoError;
  if (status === 429 || code === 'rate_limited') Kind = RateLimitError;
  else if (status === 401 || status === 403) Kind = AuthError;
  else if (status === 410 || code === 'expired') Kind = ExpiredError;
  else if (status === 404) Kind = NotFoundError;
  return new Kind(code, status, { response, retryAfter });
}
