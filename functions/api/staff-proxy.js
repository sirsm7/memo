import {
  callSupabaseRpc,
  checkCsrfOrigin,
  isValidEmailFormat,
  isValidHexToken,
  jsonResponse,
  parseCookie,
  readJsonBody
} from '../_lib/auth.js';

const RPC_PREFIX_PATTERN = /^[a-z][a-z0-9_]{1,23}$/;
const SCHEMA_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;
const HTTPS_ORIGIN_PATTERN = /^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const EVENT_ID_FORBIDDEN_PATTERN = /[\r\n\s\u0000-\u001F\u007F]/;
const TIME_HM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const MAX_BODY_BYTES = 65536;
const MAX_ARRAY_IDS = 500;
const MAX_EMAIL_LIST = 50;
const MAX_EVENT_ID_CHARS = 256;
const FETCH_TIMEOUT_MS = 10000;

const COOKIE_STAFF_ROLES = new Set([
  'ADMIN',
  'PERAKAM',
  'TPPD',
  'KETUA SEKTOR',
  'KETUA UNIT'
]);

const MANAGER_ROLES = new Set([
  'TPPD',
  'KETUA SEKTOR',
  'KETUA UNIT'
]);

const ACTION_ROLES = {
  get_admin_list: new Set(['SUPER ADMIN', 'ADMIN']),
  get_manager_roles: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  memo_create: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  memo_update: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  memo_update_calendar: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  memo_delete: new Set(['SUPER ADMIN', 'ADMIN', 'PERAKAM']),
  memo_delegate: new Set([
    'SUPER ADMIN',
    'ADMIN',
    'TPPD',
    'KETUA SEKTOR',
    'KETUA UNIT'
  ]),
  memo_update_spell_field: new Set(['SUPER ADMIN', 'ADMIN']),
  pegawai_create: new Set(['SUPER ADMIN', 'ADMIN']),
  pegawai_update: new Set(['SUPER ADMIN', 'ADMIN']),
  pegawai_delete: new Set(['SUPER ADMIN', 'ADMIN']),
  kamus_ejaan_add: new Set(['SUPER ADMIN', 'ADMIN']),
  kamus_ejaan_delete: new Set(['SUPER ADMIN', 'ADMIN']),
  kamus_ejaan_delete_by_id: new Set(['SUPER ADMIN', 'ADMIN']),
  kamus_ejaan_cleanup_duplicates: new Set(['SUPER ADMIN', 'ADMIN']),
  kamus_pembetulan_add: new Set(['SUPER ADMIN', 'ADMIN']),
  kamus_pembetulan_delete_by_id: new Set(['SUPER ADMIN', 'ADMIN']),
  kamus_pembetulan_cleanup_duplicates: new Set(['SUPER ADMIN', 'ADMIN'])
};

function apiError(errorCode, message, status) {
  return jsonResponse({ ok: false, error: errorCode, message }, status);
}

