var groupedData = window.groupedData || {};
var globalPegawaiFlat = window.globalPegawaiFlat || [];
var allRecords = window.allRecords || [];
var currentFilteredRecords = window.currentFilteredRecords || [];
var globalSelected = new Map();
var isSubmittingForm = false;
var publicSpellSessionIgnored = new Set();
var publicDariSpellSessionIgnored = new Set();
window.currentActiveTab = window.currentActiveTab || 'utama';

function debouncePublic(fn, delay = 250) {
  let timer = null;
  return function(...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn.apply(this, args);
    }, delay);
  };
}

document.addEventListener('DOMContentLoaded', () => {
  if (window.__appPublicInitialized) {
    return;
  }
  window.__appPublicInitialized = true;

  const yearElem = document.getElementById('currentYear');
  if (yearElem) yearElem.textContent = new Date().getFullYear();

  setupEventListeners();
  loadPublicPegawaiData();
  switchTab('utama');
});

async function loadPublicPegawaiData() {
  if (!window.CacheService) {
    return;
  }

  try {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
  } catch (err) {
    return;
  }

  if (window.DB_CONNECTED !== true) {
    return;
  }

  window.CacheService.fetchSWR('memo_pegawai', 'sektor', true, (data) => {
    if (window.DB_CONNECTED !== true) return;
    if (!data || data.length === 0) return;

    processPegawai(data);
    populateSektor();
  });
}

function setupEventListeners() {
  document.getElementById('tabBtnAdminPanel')?.addEventListener('click', () => switchTab('admin'));
  document.getElementById('tabBtnTppdPanel')?.addEventListener('click', () => switchTab('tppd'));

  document.getElementById('sektor')?.addEventListener('change', populateUnit);
  document.getElementById('unit')?.addEventListener('change', populateNama);

  const debouncedCarianDaftar = debouncePublic((e) => window.handleCarianDaftar(e), 250);
  document.getElementById('carianPegawaiUtama')?.addEventListener('input', debouncedCarianDaftar);

  document.getElementById('salinanSurat')?.addEventListener('change', function() { handleEarlyUpload(this); });
  document.getElementById('resetFileBtn')?.addEventListener('click', resetFileUpload);

  const tajukInput = document.getElementById('tajukProgram');
  if (tajukInput) {
    const debouncedTajukAssist = debouncePublic(() => {
      evaluatePublicTajukSpelling();
    }, 120);
    tajukInput.addEventListener('focus', () => {
      if (window.SpellcheckEngine && typeof window.SpellcheckEngine.ensureReady === 'function') {
        window.SpellcheckEngine.ensureReady().then(() => evaluatePublicTajukSpelling());
      } else {
        evaluatePublicTajukSpelling();
      }
    });
    tajukInput.addEventListener('input', debouncedTajukAssist);
    tajukInput.addEventListener('keyup', (ev) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
        evaluatePublicTajukSpelling();
      }
    });
    tajukInput.addEventListener('click', () => {
      evaluatePublicTajukSpelling();
    });
    tajukInput.addEventListener('blur', () => {
      evaluatePublicTajukSpelling(true);
    });
  }
  const dariInput = document.getElementById('dari');
  if (dariInput) {
    const debouncedDariAssist = debouncePublic(() => {
      evaluatePublicDariSpelling();
    }, 120);
    dariInput.addEventListener('focus', () => {
      if (!isSuperAdminSpellcheckAllowed()) return;
      if (window.SpellcheckEngine && typeof window.SpellcheckEngine.ensureReady === 'function') {
        window.SpellcheckEngine.ensureReady().then(() => evaluatePublicDariSpelling());
      } else {
        evaluatePublicDariSpelling();
      }
    });
    dariInput.addEventListener('input', debouncedDariAssist);
    dariInput.addEventListener('keyup', (ev) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
        evaluatePublicDariSpelling();
      }
    });
    dariInput.addEventListener('click', () => {
      evaluatePublicDariSpelling();
    });
    dariInput.addEventListener('blur', () => {
      evaluatePublicDariSpelling(true);
    });
  }
  window.addEventListener('spellcheckDictionaryUpdated', () => {
    const tabDaftar = document.getElementById('tabDaftar');
    if (tabDaftar && !tabDaftar.classList.contains('hidden')) {
      evaluatePublicTajukSpelling();
      evaluatePublicDariSpelling();
    }
  });

  document.getElementById('mainForm')?.addEventListener('submit', handleFormSubmit);

  const debouncedFilterTable = debouncePublic(() => { if (typeof filterTable === 'function') filterTable(); }, 250);
  document.getElementById('searchInput')?.addEventListener('input', debouncedFilterTable);
  document.getElementById('filterStatus')?.addEventListener('change', filterTable);
  document.getElementById('filterSektor')?.addEventListener('change', filterTable);
  document.getElementById('filterUnit')?.addEventListener('change', filterTable);
  document.getElementById('filterBulan')?.addEventListener('change', filterTable);
  document.getElementById('filterTarikh')?.addEventListener('change', filterTable);
  document.getElementById('btnResetFilter')?.addEventListener('click', resetAnalisisFilters);

  document.addEventListener('click', (e) => {
    const inputUtama = document.getElementById('carianPegawaiUtama');
    const dropUtama = document.getElementById('dropdownCarianUtama');
    if (dropUtama && inputUtama && !dropUtama.contains(e.target) && e.target !== inputUtama) {
      dropUtama.classList.add('hidden');
    }
  });

  window.addEventListener('dbConnectionStateChanged', (event) => {
    const isConnected = Boolean(event && event.detail && event.detail.connected);
    const submitBtn = document.getElementById('submitBtn');
    const fileInput = document.getElementById('salinanSurat');

    if (!isConnected) {
      if (submitBtn) submitBtn.disabled = true;
      if (fileInput) fileInput.disabled = true;
    } else {
      if (submitBtn && !isSubmittingForm) submitBtn.disabled = false;
      const hiddenUrlInput = document.getElementById('uploadedFileUrl');
      if (fileInput && (!hiddenUrlInput || !hiddenUrlInput.value)) {
        fileInput.disabled = false;
      }
      if (!Array.isArray(globalPegawaiFlat) || globalPegawaiFlat.length === 0) {
        loadPublicPegawaiData();
      }
    }
  });
}

window.isManagerRole = function(unitName) {
  if (!unitName) return false;
  const u = unitName.toUpperCase();
  return u === 'TPPD' || u === 'KETUA SEKTOR' || u.startsWith('KETUA UNIT');
};

