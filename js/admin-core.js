var currentAdmin = null;
window.currentAdmin = null;

var adminMemoData = [];
var adminPegawaiData = [];
var adminSistemData = [];
var isProcessingBatch = false;

var adminMemoCurrentPage = 1;
const ADMIN_MEMO_PAGE_SIZE = 20;
var currentFilteredAdminMemo = [];

var adminPegawaiCurrentPage = 1;
const ADMIN_PEGAWAI_PAGE_SIZE = 20;
var currentFilteredAdminPegawai = [];

var managerMemoData = [];
var managerSelected = new Map();
var managerSelectedMemos = new Set();
var isProcessingTppdBatch = false;

var adminEditSelected = new Map();

var adminSortState = {
  memo: { column: 'created_at', direction: 'desc' },
  pegawai: { column: 'nama', direction: 'asc' }
};

function debounceAdmin(fn, delay = 250) {
  let timer = null;
  return function(...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn.apply(this, args);
    }, delay);
  };
}

let spellcheckRefreshTimer = null;

function scheduleSpellcheckRefresh(delayMs = 350) {
  if (window.DB_CONNECTED !== true) return;
  if (typeof window.refreshSpellcheckAdmin !== 'function') return;
  if (spellcheckRefreshTimer) {
    clearTimeout(spellcheckRefreshTimer);
  }
  spellcheckRefreshTimer = setTimeout(() => {
    spellcheckRefreshTimer = null;
    if (window.DB_CONNECTED === true && typeof window.refreshSpellcheckAdmin === 'function') {
      const activeEl = document.activeElement;
      if (
        activeEl &&
        activeEl.id &&
        (activeEl.id.startsWith('spellDictInput_') || activeEl.id.startsWith('spellDariDictInput_'))
      ) {
        scheduleSpellcheckRefresh(600);
        return;
      }
      window.refreshSpellcheckAdmin(true, true);
    }
  }, delayMs);
}

function createAdminSvgIcon(pathD, svgClass = 'w-3 h-3 mr-1') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', svgClass);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('viewBox', '0 0 24 24');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('d', pathD);

  svg.appendChild(path);
  return svg;
}

function clearAdminMemoryState() {
  adminMemoData = [];
  adminPegawaiData = [];
  adminSistemData = [];
  currentFilteredAdminMemo = [];
  currentFilteredAdminPegawai = [];
  managerMemoData = [];
  managerSelected.clear();
  managerSelectedMemos.clear();
  adminEditSelected.clear();
  adminMemoCurrentPage = 1;
  adminPegawaiCurrentPage = 1;
  if (spellcheckRefreshTimer) {
    clearTimeout(spellcheckRefreshTimer);
    spellcheckRefreshTimer = null;
  }

  toggleModal('modalLoginAdmin', false);
  toggleModal('modalPegawai', false);
  toggleModal('modalMemo', false);
  toggleModal('modalTppdAssign', false);
  toggleModal('modalTambahAdmin', false);
}

function cleanupLegacyLocalStorageAuth() {
  try {
    if (typeof window.localStorage === 'undefined') return;
    const keysToRemove = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && (k.startsWith('sb-') || k.includes('supabase.auth') || k === 'memo_admin_session')) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach(k => window.localStorage.removeItem(k));
  } catch (e) {}
}

async function initAdminLifecycle() {
  cleanupLegacyLocalStorageAuth();
  setupAdminEventListeners();

  try {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
  } catch (err) {
    showAdminUI(false);
    return;
  }

  if (window.DB_CONNECTED === true) {
    checkAdminSession();
    checkUrlIntercept();
  } else {
    showAdminUI(false);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initAdminLifecycle();
});

function setupAdminEventListeners() {
  document.getElementById('btnBukaLoginAdmin')?.addEventListener('click', () => {
    if (window.DB_CONNECTED !== true) {
      if (typeof window.showMessage === 'function') {
        window.showMessage(
          "Sistem sedang tergendala dan dalam proses kemaskini. Akses log masuk tidak tersedia selagi tiada sambungan langsung pada pangkalan data.",
          "error"
        );
      }
      return;
    }
    toggleModal('modalLoginAdmin', true);
  });
  document.getElementById('btnBatalLogin')?.addEventListener('click', () => toggleModal('modalLoginAdmin', false));
  document.getElementById('btnLogKeluarAdmin')?.addEventListener('click', handleLogout);
  document.getElementById('formLoginAdmin')?.addEventListener('submit', handleLogin);

  document.getElementById('subTabBtnMemo')?.addEventListener('click', () => switchAdminSection('memo'));
  document.getElementById('subTabBtnPegawai')?.addEventListener('click', () => switchAdminSection('pegawai'));
  document.getElementById('subTabBtnSistem')?.addEventListener('click', () => switchAdminSection('sistem'));
  document.getElementById('subTabBtnEjaan')?.addEventListener('click', () => switchAdminSection('ejaan'));

  document.getElementById('btnTambahPegawai')?.addEventListener('click', () => {
    if (window.DB_CONNECTED !== true) return;
    openPegawaiModal();
  });
  document.getElementById('formPegawai')?.addEventListener('submit', handlePegawaiSubmit);

  document.getElementById('pegawaiSektorSelect')?.addEventListener('change', function() {
    const manualInput = document.getElementById('pegawaiSektorManual');
    if (manualInput) {
      manualInput.classList.toggle('hidden', this.value !== 'MANUAL');
      if (this.value === 'MANUAL') manualInput.focus();
    }
  });

  document.getElementById('pegawaiUnitSelect')?.addEventListener('change', function() {
    const manualInput = document.getElementById('pegawaiUnitManual');
    if (manualInput) {
      manualInput.classList.toggle('hidden', this.value !== 'MANUAL');
      if (this.value === 'MANUAL') manualInput.focus();
    }
  });

  document.getElementById('formMemo')?.addEventListener('submit', handleMemoSubmit);
  document.getElementById('adminEditSektor')?.addEventListener('change', populateAdminEditUnit);
  document.getElementById('adminEditUnit')?.addEventListener('change', populateAdminEditNama);

  document.getElementById('carianPegawaiEdit')?.addEventListener('input', window.handleCarianAdminEdit);
  document.getElementById('carianPegawaiTppd')?.addEventListener('input', window.handleCarianTppd);

  document.getElementById('btnPukalSegerak')?.addEventListener('click', startBatchSync);
  document.getElementById('btnPukalPadam')?.addEventListener('click', startBatchDelete);

  document.getElementById('btnTambahAdmin')?.addEventListener('click', () => {
    if (window.DB_CONNECTED !== true) return;
    toggleModal('modalTambahAdmin', true);
  });
  document.getElementById('formTambahAdmin')?.addEventListener('submit', handleTambahAdminSubmit);

  const debouncedAdminMemoSearch = debounceAdmin((val) => {
    adminMemoCurrentPage = 1;
    filterAdminTable('memo', val);
  }, 250);
  document.getElementById('adminSearchMemo')?.addEventListener('input', (e) => debouncedAdminMemoSearch(e.target.value));

  const debouncedAdminPegawaiSearch = debounceAdmin((val) => {
    adminPegawaiCurrentPage = 1;
    filterAdminTable('pegawai', val);
  }, 250);
  document.getElementById('adminSearchPegawai')?.addEventListener('input', (e) => debouncedAdminPegawaiSearch(e.target.value));

  document.getElementById('tppdSektorSelect')?.addEventListener('change', window.populateManagerUnit);
  document.getElementById('tppdUnitSelect')?.addEventListener('change', populateManagerNama);
  document.getElementById('formTppdAssign')?.addEventListener('submit', handleManagerAssignSubmit);

  document.querySelectorAll('.btnTutupModal').forEach(btn => {
    btn.addEventListener('click', () => {
      if (isProcessingBatch) return;
      toggleModal('modalLoginAdmin', false);
      toggleModal('modalPegawai', false);
      toggleModal('modalMemo', false);
      toggleModal('modalTppdAssign', false);
      toggleModal('modalTambahAdmin', false);
    });
  });

  document.addEventListener('click', (e) => {
    const inputEdit = document.getElementById('carianPegawaiEdit');
    const dropEdit = document.getElementById('dropdownCarianEdit');
    if (dropEdit && inputEdit && !dropEdit.contains(e.target) && e.target !== inputEdit) {
      dropEdit.classList.add('hidden');
    }

    const inputTppd = document.getElementById('carianPegawaiTppd');
    const dropTppd = document.getElementById('dropdownCarianTppd');
    if (dropTppd && inputTppd && !dropTppd.contains(e.target) && e.target !== inputTppd) {
      dropTppd.classList.add('hidden');
    }
  });

  window.addEventListener('dbConnectionStateChanged', (event) => {
    const isConnected = Boolean(event && event.detail && event.detail.connected);
    if (!isConnected) {
      clearAdminMemoryState();
      showAdminUI(false);
    } else {
      checkAdminSession();
      checkUrlIntercept();
    }
  });
}

