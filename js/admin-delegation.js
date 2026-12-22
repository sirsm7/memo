var managerMemoCurrentPage = 1;
const MANAGER_MEMO_PAGE_SIZE = 20;

var managerMemoData = typeof managerMemoData !== 'undefined' ? managerMemoData : [];
var managerSelected = typeof managerSelected !== 'undefined' ? managerSelected : new Map();
var managerSelectedMemos = typeof managerSelectedMemos !== 'undefined' ? managerSelectedMemos : new Set();
var isProcessingTppdBatch = false;
var activeManagerAsalKey = '';
var manualDeselectedAsalIds = typeof manualDeselectedAsalIds !== 'undefined' ? manualDeselectedAsalIds : new Set();

function isSuperAdminDelegationUser() {
  const activeAdmin = window.currentAdmin || (typeof currentAdmin !== 'undefined' ? currentAdmin : null);
  return Boolean(activeAdmin && String(activeAdmin.role || '').trim().toUpperCase() === 'SUPER ADMIN');
}

function extractPenerimaAsalDisplay(row) {
  if (!row || !row.nama_penerima) return '';
  return String(row.nama_penerima).split(',')[0].trim().replace(/\s+/g, ' ');
}

function extractPenerimaAsalKey(row) {
  const display = extractPenerimaAsalDisplay(row);
  return display ? display.toUpperCase() : '';
}

function extractPenerimaAsalEmail(row) {
  if (!row || !row.emel_penerima) return '';
  return String(row.emel_penerima).split(',')[0].trim();
}

function resolveManagerAsalRecipient(asalKey, targetMemo = null) {
  const normalizedKey = String(asalKey || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const effectiveKey = normalizedKey || (targetMemo ? extractPenerimaAsalKey(targetMemo) : '');

  const matchedMemos = targetMemo
    ? [targetMemo]
    : (effectiveKey
      ? managerMemoData.filter(row =>
        row && managerSelectedMemos.has(row.id) && extractPenerimaAsalKey(row) === effectiveKey
      )
      : []);
  if (matchedMemos.length === 0) return null;

  const pegawaiSource = (typeof adminPegawaiData !== 'undefined' && Array.isArray(adminPegawaiData) && adminPegawaiData.length > 0)
    ? adminPegawaiData
    : (Array.isArray(window.globalPegawaiFlat) ? window.globalPegawaiFlat : []);

  for (let i = 0; i < matchedMemos.length; i++) {
    const emailAsal = extractPenerimaAsalEmail(matchedMemos[i]).toLowerCase();
    if (!emailAsal || !emailAsal.includes('@')) continue;

    const foundByEmail = pegawaiSource.find(p =>
      p && p.emel_rasmi && String(p.emel_rasmi).trim().toLowerCase() === emailAsal
    );
    if (foundByEmail) {
      return {
        emel: foundByEmail.emel_rasmi,
        nama: foundByEmail.nama || extractPenerimaAsalDisplay(matchedMemos[i]) || effectiveKey || emailAsal,
        sektor: foundByEmail.sektor || '',
        unit: foundByEmail.unit || '',
        source: 'email'
      };
    }
  }

  if (effectiveKey) {
    const normalizeName = (val) => String(val || '').trim().replace(/\s+/g, ' ').toUpperCase();
    const foundByName = pegawaiSource.find(p =>
      p && p.emel_rasmi && normalizeName(p.nama) === effectiveKey
    );
    if (foundByName) {
      return {
        emel: foundByName.emel_rasmi,
        nama: foundByName.nama,
        sektor: foundByName.sektor || '',
        unit: foundByName.unit || '',
        source: 'name'
      };
    }
  }

  const fallbackMemo = matchedMemos.find(row => extractPenerimaAsalEmail(row).includes('@'));
  if (fallbackMemo) {
    const fallbackEmail = extractPenerimaAsalEmail(fallbackMemo);
    return {
      emel: fallbackEmail,
      nama: extractPenerimaAsalDisplay(fallbackMemo) || effectiveKey || fallbackEmail,
      sektor: fallbackMemo.sektor || '',
      unit: fallbackMemo.unit || '',
      source: 'memo'
    };
  }

  return null;
}

function getVisibleManagerMemos() {
  if (!isSuperAdminDelegationUser() || !activeManagerAsalKey) {
    return managerMemoData;
  }
  return managerMemoData.filter(row => extractPenerimaAsalKey(row) === activeManagerAsalKey);
}

function createAutoSelectBadge(preselectedAsal, preselectedSektorUnitReady, missingLabel) {
  if (preselectedAsal && preselectedAsal.emel) {
    const autoBadge = document.createElement('div');
    autoBadge.className = preselectedSektorUnitReady && preselectedAsal.source !== 'memo'
      ? 'text-[11px] font-semibold text-emerald-700 bg-emerald-50 p-2 rounded border border-emerald-200 mt-2'
      : 'text-[11px] font-semibold text-amber-800 bg-amber-50 p-2 rounded border border-amber-200 mt-2';
    if (preselectedAsal.source === 'memo' || !preselectedSektorUnitReady) {
      autoBadge.textContent = `Auto-pilih PIC Asal (Super Admin): ${preselectedAsal.nama} (${preselectedAsal.emel}). Sila sahkan pilihan Sektor & Unit sebelum hantar.`;
    } else {
      autoBadge.textContent = `Auto-pilih PIC Asal (Super Admin): ${preselectedAsal.nama} (${preselectedAsal.emel})`;
    }
    return autoBadge;
  }
  if (missingLabel) {
    const missBadge = document.createElement('div');
    missBadge.className = 'text-[11px] font-semibold text-amber-800 bg-amber-50 p-2 rounded border border-amber-200 mt-2';
    missBadge.textContent = `Emel bagi "${missingLabel}" tidak dijumpai dalam rekod. Sila pilih penerima secara manual.`;
    return missBadge;
  }
  return null;
}

function bindManagerAsalControls() {
  const selectEl = document.getElementById('tppdSelectByAsal');
  const clearBtn = document.getElementById('btnTppdClearAsal');

  if (selectEl && !selectEl.dataset.bound) {
    selectEl.dataset.bound = 'true';
    selectEl.addEventListener('change', function() {
      window.selectManagerMemosByAsal(this.value);
    });
  }

  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = 'true';
    clearBtn.addEventListener('click', () => {
      window.clearManagerMemoSelection();
    });
  }
}

function syncManagerCheckAllState(pageRecords) {
  const checkAllBox = document.getElementById('tppdCheckAll');
  if (!checkAllBox) return;

  const list = Array.isArray(pageRecords) ? pageRecords : [];
  if (list.length === 0) {
    checkAllBox.checked = false;
    checkAllBox.indeterminate = false;
    checkAllBox.disabled = true;
    return;
  }

  checkAllBox.disabled = false;
  const selectedCount = list.filter(r => managerSelectedMemos.has(r.id)).length;
  checkAllBox.checked = selectedCount === list.length;
  checkAllBox.indeterminate = selectedCount > 0 && selectedCount < list.length;
}

