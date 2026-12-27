import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const token = request.headers.get('x-cleanup-token');
  if (!token) return new Response('Unauthorized', { status: 401 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: paths, error } = await db.rpc('claim_media_cleanup', { p_token: token });
  if (error) return new Response('Cleanup unavailable', { status: 403 });
  if (!paths?.length) return Response.json({ removed: 0 });
  const { error: removalError } = await db.storage.from('chat-media').remove(paths);
  if (removalError) return new Response('Storage unavailable', { status: 503 });
  const { error: ackError } = await db.rpc('ack_media_cleanup', { p_paths: paths });
  if (ackError) return new Response('Cleanup acknowledgment failed', { status: 503 });
  return Response.json({ removed: paths.length });
});
