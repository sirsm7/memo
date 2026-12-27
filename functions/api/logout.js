function jsonNoStore(body, status = 200, extraHeaders = {}) {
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

function getAllowedOrigin(request, env) {
  const configured = String(env.APP_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured) {
    return configured;
  }
  return new URL(request.url).origin;
}

function checkCsrfOrigin(request, env) {
  const originHeader = request.headers.get('Origin');
  if (!originHeader || originHeader !== getAllowedOrigin(request, env)) {
    return false;
  }
  const contentType = request.headers.get('Content-Type') || '';
  return contentType.toLowerCase().includes('application/json');
}

export async function onRequestPost({ request, env }) {
  const safeEnv = env || {};
  if (!checkCsrfOrigin(request, safeEnv)) {
    return jsonNoStore({ ok: false, message: 'Permintaan tidak sah.' }, 403);
  }

  return jsonNoStore(
    { ok: true },
    200,
    { 'Clear-Site-Data': '"cache", "cookies", "storage"' }
  );
}