async function verifySuperAdminServer(options = {}) {
  if (window.DB_CONNECTED !== true) {
    return false;
  }

  try {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }

    const client = window._supabase;
    if (!client || typeof client.rpc !== 'function') {
      return false;
    }

    const requireAuthSession = Boolean(options && options.requireAuthSession);
    let authSession = null;

    if (client.auth && typeof client.auth.getSession === 'function') {
      const { data: sessionData, error: sessionErr } = await client.auth.getSession();
      if (!sessionErr && sessionData && sessionData.session && sessionData.session.user) {
        authSession = sessionData.session;
      }
    }

    if (authSession) {
      const { data: isSuper, error: rpcErr } = await client.rpc('verify_super_admin_server');
      if (rpcErr || isSuper !== true) {
        if (client.auth && typeof client.auth.signOut === 'function') {
          await client.auth.signOut().catch(() => {});
        }
        sessionStorage.removeItem('memo_admin_session');
        currentAdmin = null;
        window.currentAdmin = null;
        showAdminUI(false);
        return false;
      }
      return true;
    }

    if (requireAuthSession) {
      return false;
    }

    const sessionStr = sessionStorage.getItem('memo_admin_session');
    if (!sessionStr) {
      return false;
    }

    const parsed = JSON.parse(sessionStr);
    if (!parsed || !parsed.email || !parsed.role || parsed.isSupabaseAuthSession) {
      sessionStorage.removeItem('memo_admin_session');
      currentAdmin = null;
      window.currentAdmin = null;
      showAdminUI(false);
      return false;
    }

    const { data: isValidStaff, error: staffErr } = await client.rpc('verify_staff_session', {
      p_email: parsed.email,
      p_role: parsed.role
    });

    if (staffErr || isValidStaff !== true) {
      sessionStorage.removeItem('memo_admin_session');
      currentAdmin = null;
      window.currentAdmin = null;
      showAdminUI(false);
      return false;
    }

    return true;
  } catch (err) {
    return false;
  }
}

async function checkAdminSession() {
  if (window.DB_CONNECTED !== true) {
    showAdminUI(false);
    return;
  }

  const session = sessionStorage.getItem('memo_admin_session');
  if (session) {
    try {
      const parsedSession = JSON.parse(session);
      const isServerVerified = await verifySuperAdminServer({
        requireAuthSession: Boolean(parsedSession && parsedSession.isSupabaseAuthSession)
      });
      if (!isServerVerified) {
        sessionStorage.removeItem('memo_admin_session');
        currentAdmin = null;
        window.currentAdmin = null;
        showAdminUI(false);
        return;
      }
      currentAdmin = parsedSession;
      window.currentAdmin = currentAdmin;
      const shouldPreserveTab = Boolean(window.currentActiveTab && window.currentActiveTab !== 'utama');
      showAdminUI(true, { preserveTab: shouldPreserveTab });
      loadAdminData();
    } catch (e) {
      sessionStorage.removeItem('memo_admin_session');
      currentAdmin = null;
      window.currentAdmin = null;
      showAdminUI(false);
    }
  }
}

function checkUrlIntercept() {
  if (window.DB_CONNECTED !== true) {
    return;
  }

  const urlParams = new URLSearchParams(window.location.search);
  const action = urlParams.get('action');

  if (action === 'delegasi') {
    if (!currentAdmin) {
      toggleModal('modalLoginAdmin', true);
      Swal.fire({
        title: 'Log Masuk Diperlukan',
        text: 'Sila log masuk menggunakan emel pengurusan anda untuk meneruskan tindakan delegasi maklumat ini.',
        icon: 'info',
        confirmButtonColor: '#4f46e5',
        confirmButtonText: 'Seterusnya',
        customClass: { popup: 'rounded-2xl', confirmButton: 'text-sm font-bold' }
      });
    }
    window.history.replaceState({}, document.title, window.location.pathname);
  }
}

