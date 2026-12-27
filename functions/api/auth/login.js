import {
  buildSessionCookieHeader,
  callSupabaseRpc,
  checkCsrfOrigin,
  getMissingAuthEnv,
  hashClientIp,
  isValidEmailFormat,
  isValidHexToken,
  isValidLoginPasswordBytes,
  jsonResponse,
  readJsonBody,
  verifyTurnstileToken
} from '../../_lib/auth.js';

const COOKIE_STAFF_ROLES = new Set([
  'ADMIN',
  'PERAKAM',
  'TPPD',
  'KETUA SEKTOR',
  'KETUA UNIT'
]);

export async function onRequestPost({ request, env }) {
  const safeEnv = env || {};
  if (getMissingAuthEnv(safeEnv).length > 0) {
    return jsonResponse({ ok: false, message: 'Konfigurasi pelayan tidak lengkap.' }, 500);
  }
  if (!checkCsrfOrigin(request, safeEnv)) {
    return jsonResponse({ ok: false, message: 'Permintaan tidak sah.' }, 403);
  }
  const body = await readJsonBody(request);
  if (!body) {
    return jsonResponse({ ok: false, message: 'Format data tidak sah.' }, 400);
  }
  const turnstileOk = await verifyTurnstileToken(request, safeEnv, body.turnstileToken);
  if (!turnstileOk) {
    return jsonResponse({ ok: false, message: 'Pengesahan keselamatan gagal.' }, 400);
  }

  const email = String(body.email || '').trim().toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!isValidEmailFormat(email) || !isValidLoginPasswordBytes(password)) {
    return jsonResponse({ ok: false, message: 'Emel atau kata laluan tidak sah.' }, 401);
  }

  const ipHash = await hashClientIp(request, safeEnv);
  const rpc = await callSupabaseRpc(safeEnv, 'auth_login', {
    p_email: email,
    p_password: password,
    p_user_agent: (request.headers.get('User-Agent') || '').slice(0, 255),
    p_ip_hash: ipHash,
    p_session_hours: 24
  });

  if (rpc && rpc.error === 'service_error') {
    return jsonResponse({ ok: false, message: 'Ralat perkhidmatan sementara. Sila cuba sebentar lagi.' }, 500);
  }

  if (rpc && rpc.ok === false && rpc.error === 'manager_profile_missing') {
    return jsonResponse({
      ok: false,
      message: 'Profil Sektor bagi Pengurus ini tidak dijumpai dalam pangkalan data pegawai. Sila hubungi pentadbir sistem.'
    }, 403);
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
    !isValidHexToken(rpc.session_token) ||
    !rpc.user ||
    typeof rpc.user !== 'object' ||
    !userEmail ||
    !COOKIE_STAFF_ROLES.has(role)
  ) {
    return jsonResponse({ ok: false, message: 'Emel atau kata laluan tidak sah.' }, 401);
  }

  const maxAgeRaw = Number(rpc.max_age_seconds);
  const maxAge = Number.isFinite(maxAgeRaw) && maxAgeRaw > 0 ? Math.floor(maxAgeRaw) : 86400;
  return jsonResponse(
    { ok: true, user: rpc.user, expiresAt: rpc.expires_at },
    200,
    { 'Set-Cookie': buildSessionCookieHeader(rpc.session_token, maxAge) }
  );
}