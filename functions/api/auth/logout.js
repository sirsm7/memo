import {
  buildClearSessionCookieHeader,
  callSupabaseRpc,
  checkCsrfOrigin,
  isValidHexToken,
  jsonResponse,
  parseCookie
} from '../../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  const safeEnv = env || {};
  if (!checkCsrfOrigin(request, safeEnv)) {
    return jsonResponse({ ok: false, message: 'Permintaan tidak sah.' }, 403);
  }

  const token = parseCookie(request);
  if (token && isValidHexToken(token)) {
    const canRevoke =
      String(safeEnv.SUPABASE_URL || '').trim() &&
      String(safeEnv.SUPABASE_SCHEMA || '').trim() &&
      String(safeEnv.SUPABASE_SERVICE_ROLE_KEY || '').trim() &&
      String(safeEnv.RPC_PREFIX || '').trim();
    if (canRevoke) {
      await callSupabaseRpc(safeEnv, 'auth_logout', {
        p_session_token: token
      });
    }
  }

  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': buildClearSessionCookieHeader() }
  );
}