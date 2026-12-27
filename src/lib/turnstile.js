import { getEnv, getEnvReady } from './config.js';

export const TURNSTILE_SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

const SCRIPT_ATTR = 'data-memo-turnstile';
const SCRIPT_TIMEOUT_MS = 15000;
const SCRIPT_POLL_MS = 100;
const VERIFY_TIMEOUT_MS = 12000;

const ALLOWED_THEMES = new Set(['auto', 'light', 'dark']);
const ALLOWED_SIZES = new Set(['normal', 'compact', 'flexible']);
const ALLOWED_APPEARANCE = new Set(['always', 'execute', 'interaction-only']);

let scriptLoadPromise = null;

function hasTurnstileApi() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.turnstile && typeof window.turnstile.render === 'function')
  );
}

export function resolveTurnstileSiteKey(siteKeyOverride = '') {
  const override = String(siteKeyOverride || '').trim();
  if (override) {
    return override;
  }
  const env = getEnv();
  return String(env?.TURNSTILE_SITE_KEY || '').trim();
}

export function isTurnstileConfigured(siteKeyOverride = '') {
  return Boolean(resolveTurnstileSiteKey(siteKeyOverride));
}

export function loadTurnstileScript(timeoutMs = SCRIPT_TIMEOUT_MS) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(
      new Error('Persekitaran pelayar tidak tersedia untuk pengesahan keselamatan.')
    );
  }

  if (hasTurnstileApi()) {
    return Promise.resolve(window.turnstile);
  }

  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  const safeTimeout =
    Number(timeoutMs) > 0 ? Number(timeoutMs) : SCRIPT_TIMEOUT_MS;

  scriptLoadPromise = new Promise((resolve, reject) => {
    let settled = false;
    let timerId = null;
    let pollId = null;
    let scriptEl = null;
    let createdHere = false;

    const cleanup = () => {
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
        timerId = null;
      }
      if (pollId !== null) {
        globalThis.clearInterval(pollId);
        pollId = null;
      }
      if (scriptEl) {
        scriptEl.removeEventListener('load', onLoad);
        scriptEl.removeEventListener('error', onError);
      }
    };

    const succeed = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(window.turnstile);
    };

    const fail = (message) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      scriptLoadPromise = null;
      if (createdHere && scriptEl && scriptEl.parentNode) {
        scriptEl.parentNode.removeChild(scriptEl);
      }
      reject(new Error(message));
    };

    const startPolling = () => {
      if (pollId !== null) {
        return;
      }
      pollId = globalThis.setInterval(() => {
        if (hasTurnstileApi()) {
          succeed();
        }
      }, SCRIPT_POLL_MS);
    };

    const onLoad = () => {
      if (hasTurnstileApi()) {
        succeed();
        return;
      }
      startPolling();
    };

    const onError = () => {
      fail('Gagal memuatkan widget keselamatan Cloudflare Turnstile.');
    };

    timerId = globalThis.setTimeout(() => {
      fail('Widget keselamatan Cloudflare Turnstile tamat masa dimuatkan.');
    }, safeTimeout);

    const existing = document.querySelector(
      `script[${SCRIPT_ATTR}="true"], script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]`
    );

    if (existing) {
      scriptEl = existing;
      scriptEl.addEventListener('load', onLoad);
      scriptEl.addEventListener('error', onError);
      startPolling();
      return;
    }

    scriptEl = document.createElement('script');
    scriptEl.src = TURNSTILE_SCRIPT_URL;
    scriptEl.async = true;
    scriptEl.defer = true;
    scriptEl.setAttribute(SCRIPT_ATTR, 'true');
    createdHere = true;
    scriptEl.addEventListener('load', onLoad);
    scriptEl.addEventListener('error', onError);

    const parent = document.head || document.documentElement;
    parent.appendChild(scriptEl);
  });

  return scriptLoadPromise;
}