window.switchTab = function(tabName) {
  if (window.DB_CONNECTED !== true) {
    if (typeof window.setDatabaseConnectionState === 'function' && window.DB_CONNECTION_ERROR) {
      window.setDatabaseConnectionState(false, window.DB_CONNECTION_ERROR);
    }
    if (tabName !== 'utama' && typeof window.showMessage === 'function') {
      window.showMessage(
        "Sistem sedang tergendala dan dalam proses kemaskini. Semua urusan input dan semakan tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.",
        "error"
      );
    }
    return;
  }

  if (['daftar', 'admin', 'tppd'].includes(tabName)) {
    const sessionStr = sessionStorage.getItem('memo_admin_session');
    const adminData = sessionStr ? JSON.parse(sessionStr) : null;

    if (tabName === 'daftar') {
      if (!adminData || (!adminData.isPerakam && !adminData.isSystemAdmin)) {
        if (window.showMessage) window.showMessage("Akses Ditolak: Modul ini terhad kepada profil PERAKAM dan PENTADBIR sahaja.", "error");
        return;
      }
    }

    if (tabName === 'admin') {
      if (!adminData || !adminData.isSystemAdmin) {
        if (window.showMessage) window.showMessage("Akses Ditolak: Modul ini terhad kepada profil PENTADBIR (System Admin) sahaja.", "error");
        return;
      }
    }

    if (tabName === 'tppd') {
      if (!adminData || (!adminData.isManager && !adminData.isSystemAdmin)) {
        if (window.showMessage) window.showMessage("Akses Ditolak: Modul ini terhad kepada hierarki PENGURUSAN atau PENTADBIR SISTEM sahaja.", "error");
        return;
      }
    }
  }

  const tabs = ['utama', 'daftar', 'analisis', 'kalendar', 'admin', 'about', 'tppd'];

  tabs.forEach(t => {
    const divId = t === 'admin' ? 'tabAdmin' : (t === 'tppd' ? 'tabTppd' : 'tab' + t.charAt(0).toUpperCase() + t.slice(1));
    const tabDiv = document.getElementById(divId);

    if (!tabDiv) return;

    if (t === tabName) {
      tabDiv.classList.remove('hidden');
      tabDiv.classList.add('fade-in-panel');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      tabDiv.classList.add('hidden');
    }
  });

  if (tabs.includes(tabName)) {
    window.currentActiveTab = tabName;
  }

  const tabBtnAdmin = document.getElementById('tabBtnAdminPanel');
  if (tabBtnAdmin) {
    if (tabName === 'admin') {
      tabBtnAdmin.classList.add('border-red-600', 'text-red-700');
      tabBtnAdmin.classList.remove('border-transparent', 'text-red-500');
    } else {
      tabBtnAdmin.classList.remove('border-red-600', 'text-red-700');
      tabBtnAdmin.classList.add('border-transparent', 'text-red-500');
    }
  }

  const tabBtnTppd = document.getElementById('tabBtnTppdPanel');
  if (tabBtnTppd) {
    if (tabName === 'tppd') {
      tabBtnTppd.classList.add('border-indigo-600', 'text-indigo-800');
      tabBtnTppd.classList.remove('border-transparent', 'text-indigo-600');
    } else {
      tabBtnTppd.classList.remove('border-indigo-600', 'text-indigo-800');
      tabBtnTppd.classList.add('border-transparent', 'text-indigo-600');
    }
  }

  if (tabName === 'daftar') {
    if (window.SpellcheckEngine) {
      if (typeof window.SpellcheckEngine.ensureReady === 'function') {
        window.SpellcheckEngine.ensureReady().then(() => {
          evaluatePublicTajukSpelling();
          evaluatePublicDariSpelling();
        });
      } else if (
        typeof window.SpellcheckEngine.isDictionaryLoaded === 'function' &&
        !window.SpellcheckEngine.isDictionaryLoaded() &&
        typeof window.SpellcheckEngine.reloadDictionary === 'function'
      ) {
        window.SpellcheckEngine.reloadDictionary(false).then(() => {
          evaluatePublicTajukSpelling();
          evaluatePublicDariSpelling();
        });
      }
    }
    evaluatePublicTajukSpelling();
    evaluatePublicDariSpelling();
  }

  if (tabName === 'analisis') {
    if (typeof loadDashboardData === 'function') {
      loadDashboardData();
    }
  }

  if (tabName === 'kalendar') {
    const calFrame = document.getElementById('calendarFrame');
    if (calFrame) {
      const lazySrc = calFrame.getAttribute('data-src');
      if (lazySrc && !calFrame.getAttribute('src')) {
        calFrame.setAttribute('src', lazySrc);
      }
    }
  }
};

function processPegawai(data) {
  groupedData = {};
  globalPegawaiFlat = Array.isArray(data) ? data : [];
  globalPegawaiFlat.forEach(p => {
    if (!p || !p.sektor || !p.unit) return;
    if (!groupedData[p.sektor]) groupedData[p.sektor] = {};
    if (!groupedData[p.sektor][p.unit]) groupedData[p.sektor][p.unit] = [];
    groupedData[p.sektor][p.unit].push({ nama: p.nama, emel: p.emel_rasmi });
  });
  window.groupedData = groupedData;
  window.globalPegawaiFlat = globalPegawaiFlat;
}

window.populateSektor = function() {
  const s = document.getElementById('sektor');
  if (!s) return;

  const currentVal = s.value;

  s.textContent = '';
  const defOpt = document.createElement('option');
  defOpt.value = '';
  defOpt.textContent = '-- PILIH SEKTOR --';
  s.appendChild(defOpt);

  Object.keys(groupedData).sort().forEach(sk => {
    const opt = document.createElement('option');
    opt.value = sk;
    opt.textContent = sk;
    s.appendChild(opt);
  });

  if (currentVal && groupedData[currentVal]) {
    s.value = currentVal;
  }
};

window.populateUnit = function() {
  const sk = document.getElementById('sektor').value;
  const u = document.getElementById('unit');
  const nc = document.getElementById('namaContainer');

  const currentVal = u.value;
  u.textContent = '';
  const defOpt = document.createElement('option');
  defOpt.value = '';
  defOpt.textContent = '-- PILIH UNIT --';
  u.appendChild(defOpt);

  if (sk && groupedData[sk]) {
    Object.keys(groupedData[sk]).sort().forEach(un => {
      const opt = document.createElement('option');
      opt.value = un;
      opt.textContent = un;
      u.appendChild(opt);
    });
    u.disabled = false;

    if (currentVal && groupedData[sk][currentVal]) {
      u.value = currentVal;
    } else {
      nc.textContent = '';
      const msgDiv = document.createElement('div');
      msgDiv.className = 'text-slate-400 italic text-sm mt-1';
      msgDiv.textContent = 'Sila Pilih Unit Dahulu';
      nc.appendChild(msgDiv);
    }
  } else {
    u.disabled = true;
    nc.textContent = '';
    const msgDiv = document.createElement('div');
    msgDiv.className = 'text-slate-400 italic text-sm mt-1';
    msgDiv.textContent = 'Sila Pilih Sektor & Unit Dahulu';
    nc.appendChild(msgDiv);
  }
};

