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
  if (!parsedSession) {
    return null;
  }

  const isServerVerified = await verifySuperAdminServer({
    requireAuthSession: Boolean(parsedSession.isSupabaseAuthSession)
  });

  if (!isServerVerified) {
    clearStoredStaffSession();
    await CacheService.clearStore('memo_admin').catch(() => {});
    return null;
  }

  return parsedSession;
}

export async function loginStaff(email, password) {
  if (!isDbConnected()) {
    throw new Error(
      'Sistem sedang tergendala. Urusan log masuk tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.'
    );
  }

  const cleanEmail = normalizeEmail(email);
  const cleanPass = String(password || '').trim();

  if (!cleanEmail || !cleanPass) {
    throw new Error('Sila masukkan alamat emel dan kata laluan.');
  }

  await getEnvReady();

  const isDbAlive = await verifyDatabaseConnection({ timeoutMs: 10000, silent: true });
  if (!isDbAlive) {
    throw new Error('Tiada sambungan langsung pada pangkalan data. Log masuk tidak dibenarkan.');
  }

  const client = getSupabase();
  if (!client || typeof client.from !== 'function') {
    throw new Error('Klien pangkalan data belum sedia. Sila semak konfigurasi pelayan.');
  }

  let adminRecord = null;
  let isSupabaseAuthSession = false;

  const { data: rpcRows, error: rpcError } = await client.rpc('verify_staff_login', {
    p_email: cleanEmail,
    p_password: cleanPass
  });

  if (rpcError) {
    const msgLower = String(rpcError.message || '').toLowerCase();
    if (
      msgLower.includes('fetch') ||
      msgLower.includes('network') ||
      msgLower.includes('timeout')
    ) {
      await verifyDatabaseConnection({ silent: true });
      throw new Error('Sambungan ke pangkalan data terputus semasa pengesahan.');
    }
    throw new Error('Emel atau Kata Laluan salah.');
  }

  const matched = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
  const matchedRole = matched?.email ? normalizeRole(matched.role) : '';
  const shouldTrySupabaseAuth =
    client.auth &&
    typeof client.auth.signInWithPassword === 'function' &&
    (!matched?.email || matchedRole === 'SUPER ADMIN');

  if (shouldTrySupabaseAuth) {
    const { data: authData, error: authError } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password: cleanPass
    });

    if (!authError && authData && authData.user) {
      isSupabaseAuthSession = true;
      const { data: dbAdminRows, error: profileErr } = await client.rpc(
        'get_authenticated_admin_profile'
      );
      const dbAdmin =
        !profileErr && Array.isArray(dbAdminRows) ? dbAdminRows[0] : dbAdminRows;

      if (!profileErr && dbAdmin && dbAdmin.email) {
        adminRecord = dbAdmin;
      } else {
        if (client.auth && typeof client.auth.signOut === 'function') {
          await client.auth.signOut().catch(() => {});
        }
        throw new Error(
          'Akaun pengguna ini tidak disenaraikan dalam kawalan akses pentadbir sistem.'
        );
      }
    }
  }

  if (!adminRecord) {
    if (!matched || !matched.email) {
      throw new Error('Emel atau Kata Laluan salah.');
    }
    adminRecord = matched;
  }

  const normalizedRole = normalizeRole(adminRecord.role);
  const isManager = MANAGER_ROLES.includes(normalizedRole);
  let managerSektor = null;
  let managerUnit = null;

  if (isManager) {
    const lookupEmail = normalizeEmail(adminRecord.email);
    const { data: pData, error: pError } = await client
      .from('memo_pegawai')
      .select('sektor, unit')
      .ilike('emel_rasmi', lookupEmail)
      .maybeSingle();

    if (!pError && pData) {
      managerSektor = pData.sektor;
      managerUnit = pData.unit;
    } else {
      if (
        isSupabaseAuthSession &&
        client.auth &&
        typeof client.auth.signOut === 'function'
      ) {
        await client.auth.signOut().catch(() => {});
      }
      throw new Error(
        'Profil Sektor bagi Pengurus ini tidak dijumpai dalam pangkalan data pegawai. Sila kemaskini data pegawai terlebih dahulu.'
      );
    }
  }

  const session = buildStaffSession(
    adminRecord,
    managerSektor,
    managerUnit,
    isSupabaseAuthSession
  );

  saveStaffSession(session);
  return session;
}

export async function logoutStaff() {
  try {
    const client = getSupabase();
    if (client && client.auth && typeof client.auth.signOut === 'function') {
      await client.auth.signOut();
    }
  } catch {
    return;
  } finally {
    clearStoredStaffSession();
    cleanupLegacyLocalStorageAuth();
    await CacheService.clearStore('memo_admin').catch(() => {});
  }
}