function syncManagerAsalStatusUI() {
  const infoEl = document.getElementById('tppdSelectByAsalInfo');
  const clearBtn = document.getElementById('btnTppdClearAsal');
  const selectEl = document.getElementById('tppdSelectByAsal');

  if (!isSuperAdminDelegationUser()) {
    if (infoEl) {
      infoEl.textContent = '';
      infoEl.classList.add('hidden');
    }
    if (clearBtn) {
      clearBtn.classList.add('hidden');
    }
    return;
  }

  const selectedCount = managerSelectedMemos.size;
  const hasAsalFilter = Boolean(activeManagerAsalKey);
  if (infoEl) {
    if (hasAsalFilter) {
      const visibleMatching = getVisibleManagerMemos();
      const matchedSelectedCount = visibleMatching.filter(r => managerSelectedMemos.has(r.id)).length;
      infoEl.textContent = `${matchedSelectedCount}/${visibleMatching.length} surat sepadan ditanda (semua halaman)`;
      infoEl.classList.remove('hidden');
    } else if (selectedCount > 0) {
      infoEl.textContent = `${selectedCount} surat ditanda`;
      infoEl.classList.remove('hidden');
    } else {
      infoEl.textContent = '';
      infoEl.classList.add('hidden');
    }
  }

  if (clearBtn) {
    clearBtn.classList.toggle('hidden', selectedCount === 0 && !hasAsalFilter);
  }

  if (selectEl && selectEl.value !== activeManagerAsalKey) {
    const hasOption = Array.from(selectEl.options).some(opt => opt.value === activeManagerAsalKey);
    selectEl.value = hasOption ? activeManagerAsalKey : '';
  }
}

function populateManagerAsalDropdown(data) {
  const bar = document.getElementById('tppdAsalFilterBar');
  const selectEl = document.getElementById('tppdSelectByAsal');
  if (!bar || !selectEl) return;

  if (!isSuperAdminDelegationUser()) {
    bar.classList.add('hidden');
    activeManagerAsalKey = '';
    manualDeselectedAsalIds.clear();
    selectEl.textContent = '';
    const hiddenOpt = document.createElement('option');
    hiddenOpt.value = '';
    hiddenOpt.textContent = '-- Pilih Nama Asal untuk Tanda Pukal --';
    selectEl.appendChild(hiddenOpt);
    syncManagerAsalStatusUI();
    return;
  }

  bindManagerAsalControls();
  bar.classList.remove('hidden');

  const list = Array.isArray(data) ? data : [];
  const countsMap = new Map();

  list.forEach(row => {
    const asalKey = extractPenerimaAsalKey(row);
    if (!asalKey) return;
    const existing = countsMap.get(asalKey);
    if (existing) {
      existing.count += 1;
    } else {
      countsMap.set(asalKey, { label: asalKey, count: 1 });
    }
  });

  const sortedEntries = Array.from(countsMap.entries()).sort((a, b) => a[1].label.localeCompare(b[1].label));

  selectEl.textContent = '';
  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = sortedEntries.length > 0
    ? '-- Pilih Nama Asal untuk Tanda Pukal --'
    : '-- Tiada Rekod Menunggu --';
  selectEl.appendChild(defaultOpt);

  sortedEntries.forEach(([key, meta]) => {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = `${meta.label} (${meta.count} surat)`;
    selectEl.appendChild(opt);
  });

  selectEl.disabled = sortedEntries.length === 0;

  if (activeManagerAsalKey && !countsMap.has(activeManagerAsalKey)) {
    activeManagerAsalKey = '';
    manualDeselectedAsalIds.clear();
  }
  selectEl.value = activeManagerAsalKey;
  syncManagerAsalStatusUI();
}

function createDelegationSvgIcon(pathD, svgClass = 'w-3.5 h-3.5 mr-1') {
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

function buildManagerPaginationInfo(startRecord, endRecord, totalRecords, currentPage, totalPages) {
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
  textDiv.appendChild(document.createTextNode(' rekod menunggu (Halaman '));
  textDiv.appendChild(spanPage);
  textDiv.appendChild(document.createTextNode(`/${totalPages})`));

  return textDiv;
}

async function loadManagerMemo() {
  const activeAdmin = window.currentAdmin || (typeof currentAdmin !== 'undefined' ? currentAdmin : null);
  if (!activeAdmin || (!activeAdmin.isManager && !activeAdmin.isSystemAdmin)) return;

  

  const applyFilteredData = (rawData) => {
    const list = Array.isArray(rawData) ? rawData : [];
    const userRole = String(activeAdmin.role || '').trim().toUpperCase();
    const currentEmail = String(activeAdmin.email || '').trim().toLowerCase();

    managerMemoData = list.filter(m => {
      const isPendingCalendar = String(m.calendar_event_id).startsWith('PENDING_');
      const isNoCalendarAndIsManager = (!m.calendar_event_id) && window.isManagerRole && window.isManagerRole(m.unit);

      let isPending = isPendingCalendar || isNoCalendarAndIsManager;

      if (isPendingCalendar && window.isManagerRole && !window.isManagerRole(m.unit)) {
        isPending = false;
      }

      if (!isPending) return false;

      if (activeAdmin.isSystemAdmin) {
        return true;
      } else if (userRole === 'TPPD') {
        const unitMatch = m.unit === activeAdmin.managerUnit;
        const emelList = String(m.emel_penerima || '').toLowerCase();
        return unitMatch && emelList.includes(currentEmail);
      } else {
        return m.sektor === activeAdmin.managerSektor && m.unit === activeAdmin.managerUnit;
      }
    });

    const validPendingIds = new Set(managerMemoData.map(m => m.id));
    Array.from(managerSelectedMemos).forEach(selectedId => {
      if (!validPendingIds.has(selectedId)) {
        managerSelectedMemos.delete(selectedId);
      }
    });
    Array.from(manualDeselectedAsalIds).forEach(deselectedId => {
      if (!validPendingIds.has(deselectedId)) {
        manualDeselectedAsalIds.delete(deselectedId);
      }
    });

    if (isSuperAdminDelegationUser() && activeManagerAsalKey) {
      const hasAnyMatch = managerMemoData.some(row => extractPenerimaAsalKey(row) === activeManagerAsalKey);
      if (hasAnyMatch) {
        managerMemoData.forEach(row => {
          if (extractPenerimaAsalKey(row) === activeManagerAsalKey && !manualDeselectedAsalIds.has(row.id)) {
            managerSelectedMemos.add(row.id);
          }
        });
      } else {
        activeManagerAsalKey = '';
        manualDeselectedAsalIds.clear();
      }
    }

    populateManagerAsalDropdown(managerMemoData);
    updateTppdBulkButton();

    renderManagerTable(getVisibleManagerMemos());
  };

  try {
    if (window.CacheService && typeof window.CacheService.fetchSWR === 'function') {
      await window.CacheService.fetchSWR('memo_rekod', 'created_at', false, (data) => {
        if (window.DB_CONNECTED !== true || !data) return;
        applyFilteredData(data);
      });
      return;
    }

    if (window.appConfigReady && typeof window.appConfigReady.then === 'function') {
      await window.appConfigReady;
    }

    const client = window._supabase;
    if (!client || typeof client.from !== 'function') {
      throw new Error("Klien Supabase belum sedia.");
    }

    const pageSize = 500;
    const dedupMap = new Map();
    const noIdRows = [];
    let from = 0;
    let totalCount = null;

    while (true) {
      const query = (from === 0
        ? client.from('memo_rekod').select('*', { count: 'exact' })
        : client.from('memo_rekod').select('*'))
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, from + pageSize - 1);

      const result = await query;
      if (result.error) {
        if (from > 0 && String(result.error.code || '') === 'PGRST103') {
          break;
        }
        throw result.error;
      }

      const batch = Array.isArray(result.data) ? result.data : [];
      if (from === 0 && typeof result.count === 'number' && Number.isFinite(result.count)) {
        totalCount = result.count;
      }
      if (batch.length === 0) {
        break;
      }

      let newRowsCount = 0;
      for (let i = 0; i < batch.length; i++) {
        const row = batch[i];
        if (row && row.id !== undefined && row.id !== null) {
          if (!dedupMap.has(row.id)) {
            newRowsCount += 1;
          }
          dedupMap.set(row.id, row);
        } else if (row) {
          noIdRows.push(row);
          newRowsCount += 1;
        }
      }

      if (from > 0 && newRowsCount === 0) {
        break;
      }

      from += batch.length;

      if (totalCount !== null) {
        if (from >= totalCount) {
          break;
        }
      } else if (batch.length < pageSize) {
        break;
      }
    }

    applyFilteredData(Array.from(dedupMap.values()).concat(noIdRows));
  } catch (error) {
    window.showMessage("Gagal memuatkan rekod delegasi: " + error.message, "error");
    managerMemoData = [];
    managerSelectedMemos.clear();
    manualDeselectedAsalIds.clear();
    activeManagerAsalKey = '';
    populateManagerAsalDropdown(managerMemoData);
    updateTppdBulkButton();
    renderManagerTable(managerMemoData);
  }
}

