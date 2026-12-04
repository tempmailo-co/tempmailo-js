# tempmailo-client

A small JavaScript client for the [TempMailo API](https://tempmailo.co/api/) of tempmailo.co: create temporary email addresses, read the mail they receive, and check the signature of webhook requests. No dependencies, ES modules, TypeScript types included, MIT license.

Runs on Node.js 22 or newer, Deno, Bun and Cloudflare Workers (it uses `fetch` and Web Crypto). The API sends no CORS headers, so call it from a server, a test or a worker, not from a web page.

Made for sign-up tests, checks of your own transactional email, and apps or bots that need a throwaway inbox. TempMailo addresses only receive mail; they cannot send.

## Install

```sh
npm install tempmailo-client
```

## API key

Create a free account at [tempmailo.co](https://tempmailo.co/signup/), confirm its email and create a key on the API page of your account. Pass it as `apiKey` or set `TEMPMAILO_API_KEY`. Keep the key out of public code.

The free limits are on the [API page](https://tempmailo.co/api/#limits): 100 new addresses a day, 60 requests a minute, addresses that live 10 or 60 minutes, webhooks up to 1000 events a day.

## Read a confirmation code

```js
import { TempMailo } from 'tempmailo-client';

const mail = new TempMailo(); // reads TEMPMAILO_API_KEY
const box = await mail.create({ lifetime: 600 });
console.log('Sign up with', box.email);

// ... your test registers a user with box.email here ...

const letter = await mail.waitForMessage(box.token, {
  timeout: 120_000,
  match: (m) => /code/i.test(m.subject),
});
const code = letter.plain.match(/\b\d{6}\b/)?.[0];
console.log('Code:', code);

await mail.delete(box.token);
```

`waitForMessage` polls every 5 seconds by default, which keeps you far from the limit of 60 requests a minute. A Playwright test that does the same is in [examples/playwright-signup.spec.js](examples/playwright-signup.spec.js).

## Methods

| Method | Returns |
| --- | --- |
| `create({ lifetime, domain, login, client })` | the mailbox (`email`, `expired`, ...) with its `token` and your `quota` |
| `status(token)` | `{ mailbox, active, count, unread }` (works after the address expires) |
| `messages(token, { after })` | message rows, newest first, up to 100 |
| `message(token, id)` | the whole message: `plain`, `html`, `to`, `cc`, `reply_to`, `attachments`; marks it read |
| `source(token, id)` | the raw message as a string |
| `attachment(token, id, index)` | the file as a `Uint8Array` |
| `delete(token)` | deletes the address and its mail |
| `waitForMessage(token, { timeout, interval, match, after })` | the first new message that passes `match` |
| `domains()` | domains you may pass to `create`, lifetimes, login rules |
| `usage()` | your plan, limits and how much is used |
| `webhook()`, `setWebhook(url)`, `testWebhook()`, `rotateWebhookSecret()`, `deleteWebhook()` | your account webhook |

Objects keep the field names of the API, so the [API reference](https://tempmailo.co/api/#methods) describes them.

## Errors

Every failed call throws `TempMailoError` with the API `code` and the HTTP `status`. Subclasses: `AuthError` (401, 403), `ExpiredError` (410), `NotFoundError` (404) and `RateLimitError` (429, with `scope`, `limit`, `reset` and `retryAfter`). A wait that runs out throws `TempMailoError` with code `timeout`.

When the API asks to wait 60 seconds or less, the client waits and retries by itself (twice by default; see `maxRetries` and `maxRetryWait`). A used-up daily limit is thrown at once. `client.lastRateLimit` holds the last `X-RateLimit-*` headers.

## Webhooks

Set an HTTPS address once, and every email to addresses made with your key comes to it as a signed POST request:

```js
const { secret } = await mail.setWebhook('https://example.com/hooks/mail'); // shown only once: store it
```

Check each request with the raw body, before you parse it:

```js
import express from 'express';
import { verifyWebhook, WebhookVerificationError } from 'tempmailo-client';

const app = express();

app.post('/hooks/mail', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try {
    event = await verifyWebhook(process.env.TEMPMAILO_WEBHOOK_SECRET, req.headers, req.body);
  } catch (error) {
    if (error instanceof WebhookVerificationError) return res.sendStatus(400);
    throw error;
  }
  res.sendStatus(204); // answer first, work after: TempMailo waits 10 seconds at most
  if (event.type === 'message.received') console.log(event.mailbox.email, event.message.subject);
});
```

In Cloudflare Workers, Deno or Bun pass `request.headers` and `await request.arrayBuffer()`. The signature follows [Standard Webhooks](https://www.standardwebhooks.com). Requests older or newer than 5 minutes are refused. The same email can come twice, so skip repeats by `event.id`.

## Development

```sh
npm install
npm test
npm run typecheck
```

The tests run against a local stand-in of the API and never call tempmailo.co.

## License

MIT, see [LICENSE](LICENSE). Run by WOWLINK LTD, Cyprus. This package is for tempmailo.co only; other services with a similar name are not related. Questions: [tempmailo.co/contact](https://tempmailo.co/contact/).