window.populateNama = function() {
  const sk = document.getElementById('sektor').value;
  const un = document.getElementById('unit').value;
  const nc = document.getElementById('namaContainer');
  nc.textContent = '';

  if (sk && un && groupedData[sk] && groupedData[sk][un]) {
    const headerDiv = document.createElement('div');
    headerDiv.className = 'flex items-center justify-between pb-2 mb-2 border-b border-slate-200 sticky top-0 bg-slate-50 z-10';

    const spanTitle = document.createElement('span');
    spanTitle.className = 'text-xs font-bold text-slate-500 uppercase';
    spanTitle.textContent = `Senarai Pegawai (${un})`;

    const btnSelectAll = document.createElement('button');
    btnSelectAll.type = 'button';
    btnSelectAll.className = 'text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-100 hover:bg-indigo-200 px-3 py-1.5 rounded transition-colors shadow-sm focus:outline-none';
    btnSelectAll.textContent = 'Pilih Semua / Batal';
    btnSelectAll.addEventListener('click', selectAllInUnit);

    headerDiv.appendChild(spanTitle);
    headerDiv.appendChild(btnSelectAll);
    nc.appendChild(headerDiv);

    const fragment = document.createDocumentFragment();

    groupedData[sk][un].sort((a, b) => a.nama.localeCompare(b.nama)).forEach((p, i) => {
      const isChecked = globalSelected.has(p.emel);

      const rowDiv = document.createElement('div');
      rowDiv.className = 'flex items-center mb-2 hover:bg-indigo-50/70 p-2 rounded transition-colors border border-transparent hover:border-indigo-100';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.id = `c_${i}`;
      chk.value = p.nama;
      chk.setAttribute('data-email', p.emel);
      chk.checked = isChecked;
      chk.className = 'w-4 h-4 text-indigo-600 rounded unit-checkbox focus:ring-indigo-500 cursor-pointer';
      chk.addEventListener('change', function() {
        togglePenerima(this.value, this.getAttribute('data-email'), this.checked);
      });

      const lbl = document.createElement('label');
      lbl.htmlFor = `c_${i}`;
      lbl.className = 'ml-3 text-sm font-medium text-slate-700 cursor-pointer flex-1 select-none';
      lbl.textContent = p.nama;

      rowDiv.appendChild(chk);
      rowDiv.appendChild(lbl);
      fragment.appendChild(rowDiv);
    });

    nc.appendChild(fragment);
  } else {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'text-slate-400 italic text-sm mt-1';
    msgDiv.textContent = 'Sila Pilih Unit Dahulu';
    nc.appendChild(msgDiv);
  }
};

window.handleCarianDaftar = function(e) {
  const query = e.target.value.toLowerCase();
  const dropdown = document.getElementById('dropdownCarianUtama');
  dropdown.textContent = '';

  if (query.length < 2) {
    dropdown.classList.add('hidden');
    return;
  }

  const results = globalPegawaiFlat.filter(p =>
    (p.nama && p.nama.toLowerCase().includes(query)) ||
    (p.sektor && p.sektor.toLowerCase().includes(query)) ||
    (p.unit && p.unit.toLowerCase().includes(query))
  ).slice(0, 15);

  if (results.length === 0) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'p-3 text-sm text-slate-500 italic text-center font-medium';
    emptyDiv.textContent = 'Tiada padanan rekod dijumpai...';
    dropdown.appendChild(emptyDiv);
  } else {
    results.forEach(p => {
      const div = document.createElement('div');
      div.className = "p-3 hover:bg-indigo-50 border-b border-slate-100 cursor-pointer transition-colors group";

      const nameDiv = document.createElement('div');
      nameDiv.className = "text-sm font-bold text-slate-700 group-hover:text-indigo-700";
      nameDiv.textContent = p.nama;

      const unitDiv = document.createElement('div');
      unitDiv.className = "text-xs text-slate-500 mt-0.5 group-hover:text-indigo-500 font-medium";
      unitDiv.textContent = `${p.sektor.replace(/^\d{2}\s/, '')} - ${p.unit}`;

      div.appendChild(nameDiv);
      div.appendChild(unitDiv);

      div.addEventListener('click', () => {
        selectPegawaiCarian(p.emel_rasmi, p.nama, p.sektor, p.unit);
      });

      dropdown.appendChild(div);
    });
  }
  dropdown.classList.remove('hidden');
};

window.selectPegawaiCarian = function(emel, nama, sektor, unit) {
  const input = document.getElementById('carianPegawaiUtama');
  const dropdown = document.getElementById('dropdownCarianUtama');
  const elSektor = document.getElementById('sektor');
  const elUnit = document.getElementById('unit');

  elSektor.value = sektor;
  populateUnit();
  elUnit.value = unit;

  globalSelected.set(emel, nama);
  populateNama();
  renderTags();

  input.value = '';
  dropdown.classList.add('hidden');
};

window.togglePenerima = function(nama, emel, isChecked) {
  if (isChecked) {
    globalSelected.set(emel, nama);
  } else {
    globalSelected.delete(emel);
  }
  renderTags();
};

window.selectAllInUnit = function() {
  const checkboxes = document.querySelectorAll('.unit-checkbox');
  if (checkboxes.length === 0) return;

  const allChecked = Array.from(checkboxes).every(c => c.checked);

  checkboxes.forEach(c => {
    c.checked = !allChecked;
    togglePenerima(c.value, c.getAttribute('data-email'), !allChecked);
  });
};

window.removeTag = function(emel) {
  globalSelected.delete(emel);
  const cb = document.querySelector(`.unit-checkbox[data-email="${emel}"]`);
  if (cb) cb.checked = false;
  renderTags();
};

function createCloseIconSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'w-4 h-4');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('viewBox', '0 0 24 24');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('d', 'M6 18L18 6M6 6l12 12');

  svg.appendChild(path);
  return svg;
}

function renderTags() {
  const container = document.getElementById('selectedTagsContainer');
  const emailInput = document.getElementById('email');

  container.textContent = '';

  if (globalSelected.size === 0) {
    const emptySpan = document.createElement('span');
    emptySpan.className = 'text-sm text-slate-400 italic mt-1 ml-1';
    emptySpan.textContent = 'Belum ada penerima dipilih...';
    container.appendChild(emptySpan);
    emailInput.value = '';
    return;
  }

  const emails = [];
  const fragment = document.createDocumentFragment();

  globalSelected.forEach((nama, emel) => {
    emails.push(emel);

    const tagDiv = document.createElement('div');
    tagDiv.className = 'inline-flex items-center bg-indigo-50 text-indigo-700 text-xs font-bold px-3 py-1.5 rounded-full border border-indigo-200 shadow-sm transition-transform hover:-translate-y-0.5';

    const spanNama = document.createElement('span');
    spanNama.textContent = nama;

    const btnRemove = document.createElement('button');
    btnRemove.type = 'button';
    btnRemove.setAttribute('data-email', emel);
    btnRemove.className = 'ml-2 text-indigo-400 hover:text-red-500 focus:outline-none transition-colors';
    btnRemove.appendChild(createCloseIconSvg());
    btnRemove.addEventListener('click', function() {
      removeTag(this.getAttribute('data-email'));
    });

    tagDiv.appendChild(spanNama);
    tagDiv.appendChild(btnRemove);
    fragment.appendChild(tagDiv);
  });

  container.appendChild(fragment);
  emailInput.value = emails.join(', ');
}

