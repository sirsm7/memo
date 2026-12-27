import {
  callSupabaseRpc,
  checkCsrfOrigin,
  generateNonceHex,
  hmacSha256Hex,
  isValidHexToken,
  jsonResponse,
  parseCookie
} from '../_lib/auth.js';

const GAS_URL_PATTERN = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const RPC_PREFIX_PATTERN = /^[a-z][a-z0-9_]{1,23}$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const EVENT_ID_FORBIDDEN_PATTERN = /[\r\n\s\u0000-\u001F\u007F]/;

const MAX_RAW_REQUEST_CHARS = 15500000;
const MAX_UPLOAD_PAYLOAD_CHARS = 14500000;
const MAX_ACTION_PAYLOAD_CHARS = 65536;
const MAX_EVENT_ID_CHARS = 256;
const MAX_ARRAY_ITEMS = 50;
const AUTH_FETCH_TIMEOUT_MS = 10000;
const ACTION_FETCH_TIMEOUT_MS = 30000;
const UPLOAD_FETCH_TIMEOUT_MS = 90000;

const COOKIE_STAFF_ROLES = new Set([
  'ADMIN',
  'PERAKAM',
  'TPPD',
  'KETUA SEKTOR',
  'KETUA UNIT'
]);

const ACTION_ROLES = {
  upload: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  notify: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  notifyManager: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  deleteEvent: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  notifyExtraEmailsOnly: new Set([
    'SUPER ADMIN',
    'ADMIN',
    'PERAKAM',
    'TPPD',
    'KETUA SEKTOR',
    'KETUA UNIT'
  ]),
  notifyDelegationSelfConfirmation: new Set([
    'SUPER ADMIN',
    'ADMIN',
    'TPPD',
    'KETUA SEKTOR',
    'KETUA UNIT'
  ]),
  notifyMemoUpdated: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM'])
};

const CLIENT_ERROR_MESSAGES = {
  invalid_file_type: 'Format fail tidak dibenarkan.',
  invalid_mime_type: 'Jenis MIME fail tidak sepadan.',
  invalid_file_data: 'Data fail tidak sah.',
  file_size_invalid: 'Saiz fail mesti di antara 1 bait hingga 10MB.',
  invalid_file_signature: 'Kandungan fail tidak sepadan dengan formatnya.',
  invalid_datetime: 'Tarikh atau masa tindakan tidak sah.',
  invalid_event_id: 'ID Acara tidak sah.',
  invalid_email: 'Emel delegasi tidak sah.',
  invalid_payload: 'Payload tindakan tidak sah.',
  invalid_action: 'Tindakan tidak dibenarkan.'
};

const CONFIG_OR_AUTH_ERRORS = new Set([
  'relay_not_configured',
  'service_not_configured',
  'unauthorized',
  'invalid_signature',
  'timestamp_expired',
  'invalid_nonce',
  'replay_detected',
  'invalid_timestamp',
  'invalid_json',
  'invalid_request'
]);

const UPSTREAM_ERROR_MESSAGES = {
  upload_failed: 'Muat naik dokumen gagal.',
  send_failed: 'Gagal menghantar notifikasi.',
  calendar_error: 'Gagal memproses acara kalendar.',
  server_error: 'Ralat pelayan semasa memproses permintaan.'
};

function gasErrorResponse(errorCode, message, status) {
  return jsonResponse({ status: 'error', error: errorCode, message }, status);
}