function renderManagerTable(data) {
  const tbody = document.getElementById('tppdTableBody');
  if (!tbody) return;

  tbody.textContent = '';

  if (!data || data.length === 0) {
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = 6;
    emptyTd.className = 'p-8 text-center text-slate-500';
    emptyTd.textContent = 'Tiada rekod senarai menunggu dipaparkan.';
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
    syncManagerCheckAllState([]);
    renderManagerMemoPagination(0);
    return;
  }

  const totalRecords = data.length;
  const totalPages = Math.ceil(totalRecords / MANAGER_MEMO_PAGE_SIZE) || 1;

  if (managerMemoCurrentPage > totalPages) managerMemoCurrentPage = totalPages;
  if (managerMemoCurrentPage < 1) managerMemoCurrentPage = 1;

  const startIndex = (managerMemoCurrentPage - 1) * MANAGER_MEMO_PAGE_SIZE;
  const pageRecords = data.slice(startIndex, startIndex + MANAGER_MEMO_PAGE_SIZE);

  const fragment = document.createDocumentFragment();

  pageRecords.forEach(row => {
    const isChecked = managerSelectedMemos.has(row.id);
    const penerimaAsal = extractPenerimaAsalDisplay(row) || '-';

    const tr = document.createElement('tr');
    tr.className = isChecked
      ? 'bg-indigo-50/70 hover:bg-indigo-50 transition-colors'
      : 'hover:bg-indigo-50/30 transition-colors';

    const tdCheck = document.createElement('td');
    tdCheck.className = 'p-4 border-b text-center align-top';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.value = row.id;
    chk.checked = isChecked;
    chk.className = 'tppd-memo-checkbox w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500 cursor-pointer transition-colors border-slate-300';
    chk.addEventListener('change', function() {
      toggleManagerMemoSelection(row.id, this.checked);
      tr.className = this.checked
        ? 'bg-indigo-50/70 hover:bg-indigo-50 transition-colors'
        : 'hover:bg-indigo-50/30 transition-colors';
    });
    tdCheck.appendChild(chk);
    tr.appendChild(tdCheck);

    const tdDetail = document.createElement('td');
    tdDetail.className = 'p-4 border-b align-top';
    const divNoRuj = document.createElement('div');
    divNoRuj.className = 'font-bold text-slate-700 uppercase text-xs';
    divNoRuj.textContent = row.no_rujukan || 'TIADA';
    const divTajuk = document.createElement('div');
    divTajuk.className = 'text-[11px] text-slate-500 mt-0.5 uppercase';
    divTajuk.textContent = row.tajuk_program || '-';
    const divAsal = document.createElement('div');
    divAsal.className = 'text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded inline-block mt-1.5';
    divAsal.title = 'Penerima Asal';
    divAsal.textContent = `Asal: ${penerimaAsal}`;
    tdDetail.appendChild(divNoRuj);
    tdDetail.appendChild(divTajuk);
    tdDetail.appendChild(divAsal);
    tr.appendChild(tdDetail);

    const tdDari = document.createElement('td');
    tdDari.className = 'p-4 border-b text-[11px] font-semibold text-slate-700 uppercase align-top';
    tdDari.textContent = row.dari || '-';
    tr.appendChild(tdDari);

    const tdTarikh = document.createElement('td');
    tdTarikh.className = 'p-4 border-b align-top';
    const divTarikh = document.createElement('div');
    divTarikh.className = 'font-semibold text-slate-700 text-[11px]';
    divTarikh.textContent = row.tarikh_terima || '-';
    const divMasa = document.createElement('div');
    divMasa.className = 'text-[10px] text-indigo-600 font-bold mt-0.5';
    divMasa.textContent = row.masa_rekod || '-';
    tdTarikh.appendChild(divTarikh);
    tdTarikh.appendChild(divMasa);
    tr.appendChild(tdTarikh);

    const tdFail = document.createElement('td');
    tdFail.className = 'p-4 border-b text-center align-top';
    if (row.file_url) {
      const aFail = document.createElement('a');
      aFail.href = row.file_url;
      aFail.target = '_blank';
      aFail.rel = 'noopener noreferrer';
      aFail.className = 'text-indigo-600 hover:text-indigo-800 text-[11px] font-bold underline';
      aFail.textContent = 'Lihat Fail';
      tdFail.appendChild(aFail);
    } else {
      tdFail.textContent = '-';
    }
    tr.appendChild(tdFail);

    const tdAksi = document.createElement('td');
    tdAksi.className = 'p-4 border-b text-center align-top';
    const btnAksi = document.createElement('button');
    btnAksi.type = 'button';
    btnAksi.className = 'bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors shadow-sm whitespace-nowrap flex items-center mx-auto';
    btnAksi.appendChild(createDelegationSvgIcon('M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z', 'w-3.5 h-3.5 mr-1'));
    btnAksi.appendChild(document.createTextNode(' Tindakan'));
    btnAksi.addEventListener('click', () => {
      openManagerAssignModal(row.id, false);
    });
    tdAksi.appendChild(btnAksi);
    tr.appendChild(tdAksi);

    fragment.appendChild(tr);
  });

  tbody.appendChild(fragment);

  const checkAllTarget = (isSuperAdminDelegationUser() && activeManagerAsalKey) ? data : pageRecords;
  syncManagerCheckAllState(checkAllTarget);

  renderManagerMemoPagination(totalRecords);
}