const toBase64 = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.readAsDataURL(file);
  reader.onload = () => resolve(reader.result);
  reader.onerror = error => reject(error);
});

async function handleEarlyUpload(input) {
  if (!input.files || input.files.length === 0) return;

  if (window.DB_CONNECTED !== true) {
    resetFileUpload();
    return showMessage("Sistem sedang tergendala. Urusan muat naik dan pendaftaran tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.", "error");
  }

  const file = input.files[0];
  const MAX_SIZE_MB = 5;
  const MAX_SIZE_BYTES = MAX_SIZE_MB * 1024 * 1024;

  if (file.size > MAX_SIZE_BYTES) {
    resetFileUpload();
    return showMessage(`Saiz fail melebihi had dibenarkan (${MAX_SIZE_MB}MB). Sila mampatkan fail anda sebelum muat naik.`, "error");
  }

  let resolvedMimeType = file.type;
  if (!resolvedMimeType) {
    const ext = file.name.split('.').pop().toLowerCase();
    const mimeMap = {
      'doc': 'application/msword',
      'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'pdf': 'application/pdf',
      'png': 'image/png',
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg'
    };
    resolvedMimeType = mimeMap[ext] || 'application/octet-stream';
  }

  const statusDiv = document.getElementById('uploadStatus');
  const loader = document.getElementById('uploadLoader');
  const text = document.getElementById('uploadText');
  const link = document.getElementById('fileLink');
  const resetBtn = document.getElementById('resetFileBtn');
  const formUtamaDiv = document.getElementById('borangUtama');
  const masaRekodInput = document.getElementById('masaRekod');
  const hiddenUrlInput = document.getElementById('uploadedFileUrl');
  const hiddenTxnInput = document.getElementById('transactionId');

  statusDiv.classList.remove('hidden');
  loader.classList.remove('hidden');
  text.textContent = "Mengesahkan sambungan pangkalan data & memuat naik fail...";
  text.classList.replace('text-emerald-600', 'text-slate-600');
  link.classList.add('hidden');
  resetBtn.classList.add('hidden');
  input.disabled = true;

  try {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }

    if (typeof window.verifyDatabaseConnection === 'function') {
      const isDbAlive = await window.verifyDatabaseConnection({ timeoutMs: 15000, retries: 2, silent: true });
      if (!isDbAlive) {
        throw new Error("Tiada sambungan langsung pada pangkalan data. Muat naik dibatalkan.");
      }
    } else if (window.DB_CONNECTED !== true) {
      throw new Error("Tiada sambungan langsung pada pangkalan data.");
    }

    const gasUrl = window.GAS_URL || window.GAS_ENDPOINT_URL;
    if (!gasUrl) throw new Error("Endpoint Google Apps Script belum sedia.");

    const base64Full = await toBase64(file);

    const res = await fetch(gasUrl, {
      method: 'POST',
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: 'upload',
        fileBase64: base64Full.split(',')[1],
        fileName: file.name,
        fileMimeType: resolvedMimeType
      })
    });

    const data = JSON.parse(await res.text());
    if (data.status !== 'success') throw new Error(data.message);

    const txnId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'TXN_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);

    if (hiddenUrlInput) hiddenUrlInput.value = data.fileUrl;
    if (hiddenTxnInput) hiddenTxnInput.value = txnId;

    text.textContent = "Fail Sedia: ";
    text.classList.replace('text-slate-600', 'text-emerald-600');
    loader.classList.add('hidden');
    link.href = data.fileUrl;
    link.classList.remove('hidden');
    resetBtn.classList.remove('hidden');

    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    if (masaRekodInput) masaRekodInput.value = `${hours}:${minutes}`;

    if (window.SpellcheckEngine && typeof window.SpellcheckEngine.ensureReady === 'function') {
      window.SpellcheckEngine.ensureReady();
    }
    formUtamaDiv.classList.remove('hidden');
    setTimeout(() => { formUtamaDiv.classList.remove('opacity-0'); }, 50);

    showMessage("Muat naik fail disahkan. Masa rekod telah ditetapkan, sila lengkapkan maklumat borang.", "success");
  } catch (err) {
    text.textContent = "Ralat pelayan: Sila cuba lagi.";
    text.classList.replace('text-slate-600', 'text-red-500');
    loader.classList.add('hidden');
    input.disabled = false;
    resetBtn.classList.remove('hidden');
    if (hiddenUrlInput) hiddenUrlInput.value = '';
    if (hiddenTxnInput) hiddenTxnInput.value = '';
    showMessage("Gagal muat naik fail: " + err.message, "error");
  }
}

function resetFileUpload() {
  const hiddenUrlInput = document.getElementById('uploadedFileUrl');
  const hiddenTxnInput = document.getElementById('transactionId');
  if (hiddenUrlInput) hiddenUrlInput.value = "";
  if (hiddenTxnInput) hiddenTxnInput.value = "";

  const input = document.getElementById('salinanSurat');
  if (input) {
    input.value = "";
    input.disabled = window.DB_CONNECTED !== true;
  }
  const statusEl = document.getElementById('uploadStatus');
  if (statusEl) statusEl.classList.add('hidden');

  const masaRekodInput = document.getElementById('masaRekod');
  if (masaRekodInput) masaRekodInput.value = "";

  const formUtamaDiv = document.getElementById('borangUtama');
  if (formUtamaDiv) {
    formUtamaDiv.classList.add('opacity-0');
    setTimeout(() => { formUtamaDiv.classList.add('hidden'); }, 500);
  }
  clearPublicSpellcheckAssistant();
}

async function resolveManagerList(client) {
  let adminList = [];

  try {
    const { data, error } = await client.rpc('get_manager_roles');
    if (!error && Array.isArray(data) && data.length > 0) {
      adminList = data;
    }
  } catch (rpcErr) {}

  if (adminList.length === 0 && window.CacheService && typeof window.CacheService.getAll === 'function') {
    try {
      const cachedAdmins = await window.CacheService.getAll('memo_admin', 'id', true);
      if (Array.isArray(cachedAdmins) && cachedAdmins.length > 0) {
        adminList = cachedAdmins;
      }
    } catch (cacheErr) {}
  }

  if (adminList.length === 0) {
    adminList = (Array.isArray(globalPegawaiFlat) ? globalPegawaiFlat : [])
      .filter(p => p && p.emel_rasmi && window.isManagerRole && window.isManagerRole(p.unit))
      .map(p => {
        const unitUpper = String(p.unit || '').trim().toUpperCase();
        return {
          email: p.emel_rasmi,
          role: unitUpper.startsWith('KETUA UNIT') ? 'KETUA UNIT' : unitUpper
        };
      });
  }

  return adminList;
}

