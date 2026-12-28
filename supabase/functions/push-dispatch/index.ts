import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import webpush from 'npm:web-push@3.6.7';
import { timingSafeEqual } from 'node:crypto';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function validEndpoint(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname) || /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname));
  } catch { return false; }
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const { data: config, error } = await db.from('push_config').select('secret,public_key,private_key').eq('id', true).single();
  if (error || !config) return new Response('Unavailable', { status: 503 });
  const supplied = new TextEncoder().encode(request.headers.get('x-vozdux-push-secret') || '');
  const expected = new TextEncoder().encode(config.secret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response('Forbidden', { status: 403 });
  if (!config.public_key || !config.private_key) {
    const keys = webpush.generateVAPIDKeys();
    const { error: saveError } = await db.from('push_config').update({ public_key: keys.publicKey, private_key: keys.privateKey }).eq('id', true).is('public_key', null);
    return new Response(saveError ? 'Unavailable' : 'Initialized', { status: saveError ? 503 : 200 });
  }
  const { data: jobs, error: claimError } = await db.rpc('claim_push_jobs');
  if (claimError) return new Response('Unavailable', { status: 503 });
  for (const job of jobs || []) {
    const { data: recipients, error: recipientsError } = await db.rpc('get_push_deliveries', { p_message_id: job.message_id });
    if (recipientsError) continue;
    let retry = false;
    // Batch delivery to avoid overwhelming the edge runtime.
    for (let i = 0; i < recipients.length; i += 10) {
      await Promise.all(recipients.slice(i, i + 10).map(async recipient => {
        if (!validEndpoint(recipient.endpoint)) return;
        try {
          await webpush.sendNotification({ endpoint: recipient.endpoint, keys: { p256dh: recipient.p256dh, auth: recipient.auth_secret } }, JSON.stringify({
            title: recipient.preview ? recipient.title : 'Vozduxan',
            body: recipient.preview ? recipient.body : 'Новое сообщение',
            chatId: recipient.chat_id,
            count: Number(recipient.unread_count),
            messageId: job.message_id,
          }), { TTL: 180, timeout: 5000, vapidDetails: { subject: 'https://stasochec.github.io/VozMess/', publicKey: config.public_key, privateKey: config.private_key } });
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) await db.from('push_subscriptions').delete().eq('endpoint', recipient.endpoint);
          else if (!status || status >= 500 || status === 429) retry = true;
        }
      }));
    }
    if (!retry) await db.from('push_jobs').delete().eq('message_id', job.message_id);
  }
  return new Response('OK');
});