function renderManagerMemoPagination(totalRecords) {
  let container = document.getElementById('tppdPagination');

  if (!container) {
    const tbody = document.getElementById('tppdTableBody');
    const scrollContainer = tbody ? tbody.closest('.overflow-x-auto') : null;
    if (scrollContainer && scrollContainer.parentNode) {
      container = document.createElement('div');
      container.id = 'tppdPagination';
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

  const totalPages = Math.ceil(totalRecords / MANAGER_MEMO_PAGE_SIZE) || 1;
  const startRecord = (managerMemoCurrentPage - 1) * MANAGER_MEMO_PAGE_SIZE + 1;
  const endRecord = Math.min(managerMemoCurrentPage * MANAGER_MEMO_PAGE_SIZE, totalRecords);

  const isPrevDisabled = managerMemoCurrentPage <= 1;
  const isNextDisabled = managerMemoCurrentPage >= totalPages;

  container.textContent = '';

  const textDiv = buildManagerPaginationInfo(startRecord, endRecord, totalRecords, managerMemoCurrentPage, totalPages);

  const btnsDiv = document.createElement('div');
  btnsDiv.className = 'flex items-center space-x-2';

  const btnPrev = document.createElement('button');
  btnPrev.type = 'button';
  btnPrev.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 transition-colors flex items-center shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white';
  btnPrev.disabled = isPrevDisabled;
  btnPrev.appendChild(createDelegationSvgIcon('M15 19l-7-7 7-7', 'w-4 h-4 mr-1'));
  btnPrev.appendChild(document.createTextNode(' Sebelumnya'));
  btnPrev.addEventListener('click', () => window.changeManagerMemoPage(managerMemoCurrentPage - 1));

  const btnNext = document.createElement('button');
  btnNext.type = 'button';
  btnNext.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 transition-colors flex items-center shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white';
  btnNext.disabled = isNextDisabled;
  btnNext.appendChild(document.createTextNode('Seterusnya '));
  btnNext.appendChild(createDelegationSvgIcon('M9 5l7 7-7 7', 'w-4 h-4 ml-1'));
  btnNext.addEventListener('click', () => window.changeManagerMemoPage(managerMemoCurrentPage + 1));

  btnsDiv.appendChild(btnPrev);
  btnsDiv.appendChild(btnNext);

  container.appendChild(textDiv);
  container.appendChild(btnsDiv);
}

window.changeManagerMemoPage = function(targetPage) {
  const visibleRecords = getVisibleManagerMemos();
  const totalPages = Math.ceil(visibleRecords.length / MANAGER_MEMO_PAGE_SIZE) || 1;
  if (targetPage < 1 || targetPage > totalPages) return;
  managerMemoCurrentPage = targetPage;
  renderManagerTable(visibleRecords);

  const tbody = document.getElementById('tppdTableBody');
  if (tbody) {
    const scrollContainer = tbody.closest('.overflow-x-auto');
    if (scrollContainer) scrollContainer.scrollTop = 0;
  }
};

window.toggleManagerMemoSelection = function(id, isChecked) {
  const useFilteredAll = isSuperAdminDelegationUser() && Boolean(activeManagerAsalKey);

  if (isChecked) {
    managerSelectedMemos.add(id);
    if (useFilteredAll) manualDeselectedAsalIds.delete(id);
  } else {
    managerSelectedMemos.delete(id);
    if (useFilteredAll) manualDeselectedAsalIds.add(id);
  }

  updateTppdBulkButton();

  const visibleRecords = getVisibleManagerMemos();
  const startIndex = (managerMemoCurrentPage - 1) * MANAGER_MEMO_PAGE_SIZE;
  const pageRecords = visibleRecords.slice(startIndex, startIndex + MANAGER_MEMO_PAGE_SIZE);
  syncManagerCheckAllState(useFilteredAll ? visibleRecords : pageRecords);
};

window.toggleAllManagerMemos = function(isChecked) {
  const useFilteredAll = isSuperAdminDelegationUser() && Boolean(activeManagerAsalKey);
  const visibleRecords = getVisibleManagerMemos();
  const startIndex = (managerMemoCurrentPage - 1) * MANAGER_MEMO_PAGE_SIZE;
  const pageRecords = visibleRecords.slice(startIndex, startIndex + MANAGER_MEMO_PAGE_SIZE);
  const targetRecords = useFilteredAll ? visibleRecords : pageRecords;

  targetRecords.forEach(r => {
    if (isChecked) {
      managerSelectedMemos.add(r.id);
      if (useFilteredAll) manualDeselectedAsalIds.delete(r.id);
    } else {
      managerSelectedMemos.delete(r.id);
      if (useFilteredAll) manualDeselectedAsalIds.add(r.id);
    }
  });

  const checkboxes = document.querySelectorAll('.tppd-memo-checkbox');
  checkboxes.forEach(cb => {
    cb.checked = isChecked;
    const rowEl = cb.closest('tr');
    if (rowEl) {
      rowEl.className = isChecked
        ? 'bg-indigo-50/70 hover:bg-indigo-50 transition-colors'
        : 'hover:bg-indigo-50/30 transition-colors';
    }
  });

  syncManagerCheckAllState(targetRecords);
  updateTppdBulkButton();
};

window.selectManagerMemosByAsal = function(asalKey) {
  if (!isSuperAdminDelegationUser()) return;

  const normalizedKey = String(asalKey || '').trim().replace(/\s+/g, ' ').toUpperCase();
  activeManagerAsalKey = normalizedKey;
  manualDeselectedAsalIds.clear();
  managerSelectedMemos.clear();
  managerMemoCurrentPage = 1;

  if (normalizedKey) {
    let matchCount = 0;
    managerMemoData.forEach(row => {
      if (extractPenerimaAsalKey(row) === normalizedKey) {
        managerSelectedMemos.add(row.id);
        matchCount += 1;
      }
    });

    if (matchCount === 0) {
      activeManagerAsalKey = '';
    }
  }

  updateTppdBulkButton();
  renderManagerTable(getVisibleManagerMemos());
};

window.clearManagerMemoSelection = function() {
  activeManagerAsalKey = '';
  manualDeselectedAsalIds.clear();
  managerSelectedMemos.clear();
  managerMemoCurrentPage = 1;
  const selectEl = document.getElementById('tppdSelectByAsal');
  if (selectEl) selectEl.value = '';
  updateTppdBulkButton();
  renderManagerTable(getVisibleManagerMemos());
};

function updateTppdBulkButton() {
  const btn = document.getElementById('btnPukalTppdAssign');
  const countSpan = document.getElementById('countPukalTppd');

  if (btn && countSpan) {
    if (managerSelectedMemos.size > 0) {
      btn.classList.remove('hidden');
      countSpan.textContent = String(managerSelectedMemos.size);
    } else {
      countSpan.textContent = '0';
      btn.classList.add('hidden');
    }
  }

  syncManagerAsalStatusUI();
}

function updateTppdBatchProgressUI(current, total, text) {
  const container = document.getElementById('tppdBatchProgressContainer');
  const bar = document.getElementById('tppdBatchProgressBar');
  const percentage = document.getElementById('tppdBatchPercentage');
  const statusText = document.getElementById('tppdBatchStatusText');

  if (!container || !bar || !percentage || !statusText) return;

  if (total === 0) {
    container.classList.add('hidden');
    return;
  }

  container.classList.remove('hidden');
  const perc = Math.round((current / total) * 100);

  bar.style.width = `${perc}%`;
  percentage.textContent = `${perc}%`;
  statusText.textContent = text || `Memproses ${current}/${total} delegasi...`;
}

window.openManagerAssignModal = function(id = null, isBulk = false) {
  if (isBulk && managerSelectedMemos.size === 0) {
    return window.showMessage("Sila pilih sekurang-kurangnya satu memo daripada jadual untuk tindakan pukal.", "error");
  }

  const targetMemo = !isBulk ? managerMemoData.find(x => x.id === id) : null;
  if (!isBulk && !targetMemo) return;

  const form = document.getElementById('formTppdAssign');
  if (form) form.reset();

  const carianInput = document.getElementById('carianPegawaiTppd');
  if (carianInput) carianInput.value = '';

  const dropEl = document.getElementById('dropdownCarianTppd');
  if (dropEl) dropEl.classList.add('hidden');

  const bulkInput = document.getElementById('tppdIsBulk');
  if (bulkInput) bulkInput.value = isBulk ? 'true' : 'false';

  managerSelected.clear();
  renderManagerTags();

  const activeAdmin = window.currentAdmin || (typeof currentAdmin !== 'undefined' ? currentAdmin : null);
  const isRoleTPPD = activeAdmin && activeAdmin.role === 'TPPD';
  const isGlobalAdmin = activeAdmin && activeAdmin.isSystemAdmin;

  if (carianInput) {
    carianInput.placeholder = (isRoleTPPD || isGlobalAdmin) ? "Akses Global: Carian Rentas Sektor..." : "Taip nama pegawai seliaan anda...";
  }

  const isSuperAdminBulkByAsal = isBulk && isSuperAdminDelegationUser() && Boolean(activeManagerAsalKey);
  const isSuperAdminSingleAsal = !isBulk && isSuperAdminDelegationUser() && Boolean(targetMemo);
  const targetAsalKey = isSuperAdminSingleAsal ? extractPenerimaAsalKey(targetMemo) : activeManagerAsalKey;
  const preselectedAsal = (isSuperAdminBulkByAsal || isSuperAdminSingleAsal)
    ? resolveManagerAsalRecipient(targetAsalKey, targetMemo)
    : null;
  let preselectedSektorUnitReady = false;

  const sSelect = document.getElementById('tppdSektorSelect');
  if (sSelect) {
    sSelect.textContent = '';
    const defOpt = document.createElement('option');
    defOpt.value = "";
    defOpt.textContent = "-- Sila Pilih Sektor --";
    sSelect.appendChild(defOpt);

    const dataPegawai = typeof adminPegawaiData !== 'undefined' ? adminPegawaiData : [];
    let availableSektors = [];
    if (isRoleTPPD || isGlobalAdmin) {
      availableSektors = dataPegawai.map(p => p.sektor).filter(Boolean);
    } else if (activeAdmin && activeAdmin.managerSektor) {
      availableSektors = [activeAdmin.managerSektor];
    }

    const unikSektor = [...new Set(availableSektors)].sort();
    unikSektor.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      sSelect.appendChild(opt);
    });

    const uSelect = document.getElementById('tppdUnitSelect');
    const nc = document.getElementById('tppdNamaContainer');

    if (preselectedAsal && preselectedAsal.emel) {
      managerSelected.set(preselectedAsal.emel, preselectedAsal.nama);
      renderManagerTags();
    }

    const hasAutoSektor = Boolean(
      preselectedAsal &&
      preselectedAsal.sektor &&
      Array.from(sSelect.options).some(opt => opt.value === preselectedAsal.sektor)
    );

    if (hasAutoSektor) {
      sSelect.value = preselectedAsal.sektor;
      window.populateManagerUnit();
      const hasAutoUnit = Boolean(
        preselectedAsal.unit &&
        uSelect &&
        Array.from(uSelect.options).some(opt => opt.value === preselectedAsal.unit)
      );
      if (hasAutoUnit) {
        uSelect.value = preselectedAsal.unit;
        populateManagerNama();
        preselectedSektorUnitReady = true;
      }
    } else if (!(isRoleTPPD || isGlobalAdmin) && unikSektor.length === 1) {
      sSelect.value = unikSektor[0];
      window.populateManagerUnit();
    } else {
      if (uSelect) {
        uSelect.textContent = '';
        const defUOpt = document.createElement('option');
        defUOpt.value = "";
        defUOpt.textContent = "Pilih Sektor Dahulu";
        uSelect.appendChild(defUOpt);
        uSelect.disabled = true;
      }
      if (nc) {
        nc.textContent = '';
        const warn = document.createElement('div');
        warn.className = 'text-slate-400 italic text-sm mt-1';
        warn.textContent = 'Sila Pilih Sektor Atau Gunakan Carian Pantas Dahulu';
        nc.appendChild(warn);
      }
    }
  }

  const infoContainer = document.getElementById('tppdDisplayInfo');
  if (infoContainer) {
    infoContainer.textContent = '';

    if (isBulk) {
      const bulkDiv = document.createElement('div');
      bulkDiv.className = 'flex items-center text-indigo-700 bg-indigo-100/50 p-2 rounded border border-indigo-200 shadow-sm mt-2';
      bulkDiv.appendChild(createDelegationSvgIcon('M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z', 'w-5 h-5 mr-2'));
      const bulkSpan = document.createElement('span');
      bulkSpan.className = 'text-sm font-bold';
      bulkSpan.textContent = `Mod Pukal: ${managerSelectedMemos.size} Surat dipilih untuk penugasan serentak.`;
      bulkDiv.appendChild(bulkSpan);
      infoContainer.appendChild(bulkDiv);

      const bulkBadge = createAutoSelectBadge(
        preselectedAsal,
        preselectedSektorUnitReady,
        isSuperAdminBulkByAsal ? activeManagerAsalKey : ''
      );
      if (bulkBadge) infoContainer.appendChild(bulkBadge);
    } else {
      const m = targetMemo;
      const memoIdInput = document.getElementById('tppdMemoId');
      if (memoIdInput) memoIdInput.value = m.id;

      const pTajukTitle = document.createElement('p');
      pTajukTitle.className = 'text-[10px] font-bold text-indigo-600 uppercase tracking-wider mb-0.5 mt-2';
      pTajukTitle.textContent = 'Perkara / Tajuk Surat';

      const pTajuk = document.createElement('p');
      pTajuk.className = 'text-sm font-semibold text-slate-700 mb-2 leading-tight';
      pTajuk.textContent = m.tajuk_program || '-';

      const pRujTitle = document.createElement('p');
      pRujTitle.className = 'text-[10px] font-bold text-indigo-600 uppercase tracking-wider mb-0.5';
      pRujTitle.textContent = 'No. Rujukan';

      const pRuj = document.createElement('p');
      pRuj.className = 'text-sm font-semibold text-slate-700 leading-tight';
      pRuj.textContent = m.no_rujukan || 'TIADA RUJUKAN';

      infoContainer.appendChild(pTajukTitle);
      infoContainer.appendChild(pTajuk);
      infoContainer.appendChild(pRujTitle);
      infoContainer.appendChild(pRuj);

      if (isSuperAdminSingleAsal) {
        const singleBadge = createAutoSelectBadge(
          preselectedAsal,
          preselectedSektorUnitReady,
          targetAsalKey
        );
        if (singleBadge) infoContainer.appendChild(singleBadge);
      }
    }
  }

  const btnSubmit = document.getElementById('btnSubmitTppdAssign');
  if (btnSubmit) btnSubmit.textContent = 'Sahkan Penugasan';

  if (typeof toggleModal === 'function') {
    toggleModal('modalTppdAssign', true);
  }
};

