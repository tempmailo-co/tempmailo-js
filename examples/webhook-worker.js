// A Cloudflare Worker that receives TempMailo webhooks.
// Set the secret with: npx wrangler secret put TEMPMAILO_WEBHOOK_SECRET
import { verifyWebhook, WebhookVerificationError } from 'tempmailo-client';

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    let event;
    try {
      event = await verifyWebhook(env.TEMPMAILO_WEBHOOK_SECRET, request.headers, await request.arrayBuffer());
    } catch (error) {
      if (error instanceof WebhookVerificationError) return new Response(null, { status: 400 });
      throw error;
    }
    // answer at once and do the work after the answer
    ctx.waitUntil(handle(event));
    return new Response(null, { status: 204 });
  },
};

async function handle(event) {
  if (event.type !== 'message.received') return;
  console.log(`${event.mailbox.email} <- ${event.message.from}: ${event.message.subject}`);
}
