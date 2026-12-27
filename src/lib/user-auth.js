import { getEnvReady, getSupabase } from './config.js';

const DEFAULT_TIMEOUT_MS = 12000;
const STAFF_PROXY_TIMEOUT_MS = 15000;
const HEX_TOKEN_PATTERN = /^[a-fA-F0-9]{64}$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function getUtf8ByteLength(value) {
  if (typeof value !== 'string') {
    return 0;
  }
  return new TextEncoder().encode(value).length;
}

export function isValidEmailAddress(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return (
    normalized.length >= 5 &&
    normalized.length <= 254 &&
    EMAIL_PATTERN.test(normalized)
  );
}

export function isValidPasswordBytes(password) {
  if (typeof password !== 'string') {
    return false;
  }
  const byteLen = getUtf8ByteLength(password);
  return byteLen >= 8 && byteLen <= 72;
}

export function isValidLoginPasswordBytes(password) {
  if (typeof password !== 'string') {
    return false;
  }
  const byteLen = getUtf8ByteLength(password);
  return byteLen >= 1 && byteLen <= 72;
}

export function isValidHexToken(token) {
  return typeof token === 'string' && HEX_TOKEN_PATTERN.test(token.trim());
}

export function extractResetTokenFromHash(rawHash) {
  const hashText =
    typeof rawHash === 'string'
      ? rawHash
      : typeof window !== 'undefined' && window.location
        ? window.location.hash || ''
        : '';
  if (!hashText) {
    return '';
  }
  const cleaned = hashText.startsWith('#') ? hashText.slice(1) : hashText;
  const params = new URLSearchParams(cleaned);
  const candidate = String(params.get('reset-token') || '').trim();
  return isValidHexToken(candidate) ? candidate : '';
}

export function clearResetTokenFromUrl() {
  if (
    typeof window === 'undefined' ||
    !window.location ||
    !window.history ||
    typeof window.history.replaceState !== 'function'
  ) {
    return;
  }
  const rawHash = window.location.hash || '';
  if (!rawHash || !rawHash.includes('reset-token=')) {
    return;
  }
  const cleanUrl = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState({}, document.title, cleanUrl);
}

export async function getSupabaseAccessToken() {
  try {
    await getEnvReady().catch(() => null);
    const client = getSupabase();
    if (!client || !client.auth || typeof client.auth.getSession !== 'function') {
      return '';
    }
    const { data, error } = await client.auth.getSession();
    if (error) {
      return '';
    }
    return String(data?.session?.access_token || '').trim();
  } catch {
    return '';
  }
}