window.populateManagerUnit = function() {
  const sk = document.getElementById('tppdSektorSelect')?.value || '';
  const uSelect = document.getElementById('tppdUnitSelect');
  const nc = document.getElementById('tppdNamaContainer');
  if (!uSelect || !nc) return;

  uSelect.textContent = '';
  const defOpt = document.createElement('option');
  defOpt.value = "";
  defOpt.textContent = "-- Sila Pilih Unit --";
  uSelect.appendChild(defOpt);

  const dataPegawai = typeof adminPegawaiData !== 'undefined' ? adminPegawaiData : [];

  if (sk) {
    const unitSektor = dataPegawai.filter(p => p.sektor === sk).map(p => p.unit).filter(Boolean);
    const unikUnit = [...new Set(unitSektor)].sort();

    unikUnit.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u;
      opt.textContent = u;
      uSelect.appendChild(opt);
    });
    uSelect.disabled = false;

    nc.textContent = '';
    const warn = document.createElement('div');
    warn.className = 'text-slate-400 italic text-sm mt-1';
    warn.textContent = 'Sila Pilih Unit Dahulu';
    nc.appendChild(warn);
  } else {
    uSelect.disabled = true;
    nc.textContent = '';
    const warn = document.createElement('div');
    warn.className = 'text-slate-400 italic text-sm mt-1';
    warn.textContent = 'Sila Pilih Sektor & Unit Dahulu';
    nc.appendChild(warn);
  }
};