export async function renderTurnstileWidget(container, options = {}) {
  if (!container) {
    throw new Error('Bekas widget pengesahan keselamatan tidak ditemui.');
  }

  let siteKey = String(options.siteKey || '').trim();
  if (!siteKey) {
    await getEnvReady().catch(() => null);
    siteKey = resolveTurnstileSiteKey();
  }

  if (!siteKey) {
    throw new Error('Kunci tapak Cloudflare Turnstile belum dikonfigurasi.');
  }

  const shouldAbort = () =>
    Boolean(
      options.signal?.aborted ||
        (typeof options.shouldCancel === 'function' && options.shouldCancel()) ||
        !container.isConnected
    );

  if (shouldAbort()) {
    return null;
  }

  const api = await loadTurnstileScript(options.timeoutMs);

  if (shouldAbort()) {
    return null;
  }

  const theme = ALLOWED_THEMES.has(options.theme) ? options.theme : 'auto';
  const size = ALLOWED_SIZES.has(options.size) ? options.size : 'flexible';

  const config = {
    sitekey: siteKey,
    theme,
    size,
    callback: (token) => {
      if (typeof options.onToken === 'function') {
        options.onToken(String(token || '').trim());
      }
    },
    'expired-callback': () => {
      if (typeof options.onExpired === 'function') {
        options.onExpired();
      }
    },
    'error-callback': (code) => {
      if (typeof options.onError === 'function') {
        options.onError(String(code || ''));
      }
    },
    'timeout-callback': () => {
      if (typeof options.onTimeout === 'function') {
        options.onTimeout();
      }
    }
  };

  if (ALLOWED_APPEARANCE.has(options.appearance)) {
    config.appearance = options.appearance;
  }

  if (typeof options.action === 'string' && options.action.trim()) {
    config.action = options.action.trim().slice(0, 32);
  }

  if (typeof options.language === 'string' && options.language.trim()) {
    config.language = options.language.trim();
  }

  return api.render(container, config);
}

export function resetTurnstileWidget(widgetId) {
  if (
    widgetId === null ||
    widgetId === undefined ||
    typeof window === 'undefined' ||
    !window.turnstile ||
    typeof window.turnstile.reset !== 'function'
  ) {
    return false;
  }
  try {
    window.turnstile.reset(widgetId);
    return true;
  } catch {
    return false;
  }
}

export function removeTurnstileWidget(widgetId) {
  if (
    widgetId === null ||
    widgetId === undefined ||
    typeof window === 'undefined' ||
    !window.turnstile ||
    typeof window.turnstile.remove !== 'function'
  ) {
    return false;
  }
  try {
    window.turnstile.remove(widgetId);
    return true;
  } catch {
    return false;
  }
}

export function getTurnstileResponse(widgetId) {
  if (
    widgetId === null ||
    widgetId === undefined ||
    typeof window === 'undefined' ||
    !window.turnstile ||
    typeof window.turnstile.getResponse !== 'function'
  ) {
    return '';
  }
  try {
    return String(window.turnstile.getResponse(widgetId) || '').trim();
  } catch {
    return '';
  }
}

export async function verifyTurnstileOnServer(token, options = {}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      status: 400,
      message: 'Sila lengkapkan pengesahan keselamatan terlebih dahulu.'
    };
  }

  const timeoutMs =
    Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : VERIFY_TIMEOUT_MS;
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
        message: 'Pengesahan keselamatan dibatalkan.'
      };
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timerId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch('/api/verify-turnstile', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      cache: 'no-store',
      body: JSON.stringify({ token: cleanToken }),
      signal: controller.signal
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok || !data || data.ok !== true) {
      return {
        ok: false,
        status: response.status,
        message:
          (data && typeof data.message === 'string' && data.message.trim()) ||
          'Pengesahan keselamatan gagal. Sila cuba semula.'
      };
    }

    return { ok: true, status: response.status, message: '' };
  } catch {
    return {
      ok: false,
      status: 0,
      message: timedOut
        ? 'Pengesahan keselamatan tamat masa. Sila cuba semula.'
        : 'Gagal menghubungi pelayan pengesahan keselamatan.'
    };
  } finally {
    globalThis.clearTimeout(timerId);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}