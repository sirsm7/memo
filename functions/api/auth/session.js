import {
  callSupabaseRpc,
  getMissingAuthEnv,
  isValidHexToken,
  jsonResponse,
  parseCookie
} from '../../_lib/auth.js';

const COOKIE_STAFF_ROLES = new Set([
  'ADMIN',
  'PERAKAM',
  'TPPD',
  'KETUA SEKTOR',
  'KETUA UNIT'
]);

export async function onRequestGet({ request, env }) {
  const safeEnv = env || {};
  if (getMissingAuthEnv(safeEnv).length > 0) {
    return jsonResponse({ authenticated: false }, 500);
  }

  const token = parseCookie(request);
  if (!token || !isValidHexToken(token)) {
    return jsonResponse({ authenticated: false }, 200);
  }

  const rpc = await callSupabaseRpc(safeEnv, 'auth_validate_session', {
    p_session_token: token
  });

  if (rpc && rpc.error === 'service_error') {
    return jsonResponse(
      { authenticated: false, message: 'Ralat perkhidmatan sementara.' },
      500
    );
  }

  const role = rpc && rpc.user && typeof rpc.user.role === 'string'
    ? rpc.user.role.trim().toUpperCase()
    : '';
  const userEmail = rpc && rpc.user && typeof rpc.user.email === 'string'
    ? rpc.user.email.trim().toLowerCase()
    : '';

  if (
    !rpc ||
    rpc.ok !== true ||
    !rpc.user ||
    typeof rpc.user !== 'object' ||
    !userEmail ||
    !COOKIE_STAFF_ROLES.has(role)
  ) {
    return jsonResponse({ authenticated: false }, 200);
  }

  return jsonResponse({
    authenticated: true,
    user: rpc.user,
    expiresAt: rpc.expires_at
  });
}