window.handleCarianTppd = function(e) {
  const query = (e.target.value || '').toLowerCase().trim();
  const dropdown = document.getElementById('dropdownCarianTppd');
  if (!dropdown) return;
  dropdown.textContent = '';

  if (query.length < 2) {
    dropdown.classList.add('hidden');
    return;
  }

  const activeAdmin = window.currentAdmin || (typeof currentAdmin !== 'undefined' ? currentAdmin : null);
  const isRoleTPPD = activeAdmin && activeAdmin.role === 'TPPD';
  const isGlobalAdmin = activeAdmin && activeAdmin.isSystemAdmin;

  const dataPegawai = typeof adminPegawaiData !== 'undefined' ? adminPegawaiData : [];
  const results = dataPegawai.filter(p => {
    const textMatch = (p.nama && p.nama.toLowerCase().includes(query)) ||
                      (p.unit && p.unit.toLowerCase().includes(query)) ||
                      (p.sektor && p.sektor.toLowerCase().includes(query));
    if (isRoleTPPD || isGlobalAdmin) return textMatch;
    return activeAdmin && p.sektor === activeAdmin.managerSektor && textMatch;
  }).slice(0, 15);

  if (results.length === 0) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'p-3 text-sm text-slate-500 italic text-center font-medium';
    emptyDiv.textContent = (isRoleTPPD || isGlobalAdmin) ? 'Tiada padanan dijumpai...' : 'Tiada padanan di dalam sektor anda...';
    dropdown.appendChild(emptyDiv);
  } else {
    results.forEach(p => {
      const div = document.createElement('div');
      div.className = "p-3 hover:bg-indigo-50 border-b border-slate-100 cursor-pointer transition-colors group";

      const nDiv = document.createElement('div');
      nDiv.className = "text-sm font-bold text-slate-700 group-hover:text-indigo-700";
      nDiv.textContent = p.nama;

      const uDiv = document.createElement('div');
      uDiv.className = "text-xs text-slate-500 mt-0.5 group-hover:text-indigo-500 font-medium";
      uDiv.textContent = (isRoleTPPD || isGlobalAdmin) ? (p.sektor || '').replace(/^\d{2}\s/, '') + ' - ' + (p.unit || '') : (p.unit || '');

      div.appendChild(nDiv);
      div.appendChild(uDiv);
      div.addEventListener('click', () => selectPegawaiCarianTppd(p.emel_rasmi, p.nama, p.sektor, p.unit));
      dropdown.appendChild(div);
    });
  }
  dropdown.classList.remove('hidden');
};

