import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { decryptToken, encryptToken } from '../_shared/crypto.ts';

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
    const googleClientId = Deno.env.get('GOOGLE_CLIENT_ID') ?? '';
    const googleClientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '';

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header', code: 'DRIVE_REAUTH_REQUIRED' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return jsonResponse({ error: 'Session expired', code: 'DRIVE_REAUTH_REQUIRED' }, 401);
    }

    if (!googleClientId || !googleClientSecret) {
      return jsonResponse({ error: 'Server Google OAuth credentials not configured', code: 'TOKEN_REFRESH_TRANSIENT' }, 500);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: row, error: fetchErr } = await adminClient.rpc('private_get_drive_token', {
      p_user_id: userData.user.id,
    });

    if (fetchErr || !row?.encrypted_refresh_token || !row?.token_iv) {
      return jsonResponse({ error: 'No stored Drive refresh token', code: 'DRIVE_REAUTH_REQUIRED' }, 401);
    }

    const refreshToken = await decryptToken(row.encrypted_refresh_token, row.token_iv, encryptionKey);

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: googleClientId,
        client_secret: googleClientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });

    const tokenJson = await tokenRes.json().catch(() => ({}));

    if (!tokenRes.ok || !tokenJson?.access_token) {
      const errCode = tokenJson?.error;
      // Google returns invalid_grant when revoked externally or expired after 7 days in Testing mode
      if (errCode === 'invalid_grant') {
        await adminClient.rpc('private_delete_drive_token', {
          p_user_id: userData.user.id,
        });
        return jsonResponse(
          {
            error: tokenJson?.error_description || 'Google Drive access was revoked or expired',
            code: 'DRIVE_REAUTH_REQUIRED',
          },
          401
        );
      }

      return jsonResponse(
        {
          error: tokenJson?.error_description || 'Temporary Google token endpoint error',
          code: 'TOKEN_REFRESH_TRANSIENT',
        },
        502
      );
    }

    // Persist rotated refresh token if Google returned a new one
    if (tokenJson.refresh_token && tokenJson.refresh_token !== refreshToken) {
      const { cipherText, iv } = await encryptToken(tokenJson.refresh_token, encryptionKey);
      await adminClient.rpc('private_upsert_drive_token', {
        p_user_id: userData.user.id,
        p_encrypted_refresh_token: cipherText,
        p_token_iv: iv,
        p_google_email: row.google_email ?? userData.user.email ?? null,
        p_scope: row.scope ?? null,
      });
    }

    return jsonResponse({
      access_token: tokenJson.access_token,
      expires_in: tokenJson.expires_in ?? 3500,
      token_type: tokenJson.token_type ?? 'Bearer',
    });
  } catch (err) {
    console.error('[drive-token-refresh] Unhandled error:', err);
    return jsonResponse({ error: 'Internal server error', code: 'TOKEN_REFRESH_TRANSIENT' }, 500);
  }
});
