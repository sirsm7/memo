import {
  STAFF_SESSION_KEY,
  getEnvReady,
  getSupabase,
  isDbConnected,
  safeSessionStorage,
  verifyDatabaseConnection,
  verifySuperAdminServer
} from './config.js';
import {
  MANAGER_ROLES,
  normalizeEmail,
  normalizeRole,
  safeJsonParse
} from './formatters.js';
import { CacheService } from './idb-cache.js';

const PUBLIC_TABS = Object.freeze(['utama', 'analisis', 'kalendar', 'about']);
const AUTH_REQUEST_TIMEOUT_MS = 15000;
const LOGIN_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidLoginPasswordBytesLocal(password) {
  if (typeof password !== 'string') {
    return false;
  }
  const byteLen = new TextEncoder().encode(password).length;
  return byteLen >= 1 && byteLen <= 72;
}

async function requestAuthJson(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs =
    Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : AUTH_REQUEST_TIMEOUT_MS;
  const timerId = globalThis.setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      method: options.method || 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
  } finally {
    globalThis.clearTimeout(timerId);
  }
}

function extractManagerFields(userObj) {
  if (!userObj || typeof userObj !== 'object') {
    return { managerSektor: null, managerUnit: null };
  }
  const rawSektor = userObj.managerSektor ?? userObj.manager_sektor ?? null;
  const rawUnit = userObj.managerUnit ?? userObj.manager_unit ?? null;
  return {
    managerSektor: rawSektor ? String(rawSektor).trim() : null,
    managerUnit: rawUnit ? String(rawUnit).trim() : null
  };
}

async function resolveManagerProfileFallback(email) {
  const client = getSupabase();
  if (!client || typeof client.from !== 'function') {
    return { managerSektor: null, managerUnit: null };
  }
  const lookupEmail = normalizeEmail(email);
  const { data: pData, error: pError } = await client
    .from('memo_pegawai')
    .select('sektor, unit')
    .ilike('emel_rasmi', lookupEmail)
    .maybeSingle();
  if (pError || !pData) {
    return { managerSektor: null, managerUnit: null };
  }
  return {
    managerSektor: pData.sektor ? String(pData.sektor).trim() : null,
    managerUnit: pData.unit ? String(pData.unit).trim() : null
  };
}

export function cleanupLegacyLocalStorageAuth() {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }
    const keysToRemove = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (
        key &&
        (key.startsWith('sb-') ||
          key.includes('supabase.auth') ||
          key === STAFF_SESSION_KEY)
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => {
      window.localStorage.removeItem(key);
    });
  } catch {
    return;
  }
}

export function getStoredStaffSession() {
  const raw = safeSessionStorage.getItem(STAFF_SESSION_KEY);
  if (!raw) {
    return null;
  }
  const parsed = safeJsonParse(raw, null);
  if (!parsed || typeof parsed !== 'object' || !parsed.email || !parsed.role) {
    safeSessionStorage.removeItem(STAFF_SESSION_KEY);
    return null;
  }
  return parsed;
}

export function saveStaffSession(session) {
  if (!session || !session.email || !session.role) {
    return;
  }
  const cleanSession = {
    id: session.id,
    email: normalizeEmail(session.email),
    role: String(session.role || '').trim(),
    isSystemAdmin: Boolean(session.isSystemAdmin),
    isManager: Boolean(session.isManager),
    isPerakam: Boolean(session.isPerakam),
    managerSektor: session.managerSektor || null,
    managerUnit: session.managerUnit || null,
    isSupabaseAuthSession: Boolean(session.isSupabaseAuthSession)
  };
  safeSessionStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(cleanSession));
}

export function clearStoredStaffSession() {
  safeSessionStorage.removeItem(STAFF_SESSION_KEY);
}

export function subscribeSessionInvalidated(listener) {
  if (typeof window === 'undefined' || typeof listener !== 'function') {
    return () => {};
  }
  window.addEventListener('staffSessionInvalidated', listener);
  return () => {
    window.removeEventListener('staffSessionInvalidated', listener);
  };
}

export function isSystemAdminUser(session) {
  if (!session) return false;
  if (session.isSystemAdmin === true) return true;
  const role = normalizeRole(session.role);
  return role === 'ADMIN' || role === 'SUPER ADMIN';
}

export function isSuperAdminUser(session) {
  if (!session) return false;
  return normalizeRole(session.role) === 'SUPER ADMIN';
}