window.selectPegawaiCarianTppd = function(emel, nama, sektor, unit) {
  const input = document.getElementById('carianPegawaiTppd');
  const dropdown = document.getElementById('dropdownCarianTppd');
  const elSektor = document.getElementById('tppdSektorSelect');
  const elUnit = document.getElementById('tppdUnitSelect');

  if (elSektor) elSektor.value = sektor;
  window.populateManagerUnit();
  if (elUnit) elUnit.value = unit;

  managerSelected.set(emel, nama);
  populateManagerNama();
  renderManagerTags();

  if (input) input.value = '';
  if (dropdown) dropdown.classList.add('hidden');
};

function populateManagerNama() {
  const sk = document.getElementById('tppdSektorSelect')?.value || '';
  const un = document.getElementById('tppdUnitSelect')?.value || '';
  const nc = document.getElementById('tppdNamaContainer');
  if (!nc) return;
  nc.textContent = '';

  const activeAdmin = window.currentAdmin || (typeof currentAdmin !== 'undefined' ? currentAdmin : null);
  const isRoleTPPD = activeAdmin && activeAdmin.role === 'TPPD';
  const isGlobalAdmin = activeAdmin && activeAdmin.isSystemAdmin;

  const dataPegawai = typeof adminPegawaiData !== 'undefined' ? adminPegawaiData : [];

  if (sk && un) {
    const header = document.createElement('div');
    header.className = 'flex items-center justify-between pb-2 mb-2 border-b border-slate-200 sticky top-0 bg-slate-50 z-10';

    const spanTitle = document.createElement('span');
    spanTitle.className = 'text-xs font-bold text-slate-500 uppercase';
    spanTitle.textContent = `${(isRoleTPPD || isGlobalAdmin) ? 'Senarai Pegawai' : 'Pegawai Seliaan Anda'} (${un})`;

    const btnToggleAll = document.createElement('button');
    btnToggleAll.type = 'button';
    btnToggleAll.className = 'text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-100 hover:bg-indigo-200 px-3 py-1.5 rounded transition-colors shadow-sm focus:outline-none';
    btnToggleAll.textContent = 'Pilih Semua / Batal';
    btnToggleAll.addEventListener('click', window.selectAllManagerInUnit);

    header.appendChild(spanTitle);
    header.appendChild(btnToggleAll);
    nc.appendChild(header);

    const pegs = dataPegawai.filter(p => p.sektor === sk && p.unit === un).sort((a, b) => (a.nama || '').localeCompare(b.nama || ''));

    pegs.forEach((p, i) => {
      const isChecked = managerSelected.has(p.emel_rasmi);

      const div = document.createElement('div');
      div.className = 'flex items-center mb-2 hover:bg-indigo-50/70 p-2 rounded transition-colors border border-transparent hover:border-indigo-100';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.id = `m_c_${i}`;
      chk.value = p.nama;
      chk.checked = isChecked;
      chk.setAttribute('data-email', p.emel_rasmi);
      chk.className = 'w-4 h-4 text-indigo-600 rounded m-checkbox focus:ring-indigo-500';
      chk.addEventListener('change', function() {
        toggleManagerPenerima(this.value, this.getAttribute('data-email'), this.checked);
      });

      const lbl = document.createElement('label');
      lbl.htmlFor = `m_c_${i}`;
      lbl.className = 'ml-3 text-sm font-medium text-slate-700 cursor-pointer flex-1 select-none';
      lbl.textContent = p.nama;

      if (isRoleTPPD || isGlobalAdmin) {
        const subSektor = document.createElement('span');
        subSektor.className = 'text-[10px] text-slate-400 ml-1';
        subSektor.textContent = `(${(p.sektor || '').replace(/^\d{2}\s/, '')})`;
        lbl.appendChild(subSektor);
      }

      div.appendChild(chk);
      div.appendChild(lbl);
      nc.appendChild(div);
    });
  } else {
    const warn = document.createElement('div');
    warn.className = 'text-slate-400 italic text-sm mt-1';
    warn.textContent = 'Sila Pilih Unit Atau Gunakan Carian Pantas Dahulu';
    nc.appendChild(warn);
  }
}

window.toggleManagerPenerima = function(nama, emel, isChecked) {
  if (isChecked) {
    managerSelected.set(emel, nama);
  } else {
    managerSelected.delete(emel);
  }
  renderManagerTags();
};

window.selectAllManagerInUnit = function() {
  const checkboxes = document.querySelectorAll('.m-checkbox');
  if (checkboxes.length === 0) return;

  const allChecked = Array.from(checkboxes).every(c => c.checked);
  checkboxes.forEach(c => {
    c.checked = !allChecked;
    toggleManagerPenerima(c.value, c.getAttribute('data-email'), !allChecked);
  });
};

window.removeManagerTag = function(emel) {
  managerSelected.delete(emel);
  const cb = document.querySelector(`.m-checkbox[data-email="${emel}"]`);
  if (cb) cb.checked = false;
  renderManagerTags();
};

function renderManagerTags() {
  const container = document.getElementById('tppdSelectedTagsContainer');
  const hiddenCheck = document.getElementById('tppdHiddenEmailCheck');
  if (!container) return;

  container.textContent = '';

  if (managerSelected.size === 0) {
    const spanEmpty = document.createElement('span');
    spanEmpty.className = 'text-sm text-slate-400 italic mt-1 ml-1';
    spanEmpty.textContent = 'Belum ada penerima dipilih...';
    container.appendChild(spanEmpty);
    if (hiddenCheck) hiddenCheck.value = '';
    return;
  }

  if (hiddenCheck) hiddenCheck.value = 'OK';

  managerSelected.forEach((nama, emel) => {
    const tag = document.createElement('div');
    tag.className = 'inline-flex items-center bg-indigo-50 text-indigo-700 text-xs font-bold px-3 py-1.5 rounded-full border border-indigo-200 shadow-sm transition-transform hover:-translate-y-0.5';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = nama;

    const btnRemove = document.createElement('button');
    btnRemove.type = 'button';
    btnRemove.setAttribute('data-email', emel);
    btnRemove.className = 'ml-2 text-indigo-400 hover:text-red-500 focus:outline-none transition-colors';
    btnRemove.appendChild(createDelegationSvgIcon('M6 18L18 6M6 6l12 12', 'w-4 h-4'));
    btnRemove.addEventListener('click', function() {
      removeManagerTag(this.getAttribute('data-email'));
    });

    tag.appendChild(nameSpan);
    tag.appendChild(btnRemove);
    container.appendChild(tag);
  });
}