async function fetchJsonNoStore(url, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const timeoutMs =
    Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(options.signal?.reason);
  };

  if (options.signal) {
    if (options.signal.aborted) {
      return {
        ok: false,
        status: 0,
        code: 'aborted',
        data: null,
        message: 'Permintaan dibatalkan.'
      };
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timerId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const headers = {
    Accept: 'application/json',
    ...(options.headers || {})
  };

  const fetchConfig = {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
    signal: controller.signal
  };

  if (method !== 'GET' && method !== 'HEAD') {
    if (!headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    fetchConfig.body = JSON.stringify(
      options.body !== undefined ? options.body : {}
    );
  }

  try {
    const response = await fetch(url, fetchConfig);
    const rawText = await response.text();
    let parsed = null;
    if (rawText) {
      try {
        const candidate = JSON.parse(rawText);
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsed = candidate;
        }
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const code =
        parsed && typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : 'service_error';
      const message =
        parsed && typeof parsed.message === 'string' && parsed.message.trim()
          ? parsed.message.trim()
          : 'Ralat perkhidmatan sementara. Sila cuba semula.';
      return {
        ok: false,
        status: response.status,
        code,
        data: parsed,
        message
      };
    }

    return {
      ok: true,
      status: response.status,
      code: '',
      data: parsed,
      message:
        parsed && typeof parsed.message === 'string' ? parsed.message.trim() : ''
    };
  } catch {
    if (timedOut) {
      return {
        ok: false,
        status: 0,
        code: 'timeout',
        data: null,
        message: 'Sambungan ke pelayan tamat masa. Sila cuba semula.'
      };
    }
    if (options.signal?.aborted) {
      return {
        ok: false,
        status: 0,
        code: 'aborted',
        data: null,
        message: 'Permintaan dibatalkan.'
      };
    }
    return {
      ok: false,
      status: 0,
      code: 'network_error',
      data: null,
      message: 'Gagal menghubungi pelayan. Sila semak sambungan rangkaian.'
    };
  } finally {
    globalThis.clearTimeout(timerId);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function loginUserWithCookie(
  email,
  password,
  turnstileToken,
  options = {}
) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const rawPassword = typeof password === 'string' ? password : '';
  const cleanToken = String(turnstileToken || '').trim();

  if (!isValidEmailAddress(cleanEmail) || !isValidLoginPasswordBytes(rawPassword)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_credentials',
      user: null,
      expiresAt: null,
      message: 'Emel atau kata laluan tidak sah.'
    };
  }

  if (!cleanToken) {
    return {
      ok: false,
      status: 400,
      code: 'turnstile_required',
      user: null,
      expiresAt: null,
      message: 'Sila lengkapkan pengesahan keselamatan terlebih dahulu.'
    };
  }

  const result = await fetchJsonNoStore('/api/auth/login', {
    method: 'POST',
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    body: {
      email: cleanEmail,
      password: rawPassword,
      turnstileToken: cleanToken
    }
  });

  if (!result.ok || !result.data || result.data.ok !== true || !result.data.user) {
    return {
      ok: false,
      status: result.status,
      code: result.code || 'login_failed',
      user: null,
      expiresAt: null,
      message: result.message || 'Emel atau kata laluan tidak sah.'
    };
  }

  return {
    ok: true,
    status: result.status,
    code: '',
    user: result.data.user,
    expiresAt: result.data.expiresAt || null,
    message: ''
  };
}

export async function fetchCookieSession(options = {}) {
  const result = await fetchJsonNoStore('/api/auth/session', {
    method: 'GET',
    signal: options.signal,
    timeoutMs: options.timeoutMs
  });

  if (!result.ok) {
    return {
      ok: false,
      authenticated: false,
      status: result.status,
      user: null,
      expiresAt: null,
      message: result.message || 'Gagal menyemak sesi semasa.'
    };
  }

  const isAuth = Boolean(
    result.data && result.data.authenticated === true && result.data.user
  );

  return {
    ok: true,
    authenticated: isAuth,
    status: result.status,
    user: isAuth ? result.data.user : null,
    expiresAt: isAuth ? result.data.expiresAt || null : null,
    message: ''
  };
}

export async function logoutCookieSession(options = {}) {
  const result = await fetchJsonNoStore('/api/auth/logout', {
    method: 'POST',
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    body: {}
  });

  return {
    ok: Boolean(result.ok && result.data?.ok === true),
    status: result.status,
    code: result.code,
    message: result.ok ? '' : result.message || 'Gagal menamatkan sesi.'
  };
}

export async function logoutSuperAdminServer(options = {}) {
  const result = await fetchJsonNoStore('/api/logout', {
    method: 'POST',
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    body: {}
  });

  return {
    ok: Boolean(result.ok && result.data?.ok === true),
    status: result.status,
    code: result.code,
    message: result.ok ? '' : result.message || 'Gagal mengosongkan sesi pentadbir.'
  };
}

export async function requestPasswordReset(email, turnstileToken, options = {}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanToken = String(turnstileToken || '').trim();

  if (!isValidEmailAddress(cleanEmail)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_email',
      message: 'Sila masukkan alamat emel yang sah.'
    };
  }

  if (!cleanToken) {
    return {
      ok: false,
      status: 400,
      code: 'turnstile_required',
      message: 'Sila lengkapkan pengesahan keselamatan terlebih dahulu.'
    };
  }

  const result = await fetchJsonNoStore('/api/auth/forgot-password', {
    method: 'POST',
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    body: {
      email: cleanEmail,
      turnstileToken: cleanToken
    }
  });

  if (!result.ok || !result.data || result.data.ok !== true) {
    return {
      ok: false,
      status: result.status,
      code: result.code || 'reset_request_failed',
      message: result.message || 'Gagal menghantar permintaan tetapan semula.'
    };
  }

  return {
    ok: true,
    status: result.status,
    code: '',
    message:
      result.message ||
      'Jika emel ini berdaftar dan aktif, pautan tetapan semula telah dihantar.'
  };
}

export async function confirmPasswordReset(token, newPassword, options = {}) {
  const cleanToken = String(token || '').trim();
  const rawPassword = typeof newPassword === 'string' ? newPassword : '';

  if (!isValidHexToken(cleanToken)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_token',
      message: 'Pautan tetapan semula tidak sah atau telah luput.'
    };
  }

  if (!isValidPasswordBytes(rawPassword)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_password_length',
      message: 'Kata laluan mesti di antara 8 hingga 72 bait UTF-8.'
    };
  }

  const result = await fetchJsonNoStore('/api/auth/reset-password', {
    method: 'POST',
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    body: {
      token: cleanToken,
      newPassword: rawPassword
    }
  });

  if (!result.ok || !result.data || result.data.ok !== true) {
    return {
      ok: false,
      status: result.status,
      code: result.code || 'reset_failed',
      message:
        result.message || 'Pautan tetapan semula tidak sah atau telah luput.'
    };
  }

  return {
    ok: true,
    status: result.status,
    code: '',
    message:
      result.message ||
      'Kata laluan berjaya dikemaskini. Semua sesi lama telah ditamatkan.'
  };
}