export function isManagerUser(session) {
  if (!session) return false;
  if (session.isManager === true) return true;
  return MANAGER_ROLES.includes(normalizeRole(session.role));
}

export function isPerakamUser(session) {
  if (!session) return false;
  if (session.isPerakam === true) return true;
  return normalizeRole(session.role) === 'PERAKAM';
}

export function canEditMemoRecords(session) {
  return Boolean(isSystemAdminUser(session) || isPerakamUser(session));
}

export function canAccessTab(tabName, session) {
  if (PUBLIC_TABS.includes(tabName)) {
    return true;
  }
  if (!session) {
    return false;
  }
  if (tabName === 'daftar') {
    return Boolean(isPerakamUser(session) || isSystemAdminUser(session));
  }
  if (tabName === 'admin' || tabName === 'ejaan') {
    return isSystemAdminUser(session);
  }
  if (tabName === 'tppd') {
    return Boolean(isManagerUser(session) || isSystemAdminUser(session));
  }
  return false;
}

export function getDefaultTabForSession(session) {
  if (isPerakamUser(session)) return 'daftar';
  if (isManagerUser(session)) return 'tppd';
  if (isSystemAdminUser(session)) return 'admin';
  return 'utama';
}

export function getWelcomeMessage(session) {
  if (!session) return '';
  if (isManagerUser(session)) {
    return `Selamat Datang, ${session.managerUnit || '-'} (${session.managerSektor || '-'})`;
  }
  if (isPerakamUser(session)) {
    return `Sesi Aktif: Mod Perakam Pendaftaran Surat (${session.email}).`;
  }
  return `Selamat Datang, ${session.role}!`;
}

export function getStaffCredentials(session) {
  const active = session || getStoredStaffSession();
  if (!active || !active.email || !active.role) {
    return { email: null, role: null };
  }
  return {
    email: normalizeEmail(active.email),
    role: normalizeRole(active.role)
  };
}

export function hasDelegasiUrlAction() {
  if (typeof window === 'undefined') {
    return false;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('action') === 'delegasi';
}

export function clearUrlQueryParams() {
  if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') {
    return;
  }
  window.history.replaceState({}, document.title, window.location.pathname);
}

function buildStaffSession(adminRecord, managerSektor, managerUnit, isSupabaseAuthSession) {
  const normalizedRole = normalizeRole(adminRecord.role);
  const isSystemAdmin = normalizedRole === 'SUPER ADMIN' || normalizedRole === 'ADMIN';
  const isManager = MANAGER_ROLES.includes(normalizedRole);
  const isPerakam = normalizedRole === 'PERAKAM';

  if (!isSystemAdmin && !isManager && !isPerakam) {
    throw new Error('Peranan akaun ini tidak sah untuk akses sistem.');
  }

  return {
    id: adminRecord.id,
    email: normalizeEmail(adminRecord.email),
    role: String(adminRecord.role || '').trim(),
    isSystemAdmin,
    isManager,
    isPerakam,
    managerSektor: isManager ? managerSektor || null : null,
    managerUnit: isManager ? managerUnit || null : null,
    isSupabaseAuthSession: Boolean(isSupabaseAuthSession)
  };
}