async function handleFormSubmit(e) {
  e.preventDefault();
  if (isSubmittingForm) return;

  if (window.DB_CONNECTED !== true) {
    return showMessage("Sistem sedang tergendala. Semua urusan pendaftaran tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.", "error");
  }

  const hiddenUrlInput = document.getElementById('uploadedFileUrl');
  const currentFileUrl = hiddenUrlInput ? hiddenUrlInput.value.trim() : "";

  if (!currentFileUrl) return showMessage("Pautan fail tidak dijumpai. Sila muat naik dokumen semula.", "error");
  if (globalSelected.size === 0) return showMessage("Sila pilih sekurang-kurangnya 1 penerima.", "error");

  const tajukInputEl = document.getElementById('tajukProgram');
  const tajukRawVal = tajukInputEl ? String(tajukInputEl.value || '').trim() : '';
  if (tajukRawVal && window.SpellcheckEngine && typeof window.SpellcheckEngine.analyzeText === 'function') {
    if (typeof window.SpellcheckEngine.ensureReady === 'function') {
      await window.SpellcheckEngine.ensureReady();
    }
    evaluatePublicTajukSpelling(true);
    const unresolvedIssues = window.SpellcheckEngine
      .analyzeText(tajukRawVal, { preserveOriginalCase: false })
      .filter(item => !publicSpellSessionIgnored.has(item.word));

    if (unresolvedIssues.length > 0 && typeof window.Swal !== 'undefined' && typeof window.Swal.fire === 'function') {
      const flaggedList = unresolvedIssues
        .map(item => {
          const topSug = Array.isArray(item.suggestions) && item.suggestions.length > 0
            ? ` (Cadangan: ${item.suggestions.slice(0, 2).map(s => s.word).join(' / ')})`
            : '';
          return `• ${item.word}${topSug}`;
        })
        .join('\n');

      const confirmSpell = await window.Swal.fire({
        title: 'Semakan Ejaan Tajuk Surat',
        text: `Sistem mengesan ${unresolvedIssues.length} perkataan disyaki salah eja pada Perkara / Tajuk Surat:\n\n${flaggedList}\n\nAdakah anda pasti mahu meneruskan penghantaran tanpa membetulkan ejaan tersebut?`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#4f46e5',
        cancelButtonColor: '#ef4444',
        confirmButtonText: 'Teruskan Hantar',
        cancelButtonText: 'Semak & Betulkan',
        customClass: {
          popup: 'rounded-2xl',
          confirmButton: 'text-sm font-bold',
          cancelButton: 'text-sm font-bold'
        }
      });

      if (!confirmSpell || !confirmSpell.isConfirmed) {
        if (tajukInputEl) tajukInputEl.focus();
        return;
      }
    }
  }

  const dariInputEl = document.getElementById('dari');
  const dariRawVal = dariInputEl ? String(dariInputEl.value || '').trim() : '';
  if (
    isSuperAdminSpellcheckAllowed() &&
    dariRawVal &&
    window.SpellcheckEngine &&
    typeof window.SpellcheckEngine.analyzeText === 'function'
  ) {
    if (typeof window.SpellcheckEngine.ensureReady === 'function') {
      await window.SpellcheckEngine.ensureReady();
    }
    evaluatePublicDariSpelling(true);
    const unresolvedDariIssues = window.SpellcheckEngine
      .analyzeText(dariRawVal, { preserveOriginalCase: false })
      .filter(item => !publicDariSpellSessionIgnored.has(item.word));

    if (unresolvedDariIssues.length > 0 && typeof window.Swal !== 'undefined' && typeof window.Swal.fire === 'function') {
      const flaggedDariList = unresolvedDariIssues
        .map(item => {
          const topSug = Array.isArray(item.suggestions) && item.suggestions.length > 0
            ? ` (Cadangan: ${item.suggestions.slice(0, 2).map(s => s.word).join(' / ')})`
            : '';
          return `• ${item.word}${topSug}`;
        })
        .join('\n');

      const confirmDariSpell = await window.Swal.fire({
        title: 'Semakan Ejaan Daripada Siapa',
        text: `Sistem mengesan ${unresolvedDariIssues.length} perkataan disyaki salah eja pada ruang Daripada Siapa:\n\n${flaggedDariList}\n\nAdakah anda pasti mahu meneruskan penghantaran tanpa membetulkan ejaan tersebut?`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#4f46e5',
        cancelButtonColor: '#ef4444',
        confirmButtonText: 'Teruskan Hantar',
        cancelButtonText: 'Semak & Betulkan',
        customClass: {
          popup: 'rounded-2xl',
          confirmButton: 'text-sm font-bold',
          cancelButton: 'text-sm font-bold'
        }
      });

      if (!confirmDariSpell || !confirmDariSpell.isConfirmed) {
        if (dariInputEl) dariInputEl.focus();
        return;
      }
    }
  }

  isSubmittingForm = true;
  setLoading(true, "Mengesahkan Sambungan & Hierarki...");

  try {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }

    if (typeof window.verifyDatabaseConnection === 'function') {
      const isDbAlive = await window.verifyDatabaseConnection({ timeoutMs: 15000, retries: 2, silent: true });
      if (!isDbAlive) {
        throw new Error("Sambungan langsung ke pangkalan data terputus. Rekod tidak dapat disimpan.");
      }
    } else if (window.DB_CONNECTED !== true) {
      throw new Error("Tiada sambungan langsung pada pangkalan data.");
    }

    const client = window._supabase;
    const gasUrl = window.GAS_URL || window.GAS_ENDPOINT_URL;
    if (!client || !gasUrl) throw new Error("Konfigurasi pelayan belum sedia.");

    const names = Array.from(globalSelected.values());
    const emels = Array.from(globalSelected.keys());
    const currentUnit = document.getElementById('unit').value;

    const adminList = await resolveManagerList(client);

    const managerRoles = ['TPPD', 'KETUA SEKTOR', 'KETUA UNIT'];
    const normalizeEmail = (value) => String(value || '').trim().toLowerCase();
    const normalizeRole = (value) => String(value || '').trim().toUpperCase();

    const managerEmails = (adminList || [])
      .filter(a => managerRoles.includes(normalizeRole(a.role)))
      .map(a => normalizeEmail(a.email))
      .filter(email => email);

    const tppdEmails = (adminList || [])
      .filter(a => normalizeRole(a.role) === 'TPPD')
      .map(a => normalizeEmail(a.email))
      .filter(email => email);

    let currentSelectedEmails = emels.map(e => normalizeEmail(e)).filter(email => email);
    const isAnyTPPDSelected = currentSelectedEmails.some(email => tppdEmails.includes(email));
    const isPureManagement = currentSelectedEmails.length > 0 && currentSelectedEmails.every(email => managerEmails.includes(email));

    let isManagerDeferred = false;

    if (isPureManagement) {
      isManagerDeferred = true;

      if (isAnyTPPDSelected) {
        tppdEmails.forEach(tppdEmail => {
          if (!currentSelectedEmails.includes(tppdEmail)) {
            emels.push(tppdEmail);
            currentSelectedEmails.push(tppdEmail);
            const pegInfo = globalPegawaiFlat.find(p => normalizeEmail(p.emel_rasmi) === tppdEmail);
            names.push(pegInfo ? pegInfo.nama : 'PENGURUSAN TPPD (KOLABORATIF)');
          }
        });
      }
    } else {
      isManagerDeferred = false;
    }

    setLoading(true, "Menyimpan Data...");

    const sessionStr = sessionStorage.getItem('memo_admin_session');
    const adminData = sessionStr ? JSON.parse(sessionStr) : null;
    const perakamEmail = adminData ? adminData.email : '';

    const noRujukanVal = String(document.getElementById('noRujukan')?.value || '').trim().toUpperCase();
    const noTambahanVal = String(document.getElementById('noTambahan')?.value || '').trim().toUpperCase();
    const dariVal = String(document.getElementById('dari')?.value || '').trim().toUpperCase();
    const tajukProgramVal = String(document.getElementById('tajukProgram')?.value || '').trim().toUpperCase();

    const newRecordPayload = {
      sektor: document.getElementById('sektor').value,
      unit: currentUnit,
      nama_penerima: names.join(', '),
      emel_penerima: emels.join(', '),
      no_rujukan: noRujukanVal,
      no_tambahan: noTambahanVal,
      tarikh_surat: document.getElementById('tarikhSurat').value,
      dari: dariVal,
      tajuk_program: tajukProgramVal,
      tarikh_terima: document.getElementById('tarikhTerima').value,
      masa_rekod: document.getElementById('masaRekod').value,
      file_url: currentFileUrl
    };

    const { data: rec, error: subError } = await client.from('memo_rekod').insert([newRecordPayload]).select();

    if (subError) {
      if (typeof window.verifyDatabaseConnection === 'function') {
        await window.verifyDatabaseConnection({ silent: true });
      }
      throw subError;
    }

    if (window.CacheService) {
      await window.CacheService.clearStore('memo_rekod');
    }

    setLoading(true, isManagerDeferred ? "Menghantar Notifikasi Pengurusan..." : "Menghantar Notifikasi RSVP & Kalendar...");

    const gasAction = isManagerDeferred ? 'notifyManager' : 'notify';

    const res = await fetch(gasUrl, {
      method: 'POST',
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: gasAction,
        sektor: document.getElementById('sektor').value,
        unit: currentUnit,
        namaArray: names,
        emailArray: emels,
        noRujukan: noRujukanVal,
        tajukProgram: tajukProgramVal,
        tarikhTerima: document.getElementById('tarikhTerima').value,
        masaRekod: document.getElementById('masaRekod').value,
        fileUrl: currentFileUrl,
        perakamEmail: perakamEmail
      })
    });
    const notify = JSON.parse(await res.text());

    if (notify.status === 'error') {
      throw new Error("Pangkalan data dikemaskini, TETAPI pelayan emel Google memulangkan ralat: " + (notify.message || "Gagal menghantar notifikasi."));
    }

    if (notify.status === 'success' && notify.calendarEventId) {
      const finalEventId = isManagerDeferred ? 'PENDING_' + notify.calendarEventId : notify.calendarEventId;
      await client.from('memo_rekod').update({ calendar_event_id: finalEventId }).eq('id', rec[0].id);
      if (window.CacheService) {
        await window.CacheService.clearStore('memo_rekod');
      }
    }

    if (isManagerDeferred) {
      showMessage("<strong>Penerimaan Pengurusan Dikesan.</strong><br><br>Rekod surat disimpan. Notifikasi emel telah dihantar kepada barisan Pengurusan (TPPD/KS/KU) untuk tujuan delegasi.", "success");
    } else {
      showMessage("<strong>Rekod & Agihan Berjaya!</strong><br><br>Surat disimpan dan jemputan kalendar (RSVP) telah dihantar secara automatik terus kepada semua pegawai penerima.", "success");
    }

    const calFrame = document.getElementById('calendarFrame');
    if (calFrame && calFrame.getAttribute('src')) {
      const currentCalSrc = calFrame.getAttribute('src');
      calFrame.setAttribute('src', currentCalSrc);
    }

    resetForm();

  } catch (err) {
    showMessage("Ralat Transaksi: " + err.message, "error");
  } finally {
    isSubmittingForm = false;
    setLoading(false);
  }
}