function getMissingProxyEnv(env) {
  const safeEnv = env || {};
  const required = [
    'SUPABASE_URL',
    'SUPABASE_SCHEMA',
    'SUPABASE_SERVICE_ROLE_KEY',
    'RPC_PREFIX'
  ];
  const missing = required.filter((key) => !String(safeEnv[key] || '').trim());
  if (missing.length > 0) {
    return missing;
  }
  const baseUrl = String(safeEnv.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const schema = String(safeEnv.SUPABASE_SCHEMA || '').trim();
  const prefix = String(safeEnv.RPC_PREFIX || '').trim();
  if (!HTTPS_ORIGIN_PATTERN.test(baseUrl)) {
    return ['SUPABASE_URL'];
  }
  if (!SCHEMA_PATTERN.test(schema)) {
    return ['SUPABASE_SCHEMA'];
  }
  if (!RPC_PREFIX_PATTERN.test(prefix)) {
    return ['RPC_PREFIX'];
  }
  return [];
}

function cleanText(value, maxLen) {
  const str = String(value == null ? '' : value).trim();
  return typeof maxLen === 'number' && maxLen > 0 ? str.slice(0, maxLen) : str;
}

function cleanUpper(value, maxLen) {
  const str = String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return typeof maxLen === 'number' && maxLen > 0 ? str.slice(0, maxLen) : str;
}

function normalizeSpellPhrase(value, maxLen) {
  const str = String(value == null ? '' : value)
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return typeof maxLen === 'number' && maxLen > 0 ? str.slice(0, maxLen) : str;
}

function parsePositiveInt(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parsePositiveIdList(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ARRAY_IDS) {
    return null;
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    const parsed = parsePositiveInt(value[i]);
    if (parsed === null) {
      return null;
    }
    if (!seen.has(parsed)) {
      seen.add(parsed);
      out.push(parsed);
    }
  }
  return out.length > 0 ? out : null;
}

function isValidIsoDate(value) {
  const clean = String(value || '').split('T')[0].trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function isValidTimeHM(value) {
  return TIME_HM_PATTERN.test(String(value || '').trim());
}

function isSafeHttpUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean.length > 1024 || /[\r\n\s"'<>]/.test(clean)) {
    return false;
  }
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseEmailCsvStrict(rawValue) {
  const parts = String(rawValue == null ? '' : rawValue)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_EMAIL_LIST) {
    return null;
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (!isValidEmailFormat(parts[i])) {
      return null;
    }
    if (!seen.has(parts[i])) {
      seen.add(parts[i]);
      out.push(parts[i]);
    }
  }
  const csv = out.join(', ');
  if (csv.length > 4000) {
    return null;
  }
  return { list: out, csv };
}

function splitExistingEmails(rawValue) {
  return String(rawValue == null ? '' : rawValue)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

async function supabaseRest(env, pathWithQuery, options = {}) {
  const baseUrl = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const schema = String(env.SUPABASE_SCHEMA || '').trim();
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const method = options.method || 'GET';

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Accept-Profile': schema,
    'Content-Profile': schema
  };
  if (options.prefer) {
    headers.Prefer = options.prefer;
  }
  const fetchOptions = {
    method,
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchOptions.body = JSON.stringify(options.body);
  }

  let res;
  let text;
  try {
    res = await fetch(`${baseUrl}/rest/v1/${pathWithQuery}`, fetchOptions);
    text = await res.text();
  } catch {
    return { ok: false, status: 500, data: null, errorCode: 'service_error' };
  }

  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (res.ok) {
        return { ok: false, status: 500, data: null, errorCode: 'service_error' };
      }
    }
  }

  const errorCode =
    !res.ok && parsed && typeof parsed === 'object' && typeof parsed.code === 'string'
      ? parsed.code
      : '';
  return { ok: res.ok, status: res.status, data: parsed, errorCode };
}

function mapDbFailure(res) {
  if (res.errorCode === '23505') {
    return apiError('duplicate_key', 'Rekod pendua dikesan.', 409);
  }
  if (res.errorCode === '23503') {
    return apiError('reference_error', 'Rujukan data berkaitan tidak sah.', 400);
  }
  if (res.errorCode === '22P02') {
    return apiError('invalid_payload', 'Format nilai data tidak sah.', 400);
  }
  return apiError('service_error', 'Ralat perkhidmatan sementara.', 500);
}

async function logAuditSafely(env, actor, action, targetType, targetId, meta = {}) {
  try {
    await supabaseRest(env, 'memo_audit', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        actor_type: actor.authType === 'supabase_auth' ? 'super_admin' : 'user',
        actor_id: String(actor.id ?? actor.email).slice(0, 128),
        action: cleanText(action, 100),
        target_type: cleanText(targetType, 64),
        target_id: targetId === null || targetId === undefined ? null : String(targetId).slice(0, 128),
        meta: meta && typeof meta === 'object' ? meta : {}
      }
    });
  } catch {
  }
}