export async function restoreStaffSession() {
  cleanupLegacyLocalStorageAuth();
  if (!isDbConnected()) {
    return null;
  }

  const parsedSession = getStoredStaffSession();
  if (parsedSession && parsedSession.isSupabaseAuthSession) {
    if (normalizeRole(parsedSession.role) !== 'SUPER ADMIN') {
      const client = getSupabase();
      if (client && client.auth && typeof client.auth.signOut === 'function') {
        await client.auth.signOut().catch(() => {});
      }
      clearStoredStaffSession();
      await CacheService.clearStore('memo_admin').catch(() => {});
      return null;
    }

    const isServerVerified = await verifySuperAdminServer({
      requireAuthSession: true
    });

    if (!isServerVerified) {
      clearStoredStaffSession();
      await CacheService.clearStore('memo_admin').catch(() => {});
      return null;
    }

    return parsedSession;
  }

  let cookieRes;
  try {
    cookieRes = await requestAuthJson('/api/auth/session', {
      method: 'GET',
      timeoutMs: 12000
    });
  } catch {
    return null;
  }

  if (cookieRes.status >= 500) {
    return null;
  }

  const cookieUser =
    cookieRes.ok && cookieRes.data?.authenticated === true ? cookieRes.data.user : null;

  if (!cookieUser || !cookieUser.email || !cookieUser.role) {
    if (parsedSession) {
      clearStoredStaffSession();
      await CacheService.clearStore('memo_admin').catch(() => {});
    }
    return null;
  }

  const serverRole = normalizeRole(cookieUser.role);
  if (serverRole === 'SUPER ADMIN') {
    await requestAuthJson('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    clearStoredStaffSession();
    await CacheService.clearStore('memo_admin').catch(() => {});
    return null;
  }

  const isManager = MANAGER_ROLES.includes(serverRole);
  let { managerSektor, managerUnit } = extractManagerFields(cookieUser);

  if (isManager && (!managerSektor || !managerUnit)) {
    const fallback = await resolveManagerProfileFallback(cookieUser.email);
    managerSektor = managerSektor || fallback.managerSektor;
    managerUnit = managerUnit || fallback.managerUnit;
  }

  if (isManager && (!managerSektor || !managerUnit)) {
    await requestAuthJson('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    clearStoredStaffSession();
    await CacheService.clearStore('memo_admin').catch(() => {});
    return null;
  }

  let restoredSession;
  try {
    restoredSession = buildStaffSession(cookieUser, managerSektor, managerUnit, false);
  } catch {
    await requestAuthJson('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    clearStoredStaffSession();
    await CacheService.clearStore('memo_admin').catch(() => {});
    return null;
  }

  saveStaffSession(restoredSession);
  return restoredSession;
}

export async function loginStaff(email, password, options = {}) {
  if (!isDbConnected()) {
    throw new Error(
      'Sistem sedang tergendala. Urusan log masuk tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.'
    );
  }

  const cleanEmail = normalizeEmail(email);
  const rawPass = typeof password === 'string' ? password : '';
  const turnstileToken = String(options?.turnstileToken || '').trim();
  const rawMode = String(options?.loginMode || options?.mode || 'staff')
    .trim()
    .toLowerCase();
  const loginMode = rawMode === 'super_admin' ? 'super_admin' : 'staff';

  if (!cleanEmail || !LOGIN_EMAIL_PATTERN.test(cleanEmail) || !rawPass) {
    throw new Error('Sila masukkan alamat emel dan kata laluan yang sah.');
  }

  if (!isValidLoginPasswordBytesLocal(rawPass)) {
    throw new Error('Emel atau kata laluan tidak sah.');
  }

  if (!turnstileToken) {
    throw new Error('Sila lengkapkan pengesahan keselamatan Turnstile.');
  }

  await getEnvReady();

  const isDbAlive = await verifyDatabaseConnection({ timeoutMs: 10000, silent: true });
  if (!isDbAlive) {
    throw new Error('Tiada sambungan langsung pada pangkalan data. Log masuk tidak dibenarkan.');
  }

  const client = getSupabase();
  if (!client) {
    throw new Error('Klien pangkalan data belum sedia. Sila semak konfigurasi pelayan.');
  }

  if (loginMode === 'super_admin') {
    if (!client.auth || typeof client.auth.signInWithPassword !== 'function') {
      throw new Error('Modul pengesahan SUPER ADMIN tidak tersedia.');
    }

    let turnstileRes;
    try {
      turnstileRes = await requestAuthJson('/api/verify-turnstile', {
        method: 'POST',
        body: { token: turnstileToken },
        timeoutMs: 12000
      });
    } catch {
      throw new Error('Sambungan ke pelayan pengesahan keselamatan terputus. Sila cuba semula.');
    }

    if (!turnstileRes.ok || turnstileRes.data?.ok !== true) {
      throw new Error(
        turnstileRes.data?.message || 'Pengesahan keselamatan gagal. Sila cuba semula.'
      );
    }

    const { data: authData, error: authError } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password: rawPass
    });

    if (authError || !authData || !authData.user) {
      const msgLower = String(authError?.message || '').toLowerCase();
      if (
        msgLower.includes('fetch') ||
        msgLower.includes('network') ||
        msgLower.includes('timeout')
      ) {
        await verifyDatabaseConnection({ silent: true });
        throw new Error('Sambungan ke pangkalan data terputus semasa pengesahan.');
      }
      throw new Error('Emel atau kata laluan tidak sah.');
    }

    const [{ data: dbAdminRows, error: profileErr }, { data: isVerifiedSuper, error: verifyErr }] =
      await Promise.all([
        client.rpc('get_authenticated_admin_profile'),
        client.rpc('verify_super_admin_server')
      ]);

    const dbAdmin =
      !profileErr && Array.isArray(dbAdminRows) ? dbAdminRows[0] : dbAdminRows;

    if (
      profileErr ||
      verifyErr ||
      isVerifiedSuper !== true ||
      !dbAdmin ||
      !dbAdmin.email ||
      normalizeRole(dbAdmin.role) !== 'SUPER ADMIN'
    ) {
      await client.auth.signOut().catch(() => {});
      throw new Error(
        'Akaun pengguna ini tidak disenaraikan dalam kawalan akses SUPER ADMIN.'
      );
    }

    await requestAuthJson('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});

    const superSession = buildStaffSession(dbAdmin, null, null, true);
    saveStaffSession(superSession);
    return superSession;
  }

  let loginRes;
  try {
    loginRes = await requestAuthJson('/api/auth/login', {
      method: 'POST',
      body: {
        email: cleanEmail,
        password: rawPass,
        turnstileToken
      }
    });
  } catch {
    throw new Error('Sambungan ke pelayan pengesahan terputus. Sila cuba semula.');
  }

  if (loginRes.status === 403 && loginRes.data?.error === 'manager_profile_missing') {
    throw new Error(
      'Profil Sektor bagi Pengurus ini tidak dijumpai dalam pangkalan data pegawai. Sila kemaskini data pegawai terlebih dahulu.'
    );
  }

  if (!loginRes.ok || loginRes.data?.ok !== true || !loginRes.data?.user) {
    throw new Error(loginRes.data?.message || 'Emel atau kata laluan tidak sah.');
  }

  const staffUser = loginRes.data.user;
  const staffRole = normalizeRole(staffUser.role);
  if (!staffUser.email || staffRole === 'SUPER ADMIN') {
    await requestAuthJson('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    throw new Error('Emel atau kata laluan tidak sah.');
  }

  const isManager = MANAGER_ROLES.includes(staffRole);
  let { managerSektor, managerUnit } = extractManagerFields(staffUser);

  if (isManager && (!managerSektor || !managerUnit)) {
    const fallback = await resolveManagerProfileFallback(staffUser.email);
    managerSektor = managerSektor || fallback.managerSektor;
    managerUnit = managerUnit || fallback.managerUnit;
  }

  if (isManager && (!managerSektor || !managerUnit)) {
    await requestAuthJson('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    throw new Error(
      'Profil Sektor bagi Pengurus ini tidak dijumpai dalam pangkalan data pegawai. Sila kemaskini data pegawai terlebih dahulu.'
    );
  }

  if (client.auth && typeof client.auth.getSession === 'function') {
    const { data: leftoverData } = await client.auth.getSession().catch(() => ({ data: null }));
    if (leftoverData?.session?.user && typeof client.auth.signOut === 'function') {
      await client.auth.signOut().catch(() => {});
    }
  }

  const session = buildStaffSession(staffUser, managerSektor, managerUnit, false);
  saveStaffSession(session);
  return session;
}

export async function logoutStaff() {
  const activeSession = getStoredStaffSession();
  const client = getSupabase();
  let hasAuthSession = false;

  try {
    if (client && client.auth && typeof client.auth.getSession === 'function') {
      const { data: sessionData, error: sessionErr } = await client.auth.getSession();
      if (!sessionErr && sessionData?.session?.user) {
        hasAuthSession = true;
      }
    }

    const isSuperAdminLogout = Boolean(
      hasAuthSession ||
        activeSession?.isSupabaseAuthSession ||
        normalizeRole(activeSession?.role) === 'SUPER ADMIN'
    );

    if (isSuperAdminLogout) {
      if (client && client.auth && typeof client.auth.signOut === 'function') {
        await client.auth.signOut().catch(() => {});
      }
      await requestAuthJson('/api/logout', {
        method: 'POST',
        body: {},
        timeoutMs: 10000
      }).catch(() => {});
    } else {
      await requestAuthJson('/api/auth/logout', {
        method: 'POST',
        body: {},
        timeoutMs: 10000
      }).catch(() => {});
    }
  } catch {
    return;
  } finally {
    clearStoredStaffSession();
    cleanupLegacyLocalStorageAuth();
    await CacheService.clearStore('memo_admin').catch(() => {});
  }
}