async function handleManagerAssignSubmit(e) {
  e.preventDefault();
  if (managerSelected.size === 0) return window.showMessage("Sila pilih sekurang-kurangnya 1 pegawai penerima.", "error");

  const isBulk = document.getElementById('tppdIsBulk')?.value === 'true';
  if (isBulk && managerSelectedMemos.size === 0) return window.showMessage("Ralat sistem: Tiada memo dipilih untuk tindakan pukal.", "error");

  const btn = document.getElementById('btnSubmitTppdAssign');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '';
    const loader = document.createElement('div');
    loader.className = 'loader mr-2 border-white border-top-indigo-600 w-4 h-4';
    btn.appendChild(loader);
    btn.appendChild(document.createTextNode(' Memproses...'));
  }

  const targetSektor = document.getElementById('tppdSektorSelect')?.value || '';
  const targetUnit = document.getElementById('tppdUnitSelect')?.value || '';

  const baseNames = Array.from(managerSelected.values());
  const baseEmails = Array.from(managerSelected.keys());

  if (typeof toggleModal === 'function') {
    toggleModal('modalTppdAssign', false);
  }
  isProcessingTppdBatch = true;

  const idsToProcess = isBulk ? Array.from(managerSelectedMemos) : [parseInt(document.getElementById('tppdMemoId')?.value || '0', 10)];
  const totalJobs = idsToProcess.length;
  let successCount = 0;
  let errorCount = 0;

  const activeAdmin = window.currentAdmin || (typeof currentAdmin !== 'undefined' ? currentAdmin : null);
  const adminEmail = (activeAdmin && activeAdmin.email) ? activeAdmin.email.toLowerCase() : '';

  const dataPegawai = typeof adminPegawaiData !== 'undefined' ? adminPegawaiData : [];
  const managerProfile = dataPegawai.find(p => p.emel_rasmi && p.emel_rasmi.toLowerCase() === adminEmail);
  let actualDelegasiNama = 'Pihak Pengurusan';

  if (managerProfile) {
    actualDelegasiNama = managerProfile.nama;
  } else if (activeAdmin && activeAdmin.isSystemAdmin) {
    actualDelegasiNama = 'Pentadbir Sistem (Bagi Pihak Pengurusan)';
  } else if (activeAdmin && activeAdmin.managerUnit) {
    actualDelegasiNama = activeAdmin.managerUnit;
  }

  try {
    if (window.appConfigReady && typeof window.appConfigReady.then === 'function') {
      await window.appConfigReady;
    }

    const client = window._supabase;
    if (!client || typeof client.from !== 'function') {
      throw new Error("Klien Supabase belum sedia.");
    }

    for (let i = 0; i < totalJobs; i++) {
      const currentId = idsToProcess[i];
      const m = managerMemoData.find(x => x.id === currentId);

      if (!m) {
        errorCount++;
        continue;
      }

      updateTppdBatchProgressUI(i, totalJobs, `Menetapkan ID #${currentId} (${i+1}/${totalJobs})...`);

      try {
        let finalEventId = m.calendar_event_id;

        if (!finalEventId) {
          finalEventId = 'RESOLVED_NO_CAL';
        } else if (finalEventId.startsWith('PENDING_')) {
          finalEventId = finalEventId.replace('PENDING_', '');
        }

        const { error: updateError } = await client.from('memo_rekod').update({
          sektor: targetSektor,
          unit: targetUnit,
          nama_penerima: baseNames.join(', '),
          emel_penerima: baseEmails.join(', '),
          calendar_event_id: finalEventId
        }).eq('id', currentId);

        if (updateError) throw updateError;

        const selfDelegationEmail = baseEmails.find(e => e.toLowerCase() === adminEmail);
        const isSelfAssigned = !!selfDelegationEmail;
        const isSelfAssignOnly = baseEmails.length === 1 && isSelfAssigned;

        const notifyEmails = baseEmails.filter(e => e.toLowerCase() !== adminEmail);
        const notifyNames = notifyEmails.map(e => managerSelected.get(e) || e);

        if (notifyEmails.length > 0 && window.GAS_URL) {
          await fetch(window.GAS_URL, {
            method: 'POST',
            redirect: "follow",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
              action: 'notifyExtraEmailsOnly',
              sektor: targetSektor,
              unit: targetUnit,
              newEmailsOnly: notifyEmails,
              delegasiNama: actualDelegasiNama,
              picNames: notifyNames,
              noRujukan: m.no_rujukan || 'TIADA',
              tajukProgram: m.tajuk_program,
              fileUrl: m.file_url || 'Tiada Salinan'
            })
          });
        }

        if (isSelfAssigned && window.GAS_URL) {
          await fetch(window.GAS_URL, {
            method: 'POST',
            redirect: "follow",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
              action: 'notifyDelegationSelfConfirmation',
              sektor: targetSektor,
              unit: targetUnit,
              delegasiEmail: selfDelegationEmail,
              delegasiNama: actualDelegasiNama,
              picNames: notifyNames,
              picEmails: notifyEmails,
              isSelfAssignOnly: isSelfAssignOnly,
              noRujukan: m.no_rujukan || 'TIADA',
              tajukProgram: m.tajuk_program,
              fileUrl: m.file_url || 'Tiada Salinan'
            })
          });
        }

        successCount++;
      } catch (jobErr) {
        errorCount++;
      }
    }

    if (window.CacheService) await window.CacheService.clearStore('memo_rekod');

    updateTppdBatchProgressUI(totalJobs, totalJobs, "Penugasan Selesai.");
    loadManagerMemo();

    if (typeof allRecords !== 'undefined') {
      allRecords = [];
    }

    let finalMsg = '';
    if (isBulk) {
      finalMsg = `Operasi Pukal Selesai.<br><br>Berjaya: ${successCount} Memo<br>Gagal: ${errorCount} Memo<br><br>Penugasan rekod telah dikemaskini.`;
    } else {
      finalMsg = "Pengesahan berjaya. Penugasan rekod telah dikemaskini dan emel pemakluman telah disalurkan kepada pegawai pelaksana atau delegasi berkaitan (jika berkaitan).";
    }

    if (errorCount > 0) {
      window.showMessage(finalMsg, "error");
    } else {
      window.showMessage(finalMsg, "success");
    }
  } catch (err) {
    window.showMessage("Ralat luar jangka: " + err.message, "error");
  } finally {
    isProcessingTppdBatch = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Sahkan Penugasan';
    }
    setTimeout(() => updateTppdBatchProgressUI(0, 0), 2000);
  }
}

window.loadManagerMemo = loadManagerMemo;
window.renderManagerTable = renderManagerTable;
window.renderManagerMemoPagination = renderManagerMemoPagination;
window.populateManagerNama = populateManagerNama;
window.renderManagerTags = renderManagerTags;
window.handleManagerAssignSubmit = handleManagerAssignSubmit;
window.updateTppdBulkButton = updateTppdBulkButton;
window.updateTppdBatchProgressUI = updateTppdBatchProgressUI;