async function verifyBearerSuperAdmin(env, jwtToken) {
  const baseUrl = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const schema = String(env.SUPABASE_SCHEMA || '').trim();
  const apiKey =
    String(env.SUPABASE_ANON_KEY || '').trim() ||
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

  let userData;
  try {
    const userRes = await fetch(`${baseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: authHeaders,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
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

  let isSuper;
  try {
    const verifyRes = await fetch(`${baseUrl}/rest/v1/rpc/verify_super_admin_server`, {
      method: 'POST',
      headers: rpcHeaders,
      body: '{}',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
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

  let profileData;
  try {
    const profileRes = await fetch(`${baseUrl}/rest/v1/rpc/get_authenticated_admin_profile`, {
      method: 'POST',
      headers: rpcHeaders,
      body: '{}',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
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
  const profileRole = cleanUpper(profileRow && profileRow.role, 40);
  if (!profileEmail || profileRole !== 'SUPER ADMIN') {
    return { ok: false, status: 403 };
  }

  return {
    ok: true,
    actor: {
      id: profileRow.id,
      email: profileEmail,
      role: 'SUPER ADMIN',
      authType: 'supabase_auth',
      managerSektor: null,
      managerUnit: null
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
  const role = cleanUpper(rpc.user.role, 40);
  if (!email || !COOKIE_STAFF_ROLES.has(role)) {
    return { ok: false, status: 403 };
  }

  return {
    ok: true,
    actor: {
      id: rpc.user.id,
      email,
      role,
      authType: 'session_cookie',
      managerSektor: cleanText(rpc.user.managerSektor, 160) || null,
      managerUnit: cleanText(rpc.user.managerUnit, 160) || null
    }
  };
}

function validateMemoFields(src, requireFileUrl) {
  const sektor = cleanText(src.sektor, 160);
  const unit = cleanText(src.unit, 160);
  const namaPenerima = cleanText(src.nama_penerima, 4000);
  const parsedEmails = parseEmailCsvStrict(src.emel_penerima);
  const noRujukan = cleanUpper(src.no_rujukan, 200);
  const noTambahan = cleanUpper(src.no_tambahan, 200);
  const dari = cleanUpper(src.dari, 500);
  const tajukProgram = cleanUpper(src.tajuk_program, 1000);
  const tarikhSurat = String(src.tarikh_surat || '').split('T')[0].trim();
  const tarikhTerima = String(src.tarikh_terima || '').split('T')[0].trim();
  const masaRekod = cleanText(src.masa_rekod, 16);

  if (!sektor || !unit) {
    return { ok: false, message: 'Sila pilih Sektor dan Unit penerima.' };
  }
  if (!namaPenerima || !parsedEmails) {
    return { ok: false, message: 'Senarai nama atau emel penerima tidak sah.' };
  }
  if (!noRujukan || !dari || !tajukProgram) {
    return { ok: false, message: 'No. Rujukan, Daripada Siapa, dan Tajuk Surat wajib diisi.' };
  }
  if (!isValidIsoDate(tarikhSurat) || !isValidIsoDate(tarikhTerima)) {
    return { ok: false, message: 'Format Tarikh Surat atau Tarikh Penerimaan tidak sah.' };
  }
  if (!isValidTimeHM(masaRekod)) {
    return { ok: false, message: 'Format Masa Rekod tidak sah.' };
  }

  const record = {
    sektor,
    unit,
    nama_penerima: namaPenerima,
    emel_penerima: parsedEmails.csv,
    no_rujukan: noRujukan,
    no_tambahan: noTambahan,
    tarikh_surat: tarikhSurat,
    dari,
    tajuk_program: tajukProgram,
    tarikh_terima: tarikhTerima,
    masa_rekod: masaRekod
  };

  if (requireFileUrl) {
    const fileUrl = cleanText(src.file_url, 1024);
    if (!isSafeHttpUrl(fileUrl)) {
      return { ok: false, message: 'Pautan salinan dokumen tidak sah.' };
    }
    record.file_url = fileUrl;
  } else if (Object.prototype.hasOwnProperty.call(src, 'file_url')) {
    const fileUrl = cleanText(src.file_url, 1024);
    if (fileUrl) {
      if (!isSafeHttpUrl(fileUrl)) {
        return { ok: false, message: 'Pautan salinan dokumen tidak sah.' };
      }
      record.file_url = fileUrl;
    }
  }

  return { ok: true, record };
}

function validatePegawaiFields(src) {
  const nama = cleanUpper(src.nama, 200);
  const sektor = cleanUpper(src.sektor, 160);
  const unit = cleanUpper(src.unit, 160);
  const emelRasmi = cleanText(src.emel_rasmi, 254).toLowerCase();

  if (!nama || !sektor || !unit) {
    return { ok: false, message: 'Nama, Sektor, dan Unit pegawai wajib diisi.' };
  }
  if (!isValidEmailFormat(emelRasmi)) {
    return { ok: false, message: 'Format emel rasmi pegawai tidak sah.' };
  }

  const record = {
    nama,
    sektor,
    unit,
    emel_rasmi: emelRasmi
  };

  if (Object.prototype.hasOwnProperty.call(src, 'jawatan_penyandang')) {
    const jawatan = cleanUpper(src.jawatan_penyandang, 200);
    record.jawatan_penyandang = jawatan || null;
  }

  return { ok: true, record };
}

async function handleAction(env, actor, action, payload) {
  const src =
    payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};

  if (action === 'get_admin_list') {
    const res = await supabaseRest(
      env,
      'memo_admin?select=id,email,role,created_at&order=id.asc'
    );
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data)
      ? res.data.map((row) => ({
          id: row.id ?? null,
          email: cleanText(row.email, 254),
          role: cleanText(row.role, 40),
          created_at: row.created_at ?? null
        }))
      : [];
    return jsonResponse({ ok: true, data: rows }, 200);
  }

  if (action === 'get_manager_roles') {
    const res = await supabaseRest(env, 'memo_admin?select=email,role&order=id.asc');
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data)
      ? res.data
          .map((row) => ({
            email: cleanText(row.email, 254).toLowerCase(),
            role: cleanUpper(row.role, 40)
          }))
          .filter((row) => row.email && MANAGER_ROLES.has(row.role))
      : [];
    return jsonResponse({ ok: true, data: rows }, 200);
  }

  if (action === 'memo_create') {
    const validated = validateMemoFields(src, true);
    if (!validated.ok) {
      return apiError('invalid_payload', validated.message, 400);
    }
    const res = await supabaseRest(env, 'memo_rekod', {
      method: 'POST',
      prefer: 'return=representation',
      body: { ...validated.record, calendar_event_id: null }
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const created = Array.isArray(res.data) ? res.data[0] : res.data;
    await logAuditSafely(env, actor, 'memo_create', 'memo_rekod', created && created.id);
    return jsonResponse({ ok: true, data: created || null }, 200);
  }

  if (action === 'memo_update') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID rekod memo tidak sah.', 400);
    }
    const validated = validateMemoFields(src, false);
    if (!validated.ok) {
      return apiError('invalid_payload', validated.message, 400);
    }
    const res = await supabaseRest(env, `memo_rekod?id=eq.${id}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: validated.record
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length === 0) {
      return apiError('not_found', 'Rekod memo tidak dijumpai.', 404);
    }
    await logAuditSafely(env, actor, 'memo_update', 'memo_rekod', id);
    return jsonResponse({ ok: true, data: rows[0] }, 200);
  }

  if (action === 'memo_update_calendar') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID rekod memo tidak sah.', 400);
    }
    const rawCal = src.calendar_event_id;
    let nextCalId = null;
    if (rawCal !== null && rawCal !== undefined && String(rawCal).trim() !== '') {
      const cleanCal = String(rawCal).trim();
      if (cleanCal.length > MAX_EVENT_ID_CHARS || EVENT_ID_FORBIDDEN_PATTERN.test(cleanCal)) {
        return apiError('invalid_payload', 'ID acara kalendar tidak sah.', 400);
      }
      nextCalId = cleanCal;
    }
    const res = await supabaseRest(env, `memo_rekod?id=eq.${id}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { calendar_event_id: nextCalId }
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length === 0) {
      return apiError('not_found', 'Rekod memo tidak dijumpai.', 404);
    }
    await logAuditSafely(env, actor, 'memo_update_calendar', 'memo_rekod', id);
    return jsonResponse({ ok: true, data: rows[0] }, 200);
  }

  if (action === 'memo_delete') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID rekod memo tidak sah.', 400);
    }
    const res = await supabaseRest(env, `memo_rekod?id=eq.${id}`, {
      method: 'DELETE',
      prefer: 'return=representation'
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length === 0) {
      return apiError('not_found', 'Rekod memo tidak dijumpai.', 404);
    }
    await logAuditSafely(env, actor, 'memo_delete', 'memo_rekod', id);
    return jsonResponse({ ok: true, deletedId: id }, 200);
  }

  if (action === 'memo_delegate') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID rekod memo tidak sah.', 400);
    }
    const sektor = cleanText(src.sektor, 160);
    const unit = cleanText(src.unit, 160);
    const namaPenerima = cleanText(src.nama_penerima, 4000);
    const parsedEmails = parseEmailCsvStrict(src.emel_penerima);
    if (!sektor || !unit || !namaPenerima || !parsedEmails) {
      return apiError('invalid_payload', 'Maklumat delegasi penerima tidak lengkap atau tidak sah.', 400);
    }

    const fetchRes = await supabaseRest(
      env,
      `memo_rekod?id=eq.${id}&select=id,sektor,unit,emel_penerima,calendar_event_id&limit=1`
    );
    if (!fetchRes.ok) {
      return mapDbFailure(fetchRes);
    }
    const existingList = Array.isArray(fetchRes.data) ? fetchRes.data : [];
    if (existingList.length === 0) {
      return apiError('not_found', 'Rekod memo tidak dijumpai.', 404);
    }
    const existing = existingList[0];

    if (actor.role === 'TPPD') {
      const unitMatch =
        Boolean(actor.managerUnit) && cleanText(existing.unit, 160) === actor.managerUnit;
      const recipientMatch = splitExistingEmails(existing.emel_penerima).includes(actor.email);
      if (!unitMatch || !recipientMatch) {
        return apiError('forbidden', 'Rekod ini berada di luar skop delegasi TPPD anda.', 403);
      }
    } else if (actor.role === 'KETUA SEKTOR' || actor.role === 'KETUA UNIT') {
      const sektorMatch =
        Boolean(actor.managerSektor) && cleanText(existing.sektor, 160) === actor.managerSektor;
      const unitMatch =
        Boolean(actor.managerUnit) && cleanText(existing.unit, 160) === actor.managerUnit;
      const targetSektorAllowed = sektor === actor.managerSektor;
      if (!sektorMatch || !unitMatch || !targetSektorAllowed) {
        return apiError('forbidden', 'Rekod atau sasaran berada di luar skop sektor anda.', 403);
      }
    }

    const rawEventId = String(existing.calendar_event_id || '').trim();
    let finalEventId = rawEventId;
    if (!rawEventId || rawEventId === 'PENDING_SYNC') {
      finalEventId = 'RESOLVED_NO_CAL';
    } else if (rawEventId.startsWith('PENDING_')) {
      finalEventId = rawEventId.slice('PENDING_'.length) || 'RESOLVED_NO_CAL';
    }

    const updateRes = await supabaseRest(env, `memo_rekod?id=eq.${id}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: {
        sektor,
        unit,
        nama_penerima: namaPenerima,
        emel_penerima: parsedEmails.csv,
        calendar_event_id: finalEventId
      }
    });
    if (!updateRes.ok) {
      return mapDbFailure(updateRes);
    }
    const updatedRows = Array.isArray(updateRes.data) ? updateRes.data : [];
    if (updatedRows.length === 0) {
      return apiError('not_found', 'Rekod memo tidak dijumpai.', 404);
    }
    await logAuditSafely(env, actor, 'memo_delegate', 'memo_rekod', id, {
      targetSektor: sektor,
      targetUnit: unit,
      recipientCount: parsedEmails.list.length
    });
    return jsonResponse({ ok: true, data: updatedRows[0] }, 200);
  }

  if (action === 'memo_update_spell_field') {
    const id = parsePositiveInt(src.id);
    const scope = cleanUpper(src.scope, 16);
    if (id === null || (scope !== 'TAJUK' && scope !== 'DARI')) {
      return apiError('invalid_payload', 'Parameter pembetulan ejaan tidak sah.', 400);
    }
    if (scope === 'DARI' && actor.role !== 'SUPER ADMIN') {
      return apiError(
        'forbidden',
        'Pembetulan ruang Daripada Siapa terhad kepada SUPER ADMIN sahaja.',
        403
      );
    }
    const field = scope === 'DARI' ? 'dari' : 'tajuk_program';
    const maxLen = scope === 'DARI' ? 500 : 1000;
    const cleanVal = cleanUpper(src.value, maxLen);
    if (!cleanVal) {
      return apiError('invalid_payload', 'Nilai teks pembetulan tidak boleh kosong.', 400);
    }
    const res = await supabaseRest(env, `memo_rekod?id=eq.${id}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { [field]: cleanVal }
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length === 0) {
      return apiError('not_found', 'Rekod memo tidak dijumpai.', 404);
    }
    await logAuditSafely(env, actor, 'memo_update_spell_field', 'memo_rekod', id, { scope });
    return jsonResponse({ ok: true, data: rows[0] }, 200);
  }

  if (action === 'pegawai_create') {
    const validated = validatePegawaiFields(src);
    if (!validated.ok) {
      return apiError('invalid_payload', validated.message, 400);
    }
    const res = await supabaseRest(env, 'memo_pegawai', {
      method: 'POST',
      prefer: 'return=representation',
      body: validated.record
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const created = Array.isArray(res.data) ? res.data[0] : res.data;
    await logAuditSafely(env, actor, 'pegawai_create', 'memo_pegawai', created && created.id);
    return jsonResponse({ ok: true, data: created || null }, 200);
  }

  if (action === 'pegawai_update') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID pegawai tidak sah.', 400);
    }
    const validated = validatePegawaiFields(src);
    if (!validated.ok) {
      return apiError('invalid_payload', validated.message, 400);
    }
    const res = await supabaseRest(env, `memo_pegawai?id=eq.${id}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: validated.record
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length === 0) {
      return apiError('not_found', 'Rekod pegawai tidak dijumpai.', 404);
    }
    await logAuditSafely(env, actor, 'pegawai_update', 'memo_pegawai', id);
    return jsonResponse({ ok: true, data: rows[0] }, 200);
  }

  if (action === 'pegawai_delete') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID pegawai tidak sah.', 400);
    }
    const res = await supabaseRest(env, `memo_pegawai?id=eq.${id}`, {
      method: 'DELETE',
      prefer: 'return=representation'
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length === 0) {
      return apiError('not_found', 'Rekod pegawai tidak dijumpai.', 404);
    }
    await logAuditSafely(env, actor, 'pegawai_delete', 'memo_pegawai', id);
    return jsonResponse({ ok: true, deletedId: id }, 200);
  }

  if (action === 'kamus_ejaan_add') {
    const perkataan = normalizeSpellPhrase(src.perkataan, 120);
    if (perkataan.length < 2) {
      return apiError('invalid_payload', 'Istilah kamus mesti sekurang-kurangnya 2 aksara.', 400);
    }
    const existingRes = await supabaseRest(
      env,
      `memo_kamus_ejaan?select=id,perkataan,ditambah_oleh,created_at&perkataan=eq.${encodeURIComponent(perkataan)}&limit=1`
    );
    if (!existingRes.ok) {
      return mapDbFailure(existingRes);
    }
    const existingRows = Array.isArray(existingRes.data) ? existingRes.data : [];
    if (existingRows.length > 0) {
      return jsonResponse(
        { ok: true, alreadyExisted: true, word: perkataan, data: existingRows[0] },
        200
      );
    }
    const insertRes = await supabaseRest(env, 'memo_kamus_ejaan', {
      method: 'POST',
      prefer: 'return=representation',
      body: { perkataan, ditambah_oleh: actor.email }
    });
    if (!insertRes.ok) {
      if (insertRes.errorCode === '23505') {
        return jsonResponse({ ok: true, alreadyExisted: true, word: perkataan, data: null }, 200);
      }
      return mapDbFailure(insertRes);
    }
    const created = Array.isArray(insertRes.data) ? insertRes.data[0] : insertRes.data;
    await logAuditSafely(env, actor, 'kamus_ejaan_add', 'memo_kamus_ejaan', created && created.id);
    return jsonResponse(
      { ok: true, alreadyExisted: false, word: perkataan, data: created || null },
      200
    );
  }

  if (action === 'kamus_ejaan_delete') {
    const perkataan = cleanText(src.perkataan, 120);
    if (!perkataan) {
      return apiError('invalid_payload', 'Istilah kamus tidak dibekalkan.', 400);
    }
    const res = await supabaseRest(
      env,
      `memo_kamus_ejaan?perkataan=eq.${encodeURIComponent(perkataan)}`,
      {
        method: 'DELETE',
        prefer: 'return=representation'
      }
    );
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    await logAuditSafely(env, actor, 'kamus_ejaan_delete', 'memo_kamus_ejaan', null, {
      deletedCount: rows.length
    });
    return jsonResponse({ ok: true, deletedCount: rows.length }, 200);
  }

  if (action === 'kamus_ejaan_delete_by_id') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID istilah kamus tidak sah.', 400);
    }
    const res = await supabaseRest(env, `memo_kamus_ejaan?id=eq.${id}`, {
      method: 'DELETE',
      prefer: 'return=representation'
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    await logAuditSafely(env, actor, 'kamus_ejaan_delete_by_id', 'memo_kamus_ejaan', id);
    return jsonResponse({ ok: true, deletedCount: rows.length }, 200);
  }

  if (action === 'kamus_ejaan_cleanup_duplicates') {
    const ids = parsePositiveIdList(src.ids);
    if (!ids) {
      return apiError('invalid_payload', 'Senarai ID pendua tidak sah.', 400);
    }
    const res = await supabaseRest(
      env,
      `memo_kamus_ejaan?id=in.(${ids.join(',')})`,
      {
        method: 'DELETE',
        prefer: 'return=representation'
      }
    );
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    await logAuditSafely(env, actor, 'kamus_ejaan_cleanup_duplicates', 'memo_kamus_ejaan', null, {
      requested: ids.length,
      removed: rows.length
    });
    return jsonResponse({ ok: true, removedCount: rows.length }, 200);
  }

  if (action === 'kamus_pembetulan_add') {
    const kataSalah = normalizeSpellPhrase(src.kata_salah, 160);
    const kataBetul = normalizeSpellPhrase(src.kata_betul, 160);
    if (kataSalah.length < 2 || kataBetul.length < 2 || kataSalah === kataBetul) {
      return apiError(
        'invalid_payload',
        'Pasangan kata silap dan pembetulan tidak sah.',
        400
      );
    }
    const existingRes = await supabaseRest(
      env,
      `memo_kamus_pembetulan?select=id,kata_salah,kata_betul,ditambah_oleh,created_at&kata_salah=eq.${encodeURIComponent(kataSalah)}&limit=1`
    );
    if (!existingRes.ok) {
      return mapDbFailure(existingRes);
    }
    const existingRows = Array.isArray(existingRes.data) ? existingRes.data : [];
    if (existingRows.length > 0) {
      const existingBetul = normalizeSpellPhrase(existingRows[0].kata_betul, 160);
      return jsonResponse(
        {
          ok: true,
          alreadyExisted: true,
          isConflict: existingBetul !== kataBetul,
          kata_salah: kataSalah,
          kata_betul: existingBetul,
          data: existingRows[0]
        },
        200
      );
    }
    const insertRes = await supabaseRest(env, 'memo_kamus_pembetulan', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        kata_salah: kataSalah,
        kata_betul: kataBetul,
        ditambah_oleh: actor.email
      }
    });
    if (!insertRes.ok) {
      if (insertRes.errorCode === '23505') {
        return jsonResponse(
          {
            ok: true,
            alreadyExisted: true,
            isConflict: false,
            kata_salah: kataSalah,
            kata_betul: kataBetul,
            data: null
          },
          200
        );
      }
      return mapDbFailure(insertRes);
    }
    const created = Array.isArray(insertRes.data) ? insertRes.data[0] : insertRes.data;
    await logAuditSafely(
      env,
      actor,
      'kamus_pembetulan_add',
      'memo_kamus_pembetulan',
      created && created.id
    );
    return jsonResponse(
      {
        ok: true,
        alreadyExisted: false,
        isConflict: false,
        kata_salah: kataSalah,
        kata_betul: kataBetul,
        data: created || null
      },
      200
    );
  }

  if (action === 'kamus_pembetulan_delete_by_id') {
    const id = parsePositiveInt(src.id);
    if (id === null) {
      return apiError('invalid_payload', 'ID pembetulan kamus tidak sah.', 400);
    }
    const res = await supabaseRest(env, `memo_kamus_pembetulan?id=eq.${id}`, {
      method: 'DELETE',
      prefer: 'return=representation'
    });
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    await logAuditSafely(
      env,
      actor,
      'kamus_pembetulan_delete_by_id',
      'memo_kamus_pembetulan',
      id
    );
    return jsonResponse({ ok: true, deletedCount: rows.length }, 200);
  }

  if (action === 'kamus_pembetulan_cleanup_duplicates') {
    const ids = parsePositiveIdList(src.ids);
    if (!ids) {
      return apiError('invalid_payload', 'Senarai ID pendua tidak sah.', 400);
    }
    const res = await supabaseRest(
      env,
      `memo_kamus_pembetulan?id=in.(${ids.join(',')})`,
      {
        method: 'DELETE',
        prefer: 'return=representation'
      }
    );
    if (!res.ok) {
      return mapDbFailure(res);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    await logAuditSafely(
      env,
      actor,
      'kamus_pembetulan_cleanup_duplicates',
      'memo_kamus_pembetulan',
      null,
      { requested: ids.length, removed: rows.length }
    );
    return jsonResponse({ ok: true, removedCount: rows.length }, 200);
  }

  return apiError('invalid_action', 'Tindakan tidak dibenarkan.', 400);
}