function setLoading(status, txt) {
  const btn = document.getElementById('submitBtn');
  const bt = document.getElementById('btnText');
  if (!btn || !bt) return;
  btn.disabled = status || window.DB_CONNECTED !== true;
  bt.textContent = '';

  if (status) {
    const loader = document.createElement('div');
    loader.className = 'loader mr-2 border-white border-top-indigo-500';
    const span = document.createElement('span');
    span.textContent = txt;
    bt.appendChild(loader);
    bt.appendChild(span);
  } else {
    bt.textContent = 'Simpan & Hantar Rekod';
  }
}

window.showMessage = function(m, t) {
  let iconType = 'info';
  let titleText = 'Makluman';

  if (t === 'error') {
    iconType = 'error';
    titleText = 'Ralat Sistem';
  } else if (t === 'success') {
    iconType = 'success';
    titleText = 'Berjaya';
  }

  const contentContainer = document.createElement('div');
  const rawMessage = String(m || '');
  const lines = rawMessage.split(/<br\s*\/?>/gi);

  lines.forEach((line, lineIdx) => {
    if (lineIdx > 0) {
      contentContainer.appendChild(document.createElement('br'));
    }
    const segments = line.split(/(<strong>.*?<\/strong>)/gi);
    segments.forEach(seg => {
      if (!seg) return;
      const strongMatch = seg.match(/^<strong>(.*?)<\/strong>$/i);
      if (strongMatch) {
        const strongEl = document.createElement('strong');
        strongEl.textContent = strongMatch[1];
        contentContainer.appendChild(strongEl);
      } else {
        contentContainer.appendChild(document.createTextNode(seg));
      }
    });
  });

  Swal.fire({
    title: titleText,
    html: contentContainer,
    icon: iconType,
    confirmButtonColor: '#4f46e5',
    confirmButtonText: 'Tutup',
    customClass: {
      confirmButton: 'text-sm font-bold',
      popup: 'rounded-2xl',
      title: 'text-slate-800'
    }
  });
};