export async function callStaffProxy(action, payload = {}, options = {}) {
  const cleanAction = String(action || '').trim();
  if (!cleanAction) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_action',
      code: 'invalid_action',
      data: null,
      message: 'Tindakan pelayan tidak dinyatakan.'
    };
  }

  const headers = {};
  if (options.skipAuthHeader !== true) {
    const bearerToken =
      typeof options.accessToken === 'string' && options.accessToken.trim()
        ? options.accessToken.trim()
        : await getSupabaseAccessToken();
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
  }

  const result = await fetchJsonNoStore('/api/staff-proxy', {
    method: 'POST',
    headers,
    signal: options.signal,
    timeoutMs:
      Number(options.timeoutMs) > 0
        ? Number(options.timeoutMs)
        : STAFF_PROXY_TIMEOUT_MS,
    body: {
      action: cleanAction,
      payload:
        payload && typeof payload === 'object' && !Array.isArray(payload)
          ? payload
          : {}
    }
  });

  if (!result.ok) {
    if (
      result.status === 401 &&
      options.emitUnauthorized === true &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent('staffSessionInvalidated'));
    }
    return {
      ok: false,
      status: result.status,
      error: result.code || 'service_error',
      code: result.code || 'service_error',
      data: null,
      message: result.message || 'Ralat perkhidmatan sementara.'
    };
  }

  const payloadData =
    result.data && typeof result.data === 'object' && !Array.isArray(result.data)
      ? result.data
      : {};

  if (payloadData.ok === false) {
    const errCode = String(payloadData.error || 'service_error');
    return {
      ok: false,
      status: result.status,
      error: errCode,
      code: errCode,
      data: null,
      message:
        typeof payloadData.message === 'string' && payloadData.message.trim()
          ? payloadData.message.trim()
          : 'Permintaan tidak dapat diproses.'
    };
  }

  return {
    ...payloadData,
    ok: true,
    status: result.status
  };
}

export async function invokeStaffProxy(action, payload = {}, options = {}) {
  const result = await callStaffProxy(action, payload, options);
  if (!result.ok) {
    const err = new Error(result.message || 'Permintaan pelayan gagal.');
    err.code = result.code || 'service_error';
    err.status = result.status || 500;
    throw err;
  }
  return result;
}