async function handleLogin(e) {
  e.preventDefault();

  if (window.DB_CONNECTED !== true) {
    if (typeof window.showMessage === 'function') {
      window.showMessage(
        "Sistem sedang tergendala. Urusan log masuk tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.",
        "error"
      );
    }
    return;
  }

  const emailInput = document.getElementById('loginAdminEmail');
  const passInput = document.getElementById('loginAdminPassword');
  const errorDiv = document.getElementById('loginAdminError');
  const btn = document.getElementById('btnSubmitLogin');

  const email = emailInput ? emailInput.value.trim().toLowerCase() : '';
  const pass = passInput ? passInput.value.trim() : '';

  if (errorDiv) {
    errorDiv.classList.add('hidden');
    errorDiv.textContent = '';
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = '';
    const loader = document.createElement('div');
    loader.className = 'loader mr-2 border-white border-top-indigo-500';
    btn.appendChild(loader);
    btn.appendChild(document.createTextNode(' Sahkan...'));
  }

  try {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }

    if (typeof window.verifyDatabaseConnection === 'function') {
      const isDbAlive = await window.verifyDatabaseConnection({ timeoutMs: 10000, silent: true });
      if (!isDbAlive) {
        throw new Error("Tiada sambungan langsung pada pangkalan data. Log masuk tidak dibenarkan.");
      }
    } else if (window.DB_CONNECTED !== true) {
      throw new Error("Tiada sambungan langsung pada pangkalan data.");
    }

    const client = window._supabase;
    if (!client || typeof client.from !== 'function') {
      throw new Error("Klien pangkalan data belum sedia. Sila semak konfigurasi pelayan.");
    }

    let adminRecord = null;
    let isSupabaseAuthSession = false;

    if (client.auth && typeof client.auth.signInWithPassword === 'function') {
      const { data: authData, error: authError } = await client.auth.signInWithPassword({
        email: email,
        password: pass
      });

      if (!authError && authData && authData.user) {
        isSupabaseAuthSession = true;
        const { data: dbAdminRows, error: profileErr } = await client.rpc('get_authenticated_admin_profile');
        const dbAdmin = !profileErr && Array.isArray(dbAdminRows) ? dbAdminRows[0] : dbAdminRows;

        if (dbAdmin && dbAdmin.email) {
          adminRecord = dbAdmin;
        } else {
          if (client.auth && typeof client.auth.signOut === 'function') {
            await client.auth.signOut().catch(() => {});
          }
          throw new Error("Akaun pengguna ini tidak disenaraikan dalam kawalan akses pentadbir sistem.");
        }
      }
    }

    if (!adminRecord) {
      const { data: rpcRows, error: rpcError } = await client.rpc('verify_staff_login', {
        p_email: email,
        p_password: pass
      });

      if (rpcError) {
        const msgLower = String(rpcError.message || '').toLowerCase();
        if (msgLower.includes('fetch') || msgLower.includes('network') || msgLower.includes('timeout')) {
          if (typeof window.verifyDatabaseConnection === 'function') {
            await window.verifyDatabaseConnection({ silent: true });
          }
          throw new Error("Sambungan ke pangkalan data terputus semasa pengesahan.");
        }
        throw new Error("Emel atau Kata Laluan salah.");
      }

      const matched = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
      if (!matched || !matched.email) {
        throw new Error("Emel atau Kata Laluan salah.");
      }
      adminRecord = matched;
    }

    const normalizedRole = String(adminRecord.role || '').trim().toUpperCase();
    const isSystemAdmin = normalizedRole === 'SUPER ADMIN' || normalizedRole === 'ADMIN';
    const isManager = normalizedRole === 'TPPD' || normalizedRole === 'KETUA SEKTOR' || normalizedRole === 'KETUA UNIT';
    const isPerakam = normalizedRole === 'PERAKAM';

    let managerSektor = null;
    let managerUnit = null;

    if (isManager) {
      const { data: pData, error: pError } = await client
        .from('memo_pegawai')
        .select('sektor, unit')
        .ilike('emel_rasmi', email)
        .maybeSingle();

      if (!pError && pData) {
        managerSektor = pData.sektor;
        managerUnit = pData.unit;
      } else {
        throw new Error("Profil Sektor bagi Pengurus ini tidak dijumpai dalam pangkalan data pegawai. Sila kemaskini data pegawai terlebih dahulu.");
      }
    }

    currentAdmin = {
      id: adminRecord.id,
      email: adminRecord.email,
      role: adminRecord.role,
      isSystemAdmin,
      isManager,
      isPerakam,
      managerSektor,
      managerUnit,
      isSupabaseAuthSession
    };
    window.currentAdmin = currentAdmin;
    sessionStorage.setItem('memo_admin_session', JSON.stringify(currentAdmin));

    toggleModal('modalLoginAdmin', false);
    showAdminUI(true);
    loadAdminData();

    let welcomeMsg = `Selamat Datang, ${adminRecord.role}!`;
    if (currentAdmin.isManager) welcomeMsg = `Selamat Datang, ${managerUnit} (${managerSektor})`;
    if (currentAdmin.isPerakam) welcomeMsg = `Sesi Aktif: Mod Perakam Pendaftaran Surat (${adminRecord.email}).`;

    window.showMessage(welcomeMsg, 'success');
  } catch (err) {
    if (errorDiv) {
      errorDiv.textContent = err.message || "Ralat tidak diketahui.";
      errorDiv.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Log Masuk';
    }
  }
}

async function handleLogout() {
  if (isProcessingBatch || isProcessingTppdBatch) {
    window.showMessage("Sila tunggu sehingga proses pukal selesai.", "error");
    return;
  }

  try {
    const client = window._supabase;
    if (client && client.auth && typeof client.auth.signOut === 'function') {
      await client.auth.signOut();
    }
  } catch (err) {}

  sessionStorage.removeItem('memo_admin_session');
  cleanupLegacyLocalStorageAuth();
  currentAdmin = null;
  window.currentAdmin = null;
  showAdminUI(false);
  if (window.DB_CONNECTED === true && typeof window.switchTab === 'function') {
    window.switchTab('utama');
  }
  window.location.reload();
}