export async function onRequestPost({ request, env }) {
  const safeEnv = env || {};
  if (getMissingProxyEnv(safeEnv).length > 0) {
    return apiError('service_error', 'Konfigurasi pelayan tidak lengkap.', 500);
  }

  if (!checkCsrfOrigin(request, safeEnv)) {
    return apiError('forbidden', 'Permintaan tidak sah.', 403);
  }

  const authResult = await authenticateActor(request, safeEnv);
  if (!authResult.ok) {
    if (authResult.status === 500) {
      return apiError('service_error', 'Ralat perkhidmatan sementara.', 500);
    }
    if (authResult.status === 403) {
      return apiError('forbidden', 'Akses ditolak.', 403);
    }
    return apiError('unauthorized', 'Sesi tidak sah. Sila log masuk semula.', 401);
  }

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body) {
    return apiError('invalid_json', 'Struktur permintaan tidak sah.', 400);
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!Object.prototype.hasOwnProperty.call(ACTION_ROLES, action)) {
    return apiError('invalid_action', 'Tindakan tidak dibenarkan.', 400);
  }

  if (!ACTION_ROLES[action].has(authResult.actor.role)) {
    return apiError(
      'forbidden',
      'Peranan akaun anda tidak dibenarkan untuk tindakan ini.',
      403
    );
  }

  return handleAction(safeEnv, authResult.actor, action, body.payload);
}