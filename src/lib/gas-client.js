import { getEnvReady, getSupabase } from './config.js';
import {
  isSafeHttpUrl,
  readFileBase64,
  resolveFileMimeType
} from './formatters.js';

export const MAX_UPLOAD_SIZE_MB = 10;
export const MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024;

const GAS_PROXY_ENDPOINT = '/api/gas-proxy';
const DEFAULT_GAS_TIMEOUT_MS = 45000;
const UPLOAD_GAS_TIMEOUT_MS = 120000;

function createRequestSignal(externalSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timerId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const cleanup = () => {
    globalThis.clearTimeout(timerId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup
  };
}

function parseGasResponse(rawText, httpStatus) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new Error(`Pelayan proksi GAS memulangkan respons kosong (HTTP ${httpStatus}).`);
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Struktur respons proksi GAS tidak sah.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new Error(`Respons pelayan proksi GAS bukan JSON sah (HTTP ${httpStatus}).`);
    }
    throw err;
  }
}

function resolveProxyErrorMessage(parsed, httpStatus) {
  if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) {
    return parsed.message.trim();
  }
  const code = String(parsed?.error || '').trim().toLowerCase();
  if (httpStatus === 429 || code === 'quota_exceeded') {
    return 'Kuota penghantaran e-mel harian telah dicapai. Sila cuba semula kemudian.';
  }
  if (httpStatus === 401) {
    return 'Sesi anda tidak sah atau telah tamat. Sila log masuk semula.';
  }
  if (httpStatus === 403) {
    return 'Akses ditolak untuk menjalankan tindakan ini.';
  }
  if (httpStatus === 400) {
    return 'Permintaan ke perkhidmatan Google Workspace tidak sah.';
  }
  if (httpStatus === 500 || code === 'service_error') {
    return 'Perkhidmatan proksi GAS mengalami ralat pelayan.';
  }
  if (httpStatus === 502) {
    return 'Gagal menerima respons sah daripada perkhidmatan Google Workspace.';
  }
  return `Gagal menghubungi proksi Google Apps Script (HTTP ${httpStatus}).`;
}

async function buildProxyHeaders() {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
  try {
    const client = getSupabase();
    if (client && client.auth && typeof client.auth.getSession === 'function') {
      const { data, error } = await client.auth.getSession();
      const accessToken = !error ? String(data?.session?.access_token || '').trim() : '';
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
    }
  } catch {
    return headers;
  }
  return headers;
}

export function isGasConfigured() {
  return true;
}

export async function postGasAction(action, payload = {}, options = {}) {
  const cleanAction = String(action || '').trim();
  if (!cleanAction) {
    throw new Error('Tindakan Google Apps Script tidak dinyatakan.');
  }

  await getEnvReady();

  const safePayload =
    payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const headers = await buildProxyHeaders();
  const timeoutMs =
    Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_GAS_TIMEOUT_MS;
  const reqSignal = createRequestSignal(options.signal, timeoutMs);

  try {
    const response = await fetch(GAS_PROXY_ENDPOINT, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      body: JSON.stringify({
        action: cleanAction,
        payload: safePayload
      }),
      signal: reqSignal.signal
    });

    const rawText = await response.text();
    const parsed = parseGasResponse(rawText, response.status);

    if (!response.ok) {
      throw new Error(resolveProxyErrorMessage(parsed, response.status));
    }

    return parsed;
  } catch (err) {
    if (reqSignal.didTimeout()) {
      throw new Error('Sambungan ke pelayan proksi GAS tamat masa (timeout).');
    }
    throw err;
  } finally {
    reqSignal.cleanup();
  }
}

export async function uploadFileToGas(file, options = {}) {
  if (!file) {
    throw new Error('Tiada fail dipilih untuk dimuat naik.');
  }

  if (file.size <= 0) {
    throw new Error('Fail yang dipilih kosong dan tidak boleh dimuat naik.');
  }

  if (file.size > MAX_UPLOAD_SIZE_BYTES) {
    throw new Error(
      `Saiz fail melebihi had dibenarkan (${MAX_UPLOAD_SIZE_MB}MB). Sila mampatkan fail anda sebelum muat naik.`
    );
  }

  const resolvedMimeType = resolveFileMimeType(file);
  const { base64 } = await readFileBase64(file);

  const data = await postGasAction(
    'upload',
    {
      fileBase64: base64,
      fileName: String(file.name || 'dokumen').trim(),
      fileMimeType: resolvedMimeType
    },
    {
      ...options,
      timeoutMs: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : UPLOAD_GAS_TIMEOUT_MS
    }
  );

  if (data.status !== 'success' || !data.fileUrl || !isSafeHttpUrl(data.fileUrl)) {
    throw new Error(data.message || 'Muat naik dokumen ke Google Drive gagal.');
  }

  return data;
}

export async function notifyMemoGas(payload = {}, options = {}) {
  const body = {
    sektor: payload.sektor || 'TIADA SEKTOR',
    unit: payload.unit || '',
    namaArray: Array.isArray(payload.namaArray) ? payload.namaArray : [],
    emailArray: Array.isArray(payload.emailArray) ? payload.emailArray : [],
    noRujukan: payload.noRujukan || 'TIADA',
    tajukProgram: payload.tajukProgram || '',
    tarikhTerima: payload.tarikhTerima || '',
    masaRekod: payload.masaRekod || '08:00',
    fileUrl: payload.fileUrl || 'Tiada Salinan'
  };

  const data = await postGasAction('notify', body, options);
  if (data.status === 'error' || data.status !== 'success') {
    throw new Error(data.message || 'Gagal menghantar notifikasi RSVP dan kalendar.');
  }

  return data;
}