function showAdminUI(isLoggedIn, options = {}) {
  const btnLogin = document.getElementById('btnBukaLoginAdmin');
  const btnLogout = document.getElementById('btnLogKeluarAdmin');
  const tabAdmin = document.getElementById('tabBtnAdminPanel');
  const tabTppd = document.getElementById('tabBtnTppdPanel');
  const menuCardDaftar = document.getElementById('menuCardDaftar');

  if (window.DB_CONNECTED !== true) {
    if (btnLogin) btnLogin.classList.add('hidden');
    if (btnLogout) btnLogout.classList.add('hidden');
    if (tabAdmin) tabAdmin.classList.add('hidden');
    if (tabTppd) tabTppd.classList.add('hidden');
    if (menuCardDaftar) menuCardDaftar.classList.add('hidden');
    return;
  }

  if (isLoggedIn && currentAdmin) {
    if (btnLogin) btnLogin.classList.add('hidden');
    if (btnLogout) btnLogout.classList.remove('hidden');

    const preserveTab = Boolean(options && options.preserveTab);
    const activeTab = window.currentActiveTab || '';

    if (currentAdmin.isPerakam) {
      if (menuCardDaftar) menuCardDaftar.classList.remove('hidden');
      const allowedPerakamTabs = ['utama', 'daftar', 'analisis', 'kalendar', 'about'];
      const targetTab = preserveTab && allowedPerakamTabs.includes(activeTab) ? activeTab : 'daftar';
      window.switchTab(targetTab);
    } else if (currentAdmin.isManager) {
      if (tabTppd) tabTppd.classList.remove('hidden');
      if (tabAdmin) tabAdmin.classList.add('hidden');
      const allowedManagerTabs = ['utama', 'tppd', 'analisis', 'kalendar', 'about'];
      const targetTab = preserveTab && allowedManagerTabs.includes(activeTab) ? activeTab : 'tppd';
      window.switchTab(targetTab);
    } else if (currentAdmin.isSystemAdmin) {
      if (menuCardDaftar) menuCardDaftar.classList.remove('hidden');
      if (tabAdmin) tabAdmin.classList.remove('hidden');
      if (tabTppd) tabTppd.classList.remove('hidden');
      const allowedAdminTabs = ['utama', 'admin', 'tppd', 'daftar', 'analisis', 'kalendar', 'about'];
      const targetTab = preserveTab && allowedAdminTabs.includes(activeTab) ? activeTab : 'admin';
      window.switchTab(targetTab);
    }
  } else {
    if (btnLogin) btnLogin.classList.remove('hidden');
    if (btnLogout) btnLogout.classList.add('hidden');
    if (tabAdmin) tabAdmin.classList.add('hidden');
    if (tabTppd) tabTppd.classList.add('hidden');
    if (menuCardDaftar) menuCardDaftar.classList.add('hidden');
  }
}

async function loadAdminData() {
  if (window.DB_CONNECTED !== true) return;

  loadAdminPegawai();

  if (currentAdmin && currentAdmin.isManager) {
    if (typeof loadManagerMemo === 'function') loadManagerMemo();
  } else if (currentAdmin && currentAdmin.isSystemAdmin) {
    loadAdminMemo();
    loadAdminSistem();
    if (typeof loadManagerMemo === 'function') loadManagerMemo();
  }
}

function loadAdminMemo() {
  if (window.DB_CONNECTED !== true || !window.CacheService) return;

  window.CacheService.fetchSWR('memo_rekod', 'created_at', false, (data) => {
    if (window.DB_CONNECTED !== true || !data) return;
    const prevFieldMap = new Map();
    adminMemoData.forEach(m => {
      if (m && m.id !== undefined) {
        prevFieldMap.set(m.id, {
          tajuk: String(m.tajuk_program || ''),
          dari: String(m.dari || '')
        });
      }
    });
    const hasSpellFieldOrCountChange =
      data.length !== prevFieldMap.size ||
      data.some(m => {
        const prev = prevFieldMap.get(m.id);
        return (
          !prev ||
          prev.tajuk !== String(m.tajuk_program || '') ||
          prev.dari !== String(m.dari || '')
        );
      });

    adminMemoData = data;

    adminSortState.memo = { column: 'id', direction: 'desc' };

    filterAdminTable('memo', document.getElementById('adminSearchMemo')?.value || '');
    updateSortIcons('memo');
    if (hasSpellFieldOrCountChange) {
      scheduleSpellcheckRefresh(350);
    }
  });
}

function loadAdminPegawai() {
  if (window.DB_CONNECTED !== true || !window.CacheService) return;

  window.CacheService.fetchSWR('memo_pegawai', 'nama', true, (data) => {
    if (window.DB_CONNECTED !== true || !data) return;
    adminPegawaiData = data;

    if (currentAdmin && currentAdmin.isSystemAdmin) {
      adminSortState.pegawai = { column: 'nama', direction: 'asc' };
      filterAdminTable('pegawai', document.getElementById('adminSearchPegawai')?.value || '');
      updateSortIcons('pegawai');
    }
  });
}

async function loadAdminSistem() {
  if (window.DB_CONNECTED !== true) return;

  try {
    if (window.CacheService && typeof window.CacheService.getAll === 'function') {
      const cachedList = await window.CacheService.getAll('memo_admin', 'id', true);
      if (Array.isArray(cachedList) && cachedList.length > 0 && window.DB_CONNECTED === true) {
        adminSistemData = cachedList.map(item => ({
          id: item.id,
          email: item.email,
          role: item.role,
          created_at: item.created_at
        }));
        renderAdminSistemTable(adminSistemData);
      }
    }

    const client = window._supabase;
    if (!client || typeof client.rpc !== 'function') return;

    const { data, error } = await client.rpc('get_admin_list');
    if (error) {
      throw error;
    }

    const cleanList = (Array.isArray(data) ? data : []).map(item => ({
      id: item.id,
      email: item.email,
      role: item.role,
      created_at: item.created_at
    }));

    adminSistemData = cleanList;
    if (window.CacheService && typeof window.CacheService.setAll === 'function') {
      await window.CacheService.setAll('memo_admin', cleanList).catch(() => {});
    }
    renderAdminSistemTable(adminSistemData);
  } catch (err) {
    if (typeof window.showMessage === 'function') {
      window.showMessage("Gagal memuatkan senarai pentadbir sistem: " + (err.message || "Akses ditolak."), "error");
    }
  }
}

