import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { encryptToken } from '../_shared/crypto.ts';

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
      return jsonResponse({ error: 'Missing Authorization header' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return jsonResponse({ error: 'Invalid or expired Supabase session' }, 401);
    }

    const body = await req.json().catch(() => ({}));
    let refreshToken: string = body?.refresh_token || '';
    const serverAuthCode: string = body?.server_auth_code || '';
    const redirectUri: string = body?.redirect_uri || '';
    let accessToken: string | undefined = body?.access_token;
    let expiresIn: number | undefined = body?.expires_in;

    // Android native path: exchange one-time serverAuthCode for access_token + refresh_token
    if (!refreshToken && serverAuthCode) {
      if (!googleClientId || !googleClientSecret) {
        return jsonResponse({ error: 'Server Google OAuth credentials not configured' }, 500);
      }
      const tokenParams = new URLSearchParams({
        code: serverAuthCode,
        client_id: googleClientId,
        client_secret: googleClientSecret,
        grant_type: 'authorization_code',
      });
      if (redirectUri) {
        tokenParams.set('redirect_uri', redirectUri);
      }

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenParams.toString(),
      });
      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson?.refresh_token) {
        return jsonResponse(
          {
            error: tokenJson?.error_description || tokenJson?.error || 'Failed to obtain offline Google refresh token',
            code: 'DRIVE_REAUTH_REQUIRED',
          },
          400
        );
      }
      refreshToken = tokenJson.refresh_token;
      accessToken = tokenJson.access_token;
      expiresIn = tokenJson.expires_in;
    }

    if (!refreshToken) {
      return jsonResponse({ error: 'Missing refresh_token or server_auth_code' }, 400);
    }

    const { cipherText, iv } = await encryptToken(refreshToken, encryptionKey);

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { error: upsertErr } = await adminClient.rpc('private_upsert_drive_token', {
      p_user_id: userData.user.id,
      p_encrypted_refresh_token: cipherText,
      p_token_iv: iv,
      p_google_email: userData.user.email ?? body?.google_email ?? null,
      p_scope: body?.scope ?? 'https://www.googleapis.com/auth/drive.file',
    });

    if (upsertErr) {
      console.error('[drive-token-store] DB upsert failed:', upsertErr);
      return jsonResponse({ error: 'Failed to store encrypted Drive token' }, 500);
    }

    return jsonResponse({
      stored: true,
      access_token: accessToken,
      expires_in: expiresIn ?? 3500,
    });
  } catch (err) {
    console.error('[drive-token-store] Unhandled error:', err);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});