export async function notifyManagerGas(payload = {}, options = {}) {
  const body = {
    sektor: payload.sektor || 'TIADA SEKTOR',
    unit: payload.unit || '',
    namaArray: Array.isArray(payload.namaArray) ? payload.namaArray : [],
    emailArray: Array.isArray(payload.emailArray) ? payload.emailArray : [],
    noRujukan: payload.noRujukan || 'TIADA',
    tajukProgram: payload.tajukProgram || '',
    tarikhTerima: payload.tarikhTerima || '',
    masaRekod: payload.masaRekod || '08:00',
    fileUrl: payload.fileUrl || ''
  };

  const data = await postGasAction('notifyManager', body, options);
  if (data.status === 'error' || data.status !== 'success') {
    throw new Error(data.message || 'Gagal menghantar notifikasi pengurusan.');
  }

  return data;
}

export async function deleteCalendarEventGas(eventId, options = {}) {
  const cleanEventId = String(eventId || '').trim();
  if (!cleanEventId) {
    throw new Error('ID Acara kalendar tidak dibekalkan.');
  }

  const data = await postGasAction('deleteEvent', { eventId: cleanEventId }, options);
  if (data.status !== 'success' && data.status !== 'not_found') {
    throw new Error(data.message || 'Gagal memadam acara daripada Google Kalendar.');
  }

  return data;
}

export async function notifyExtraEmailsGas(payload = {}, options = {}) {
  const newEmailsOnly = Array.isArray(payload.newEmailsOnly)
    ? payload.newEmailsOnly.map((item) => String(item || '').trim()).filter(Boolean)
    : [];

  if (newEmailsOnly.length === 0) {
    return {
      status: 'success',
      message: 'Tiada emel tambahan baharu. Tiada notifikasi dihantar.'
    };
  }

  const data = await postGasAction(
    'notifyExtraEmailsOnly',
    {
      sektor: payload.sektor || 'TIADA SEKTOR',
      unit: payload.unit || '',
      newEmailsOnly,
      delegasiNama: payload.delegasiNama || 'Pihak Pengurusan',
      picNames: Array.isArray(payload.picNames) ? payload.picNames : [],
      noRujukan: payload.noRujukan || 'TIADA',
      tajukProgram: payload.tajukProgram || '',
      fileUrl: payload.fileUrl || 'Tiada Salinan'
    },
    options
  );

  if (data.status === 'error' || data.status !== 'success') {
    throw new Error(data.message || 'Gagal menghantar emel pemakluman tambahan.');
  }

  return data;
}

export async function notifyDelegationSelfGas(payload = {}, options = {}) {
  const delegasiEmail = String(payload.delegasiEmail || '').trim();
  if (!delegasiEmail) {
    throw new Error('Emel delegasi tidak dibekalkan.');
  }

  const data = await postGasAction(
    'notifyDelegationSelfConfirmation',
    {
      sektor: payload.sektor || 'TIADA SEKTOR',
      unit: payload.unit || '',
      delegasiEmail,
      delegasiNama: payload.delegasiNama || 'Delegasi',
      picNames: Array.isArray(payload.picNames) ? payload.picNames : [],
      picEmails: Array.isArray(payload.picEmails) ? payload.picEmails : [],
      isSelfAssignOnly: payload.isSelfAssignOnly === true,
      noRujukan: payload.noRujukan || 'TIADA',
      tajukProgram: payload.tajukProgram || '',
      fileUrl: payload.fileUrl || 'Tiada Salinan'
    },
    options
  );

  if (data.status === 'error' || data.status !== 'success') {
    throw new Error(data.message || 'Gagal menghantar emel pengesahan delegasi kendiri.');
  }

  return data;
}

export async function notifyMemoUpdatedGas(payload = {}, options = {}) {
  const rawEmails = Array.isArray(payload.emailArray) ? payload.emailArray : [];
  const rawNames = Array.isArray(payload.namaArray) ? payload.namaArray : [];
  const emailArray = [];
  const namaArray = [];
  const seenEmails = new Set();

  for (let i = 0; i < rawEmails.length; i += 1) {
    const addr = String(rawEmails[i] || '').trim();
    const key = addr.toLowerCase();
    if (addr && !seenEmails.has(key)) {
      seenEmails.add(key);
      emailArray.push(addr);
      namaArray.push(String(rawNames[i] || addr).trim());
    }
  }

  const calendarEventId = String(payload.calendarEventId || '').trim();

  if (emailArray.length === 0 && !calendarEventId) {
    return {
      status: 'success',
      emailSent: false,
      recipientCount: 0,
      calendarUpdated: false,
      calendarStatus: 'skipped',
      message: 'Tiada emel penerima atau ID kalendar dibekalkan.'
    };
  }

  const data = await postGasAction(
    'notifyMemoUpdated',
    {
      sektor: payload.sektor || 'TIADA SEKTOR',
      unit: payload.unit || '',
      namaArray,
      emailArray,
      noRujukan: payload.noRujukan || 'TIADA',
      tajukProgram: payload.tajukProgram || '',
      fileUrl: payload.fileUrl || 'Tiada Salinan',
      calendarEventId,
      updatedBy: String(payload.updatedBy || 'Pentadbir Sistem').trim() || 'Pentadbir Sistem',
      isFileReplaced: payload.isFileReplaced === true
    },
    options
  );

  if (data.status === 'error' || data.status !== 'success') {
    throw new Error(data.message || 'Gagal menghantar makluman kemaskini memo.');
  }

  return data;
}