function createPublicSpellSvg(pathD, svgClass = 'w-4 h-4') {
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

function isSuperAdminSpellcheckAllowed() {
  if (window.SpellcheckEngine && typeof window.SpellcheckEngine.isSuperAdminAllowed === 'function') {
    return window.SpellcheckEngine.isSuperAdminAllowed() === true;
  }
  return false;
}

function getPublicFieldSpellcheckContainer(inputId, containerId) {
  let container = document.getElementById(containerId);
  if (!container) {
    const inputEl = document.getElementById(inputId);
    if (inputEl && inputEl.parentNode) {
      container = document.createElement('div');
      container.id = containerId;
      container.className = 'hidden mt-2';
      container.setAttribute('aria-live', 'polite');
      inputEl.parentNode.appendChild(container);
    }
  }
  return container;
}

function getPublicSpellcheckContainer() {
  return getPublicFieldSpellcheckContainer('tajukProgram', 'publicSpellcheckAssistant');
}

function clearPublicSpellcheckAssistant() {
  publicSpellSessionIgnored.clear();
  const container = document.getElementById('publicSpellcheckAssistant');
  if (container) {
    container.textContent = '';
    container.classList.add('hidden');
  }
  publicDariSpellSessionIgnored.clear();
  const dariContainer = document.getElementById('publicDariSpellcheckAssistant');
  if (dariContainer) {
    dariContainer.textContent = '';
    dariContainer.classList.add('hidden');
  }
}

function getActiveWordContextAtCursor(inputEl) {
  const rawText = String(inputEl.value || '');
  const caretPos = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : rawText.length;
  const wordCharRegex = /[A-Za-zÀ-ÖØ-öø-ÿ0-9\-./'\u2018\u2019\u02BC=_+*@#$%^~`\\|!?<>&]/;
  const alnumRegex = /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/;
  let start = caretPos;
  let end = caretPos;

  while (start > 0 && wordCharRegex.test(rawText[start - 1])) {
    start -= 1;
  }
  while (end < rawText.length && wordCharRegex.test(rawText[end])) {
    end += 1;
  }

  while (start < end && !alnumRegex.test(rawText[start])) {
    start += 1;
  }
  while (end > start && !alnumRegex.test(rawText[end - 1])) {
    end -= 1;
  }

  if (start >= end || caretPos < start || caretPos > end) {
    return {
      word: '',
      upperWord: '',
      start: caretPos,
      end: caretPos,
      caretPos: caretPos
    };
  }

  const word = rawText.slice(start, end);
  return {
    word: word,
    upperWord: word.replace(/[\u2018\u2019\u02BC]/g, "'").toUpperCase(),
    start: start,
    end: end,
    caretPos: caretPos
  };
}

function applyPublicFieldSuggestion(inputId, startIdx, endIdx, replacementWord, appendSpace, evaluateFn) {
  const inputEl = document.getElementById(inputId);
  if (!inputEl) return;

  const rawText = String(inputEl.value || '');
  if (!rawText) return;

  const cleanWord = String(replacementWord || '').trim().toUpperCase();
  if (!cleanWord) return;

  const afterText = rawText.slice(endIdx);
  const suffixSpace = appendSpace && !/^\s/.test(afterText) ? ' ' : '';
  const prefixPart = rawText.slice(0, startIdx) + cleanWord + suffixSpace;
  const updatedText = (prefixPart + afterText).replace(/\s{2,}/g, ' ');
  const nextCaret = Math.min(prefixPart.length, updatedText.length);

  inputEl.value = updatedText;
  inputEl.focus();
  if (typeof inputEl.setSelectionRange === 'function') {
    inputEl.setSelectionRange(nextCaret, nextCaret);
  }
  if (typeof evaluateFn === 'function') {
    evaluateFn();
  }
}

function applyPublicTajukSuggestion(startIdx, endIdx, replacementWord, appendSpace = false) {
  applyPublicFieldSuggestion('tajukProgram', startIdx, endIdx, replacementWord, appendSpace, () => evaluatePublicTajukSpelling());
}

function applyPublicDariSuggestion(startIdx, endIdx, replacementWord, appendSpace = false) {
  if (!isSuperAdminSpellcheckAllowed()) return;
  applyPublicFieldSuggestion('dari', startIdx, endIdx, replacementWord, appendSpace, () => evaluatePublicDariSpelling());
}

function evaluatePublicFieldSpelling(config, isBlurred = false) {
  if (config.requireSuperAdmin && !isSuperAdminSpellcheckAllowed()) {
    config.ignoredSet.clear();
    const existingContainer = document.getElementById(config.containerId);
    if (existingContainer) {
      existingContainer.textContent = '';
      existingContainer.classList.add('hidden');
    }
    return;
  }

  const inputEl = document.getElementById(config.inputId);
  const container = getPublicFieldSpellcheckContainer(config.inputId, config.containerId);
  const tabDaftar = document.getElementById('tabDaftar');
  if (window.DB_CONNECTED !== true || (tabDaftar && tabDaftar.classList.contains('hidden'))) {
    return;
  }

  if (!inputEl || !container) return;

  const rawText = String(inputEl.value || '');
  if (!rawText.trim() || !window.SpellcheckEngine) {
    container.textContent = '';
    container.classList.add('hidden');
    return;
  }

  const isFieldFocused = !isBlurred && document.activeElement === inputEl;
  const activeCtx = getActiveWordContextAtCursor(inputEl);
  const completionSuggestions = (
    isFieldFocused &&
    activeCtx.upperWord.length >= 2 &&
    typeof window.SpellcheckEngine.suggestCompletions === 'function'
  )
    ? window.SpellcheckEngine.suggestCompletions(activeCtx.upperWord, 8)
    : [];

  const allIssues = typeof window.SpellcheckEngine.analyzeText === 'function'
    ? window.SpellcheckEngine.analyzeText(rawText, { preserveOriginalCase: false })
    : [];
  const isCaretAtWordEnd = isFieldFocused && activeCtx.caretPos === activeCtx.end && activeCtx.upperWord.length >= 2;
  const issues = allIssues.filter(item => {
    if (config.ignoredSet.has(item.word)) return false;
    if (
      isCaretAtWordEnd &&
      completionSuggestions.length > 0 &&
      item.start === activeCtx.start &&
      item.end === activeCtx.end
    ) {
      return false;
    }
    return true;
  });

  if (completionSuggestions.length === 0 && issues.length === 0) {
    container.textContent = '';
    container.classList.add('hidden');
    return;
  }

  container.textContent = '';
  container.classList.remove('hidden');

  const wrapper = document.createElement('div');
  wrapper.className = 'space-y-2.5';

  if (completionSuggestions.length > 0) {
    const compCard = document.createElement('div');
    compCard.className = 'p-3 bg-indigo-50/90 border border-indigo-200 rounded-xl shadow-sm space-y-2';

    const compHeader = document.createElement('div');
    compHeader.className = 'flex items-center justify-between gap-2';

    const compTitle = document.createElement('div');
    compTitle.className = 'flex items-center text-xs font-bold text-indigo-800';
    compTitle.appendChild(createPublicSpellSvg('M13 10V3L4 14h7v7l9-11h-7z', 'w-4 h-4 mr-1.5 text-indigo-600 flex-shrink-0'));
    compTitle.appendChild(document.createTextNode('Cadangan Perkataan (Klik untuk Isi Pantas)'));

    const prefixBadge = document.createElement('span');
    prefixBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-100 text-indigo-700 border border-indigo-200 whitespace-nowrap';
    prefixBadge.textContent = activeCtx.upperWord;

    compHeader.appendChild(compTitle);
    compHeader.appendChild(prefixBadge);
    compCard.appendChild(compHeader);

    const chipsRow = document.createElement('div');
    chipsRow.className = 'flex flex-wrap gap-1.5';

    completionSuggestions.forEach(word => {
      const btnWord = document.createElement('button');
      btnWord.type = 'button';
      btnWord.className = 'min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-300 shadow-xs transition-colors cursor-pointer';
      btnWord.textContent = word;
      btnWord.title = `Klik untuk lengkapkan "${activeCtx.upperWord}" kepada "${word}"`;
      btnWord.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
      });
      btnWord.addEventListener('click', () => {
        applyPublicFieldSuggestion(config.inputId, activeCtx.start, activeCtx.end, word, true, () => evaluatePublicFieldSpelling(config));
      });
      chipsRow.appendChild(btnWord);
    });

    compCard.appendChild(chipsRow);
    wrapper.appendChild(compCard);
  }

  if (issues.length > 0) {
    const card = document.createElement('div');
    card.className = 'p-3 bg-amber-50/90 border border-amber-200 rounded-xl shadow-sm space-y-2.5';

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-2';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'flex items-center text-xs font-bold text-amber-800';
    titleGroup.appendChild(createPublicSpellSvg('M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z', 'w-4 h-4 mr-1.5 text-amber-600 flex-shrink-0'));
    titleGroup.appendChild(document.createTextNode(config.headerLabel));

    const countBadge = document.createElement('span');
    countBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-red-100 text-red-700 border border-red-200 whitespace-nowrap';
    countBadge.textContent = `${issues.length} perkataan disyaki`;

    header.appendChild(titleGroup);
    header.appendChild(countBadge);
    card.appendChild(header);

    const previewBox = document.createElement('div');
    previewBox.className = 'text-xs font-semibold text-slate-800 bg-white p-2.5 rounded-lg border border-amber-200/80 leading-relaxed break-words uppercase';

    let cursor = 0;
    issues.forEach(issue => {
      if (issue.start > cursor) {
        previewBox.appendChild(document.createTextNode(rawText.slice(cursor, issue.start)));
      }
      const mark = document.createElement('span');
      mark.className = 'inline-block bg-red-100 text-red-800 font-extrabold px-1 py-0.5 rounded border border-red-300 underline decoration-wavy decoration-red-500 mx-0.5';
      mark.textContent = rawText.slice(issue.start, issue.end);
      previewBox.appendChild(mark);
      cursor = issue.end;
    });
    if (cursor < rawText.length) {
      previewBox.appendChild(document.createTextNode(rawText.slice(cursor)));
    }
    card.appendChild(previewBox);

    const listWrap = document.createElement('div');
    listWrap.className = 'flex flex-col gap-2';

    issues.forEach(issue => {
      const row = document.createElement('div');
      row.className = 'flex flex-wrap items-center gap-1.5 bg-white/80 px-2.5 py-2 rounded-lg border border-slate-200';

      const badTag = document.createElement('span');
      badTag.className = 'text-xs font-extrabold text-red-600 mr-1';
      badTag.textContent = `${issue.word} (${issue.lang}):`;
      row.appendChild(badTag);

      if (Array.isArray(issue.suggestions) && issue.suggestions.length > 0) {
        issue.suggestions.forEach(sug => {
          const btnSug = document.createElement('button');
          btnSug.type = 'button';
          btnSug.className = sug.confidence === 'HIGH'
            ? 'min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border border-emerald-300 transition-colors cursor-pointer'
            : 'min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-colors cursor-pointer';
          btnSug.textContent = sug.word;
          btnSug.title = `Klik untuk betulkan "${issue.word}" kepada "${sug.word}"`;
          btnSug.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
          });
          btnSug.addEventListener('click', () => {
            applyPublicFieldSuggestion(config.inputId, issue.start, issue.end, sug.word, false, () => evaluatePublicFieldSpelling(config));
          });
          row.appendChild(btnSug);
        });
      } else {
        const noSug = document.createElement('span');
        noSug.className = 'text-[11px] italic text-slate-400 mr-1';
        noSug.textContent = 'Tiada cadangan automatik';
        row.appendChild(noSug);
      }

      const btnIgnoreSession = document.createElement('button');
      btnIgnoreSession.type = 'button';
      btnIgnoreSession.className = 'ml-auto min-h-[32px] px-2.5 py-1 rounded-md text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-300 transition-colors cursor-pointer';
      btnIgnoreSession.textContent = 'Abaikan';
      btnIgnoreSession.title = `Abaikan "${issue.word}" untuk borang semasa`;
      btnIgnoreSession.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
      });
      btnIgnoreSession.addEventListener('click', () => {
        config.ignoredSet.add(issue.word);
        evaluatePublicFieldSpelling(config);
      });
      row.appendChild(btnIgnoreSession);

      listWrap.appendChild(row);
    });

    card.appendChild(listWrap);
    wrapper.appendChild(card);
  }

  container.appendChild(wrapper);
}

