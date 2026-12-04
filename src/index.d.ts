export declare const VERSION: string;
export declare const DEFAULT_BASE_URL: string;
export declare const DEFAULT_TOLERANCE: number;

export type Lifetime = 600 | 3600;

export interface Counter {
  used: number;
  limit: number;
  /** Unix time when the counter starts again. */
  reset: number;
}

export interface MailboxInfo {
  email: string;
  login: string;
  domain: string;
  created: number;
  expired: number;
  lifetime: number;
}

export interface CreatedMailbox extends MailboxInfo {
  /** Opens the mailbox: pass it to the mailbox methods. */
  token: string;
  quota: { create_day: Counter; create_hour: Counter } | null;
}

export interface MailboxStatus {
  mailbox: MailboxInfo;
  active: boolean;
  count: number;
  unread: number;
}

export interface MessageSummary {
  id: number;
  from: string;
  from_name: string;
  subject: string;
  preview: string;
  date: number;
  unread: boolean;
  /** Number of attachments. */
  attachments: number;
}

export interface Address {
  email: string;
  name: string;
}

export interface AttachmentInfo {
  index: number;
  name: string;
  size: number;
  type: string;
}

export interface Message {
  id: number;
  from: string;
  from_name: string;
  to: Address[];
  cc: Address[];
  reply_to: Address[];
  subject: string;
  date: number;
  unread?: boolean;
  plain: string;
  html: string;
  attachments: AttachmentInfo[];
  /** Webhook events only: true when plain or html was cut. */
  truncated?: boolean;
}

export interface Answer {
  ok: true;
  /** Server time, unix seconds. */
  time: number;
  [field: string]: unknown;
}

export interface DomainsAnswer extends Answer {
  domains: string[];
  lifetimes: number[];
  lifetime: number;
  login: { min: number; max: number; chars: string };
}

export interface UsageAnswer extends Answer {
  plan: string;
  key: { last4: string; created: number };
  limits: { create_day: number; create_hour: number; requests_minute: number; lifetimes: number[] };
  usage: { create_day: Counter; create_hour: Counter; requests_minute?: Counter };
}

export interface WebhookInfo {
  url: string;
  active: boolean;
  events: string[];
  secret_last4: string;
  created: number;
  updated: number;
  disabled: { reason: string; time: number } | null;
  last_success: number | null;
  last_failure: number | null;
  failed_in_row: number;
  dropped: number;
}

export interface WebhookAnswer extends Answer {
  webhook: WebhookInfo | null;
  /** Only when a webhook is created or its secret is rotated. Shown once. */
  secret?: string;
}

export interface WebhookTestAnswer extends Answer {
  delivery: { id: string; type: 'webhook.test'; status: 'delivered' | 'failed'; code: number | null; error: string | null; ms: number };
}

export interface WebhookEvent {
  type: 'message.received' | 'webhook.test' | string;
  id: string;
  created: number;
  mailbox: Omit<MailboxInfo, 'lifetime'>;
  message: Message;
}

export interface ClientOptions {
  /** Defaults to process.env.TEMPMAILO_API_KEY. */
  apiKey?: string;
  baseUrl?: string;
  /** Milliseconds per request. */
  timeout?: number;
  maxRetries?: number;
  /** Seconds: a limit with a longer Retry-After is thrown at once. */
  maxRetryWait?: number;
  userAgent?: string;
  fetch?: typeof fetch;
}

export interface CreateOptions {
  lifetime?: Lifetime;
  domain?: string;
  login?: string;
  /** Your app name and version, up to 64 characters A-Za-z0-9 ._/()- */
  client?: string;
}

export interface WaitOptions {
  /** Milliseconds, default 120000. */
  timeout?: number;
  /** Milliseconds between polls, default 5000. */
  interval?: number;
  match?: (message: MessageSummary) => boolean | Promise<boolean>;
  /** Skip messages with this id or lower. */
  after?: number;
}

export declare class TempMailo {
  constructor(options?: ClientOptions);
  readonly baseUrl: string;
  lastRateLimit: { limit?: number; remaining?: number; reset?: number } | null;
  domains(): Promise<DomainsAnswer>;
  usage(): Promise<UsageAnswer>;
  create(options?: CreateOptions): Promise<CreatedMailbox>;
  status(token: string): Promise<MailboxStatus>;
  messages(token: string, options?: { after?: number }): Promise<MessageSummary[]>;
  message(token: string, id: number): Promise<Message>;
  source(token: string, id: number): Promise<string>;
  attachment(token: string, id: number, index: number): Promise<Uint8Array>;
  delete(token: string): Promise<void>;
  waitForMessage(token: string, options?: WaitOptions): Promise<Message>;
  webhook(): Promise<WebhookAnswer & { limits: Record<string, number>; usage: Record<string, Counter>; deliveries: unknown[] }>;
  setWebhook(url: string): Promise<WebhookAnswer>;
  testWebhook(): Promise<WebhookTestAnswer>;
  rotateWebhookSecret(): Promise<WebhookAnswer>;
  deleteWebhook(): Promise<void>;
}

export interface ErrorAnswer {
  ok?: false;
  time?: number;
  error?: string;
  limit?: { scope: string; limit: number; reset: number };
  [field: string]: unknown;
}

export declare class TempMailoError extends Error {
  constructor(code: string, status?: number, options?: { message?: string; response?: ErrorAnswer; retryAfter?: number | null });
  /** API error code, or network, bad_response, timeout. */
  readonly code: string;
  /** HTTP status, 0 without an answer. */
  readonly status: number;
  readonly response: ErrorAnswer;
  /** Seconds from the Retry-After header. */
  readonly retryAfter: number | null;
}
export declare class AuthError extends TempMailoError {}
export declare class ExpiredError extends TempMailoError {}
export declare class NotFoundError extends TempMailoError {}
export declare class RateLimitError extends TempMailoError {
  readonly scope: string | null;
  readonly limit: number | null;
  readonly reset: number | null;
}
export declare class WebhookVerificationError extends Error {}

export type RawBody = string | Uint8Array | ArrayBuffer | ArrayBufferView;
export type HeaderSource =
  | { get(name: string): string | null | undefined }
  | Record<string, string | string[] | undefined>
  | Iterable<[string, string]>;

export declare function verifyWebhook(
  secret: string | Uint8Array,
  headers: HeaderSource,
  body: RawBody,
  options?: { tolerance?: number; now?: number },
): Promise<WebhookEvent>;

export declare function sign(secret: string | Uint8Array, id: string, timestamp: number, body: RawBody): Promise<string>;
