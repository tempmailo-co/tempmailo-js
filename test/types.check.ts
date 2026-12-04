// Compile-only check of src/index.d.ts: `npm run typecheck`. Never run.
import {
  RateLimitError,
  TempMailo,
  TempMailoError,
  WebhookVerificationError,
  sign,
  verifyWebhook,
  type Message,
  type MessageSummary,
  type WebhookEvent,
} from '../src/index.js';

async function example(): Promise<void> {
  const mail = new TempMailo({ apiKey: 'tmk_x', timeout: 10_000 });
  const box = await mail.create({ lifetime: 600, client: 'types 1.0' });
  const email: string = box.email;
  const token: string = box.token;
  const rows: MessageSummary[] = await mail.messages(token, { after: 3 });
  const first: number | undefined = rows[0]?.id;
  const letter: Message = await mail.waitForMessage(token, { match: (row) => row.subject.includes('code') });
  const plain: string = letter.plain;
  const file: Uint8Array = await mail.attachment(token, letter.id, 0);
  const raw: string = await mail.source(token, letter.id);
  const usage = await mail.usage();
  const left: number = usage.usage.create_day.limit - usage.usage.create_day.used;
  const hook = await mail.setWebhook('https://example.com/hooks/mail');
  const secret: string | undefined = hook.secret;
  const test = await mail.testWebhook();
  const code: number | null = test.delivery.code;
  await mail.deleteWebhook();
  await mail.delete(token);
  void [email, first, plain, file, raw, left, secret, code];

  try {
    await mail.create();
  } catch (error) {
    if (error instanceof RateLimitError) {
      const scope: string | null = error.scope;
      const wait: number | null = error.retryAfter;
      void [scope, wait];
    } else if (error instanceof TempMailoError) {
      const status: number = error.status;
      void status;
    }
  }

  const headers = new Headers();
  const event: WebhookEvent = await verifyWebhook('whsec_x', headers, new Uint8Array(), { tolerance: 60 });
  const fromObject: WebhookEvent = await verifyWebhook('whsec_x', { 'webhook-id': 'a' }, '{}');
  const signature: string = await sign('whsec_x', 'evt_1', 100, '{}');
  const failure = new WebhookVerificationError('x');
  void [event.message.subject, fromObject.type, signature, failure.message];
}

void example;