function evaluatePublicTajukSpelling(isBlurred = false) {
  evaluatePublicFieldSpelling({
    inputId: 'tajukProgram',
    containerId: 'publicSpellcheckAssistant',
    ignoredSet: publicSpellSessionIgnored,
    headerLabel: 'Semakan Ejaan Masa Nyata (BM & EN)',
    requireSuperAdmin: false
  }, isBlurred);
}

function evaluatePublicDariSpelling(isBlurred = false) {
  evaluatePublicFieldSpelling({
    inputId: 'dari',
    containerId: 'publicDariSpellcheckAssistant',
    ignoredSet: publicDariSpellSessionIgnored,
    headerLabel: 'Semakan Ejaan Daripada Siapa (BM & EN • SUPER ADMIN)',
    requireSuperAdmin: true
  }, isBlurred);
}

function resetForm() {
  const mainForm = document.getElementById('mainForm');
  const inputCarian = document.getElementById('carianPegawaiUtama');

  if (mainForm) mainForm.reset();
  if (inputCarian) inputCarian.value = '';

  resetFileUpload();
  globalSelected.clear();
  renderTags();
  populateUnit();
  clearPublicSpellcheckAssistant();
}

window.loadPublicPegawaiData = loadPublicPegawaiData;
window.processPegawai = processPegawai;