function renderAdminMemoTable(data) {
  const tbody = document.getElementById('adminTableMemoBody');
  if (!tbody) return;

  tbody.textContent = '';

  if (!data || data.length === 0) {
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = 5;
    emptyTd.className = 'p-4 text-center text-slate-500';
    emptyTd.textContent = 'Tiada rekod.';
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
    renderAdminMemoPagination(0);
    return;
  }

  const totalRecords = data.length;
  const totalPages = Math.ceil(totalRecords / ADMIN_MEMO_PAGE_SIZE) || 1;

  if (adminMemoCurrentPage > totalPages) adminMemoCurrentPage = totalPages;
  if (adminMemoCurrentPage < 1) adminMemoCurrentPage = 1;

  const startIndex = (adminMemoCurrentPage - 1) * ADMIN_MEMO_PAGE_SIZE;
  const pageRecords = data.slice(startIndex, startIndex + ADMIN_MEMO_PAGE_SIZE);

  const fragment = document.createDocumentFragment();

  pageRecords.forEach(row => {
    const hasCalendar = !!row.calendar_event_id;

    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50 transition-colors';

    const tdId = document.createElement('td');
    tdId.className = 'p-2 border-b text-[11px] font-mono text-slate-400 align-top';
    tdId.textContent = '#' + (row.id ?? '');
    tr.appendChild(tdId);

    const tdRef = document.createElement('td');
    tdRef.className = 'p-2 border-b align-top';
    const divNoRuj = document.createElement('div');
    divNoRuj.className = 'font-bold text-slate-700 uppercase text-[11px] md:text-xs';
    divNoRuj.textContent = row.no_rujukan || 'TIADA';
    const divTajuk = document.createElement('div');
    divTajuk.className = 'text-[10px] text-slate-500 mt-0.5 uppercase';
    divTajuk.textContent = row.tajuk_program || '';
    tdRef.appendChild(divNoRuj);
    tdRef.appendChild(divTajuk);
    tr.appendChild(tdRef);

    const tdDate = document.createElement('td');
    tdDate.className = 'p-2 border-b align-top';
    const divTarikh = document.createElement('div');
    divTarikh.className = 'font-semibold text-slate-700 text-[11px]';
    divTarikh.textContent = row.tarikh_terima || '';
    const divMasa = document.createElement('div');
    divMasa.className = 'text-[10px] text-indigo-600 font-bold mt-0.5';
    divMasa.textContent = row.masa_rekod || '-';
    tdDate.appendChild(divTarikh);
    tdDate.appendChild(divMasa);
    tr.appendChild(tdDate);

    const tdCal = document.createElement('td');
    tdCal.className = 'p-2 border-b text-center align-top';
    const btnCal = document.createElement('button');
    if (hasCalendar) {
      btnCal.className = 'text-red-500 hover:text-red-700 text-[10px] font-bold bg-red-50 hover:bg-red-100 px-2 py-1.5 rounded transition-colors flex items-center justify-center mx-auto w-24';
      btnCal.appendChild(createAdminSvgIcon('M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16', 'w-3 h-3 mr-1'));
      btnCal.appendChild(document.createTextNode(' Padam Kalendar'));
      btnCal.addEventListener('click', () => {
        if (typeof window.removeSingleCalendar === 'function') {
          window.removeSingleCalendar(row.id);
        }
      });
    } else {
      btnCal.className = 'text-emerald-600 hover:text-emerald-800 text-[10px] font-bold bg-emerald-50 hover:bg-emerald-100 px-2 py-1.5 rounded transition-colors flex items-center justify-center mx-auto w-24';
      btnCal.appendChild(createAdminSvgIcon('M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15', 'w-3 h-3 mr-1'));
      btnCal.appendChild(document.createTextNode(' Segerak Kalendar'));
      btnCal.addEventListener('click', () => {
        if (typeof window.syncSingleCalendar === 'function') {
          window.syncSingleCalendar(row.id);
        }
      });
    }
    tdCal.appendChild(btnCal);
    tr.appendChild(tdCal);

    const tdAction = document.createElement('td');
    tdAction.className = 'p-2 border-b text-center align-top space-x-2';
    const btnEdit = document.createElement('button');
    btnEdit.className = 'text-indigo-600 hover:text-indigo-900 font-bold text-[10px] uppercase tracking-wider bg-slate-100 px-2 py-1 rounded';
    btnEdit.textContent = 'Edit';
    btnEdit.addEventListener('click', () => {
      if (typeof window.editMemo === 'function') {
        window.editMemo(row.id);
      }
    });

    const btnDelete = document.createElement('button');
    btnDelete.className = 'text-slate-400 hover:text-red-600 font-bold text-[10px] uppercase tracking-wider bg-slate-100 px-2 py-1 rounded mt-1 md:mt-0';
    btnDelete.textContent = 'Padam';
    btnDelete.addEventListener('click', () => {
      if (typeof window.deleteMemo === 'function') {
        window.deleteMemo(row.id);
      }
    });

    tdAction.appendChild(btnEdit);
    tdAction.appendChild(btnDelete);
    tr.appendChild(tdAction);

    fragment.appendChild(tr);
  });

  tbody.appendChild(fragment);
  renderAdminMemoPagination(totalRecords);
}

function buildPaginationInfoElement(startRecord, endRecord, totalRecords, currentPage, totalPages, entityLabel) {
  const textDiv = document.createElement('div');
  textDiv.className = 'text-slate-500 font-medium text-center sm:text-left';

  const spanStart = document.createElement('span');
  spanStart.className = 'font-bold text-slate-700';
  spanStart.textContent = String(startRecord);

  const spanEnd = document.createElement('span');
  spanEnd.className = 'font-bold text-slate-700';
  spanEnd.textContent = String(endRecord);

  const spanTotal = document.createElement('span');
  spanTotal.className = 'font-bold text-slate-700';
  spanTotal.textContent = String(totalRecords);

  const spanPage = document.createElement('span');
  spanPage.className = 'font-bold text-indigo-600';
  spanPage.textContent = String(currentPage);

  textDiv.appendChild(document.createTextNode('Menunjukkan '));
  textDiv.appendChild(spanStart);
  textDiv.appendChild(document.createTextNode(' - '));
  textDiv.appendChild(spanEnd);
  textDiv.appendChild(document.createTextNode(' daripada '));
  textDiv.appendChild(spanTotal);
  textDiv.appendChild(document.createTextNode(` ${entityLabel} (Halaman `));
  textDiv.appendChild(spanPage);
  textDiv.appendChild(document.createTextNode(`/${totalPages})`));

  return textDiv;
}