function getMissingProxyEnv(env) {
  const safeEnv = env || {};
  const required = [
    'SUPABASE_URL',
    'SUPABASE_SCHEMA',
    'SUPABASE_SERVICE_ROLE_KEY',
    'RPC_PREFIX',
    'GAS_WEB_APP_URL',
    'GAS_RELAY_SECRET'
  ];
  const missing = required.filter((key) => !String(safeEnv[key] || '').trim());
  if (missing.length > 0) {
    return missing;
  }
  const prefix = String(safeEnv.RPC_PREFIX || '').trim();
  const gasUrl = String(safeEnv.GAS_WEB_APP_URL || '').trim();
  const gasSecret = String(safeEnv.GAS_RELAY_SECRET || '').trim();
  if (!RPC_PREFIX_PATTERN.test(prefix)) {
    return ['RPC_PREFIX'];
  }
  if (!GAS_URL_PATTERN.test(gasUrl)) {
    return ['GAS_WEB_APP_URL'];
  }
  if (gasSecret.length < 32) {
    return ['GAS_RELAY_SECRET'];
  }
  return [];
}

function cleanText(value, maxLen) {
  const str = String(value == null ? '' : value).trim();
  return typeof maxLen === 'number' && maxLen > 0 ? str.slice(0, maxLen) : str;
}

function cleanStringList(value, maxItems = MAX_ARRAY_ITEMS, maxItemLen = 254) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.slice(0, maxItems).map((item) => cleanText(item, maxItemLen));
}

