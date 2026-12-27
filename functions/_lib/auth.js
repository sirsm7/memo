const SESSION_COOKIE_NAME = '__Host-app_session';
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const GAS_URL_PATTERN = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const RPC_PREFIX_PATTERN = /^[a-z][a-z0-9_]{1,23}$/;
const HEX_TOKEN_PATTERN = /^[a-fA-F0-9]{64}$/;
const FETCH_TIMEOUT_MS = 10000;

export function getAllowedOrigin(request, env) {
  const safeEnv = env || {};
  const configured = String(safeEnv.APP_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured) {
    return configured;
  }
  return new URL(request.url).origin;
}

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

export function checkCsrfOrigin(request, env) {
  const allowedOrigin = getAllowedOrigin(request, env);
  const originHeader = request.headers.get('Origin');
  if (!originHeader || originHeader !== allowedOrigin) {
    return false;
  }
  const contentType = request.headers.get('Content-Type') || '';
  return contentType.toLowerCase().includes('application/json');
}

export async function readJsonBody(request, maxBytes = 8192) {
  const raw = await request.text();
  if (!raw || new TextEncoder().encode(raw).length > maxBytes) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getMissingAuthEnv(env) {
  const safeEnv = env || {};
  const required = [
    'SUPABASE_URL',
    'SUPABASE_SCHEMA',
    'SUPABASE_SERVICE_ROLE_KEY',
    'TURNSTILE_SECRET_KEY',
    'GAS_RELAY_URL',
    'GAS_RELAY_SECRET',
    'RPC_PREFIX'
  ];
  return required.filter((key) => !String(safeEnv[key] || '').trim());
}

export function isValidEmailFormat(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return (
    normalized.length >= 5 &&
    normalized.length <= 254 &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)
  );
}

export function isValidPasswordBytes(password) {
  if (typeof password !== 'string') {
    return false;
  }
  const byteLen = new TextEncoder().encode(password).length;
  return byteLen >= 8 && byteLen <= 72;
}

export function isValidLoginPasswordBytes(password) {
  if (typeof password !== 'string') {
    return false;
  }
  const byteLen = new TextEncoder().encode(password).length;
  return byteLen >= 1 && byteLen <= 72;
}

export function isValidHexToken(token) {
  return typeof token === 'string' && HEX_TOKEN_PATTERN.test(token);
}

export function parseCookie(request, name = SESSION_COOKIE_NAME) {
  const header = request.headers.get('Cookie') || '';
  const parts = header.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) {
      continue;
    }
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return '';
}

export function buildSessionCookieHeader(token, maxAgeSeconds) {
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function buildClearSessionCookieHeader() {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

export function getRpcName(env, suffix) {
  const safeEnv = env || {};
  const prefix = String(safeEnv.RPC_PREFIX || '').trim();
  if (!RPC_PREFIX_PATTERN.test(prefix)) {
    throw new Error('invalid_rpc_prefix');
  }
  return `${prefix}_${suffix}`;
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateNonceHex(byteLength = 16) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyTurnstileToken(request, env, token) {
  const safeEnv = env || {};
  const trimmed = String(token || '').trim();
  if (!trimmed) {
    return false;
  }
  const form = new FormData();
  form.append('secret', String(safeEnv.TURNSTILE_SECRET_KEY || '').trim());
  form.append('response', trimmed);
  const clientIp = request.headers.get('CF-Connecting-IP');
  if (clientIp) {
    form.append('remoteip', clientIp);
  }
  try {
    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!res.ok) {
      return false;
    }
    const data = await res.json();
    return Boolean(data && data.success === true);
  } catch {
    return false;
  }
}

export async function callSupabaseRpc(env, rpcSuffix, params = {}) {
  const safeEnv = env || {};
  const baseUrl = String(safeEnv.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const schema = String(safeEnv.SUPABASE_SCHEMA || '').trim();
  const serviceKey = String(safeEnv.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  let rpcName;
  try {
    rpcName = getRpcName(safeEnv, rpcSuffix);
  } catch {
    return { ok: false, error: 'service_error' };
  }

  let res;
  let text;
  try {
    res = await fetch(`${baseUrl}/rest/v1/rpc/${rpcName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Accept-Profile': schema,
        'Content-Profile': schema
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    text = await res.text();
  } catch {
    return { ok: false, error: 'service_error' };
  }

  if (!res.ok) {
    return { ok: false, error: 'service_error' };
  }
  if (!text) {
    return { ok: true };
  }
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: 'service_error' };
  }
}

export async function sendGasEmailRelay(env, { userId, action, to, subject, data }) {
  const safeEnv = env || {};
  const relayUrl = String(safeEnv.GAS_RELAY_URL || '').trim();
  const relaySecret = String(safeEnv.GAS_RELAY_SECRET || '').trim();

  if (!GAS_URL_PATTERN.test(relayUrl) || relaySecret.length < 32) {
    await logEmailSafely(safeEnv, userId, to, action, 'failed', 'relay_config_invalid');
    return { ok: false, error: 'relay_config_invalid' };
  }

  const cleanTo = String(to || '').trim().toLowerCase();
  const cleanSubject = String(subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 150);
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = generateNonceHex(16);
  const payload = JSON.stringify(data || {});
  const canonical = `${timestamp}.${nonce}.${action}.${cleanTo}.${cleanSubject}.${payload}`;
  const signature = await hmacSha256Hex(relaySecret, canonical);

  let status = 'failed';
  let errorCode = 'relay_unreachable';

  try {
    const res = await fetch(relayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        secret: relaySecret,
        timestamp,
        nonce,
        action,
        to: cleanTo,
        subject: cleanSubject,
        payload,
        signature
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    const rawText = await res.text();
    const parsed = JSON.parse(rawText);
    if (res.ok && parsed && parsed.ok === true) {
      status = 'sent';
      errorCode = null;
    } else if (parsed && parsed.error === 'quota_exceeded') {
      status = 'quota_exceeded';
      errorCode = 'quota_exceeded';
    } else {
      errorCode = String((parsed && parsed.error) || 'relay_rejected').slice(0, 64);
    }
  } catch {
    errorCode = 'relay_parse_or_network_error';
  }

  await logEmailSafely(safeEnv, userId, cleanTo, action, status, errorCode);
  return { ok: status === 'sent', error: errorCode };
}

async function logEmailSafely(env, userId, recipientEmail, emailType, status, errorCode) {
  try {
    await callSupabaseRpc(env, 'auth_log_email', {
      p_user_id: userId || null,
      p_recipient_email: recipientEmail,
      p_email_type: emailType,
      p_status: status,
      p_error_code: errorCode
    });
  } catch {
  }
}

export async function hashClientIp(request, env) {
  const safeEnv = env || {};
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!ip) {
    return '';
  }
  const dedicatedSalt = String(safeEnv.IP_HASH_SALT || '').trim();
  if (dedicatedSalt) {
    return sha256Hex(`${dedicatedSalt}:${ip}`);
  }
  const fallbackSecret = String(safeEnv.GAS_RELAY_SECRET || '').trim().slice(0, 32);
  return sha256Hex(`ip-hash:${fallbackSecret}:${ip}`);
}