function renderAdminMemoPagination(totalRecords) {
  let container = document.getElementById('adminMemoPagination');

  if (!container) {
    const tbody = document.getElementById('adminTableMemoBody');
    const scrollContainer = tbody ? tbody.closest('.overflow-x-auto') : null;
    if (scrollContainer && scrollContainer.parentNode) {
      container = document.createElement('div');
      container.id = 'adminMemoPagination';
      container.className = 'p-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs';
      scrollContainer.parentNode.insertBefore(container, scrollContainer.nextSibling);
    }
  }

  if (!container) return;

  if (totalRecords === 0) {
    container.textContent = '';
    container.classList.add('hidden');
    return;
  }

  container.classList.remove('hidden');

  const totalPages = Math.ceil(totalRecords / ADMIN_MEMO_PAGE_SIZE) || 1;
  const startRecord = (adminMemoCurrentPage - 1) * ADMIN_MEMO_PAGE_SIZE + 1;
  const endRecord = Math.min(adminMemoCurrentPage * ADMIN_MEMO_PAGE_SIZE, totalRecords);

  const isPrevDisabled = adminMemoCurrentPage <= 1;
  const isNextDisabled = adminMemoCurrentPage >= totalPages;

  container.textContent = '';

  const textDiv = buildPaginationInfoElement(startRecord, endRecord, totalRecords, adminMemoCurrentPage, totalPages, 'memo');

  const btnsDiv = document.createElement('div');
  btnsDiv.className = 'flex items-center space-x-2';

  const btnPrev = document.createElement('button');
  btnPrev.type = 'button';
  btnPrev.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 transition-colors flex items-center shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white';
  btnPrev.disabled = isPrevDisabled;
  btnPrev.appendChild(createAdminSvgIcon('M15 19l-7-7 7-7', 'w-4 h-4 mr-1'));
  btnPrev.appendChild(document.createTextNode(' Sebelumnya'));
  btnPrev.addEventListener('click', () => window.changeAdminMemoPage(adminMemoCurrentPage - 1));

  const btnNext = document.createElement('button');
  btnNext.type = 'button';
  btnNext.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 transition-colors flex items-center shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white';
  btnNext.disabled = isNextDisabled;
  btnNext.appendChild(document.createTextNode('Seterusnya '));
  btnNext.appendChild(createAdminSvgIcon('M9 5l7 7-7 7', 'w-4 h-4 ml-1'));
  btnNext.addEventListener('click', () => window.changeAdminMemoPage(adminMemoCurrentPage + 1));

  btnsDiv.appendChild(btnPrev);
  btnsDiv.appendChild(btnNext);

  container.appendChild(textDiv);
  container.appendChild(btnsDiv);
}

window.changeAdminMemoPage = function(targetPage) {
  if (window.DB_CONNECTED !== true) return;
  const totalPages = Math.ceil(currentFilteredAdminMemo.length / ADMIN_MEMO_PAGE_SIZE) || 1;
  if (targetPage < 1 || targetPage > totalPages) return;
  adminMemoCurrentPage = targetPage;
  renderAdminMemoTable(currentFilteredAdminMemo);

  const tbody = document.getElementById('adminTableMemoBody');
  if (tbody) {
    const scrollContainer = tbody.closest('.overflow-x-auto');
    if (scrollContainer) scrollContainer.scrollTop = 0;
  }
};

function renderAdminPegawaiTable(data) {
  const tbody = document.getElementById('adminTablePegawaiBody');
  if (!tbody) return;

  tbody.textContent = '';

  if (!data || data.length === 0) {
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = 4;
    emptyTd.className = 'p-4 text-center text-slate-500';
    emptyTd.textContent = 'Tiada rekod.';
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
    renderAdminPegawaiPagination(0);
    return;
  }

  const totalRecords = data.length;
  const totalPages = Math.ceil(totalRecords / ADMIN_PEGAWAI_PAGE_SIZE) || 1;

  if (adminPegawaiCurrentPage > totalPages) adminPegawaiCurrentPage = totalPages;
  if (adminPegawaiCurrentPage < 1) adminPegawaiCurrentPage = 1;

  const startIndex = (adminPegawaiCurrentPage - 1) * ADMIN_PEGAWAI_PAGE_SIZE;
  const pageRecords = data.slice(startIndex, startIndex + ADMIN_PEGAWAI_PAGE_SIZE);

  const fragment = document.createDocumentFragment();

  pageRecords.forEach(row => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50 transition-colors';

    const tdNama = document.createElement('td');
    tdNama.className = 'p-2 border-b font-bold text-slate-700 uppercase text-[11px] md:text-xs';
    tdNama.textContent = row.nama || '-';
    tr.appendChild(tdNama);

    const tdSektor = document.createElement('td');
    tdSektor.className = 'p-2 border-b text-[10px] md:text-[11px]';
    const divSektor = document.createElement('div');
    divSektor.className = 'font-semibold text-indigo-600 uppercase';
    divSektor.textContent = row.sektor || '-';
    const divUnit = document.createElement('div');
    divUnit.className = 'text-slate-500 uppercase';
    divUnit.textContent = row.unit || '-';
    tdSektor.appendChild(divSektor);
    tdSektor.appendChild(divUnit);
    tr.appendChild(tdSektor);

    const tdEmel = document.createElement('td');
    tdEmel.className = 'p-2 border-b text-slate-600 text-[11px]';
    tdEmel.textContent = row.emel_rasmi || '-';
    tr.appendChild(tdEmel);

    const tdAksi = document.createElement('td');
    tdAksi.className = 'p-2 border-b text-center space-x-2';

    const btnEdit = document.createElement('button');
    btnEdit.className = 'text-indigo-600 hover:text-indigo-900 font-bold text-xs';
    btnEdit.textContent = 'Edit';
    btnEdit.addEventListener('click', () => {
      if (typeof window.editPegawai === 'function') {
        window.editPegawai(row.id);
      }
    });

    const btnPadam = document.createElement('button');
    btnPadam.className = 'text-red-500 hover:text-red-700 font-bold text-xs';
    btnPadam.textContent = 'Padam';
    btnPadam.addEventListener('click', () => {
      if (typeof window.deletePegawai === 'function') {
        window.deletePegawai(row.id);
      }
    });

    tdAksi.appendChild(btnEdit);
    tdAksi.appendChild(btnPadam);
    tr.appendChild(tdAksi);

    fragment.appendChild(tr);
  });

  tbody.appendChild(fragment);
  renderAdminPegawaiPagination(totalRecords);
}