function buildActionPayload(action, rawPayload, actor) {
  const src = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
    ? rawPayload
    : {};

  if (action === 'upload') {
    const fileBase64 = typeof src.fileBase64 === 'string' ? src.fileBase64 : '';
    const fileName = cleanText(src.fileName, 255);
    const fileMimeType = cleanText(src.fileMimeType, 120);
    if (!fileBase64 || !fileName) {
      return { ok: false, status: 400, error: 'invalid_payload', message: 'Data fail tidak lengkap.' };
    }
    return {
      ok: true,
      payload: { fileBase64, fileName, fileMimeType }
    };
  }

  if (action === 'deleteEvent') {
    const eventId = cleanText(src.eventId, MAX_EVENT_ID_CHARS);
    if (!eventId || EVENT_ID_FORBIDDEN_PATTERN.test(eventId)) {
      return { ok: false, status: 400, error: 'invalid_event_id', message: 'ID Acara tidak sah.' };
    }
    return {
      ok: true,
      payload: { eventId }
    };
  }

  if (action === 'notify' || action === 'notifyManager') {
    return {
      ok: true,
      payload: {
        sektor: cleanText(src.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR',
        unit: cleanText(src.unit, 120),
        namaArray: cleanStringList(src.namaArray, MAX_ARRAY_ITEMS, 160),
        emailArray: cleanStringList(src.emailArray, MAX_ARRAY_ITEMS, 254),
        noRujukan: cleanText(src.noRujukan || 'TIADA', 160) || 'TIADA',
        tajukProgram: cleanText(src.tajukProgram, 500),
        tarikhTerima: cleanText(src.tarikhTerima, 32),
        masaRekod: cleanText(src.masaRekod || '08:00', 16) || '08:00',
        fileUrl: cleanText(src.fileUrl, 1024),
        perakamEmail: actor.email
      }
    };
  }

  if (action === 'notifyExtraEmailsOnly') {
    return {
      ok: true,
      payload: {
        sektor: cleanText(src.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR',
        unit: cleanText(src.unit, 120),
        newEmailsOnly: cleanStringList(src.newEmailsOnly, MAX_ARRAY_ITEMS, 254),
        delegasiNama: cleanText(src.delegasiNama || 'Pihak Pengurusan', 160) || 'Pihak Pengurusan',
        picNames: cleanStringList(src.picNames, MAX_ARRAY_ITEMS, 160),
        noRujukan: cleanText(src.noRujukan || 'TIADA', 160) || 'TIADA',
        tajukProgram: cleanText(src.tajukProgram, 500),
        fileUrl: cleanText(src.fileUrl || 'Tiada Salinan', 1024) || 'Tiada Salinan'
      }
    };
  }

  if (action === 'notifyDelegationSelfConfirmation') {
    const requestedEmail = cleanText(src.delegasiEmail, 254).toLowerCase();
    if (!requestedEmail || requestedEmail !== actor.email) {
      return {
        ok: false,
        status: 403,
        error: 'forbidden',
        message: 'Akses ditolak untuk emel delegasi ini.'
      };
    }
    return {
      ok: true,
      payload: {
        sektor: cleanText(src.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR',
        unit: cleanText(src.unit, 120),
        delegasiEmail: actor.email,
        delegasiNama: cleanText(src.delegasiNama || 'Delegasi', 160) || 'Delegasi',
        picNames: cleanStringList(src.picNames, MAX_ARRAY_ITEMS, 160),
        picEmails: cleanStringList(src.picEmails, MAX_ARRAY_ITEMS, 254),
        isSelfAssignOnly: src.isSelfAssignOnly === true,
        noRujukan: cleanText(src.noRujukan || 'TIADA', 160) || 'TIADA',
        tajukProgram: cleanText(src.tajukProgram, 500),
        fileUrl: cleanText(src.fileUrl || 'Tiada Salinan', 1024) || 'Tiada Salinan'
      }
    };
  }

  if (action === 'notifyMemoUpdated') {
    return {
      ok: true,
      payload: {
        sektor: cleanText(src.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR',
        unit: cleanText(src.unit, 120),
        namaArray: cleanStringList(src.namaArray, MAX_ARRAY_ITEMS, 160),
        emailArray: cleanStringList(src.emailArray, MAX_ARRAY_ITEMS, 254),
        noRujukan: cleanText(src.noRujukan || 'TIADA', 160) || 'TIADA',
        tajukProgram: cleanText(src.tajukProgram, 500),
        fileUrl: cleanText(src.fileUrl || 'Tiada Salinan', 1024) || 'Tiada Salinan',
        calendarEventId: cleanText(src.calendarEventId, MAX_EVENT_ID_CHARS),
        updatedBy: cleanText(src.updatedBy || actor.email, 160) || actor.email,
        isFileReplaced: src.isFileReplaced === true
      }
    };
  }

  return { ok: false, status: 400, error: 'invalid_action', message: 'Tindakan tidak dibenarkan.' };
}

async function verifyBearerSuperAdmin(env, jwtToken) {
  const baseUrl = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const schema = String(env.SUPABASE_SCHEMA || '').trim();
  const apiKey = String(env.SUPABASE_ANON_KEY || '').trim() ||
    String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  const authHeaders = {
    apikey: apiKey,
    Authorization: `Bearer ${jwtToken}`
  };
  const rpcHeaders = {
    'Content-Type': 'application/json',
    apikey: apiKey,
    Authorization: `Bearer ${jwtToken}`,
    'Accept-Profile': schema,
    'Content-Profile': schema
  };

  let userRes;
  let userData;
  try {
    userRes = await fetch(`${baseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: authHeaders,
      signal: AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS)
    });
    if (userRes.status === 401 || userRes.status === 403) {
      return { ok: false, status: 401 };
    }
    if (!userRes.ok) {
      return { ok: false, status: 500 };
    }
    userData = await userRes.json();
  } catch {
    return { ok: false, status: 500 };
  }

  if (!userData || !userData.id || !userData.email || !userData.email_confirmed_at) {
    return { ok: false, status: 401 };
  }

  let verifyRes;
  let isSuper;
  try {
    verifyRes = await fetch(`${baseUrl}/rest/v1/rpc/verify_super_admin_server`, {
      method: 'POST',
      headers: rpcHeaders,
      body: '{}',
      signal: AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS)
    });
    if (verifyRes.status === 401 || verifyRes.status === 403) {
      return { ok: false, status: 401 };
    }
    if (!verifyRes.ok) {
      return { ok: false, status: 500 };
    }
    isSuper = await verifyRes.json();
  } catch {
    return { ok: false, status: 500 };
  }

  if (isSuper !== true) {
    return { ok: false, status: 403 };
  }

  let profileRes;
  let profileData;
  try {
    profileRes = await fetch(`${baseUrl}/rest/v1/rpc/get_authenticated_admin_profile`, {
      method: 'POST',
      headers: rpcHeaders,
      body: '{}',
      signal: AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS)
    });
    if (profileRes.status === 401 || profileRes.status === 403) {
      return { ok: false, status: 401 };
    }
    if (!profileRes.ok) {
      return { ok: false, status: 500 };
    }
    profileData = await profileRes.json();
  } catch {
    return { ok: false, status: 500 };
  }

  const profileRow = Array.isArray(profileData) ? profileData[0] : profileData;
  const profileEmail = cleanText(profileRow && profileRow.email, 254).toLowerCase();
  const profileRole = cleanText(profileRow && profileRow.role, 40).toUpperCase();
  if (!profileEmail || profileRole !== 'SUPER ADMIN') {
    return { ok: false, status: 403 };
  }

  return {
    ok: true,
    actor: {
      id: profileRow.id,
      email: profileEmail,
      role: 'SUPER ADMIN',
      authType: 'supabase_auth'
    }
  };
}

async function authenticateActor(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const jwtToken = match ? match[1].trim() : '';
    if (!jwtToken || jwtToken.length > 4096 || !JWT_PATTERN.test(jwtToken)) {
      return { ok: false, status: 401 };
    }
    return verifyBearerSuperAdmin(env, jwtToken);
  }

  const cookieToken = parseCookie(request);
  if (!cookieToken || !isValidHexToken(cookieToken)) {
    return { ok: false, status: 401 };
  }

  const rpc = await callSupabaseRpc(env, 'auth_validate_session', {
    p_session_token: cookieToken
  });
  if (rpc && rpc.error === 'service_error') {
    return { ok: false, status: 500 };
  }
  if (!rpc || rpc.ok !== true || !rpc.user || typeof rpc.user !== 'object') {
    return { ok: false, status: 401 };
  }

  const email = cleanText(rpc.user.email, 254).toLowerCase();
  const role = cleanText(rpc.user.role, 40).toUpperCase();
  if (!email || !COOKIE_STAFF_ROLES.has(role)) {
    return { ok: false, status: 403 };
  }

  return {
    ok: true,
    actor: {
      id: rpc.user.id,
      email,
      role,
      authType: 'session_cookie'
    }
  };
}

async function readEnvelopeBody(request) {
  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_RAW_REQUEST_CHARS) {
      return { ok: false, status: 413, error: 'invalid_request', message: 'Saiz permintaan melebihi had dibenarkan.' };
    }
  }

  let raw;
  try {
    raw = await request.text();
  } catch {
    return { ok: false, status: 400, error: 'invalid_request', message: 'Gagal membaca data permintaan.' };
  }

  if (!raw || raw.length > MAX_RAW_REQUEST_CHARS) {
    return { ok: false, status: 413, error: 'invalid_request', message: 'Saiz permintaan tidak sah atau terlalu besar.' };
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'invalid_json', message: 'Struktur data tidak sah.' };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, error: 'invalid_json', message: 'Struktur data bukan JSON sah.' };
  }
}

export async function onRequestPost({ request, env }) {
  const safeEnv = env || {};
  if (getMissingProxyEnv(safeEnv).length > 0) {
    return gasErrorResponse('service_error', 'Konfigurasi pelayan tidak lengkap.', 500);
  }

  if (!checkCsrfOrigin(request, safeEnv)) {
    return gasErrorResponse('forbidden', 'Permintaan tidak sah.', 403);
  }

  const authResult = await authenticateActor(request, safeEnv);
  if (!authResult.ok) {
    if (authResult.status === 500) {
      return gasErrorResponse('service_error', 'Ralat perkhidmatan sementara.', 500);
    }
    if (authResult.status === 403) {
      return gasErrorResponse('forbidden', 'Akses ditolak.', 403);
    }
    return gasErrorResponse('unauthorized', 'Sesi tidak sah. Sila log masuk semula.', 401);
  }

  const parsedEnvelope = await readEnvelopeBody(request);
  if (!parsedEnvelope.ok) {
    return gasErrorResponse(parsedEnvelope.error, parsedEnvelope.message, parsedEnvelope.status);
  }

  const action = typeof parsedEnvelope.data.action === 'string'
    ? parsedEnvelope.data.action.trim()
    : '';
  if (!Object.prototype.hasOwnProperty.call(ACTION_ROLES, action)) {
    return gasErrorResponse('invalid_action', 'Tindakan tidak dibenarkan.', 400);
  }

  if (!ACTION_ROLES[action].has(authResult.actor.role)) {
    return gasErrorResponse('forbidden', 'Peranan akaun anda tidak dibenarkan untuk tindakan ini.', 403);
  }

  const built = buildActionPayload(action, parsedEnvelope.data.payload, authResult.actor);
  if (!built.ok) {
    return gasErrorResponse(built.error, built.message, built.status);
  }

  const payloadString = JSON.stringify(built.payload);
  const maxPayloadChars = action === 'upload'
    ? MAX_UPLOAD_PAYLOAD_CHARS
    : MAX_ACTION_PAYLOAD_CHARS;
  if (!payloadString || payloadString.length > maxPayloadChars) {
    return gasErrorResponse('invalid_payload', 'Saiz payload tindakan melebihi had dibenarkan.', 400);
  }

  const gasUrl = String(safeEnv.GAS_WEB_APP_URL || '').trim();
  const relaySecret = String(safeEnv.GAS_RELAY_SECRET || '').trim();
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = generateNonceHex(16);
  const canonical = `${timestamp}.${nonce}.${action}.${payloadString}`;
  const signature = await hmacSha256Hex(relaySecret, canonical);
  const timeoutMs = action === 'upload' ? UPLOAD_FETCH_TIMEOUT_MS : ACTION_FETCH_TIMEOUT_MS;

  let res;
  let rawResponseText;
  try {
    res = await fetch(gasUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        secret: relaySecret,
        timestamp,
        nonce,
        action,
        payload: payloadString,
        signature
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    });
    rawResponseText = await res.text();
  } catch {
    return gasErrorResponse(
      'upstream_error',
      'Sambungan ke pelayan notifikasi tamat masa atau terganggu.',
      502
    );
  }

  if (!res.ok) {
    return gasErrorResponse(
      'upstream_error',
      'Pelayan notifikasi gagal memberi maklum balas sah.',
      502
    );
  }

  let gasData;
  try {
    gasData = JSON.parse(rawResponseText);
  } catch {
    return gasErrorResponse(
      'upstream_error',
      'Respons pelayan notifikasi tidak sah.',
      502
    );
  }

  if (!gasData || typeof gasData !== 'object' || Array.isArray(gasData)) {
    return gasErrorResponse(
      'upstream_error',
      'Struktur respons pelayan notifikasi tidak sah.',
      502
    );
  }

  if (gasData.status === 'success' || gasData.status === 'not_found') {
    return jsonResponse(gasData, 200);
  }

  const errCode = typeof gasData.error === 'string' ? gasData.error.trim() : '';
  if (errCode === 'quota_exceeded') {
    return gasErrorResponse('quota_exceeded', 'Kuota e-mel harian telah habis.', 429);
  }
  if (CONFIG_OR_AUTH_ERRORS.has(errCode)) {
    return gasErrorResponse('service_error', 'Ralat perkhidmatan sementara.', 500);
  }
  if (Object.prototype.hasOwnProperty.call(CLIENT_ERROR_MESSAGES, errCode)) {
    return gasErrorResponse(errCode, CLIENT_ERROR_MESSAGES[errCode], 400);
  }
  const safeUpstreamMsg = Object.prototype.hasOwnProperty.call(UPSTREAM_ERROR_MESSAGES, errCode)
    ? UPSTREAM_ERROR_MESSAGES[errCode]
    : 'Gagal memproses permintaan pada pelayan notifikasi.';
  return gasErrorResponse(errCode || 'upstream_error', safeUpstreamMsg, 502);
}