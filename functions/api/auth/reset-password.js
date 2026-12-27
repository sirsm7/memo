import {
  buildClearSessionCookieHeader,
  callSupabaseRpc,
  checkCsrfOrigin,
  getMissingAuthEnv,
  isValidEmailFormat,
  isValidHexToken,
  isValidPasswordBytes,
  jsonResponse,
  readJsonBody,
  sendGasEmailRelay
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

  const token = String(body.token || '').trim();
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (!isValidHexToken(token) || !isValidPasswordBytes(newPassword)) {
    return jsonResponse(
      { ok: false, message: 'Token tidak sah atau kata laluan bukan 8 hingga 72 bait.' },
      400
    );
  }

  const rpc = await callSupabaseRpc(safeEnv, 'auth_reset_password', {
    p_token: token,
    p_new_password: newPassword
  });

  if (rpc && rpc.error === 'service_error') {
    return jsonResponse(
      { ok: false, message: 'Ralat perkhidmatan sementara. Sila cuba sebentar lagi.' },
      500
    );
  }

  if (!rpc || rpc.ok !== true) {
    return jsonResponse(
      { ok: false, message: 'Pautan tetapan semula tidak sah atau telah luput.' },
      400
    );
  }

  if (isValidEmailFormat(rpc.email)) {
    await sendGasEmailRelay(safeEnv, {
      userId: rpc.user_id,
      action: 'password_changed',
      to: rpc.email,
      subject: 'Makluman Keselamatan: Kata Laluan Dikemaskini',
      data: { fullName: rpc.full_name }
    });
  }

  return jsonResponse(
    {
      ok: true,
      message: 'Kata laluan berjaya dikemaskini. Semua sesi lama telah ditamatkan.'
    },
    200,
    { 'Set-Cookie': buildClearSessionCookieHeader() }
  );
}