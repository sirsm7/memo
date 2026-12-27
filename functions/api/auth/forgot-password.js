import {
  callSupabaseRpc,
  checkCsrfOrigin,
  getAllowedOrigin,
  getMissingAuthEnv,
  isValidEmailFormat,
  isValidHexToken,
  jsonResponse,
  readJsonBody,
  sendGasEmailRelay,
  verifyTurnstileToken
} from '../../_lib/auth.js';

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
  if (isValidEmailFormat(email)) {
    const rpc = await callSupabaseRpc(safeEnv, 'auth_request_password_reset', {
      p_email: email
    });
    if (rpc && rpc.error === 'service_error') {
      return jsonResponse({ ok: false, message: 'Ralat perkhidmatan sementara. Sila cuba sebentar lagi.' }, 500);
    }
    if (
      rpc &&
      rpc.ok === true &&
      rpc.should_send_email === true &&
      isValidHexToken(rpc.token) &&
      isValidEmailFormat(rpc.email)
    ) {
      const origin = getAllowedOrigin(request, safeEnv);
      const actionUrl = `${origin}/#reset-token=${encodeURIComponent(rpc.token)}`;
      await sendGasEmailRelay(safeEnv, {
        userId: rpc.user_id,
        action: 'reset_password',
        to: rpc.email,
        subject: 'Permintaan Tetapan Semula Kata Laluan',
        data: { fullName: rpc.full_name, actionUrl }
      });
    }
  }

  return jsonResponse({
    ok: true,
    message: 'Jika emel ini berdaftar dan aktif, pautan tetapan semula telah dihantar.'
  });
}