function renderAdminPegawaiPagination(totalRecords) {
  let container = document.getElementById('adminPegawaiPagination');

  if (!container) {
    const tbody = document.getElementById('adminTablePegawaiBody');
    const scrollContainer = tbody ? tbody.closest('.overflow-x-auto') : null;
    if (scrollContainer && scrollContainer.parentNode) {
      container = document.createElement('div');
      container.id = 'adminPegawaiPagination';
      container.className = 'p-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs';
      scrollContainer.parentNode.insertBefore(container, scrollContainer.nextSibling);
    }
  }

  if (!container) return;

  if (totalRecords === 0) {
    container.textContent = '';
    container.classList.add('hidden');
    return;
  }

  container.classList.remove('hidden');

  const totalPages = Math.ceil(totalRecords / ADMIN_PEGAWAI_PAGE_SIZE) || 1;
  const startRecord = (adminPegawaiCurrentPage - 1) * ADMIN_PEGAWAI_PAGE_SIZE + 1;
  const endRecord = Math.min(adminPegawaiCurrentPage * ADMIN_PEGAWAI_PAGE_SIZE, totalRecords);

  const isPrevDisabled = adminPegawaiCurrentPage <= 1;
  const isNextDisabled = adminPegawaiCurrentPage >= totalPages;

  container.textContent = '';

  const textDiv = buildPaginationInfoElement(startRecord, endRecord, totalRecords, adminPegawaiCurrentPage, totalPages, 'pegawai');

  const btnsDiv = document.createElement('div');
  btnsDiv.className = 'flex items-center space-x-2';

  const btnPrev = document.createElement('button');
  btnPrev.type = 'button';
  btnPrev.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 transition-colors flex items-center shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white';
  btnPrev.disabled = isPrevDisabled;
  btnPrev.appendChild(createAdminSvgIcon('M15 19l-7-7 7-7', 'w-4 h-4 mr-1'));
  btnPrev.appendChild(document.createTextNode(' Sebelumnya'));
  btnPrev.addEventListener('click', () => window.changeAdminPegawaiPage(adminPegawaiCurrentPage - 1));

  const btnNext = document.createElement('button');
  btnNext.type = 'button';
  btnNext.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 transition-colors flex items-center shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white';
  btnNext.disabled = isNextDisabled;
  btnNext.appendChild(document.createTextNode('Seterusnya '));
  btnNext.appendChild(createAdminSvgIcon('M9 5l7 7-7 7', 'w-4 h-4 ml-1'));
  btnNext.addEventListener('click', () => window.changeAdminPegawaiPage(adminPegawaiCurrentPage + 1));

  btnsDiv.appendChild(btnPrev);
  btnsDiv.appendChild(btnNext);

  container.appendChild(textDiv);
  container.appendChild(btnsDiv);
}

window.changeAdminPegawaiPage = function(targetPage) {
  if (window.DB_CONNECTED !== true) return;
  const totalPages = Math.ceil(currentFilteredAdminPegawai.length / ADMIN_PEGAWAI_PAGE_SIZE) || 1;
  if (targetPage < 1 || targetPage > totalPages) return;
  adminPegawaiCurrentPage = targetPage;
  renderAdminPegawaiTable(currentFilteredAdminPegawai);

  const tbody = document.getElementById('adminTablePegawaiBody');
  if (tbody) {
    const scrollContainer = tbody.closest('.overflow-x-auto');
    if (scrollContainer) scrollContainer.scrollTop = 0;
  }
};

function renderAdminSistemTable(data) {
  const tbody = document.getElementById('adminTableSistemBody');
  if (!tbody) return;

  tbody.textContent = '';

  if (!data || data.length === 0) {
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = 4;
    emptyTd.className = 'p-4 text-center text-slate-500';
    emptyTd.textContent = 'Tiada rekod.';
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
    return;
  }

  const fragment = document.createDocumentFragment();

  data.forEach(row => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50 transition-colors';

    const tdId = document.createElement('td');
    tdId.className = 'p-2 border-b text-slate-400 text-[11px]';
    tdId.textContent = '#' + (row.id ?? '');
    tr.appendChild(tdId);

    const tdEmail = document.createElement('td');
    tdEmail.className = 'p-2 border-b font-medium text-xs';
    tdEmail.textContent = row.email || '-';
    tr.appendChild(tdEmail);

    const tdRole = document.createElement('td');
    tdRole.className = 'p-2 border-b';
    const spanRole = document.createElement('span');
    const role = String(row.role || '').toUpperCase();
    let badgeClass = 'bg-slate-100 text-slate-600';
    if (role === 'SUPER ADMIN') {
      badgeClass = 'bg-purple-100 text-purple-700';
    } else if (role === 'TPPD') {
      badgeClass = 'bg-indigo-100 text-indigo-700';
    } else if (role === 'PERAKAM') {
      badgeClass = 'bg-amber-100 text-amber-700';
    }
    spanRole.className = `px-2 py-0.5 ${badgeClass} text-[10px] font-bold rounded`;
    spanRole.textContent = role || '-';
    tdRole.appendChild(spanRole);
    tr.appendChild(tdRole);

    const tdAksi = document.createElement('td');
    tdAksi.className = 'p-2 border-b text-center';
    if (role !== 'SUPER ADMIN') {
      const btnGugur = document.createElement('button');
      btnGugur.className = 'text-red-500 hover:text-red-700 font-bold text-[11px]';
      btnGugur.textContent = 'Gugurkan';
      btnGugur.addEventListener('click', () => {
        if (typeof window.deleteAdmin === 'function') {
          window.deleteAdmin(row.id);
        }
      });
      tdAksi.appendChild(btnGugur);
    } else {
      const spanNoAction = document.createElement('span');
      spanNoAction.className = 'text-[10px] text-slate-300 italic';
      spanNoAction.textContent = 'Tiada Tindakan';
      tdAksi.appendChild(spanNoAction);
    }
    tr.appendChild(tdAksi);

    fragment.appendChild(tr);
  });

  tbody.appendChild(fragment);
}

function switchAdminSection(section) {
  document.querySelectorAll('.admin-section').forEach(s => s.classList.add('hidden'));
  document.querySelectorAll('.admin-sub-tab').forEach(t => {
    t.classList.remove('bg-indigo-100', 'text-indigo-700');
    t.classList.add('text-slate-600');
  });

  const targetSection = 'adminSection' + section.charAt(0).toUpperCase() + section.slice(1);
  const targetBtn = 'subTabBtn' + section.charAt(0).toUpperCase() + section.slice(1);

  const div = document.getElementById(targetSection);
  const btn = document.getElementById(targetBtn);
  if (div) {
    div.classList.remove('hidden');
    div.classList.add('fade-in-panel');
  }
  if (btn) {
    btn.classList.add('bg-indigo-100', 'text-indigo-700');
    btn.classList.remove('text-slate-600');
  }
  if (section === 'ejaan' && typeof window.initSpellcheckAdmin === 'function') {
    window.initSpellcheckAdmin();
  }
}

window.handleSort = function(type, column) {
  const state = adminSortState[type];

  let newDirection = 'asc';
  if (state.column === column) {
    newDirection = state.direction === 'asc' ? 'desc' : 'asc';
  }

  adminSortState[type] = { column: column, direction: newDirection };
  const dataArray = type === 'memo' ? adminMemoData : adminPegawaiData;

  dataArray.sort((a, b) => {
    let valA = a[column];
    let valB = b[column];

    if (valA === null || valA === undefined) valA = "";
    if (valB === null || valB === undefined) valB = "";

    if (typeof valA === 'number' && typeof valB === 'number') {
      return newDirection === 'asc' ? valA - valB : valB - valA;
    }

    valA = valA.toString().toLowerCase();
    valB = valB.toString().toLowerCase();

    if (valA < valB) return newDirection === 'asc' ? -1 : 1;
    if (valA > valB) return newDirection === 'asc' ? 1 : -1;
    return 0;
  });

  const searchInputId = type === 'memo' ? 'adminSearchMemo' : 'adminSearchPegawai';
  const currentQuery = document.getElementById(searchInputId)?.value || '';

  if (type === 'memo') adminMemoCurrentPage = 1;
  if (type === 'pegawai') adminPegawaiCurrentPage = 1;

  filterAdminTable(type, currentQuery);
  updateSortIcons(type);
};

