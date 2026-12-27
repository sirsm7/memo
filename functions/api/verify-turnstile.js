const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

function jsonNoStore(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function getAllowedOrigin(request, env) {
  const configured = String(env.APP_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured) {
    return configured;
  }
  return new URL(request.url).origin;
}

export async function onRequestPost({ request, env }) {
  const safeEnv = env || {};
  const secret = String(safeEnv.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret) {
    return jsonNoStore({ ok: false, message: 'Konfigurasi pelayan tidak lengkap.' }, 500);
  }

  const origin = request.headers.get('Origin');
  if (!origin || origin !== getAllowedOrigin(request, safeEnv)) {
    return jsonNoStore({ ok: false, message: 'Permintaan tidak sah.' }, 403);
  }

  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return jsonNoStore({ ok: false, message: 'Format permintaan tidak sah.' }, 400);
  }

  const raw = await request.text();
  if (!raw || new TextEncoder().encode(raw).length > 4096) {
    return jsonNoStore({ ok: false, message: 'Format data tidak sah.' }, 400);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonNoStore({ ok: false, message: 'Format data tidak sah.' }, 400);
  }

  const token =
    body && typeof body === 'object' && !Array.isArray(body) && typeof body.token === 'string'
      ? body.token.trim()
      : '';
  if (!token) {
    return jsonNoStore({ ok: false, message: 'Pengesahan keselamatan diperlukan.' }, 400);
  }

  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  const clientIp = request.headers.get('CF-Connecting-IP');
  if (clientIp) {
    form.append('remoteip', clientIp);
  }

  try {
    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) {
      return jsonNoStore({ ok: false, message: 'Pengesahan keselamatan gagal.' }, 502);
    }
    const data = await res.json();
    if (!data || data.success !== true) {
      return jsonNoStore({ ok: false, message: 'Pengesahan keselamatan gagal.' }, 400);
    }
    return jsonNoStore({ ok: true });
  } catch {
    return jsonNoStore({ ok: false, message: 'Ralat perkhidmatan sementara.' }, 500);
  }
}