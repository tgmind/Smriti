import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { decryptToken } from '../_shared/crypto.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const encryptionKey = Deno.env.get('DRIVE_TOKEN_ENCRYPTION_KEY') ?? '';

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: row } = await adminClient.rpc('private_get_drive_token', {
      p_user_id: userData.user.id,
    });

    if (row?.encrypted_refresh_token && row?.token_iv && encryptionKey) {
      try {
        const refreshToken = await decryptToken(row.encrypted_refresh_token, row.token_iv, encryptionKey);
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
      } catch (revokeErr) {
        console.warn('[drive-token-revoke] Google revocation warning:', revokeErr);
      }
    }

    await adminClient.rpc('private_delete_drive_token', {
      p_user_id: userData.user.id,
    });

    return jsonResponse({ revoked: true });
  } catch (err) {
    console.error('[drive-token-revoke] Unhandled error:', err);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});