function updateSortIcons(type) {
  const allIcons = document.querySelectorAll(`[id^="sort-${type}-"]`);
  allIcons.forEach(icon => {
    icon.textContent = '';
  });

  const state = adminSortState[type];
  const activeIconContainer = document.getElementById(`sort-${type}-${state.column}`);

  if (activeIconContainer) {
    const pathD = state.direction === 'asc' ? 'M5 15l7-7 7 7' : 'M19 9l-7 7-7-7';
    activeIconContainer.appendChild(createAdminSvgIcon(pathD, 'w-4 h-4 text-indigo-600 inline'));
  }
}

function filterAdminTable(type, query) {
  const q = (query || '').toLowerCase();
  if (type === 'memo') {
    const filtered = adminMemoData.filter(m =>
      (m.tajuk_program && m.tajuk_program.toLowerCase().includes(q)) ||
      (m.no_rujukan && m.no_rujukan.toLowerCase().includes(q)) ||
      (m.no_tambahan && m.no_tambahan.toLowerCase().includes(q)) ||
      (m.dari && m.dari.toLowerCase().includes(q)) ||
      (m.sektor && m.sektor.toLowerCase().includes(q)) ||
      (m.nama_penerima && m.nama_penerima.toLowerCase().includes(q))
    );
    currentFilteredAdminMemo = filtered;
    renderAdminMemoTable(filtered);
  } else if (type === 'pegawai') {
    const filtered = adminPegawaiData.filter(p =>
      (p.nama && p.nama.toLowerCase().includes(q)) ||
      (p.sektor && p.sektor.toLowerCase().includes(q)) ||
      (p.unit && p.unit.toLowerCase().includes(q)) ||
      (p.emel_rasmi && p.emel_rasmi.toLowerCase().includes(q))
    );
    currentFilteredAdminPegawai = filtered;
    renderAdminPegawaiTable(filtered);
  }
}

window.handleAdminRealtimeUpdate = function(tableName, payload) {
  if (window.DB_CONNECTED !== true) return;
  if (!payload || !payload.eventType) return;

  if (tableName === 'memo_rekod') {
    let shouldRefreshSpellcheck = false;
    if (payload.eventType === 'INSERT' && payload.new) {
      if (!adminMemoData.some(m => m.id === payload.new.id)) {
        adminMemoData.unshift(payload.new);
        shouldRefreshSpellcheck = Boolean(payload.new.tajuk_program || payload.new.dari);
      }
    } else if (payload.eventType === 'UPDATE' && payload.new) {
      const idx = adminMemoData.findIndex(m => m.id === payload.new.id);
      if (idx !== -1) {
        const prevTitle = String(adminMemoData[idx].tajuk_program || '');
        const nextTitle = String(payload.new.tajuk_program || '');
        const prevDari = String(adminMemoData[idx].dari || '');
        const nextDari = String(payload.new.dari || '');
        adminMemoData[idx] = payload.new;
        shouldRefreshSpellcheck = prevTitle !== nextTitle || prevDari !== nextDari;
      } else {
        adminMemoData.unshift(payload.new);
        shouldRefreshSpellcheck = Boolean(payload.new.tajuk_program || payload.new.dari);
      }
    } else if (payload.eventType === 'DELETE') {
      const targetId = payload.old ? payload.old.id : payload.id;
      if (targetId) {
        adminMemoData = adminMemoData.filter(m => m.id !== targetId);
        shouldRefreshSpellcheck = true;
      }
    }

    filterAdminTable('memo', document.getElementById('adminSearchMemo')?.value || '');
    if (shouldRefreshSpellcheck) {
      scheduleSpellcheckRefresh(350);
    }
  } else if (tableName === 'memo_pegawai') {
    if (payload.eventType === 'INSERT' && payload.new) {
      if (!adminPegawaiData.some(p => p.id === payload.new.id)) {
        adminPegawaiData.push(payload.new);
      }
    } else if (payload.eventType === 'UPDATE' && payload.new) {
      const idx = adminPegawaiData.findIndex(p => p.id === payload.new.id);
      if (idx !== -1) adminPegawaiData[idx] = payload.new;
      else adminPegawaiData.push(payload.new);
    } else if (payload.eventType === 'DELETE') {
      const targetId = payload.old ? payload.old.id : payload.id;
      if (targetId) adminPegawaiData = adminPegawaiData.filter(p => p.id !== targetId);
    }

    filterAdminTable('pegawai', document.getElementById('adminSearchPegawai')?.value || '');
  } else if (tableName === 'memo_admin') {
    if (payload.eventType === 'INSERT' && payload.new) {
      const cleanNew = { id: payload.new.id, email: payload.new.email, role: payload.new.role, created_at: payload.new.created_at };
      if (!adminSistemData.some(a => a.id === cleanNew.id)) {
        adminSistemData.push(cleanNew);
      }
    } else if (payload.eventType === 'UPDATE' && payload.new) {
      const cleanUpdated = { id: payload.new.id, email: payload.new.email, role: payload.new.role, created_at: payload.new.created_at };
      const idx = adminSistemData.findIndex(a => a.id === payload.new.id);
      if (idx !== -1) adminSistemData[idx] = cleanUpdated;
    } else if (payload.eventType === 'DELETE') {
      const targetId = payload.old ? payload.old.id : payload.id;
      if (targetId) adminSistemData = adminSistemData.filter(a => a.id !== targetId);
    }
    renderAdminSistemTable(adminSistemData);
  }
};

function toggleModal(id, show) {
  const m = document.getElementById(id);
  if (!m) return;
  if (show) {
    if (window.DB_CONNECTED !== true) return;
    m.classList.remove('hidden');
  } else {
    m.classList.add('hidden');
  }
}

window.toggleModal = toggleModal;
window.showAdminUI = showAdminUI;
window.loadAdminData = loadAdminData;
window.loadAdminMemo = loadAdminMemo;
window.loadAdminPegawai = loadAdminPegawai;
window.loadAdminSistem = loadAdminSistem;
window.checkAdminSession = checkAdminSession;
window.verifySuperAdminServer = verifySuperAdminServer;
window.getAuthenticatedAdmin = verifySuperAdminServer;