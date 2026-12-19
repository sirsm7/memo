(function() {
  if (window.__adminSpellcheckInitialized) {
    return;
  }
  window.__adminSpellcheckInitialized = true;

  const LEGACY_DICT_STORAGE_KEY = 'memo_ag_custom_spell_dict_v1';
  const SPELLCHECK_PAGE_SIZE = 20;

  let activeSpellScope = 'TAJUK';
  let lastSpellScanWasSuperAdmin = false;
  let spellcheckCurrentPage = 1;
  let spellcheckIssuesCache = [];
  let spellcheckFilteredIssues = [];
  const spellcheckDraftEdits = new Map();
  const processedSpellMemoTitles = new Map();
  const pendingDictWords = new Set();
  const savingSpellMemoIds = new Set();
  let activeInlineDictKey = null;
  const inlineDictDraftValues = new Map();
  let activeFullTitleEditMemoId = null;
  const fullTitleEditDrafts = new Map();
  let dariCurrentPage = 1;
  let dariIssuesCache = [];
  let dariFilteredIssues = [];
  const dariDraftEdits = new Map();
  const processedSpellDariValues = new Map();
  const savingSpellDariMemoIds = new Set();
  let activeDariInlineDictKey = null;
  const dariInlineDictDraftValues = new Map();
  let activeFullDariEditMemoId = null;
  const fullDariEditDrafts = new Map();
  let hasCompletedInitialSpellScan = false;
  const customDictWords = new Set();
  let customDictRows = [];
  let customDictVersion = 0;
  let customDictLoaded = false;
  let customDictChannel = null;
  let customDictLoadPromise = null;
  let isSubscribingCustomDict = false;
  let customDictChannelSeq = 0;
  let customDictReconnectTimer = null;
  let customDictReconnectAttempts = 0;
  const customTypoMap = new Map();
  let customTypoRows = [];
  let customTypoLoaded = false;
  let customTypoChannel = null;
  let customTypoLoadPromise = null;
  let isSubscribingCustomTypo = false;
  let customTypoChannelSeq = 0;
  let customTypoReconnectTimer = null;
  let customTypoReconnectAttempts = 0;
  const pendingTypoPairs = new Set();
  const MAX_DICT_RECONNECT_ATTEMPTS = 2;
  let activeSpellScanToken = 0;
  const titleAnalysisCache = new Map();
  const MAX_TITLE_CACHE_SIZE = 1500;

  try {
    if (typeof window.localStorage !== 'undefined') {
      window.localStorage.removeItem(LEGACY_DICT_STORAGE_KEY);
    }
  } catch (e) {}

  function getActiveSchemaName() {
    if (window.__ENV && window.__ENV.SUPABASE_SCHEMA) {
      return String(window.__ENV.SUPABASE_SCHEMA).trim();
    }
    return 'memo_ag';
  }

  function notifyDictionaryUpdated() {
    customDictVersion += 1;
    titleAnalysisCache.clear();
    window.dispatchEvent(new CustomEvent('spellcheckDictionaryUpdated', {
      detail: { count: customDictWords.size, typoCount: customTypoMap.size }
    }));
  }

  function getActiveStaffSession() {
    if (window.currentAdmin && window.currentAdmin.email) {
      return window.currentAdmin;
    }
    try {
      const raw = sessionStorage.getItem('memo_admin_session');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.email) {
          return parsed;
        }
      }
    } catch (e) {}
    return null;
  }

  function isSystemAdminActive() {
    const session = getActiveStaffSession();
    if (!session) return false;
    if (session.isSystemAdmin === true) return true;
    const role = String(session.role || '').trim().toUpperCase();
    return role === 'ADMIN' || role === 'SUPER ADMIN';
  }

  function isSuperAdminActive() {
    const session = getActiveStaffSession();
    if (!session) return false;
    const role = String(session.role || '').trim().toUpperCase();
    return role === 'SUPER ADMIN';
  }

  function normalizeSpellScope(scope) {
    return String(scope || '').trim().toUpperCase() === 'DARI' ? 'DARI' : 'TAJUK';
  }

  function getEffectiveScope(scope) {
    const target = normalizeSpellScope(scope);
    if (target === 'DARI' && !isSuperAdminActive()) {
      return 'TAJUK';
    }
    return target;
  }

  function getScopeMeta(scope = activeSpellScope) {
    const target = getEffectiveScope(scope);
    if (target === 'DARI') {
      return {
        scope: 'DARI',
        dbField: 'dari',
        label: 'Daripada Siapa',
        itemLabel: 'pengirim',
        fullEditBtnLabel: 'Edit Pengirim Penuh',
        fullEditBtnTitle: 'Sunting keseluruhan ruang Daripada Siapa secara terus',
        saveBtnLabel: 'Simpan Pengirim',
        savingBadgeText: 'Menyimpan kemaskini pengirim...',
        dictInputPrefix: 'spellDariDictInput_',
        fullInputPrefix: 'spellFullDariInput_',
        btnConfirmPrefix: 'btnConfirmDariDict_',
        emptyErrorMsg: 'Ruang Daripada Siapa tidak boleh dibiarkan kosong.',
        cleanMsg: 'Semua ruang Daripada Siapa mematuhi kamus Bahasa Melayu dan Bahasa Inggeris.'
      };
    }
    return {
      scope: 'TAJUK',
      dbField: 'tajuk_program',
      label: 'Tajuk Surat',
      itemLabel: 'tajuk surat',
      fullEditBtnLabel: 'Edit Tajuk Penuh',
      fullEditBtnTitle: 'Sunting keseluruhan tajuk surat secara terus',
      saveBtnLabel: 'Simpan Tajuk',
      savingBadgeText: 'Menyimpan kemaskini tajuk...',
      dictInputPrefix: 'spellDictInput_',
      fullInputPrefix: 'spellFullTitleInput_',
      btnConfirmPrefix: 'btnConfirmDict_',
      emptyErrorMsg: 'Perkara / Tajuk Surat tidak boleh dibiarkan kosong.',
      cleanMsg: 'Semua Perkara / Tajuk Surat mematuhi kamus Bahasa Melayu dan Bahasa Inggeris.'
    };
  }

  function getScopeState(scope = activeSpellScope) {
    const target = normalizeSpellScope(scope);
    if (target === 'DARI') {
      return {
        get currentPage() { return dariCurrentPage; },
        set currentPage(val) { dariCurrentPage = val; },
        get issuesCache() { return dariIssuesCache; },
        set issuesCache(val) { dariIssuesCache = val; },
        get filteredIssues() { return dariFilteredIssues; },
        set filteredIssues(val) { dariFilteredIssues = val; },
        draftEdits: dariDraftEdits,
        processedMap: processedSpellDariValues,
        savingIds: savingSpellDariMemoIds,
        get activeInlineDictKey() { return activeDariInlineDictKey; },
        set activeInlineDictKey(val) { activeDariInlineDictKey = val; },
        inlineDictDraftValues: dariInlineDictDraftValues,
        get activeFullEditMemoId() { return activeFullDariEditMemoId; },
        set activeFullEditMemoId(val) { activeFullDariEditMemoId = val; },
        fullEditDrafts: fullDariEditDrafts
      };
    }
    return {
      get currentPage() { return spellcheckCurrentPage; },
      set currentPage(val) { spellcheckCurrentPage = val; },
      get issuesCache() { return spellcheckIssuesCache; },
      set issuesCache(val) { spellcheckIssuesCache = val; },
      get filteredIssues() { return spellcheckFilteredIssues; },
      set filteredIssues(val) { spellcheckFilteredIssues = val; },
      draftEdits: spellcheckDraftEdits,
      processedMap: processedSpellMemoTitles,
      savingIds: savingSpellMemoIds,
      get activeInlineDictKey() { return activeInlineDictKey; },
      set activeInlineDictKey(val) { activeInlineDictKey = val; },
      inlineDictDraftValues: inlineDictDraftValues,
      get activeFullEditMemoId() { return activeFullTitleEditMemoId; },
      set activeFullEditMemoId(val) { activeFullTitleEditMemoId = val; },
      fullEditDrafts: fullTitleEditDrafts
    };
  }

  function syncSpellcheckRoleUI() {
    const superAllowed = isSuperAdminActive();
    if (!superAllowed) {
      activeSpellScope = 'TAJUK';
    }
    const effective = getEffectiveScope(activeSpellScope);

    const scopeBar = document.getElementById('spellcheckScopeBar');
    if (scopeBar) {
      scopeBar.classList.toggle('hidden', !superAllowed);
    }

    const btnTajuk = document.getElementById('btnSpellScopeTajuk');
    const btnDari = document.getElementById('btnSpellScopeDari');
    if (btnTajuk) {
      btnTajuk.className = effective === 'TAJUK'
        ? 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm inline-flex items-center transition-colors cursor-pointer'
        : 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-600 border border-slate-300 hover:bg-slate-100 inline-flex items-center transition-colors cursor-pointer';
    }
    if (btnDari) {
      btnDari.className = effective === 'DARI'
        ? 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm inline-flex items-center transition-colors cursor-pointer'
        : 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-600 border border-slate-300 hover:bg-slate-100 inline-flex items-center transition-colors cursor-pointer';
    }

    const titleText = document.getElementById('spellcheckShellTitleText');
    if (titleText) {
      titleText.textContent = effective === 'DARI'
        ? 'Utiliti Semakan & Pembetulan Ejaan Daripada Siapa (BM & EN)'
        : 'Utiliti Semakan & Pembetulan Ejaan Tajuk Surat (BM & EN)';
    }

    const descText = document.getElementById('spellcheckShellDescText');
    if (descText) {
      descText.textContent = effective === 'DARI'
        ? 'Mengesan kesilapan menaip pada ruang Daripada Siapa (khusus SUPER ADMIN). Klik cadangan pembetulan atau tekan + Kamus untuk menyunting dan merekod terus ke kamus tanpa butang Simpan.'
        : 'Mengesan kesilapan menaip pada Perkara / Tajuk Surat. Klik cadangan pembetulan atau tekan + Kamus untuk menyunting dan merekod terus ke kamus tanpa butang Simpan.';
    }

    const searchInput = document.getElementById('spellcheckSearchInput');
    if (searchInput) {
      searchInput.placeholder = effective === 'DARI'
        ? 'Cari No. Rujukan, Pengirim, Tajuk, atau Perkataan...'
        : 'Cari No. Rujukan, Tajuk, atau Perkataan...';
    }

    const colHeader = document.getElementById('spellcheckFieldColHeader');
    if (colHeader) {
      colHeader.textContent = effective === 'DARI'
        ? 'Daripada Siapa & Sorotan Ejaan'
        : 'Tajuk Surat & Sorotan Ejaan';
    }

    updateSpellcheckTabBadge();
  }

  function isSpellcheckSectionVisible() {
    const section = document.getElementById('adminSectionEjaan');
    return Boolean(section && !section.classList.contains('hidden'));
  }

  function getAdminSessionCredentials() {
    let active = window.currentAdmin || null;
    if (!active) {
      try {
        const raw = sessionStorage.getItem('memo_admin_session');
        if (raw) active = JSON.parse(raw);
      } catch (e) {}
    }
    return {
      email: active && active.email ? String(active.email).trim().toLowerCase() : null,
      role: active && active.role ? String(active.role).trim().toUpperCase() : null
    };
  }

  async function loadCustomDictionaryFromSupabase(forceReload = false) {
    if (customDictLoadPromise && !forceReload) {
      return customDictLoadPromise;
    }

    customDictLoadPromise = (async () => {
      try {
        const readyPromise = window.ENV_READY || window.appConfigReady;
        if (readyPromise && typeof readyPromise.then === 'function') {
          await readyPromise;
        }
        if (window.DB_CONNECTED !== true || !window._supabase) {
          return customDictWords;
        }

        const { data, error } = await window._supabase
          .from('memo_kamus_ejaan')
          .select('id, perkataan, ditambah_oleh, created_at')
          .order('id', { ascending: true });

        if (error) throw error;

        customDictWords.clear();
        customDictRows = [];
        if (Array.isArray(data)) {
          data.forEach(row => {
            const rawPerkataan = String(row && row.perkataan ? row.perkataan : '');
            const clean = normalizeSpellPhrase(rawPerkataan);
            if (clean) {
              customDictWords.add(clean);
              customDictRows.push({
                id: row.id,
                rawPerkataan: rawPerkataan,
                perkataan: clean,
                ditambah_oleh: String(row && row.ditambah_oleh ? row.ditambah_oleh : 'SISTEM').trim(),
                created_at: row && row.created_at ? row.created_at : null
              });
            }
          });
        }
        customDictLoaded = true;
        notifyDictionaryUpdated();
        window.dispatchEvent(new CustomEvent('customDictionaryRowsChanged'));

        if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
          window.refreshSpellcheckAdmin(true);
        }
        return customDictWords;
      } catch (err) {
        return customDictWords;
      } finally {
        customDictLoadPromise = null;
      }
    })();

    return customDictLoadPromise;
  }

  async function cleanupCustomDictionaryRealtime(resetBackoff = true) {
    if (resetBackoff) {
      if (customDictReconnectTimer) {
        clearTimeout(customDictReconnectTimer);
        customDictReconnectTimer = null;
      }
      customDictReconnectAttempts = 0;
    }
    const client = window._supabase;
    const channelToRemove = customDictChannel;
    customDictChannel = null;
    if (channelToRemove && client && typeof client.removeChannel === 'function') {
      try {
        await client.removeChannel(channelToRemove);
      } catch (err) {}
    }
  }

  function scheduleCustomDictReconnect() {
    if (window.DB_CONNECTED !== true || !getActiveStaffSession() || document.visibilityState === 'hidden') {
      return;
    }
    if (customDictReconnectAttempts >= MAX_DICT_RECONNECT_ATTEMPTS || customDictReconnectTimer) {
      return;
    }
    customDictReconnectAttempts += 1;
    const delayMs = 4000 * customDictReconnectAttempts;
    customDictReconnectTimer = setTimeout(() => {
      customDictReconnectTimer = null;
      if (window.DB_CONNECTED === true && getActiveStaffSession()) {
        subscribeCustomDictionaryRealtime(true);
      }
    }, delayMs);
  }

  async function subscribeCustomDictionaryRealtime(forceResubscribe = false) {
    if (isSubscribingCustomDict) {
      return customDictChannel;
    }

    isSubscribingCustomDict = true;
    try {
      const readyPromise = window.ENV_READY || window.appConfigReady;
      if (readyPromise && typeof readyPromise.then === 'function') {
        await readyPromise;
      }
      const client = window._supabase;
      if (window.DB_CONNECTED !== true || !getActiveStaffSession() || !client || typeof client.channel !== 'function') {
        await cleanupCustomDictionaryRealtime(true);
        return null;
      }

      if (customDictChannel) {
        const currentState = customDictChannel.state;
        if (!forceResubscribe && (currentState === 'joined' || currentState === 'joining')) {
          return customDictChannel;
        }
        await cleanupCustomDictionaryRealtime(false);
      }

      if (window.DB_CONNECTED !== true || !getActiveStaffSession()) {
        return null;
      }

      customDictChannelSeq += 1;
      const channelName = `memo-kamus-ejaan-realtime-${customDictChannelSeq}`;

      const channel = client
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: getActiveSchemaName(),
            table: 'memo_kamus_ejaan'
          },
          (payload) => {
            if (!payload || !payload.eventType) return;
            if ((payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') && payload.new && payload.new.perkataan) {
              const addedWord = normalizeSpellPhrase(payload.new.perkataan);
              const alreadyExists = customDictWords.has(addedWord);
              customDictWords.add(addedWord);
              customDictLoaded = true;
              loadCustomDictionaryFromSupabase(true);
              if (!alreadyExists) {
                notifyDictionaryUpdated();
                applyDictionaryWordAddedLocally(addedWord);
              }
            } else if (payload.eventType === 'DELETE' && payload.old && payload.old.perkataan) {
              const removedWord = normalizeSpellPhrase(payload.old.perkataan);
              const deletedId = payload.old.id;
              if (deletedId !== undefined && deletedId !== null) {
                customDictRows = customDictRows.filter(r => String(r.id) !== String(deletedId));
              }
              const existed = customDictWords.has(removedWord);
              loadCustomDictionaryFromSupabase(true);
              if (existed) {
                notifyDictionaryUpdated();
                if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
                  window.refreshSpellcheckAdmin(true, true);
                }
              }
            }
          }
        );

      customDictChannel = channel;

      channel.subscribe((status) => {
        if (customDictChannel !== channel) {
          if (status === 'SUBSCRIBED' && client && typeof client.removeChannel === 'function') {
            client.removeChannel(channel).catch(() => {});
          }
          return;
        }

        if (status === 'SUBSCRIBED') {
          customDictReconnectAttempts = 0;
          if (customDictReconnectTimer) {
            clearTimeout(customDictReconnectTimer);
            customDictReconnectTimer = null;
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          cleanupCustomDictionaryRealtime(false);
          scheduleCustomDictReconnect();
        } else if (status === 'CLOSED') {
          cleanupCustomDictionaryRealtime(false);
        }
      });

      return channel;
    } catch (err) {
      return null;
    } finally {
      isSubscribingCustomDict = false;
    }
  }

  function isWordAlreadyInAnyDictionary(word) {
    const clean = normalizeSpellPhrase(word);
    if (!clean) return true;
    if (customDictWords.has(clean)) return true;
    return isKnownWord(clean, customDictWords);
  }

  async function persistCustomWordToSupabase(cleanWord) {
    const normalized = normalizeSpellPhrase(cleanWord);
    if (!normalized) {
      return { inserted: false, alreadyExisted: true };
    }
    if (customDictWords.has(normalized)) {
      return { inserted: false, alreadyExisted: true };
    }
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
    const client = window._supabase;
    if (window.DB_CONNECTED !== true || !client || typeof client.rpc !== 'function') {
      throw new Error('Sambungan pangkalan data belum sedia.');
    }
    const creds = getAdminSessionCredentials();
    const { error } = await client.rpc('add_kamus_ejaan', {
      p_perkataan: normalized,
      p_email: creds.email,
      p_role: creds.role
    });
    if (error) {
      const errCode = String(error.code || '');
      const errMsg = String(error.message || '').toLowerCase();
      if (errCode === '23505' || errMsg.includes('duplicate') || errMsg.includes('unique')) {
        customDictWords.add(normalized);
        return { inserted: false, alreadyExisted: true };
      }
      throw error;
    }
    customDictWords.add(normalized);
    return { inserted: true, alreadyExisted: false };
  }

  async function removeCustomWordFromSupabase(cleanWord) {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
    const client = window._supabase;
    if (window.DB_CONNECTED !== true || !client || typeof client.rpc !== 'function') {
      throw new Error('Sambungan pangkalan data belum sedia.');
    }
    const creds = getAdminSessionCredentials();
    const { error } = await client.rpc('delete_kamus_ejaan', {
      p_perkataan: cleanWord,
      p_email: creds.email,
      p_role: creds.role
    });
    if (error) throw error;
  }

  async function removeCustomWordRowByIdFromSupabase(rowId, rawWord) {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
    const client = window._supabase;
    if (window.DB_CONNECTED !== true || !client || typeof client.rpc !== 'function') {
      throw new Error('Sambungan pangkalan data belum sedia.');
    }
    const creds = getAdminSessionCredentials();
    const numericId = Number(rowId);
    if (Number.isFinite(numericId) && numericId > 0) {
      const { error } = await client.rpc('delete_kamus_ejaan_by_id', {
        p_id: numericId,
        p_email: creds.email,
        p_role: creds.role
      });
      if (!error) return;
      const errCode = String(error.code || '');
      const errMsg = String(error.message || '').toLowerCase();
      if (errCode !== 'PGRST202' && !errMsg.includes('delete_kamus_ejaan_by_id')) {
        throw error;
      }
    }
    await removeCustomWordFromSupabase(String(rawWord || '').trim());
  }

  async function cleanupDuplicateCustomWordsFromSupabase(duplicateEntries) {
    if (!Array.isArray(duplicateEntries) || duplicateEntries.length === 0) {
      return 0;
    }
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
    const client = window._supabase;
    if (window.DB_CONNECTED !== true || !client || typeof client.rpc !== 'function') {
      throw new Error('Sambungan pangkalan data belum sedia.');
    }
    const creds = getAdminSessionCredentials();
    const targetIds = duplicateEntries
      .map(item => Number(item.id))
      .filter(idVal => Number.isFinite(idVal) && idVal > 0);

    const { data, error } = await client.rpc('cleanup_kamus_ejaan_duplicates', {
      p_ids: targetIds.length > 0 ? targetIds : null,
      p_email: creds.email,
      p_role: creds.role
    });

    if (!error) {
      return typeof data === 'number' ? data : targetIds.length;
    }

    const errCode = String(error.code || '');
    const errMsg = String(error.message || '').toLowerCase();
    if (errCode !== 'PGRST202' && !errMsg.includes('cleanup_kamus_ejaan_duplicates')) {
      throw error;
    }

    let deletedCount = 0;
    for (let i = 0; i < duplicateEntries.length; i++) {
      await removeCustomWordRowByIdFromSupabase(duplicateEntries[i].id, duplicateEntries[i].rawPerkataan);
      deletedCount++;
    }
    return deletedCount;
  }

  function isBuiltInDictionaryWord(rawWord) {
    const upper = normalizeSpellPhrase(rawWord);
    if (!upper) return false;
    if (upper.length <= 1) return true;
    if (/\d/.test(upper)) return true;
    if (isRomanNumeral(upper)) return true;
    if (WHITELIST_TERMS.has(upper)) return true;
    if (PERSON_RELATION_MARKERS.has(upper) || PERSON_SINGLE_TITLES.has(upper)) return true;
    const officerTokens = getOfficerNameTokens();
    if (officerTokens && officerTokens.has(upper)) return true;
    if (MALAYSIAN_GIVEN_NAMES.has(upper)) return true;
    if (COMMON_TYPO_MAP[upper]) return false;
    if (isAcronymToken(upper, null)) return true;
    if (isValidMalayWord(upper)) return true;
    if (isValidEnglishWord(upper)) return true;
    return false;
  }

  function analyzeCustomDictionaryEntries() {
    const seenNormalized = new Set();
    return customDictRows.map(row => {
      const normalized = row.perkataan;
      const isRepeatedInTable = seenNormalized.has(normalized);
      if (!isRepeatedInTable) {
        seenNormalized.add(normalized);
      }
      const isBuiltInDup = !isRepeatedInTable && isBuiltInDictionaryWord(normalized);
      const isDuplicate = isRepeatedInTable || isBuiltInDup;
      let duplicateLabel = 'UNIK';
      if (isRepeatedInTable) {
        duplicateLabel = 'DUPLICATE (BERGANDA)';
      } else if (isBuiltInDup) {
        duplicateLabel = 'DUPLICATE (KAMUS UTAMA)';
      }
      return {
        id: row.id,
        rawPerkataan: row.rawPerkataan,
        perkataan: normalized,
        ditambah_oleh: row.ditambah_oleh,
        created_at: row.created_at,
        isRepeatedInTable: isRepeatedInTable,
        isBuiltInDup: isBuiltInDup,
        isDuplicate: isDuplicate,
        duplicateLabel: duplicateLabel
      };
    });
  }

  function formatDictDateTime(isoStr) {
    if (!isoStr) return '-';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('ms-MY', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function normalizeSpellApostrophes(text) {
    return String(text || '').replace(/[\u2018\u2019\u02BC]/g, "'");
  }

  function normalizeSpellPhrase(text) {
    return normalizeSpellApostrophes(text).replace(/\s+/g, ' ').trim().toUpperCase();
  }

  function getSortedCustomPhraseEntries() {
    const entries = [];
    customTypoMap.forEach((kataBetul, kataSalah) => {
      if (kataSalah.includes(' ')) {
        entries.push({ kata_salah: kataSalah, kata_betul: kataBetul });
      }
    });
    entries.sort((a, b) => b.kata_salah.length - a.kata_salah.length || a.kata_salah.localeCompare(b.kata_salah));
    return entries;
  }

  async function loadCustomCorrectionsFromSupabase(forceReload = false) {
    if (customTypoLoadPromise && !forceReload) {
      return customTypoLoadPromise;
    }

    customTypoLoadPromise = (async () => {
      try {
        const readyPromise = window.ENV_READY || window.appConfigReady;
        if (readyPromise && typeof readyPromise.then === 'function') {
          await readyPromise;
        }
        if (window.DB_CONNECTED !== true || !window._supabase) {
          return customTypoMap;
        }

        const { data, error } = await window._supabase
          .from('memo_kamus_pembetulan')
          .select('id, kata_salah, kata_betul, ditambah_oleh, created_at')
          .order('id', { ascending: true });

        if (error) throw error;

        customTypoMap.clear();
        customTypoRows = [];
        if (Array.isArray(data)) {
          data.forEach(row => {
            const rawSalah = String(row && row.kata_salah ? row.kata_salah : '');
            const rawBetul = String(row && row.kata_betul ? row.kata_betul : '');
            const cleanSalah = normalizeSpellPhrase(rawSalah);
            const cleanBetul = normalizeSpellPhrase(rawBetul);
            if (cleanSalah && cleanBetul) {
              if (!customTypoMap.has(cleanSalah)) {
                customTypoMap.set(cleanSalah, cleanBetul);
              }
              customTypoRows.push({
                id: row.id,
                rawKataSalah: rawSalah,
                rawKataBetul: rawBetul,
                kata_salah: cleanSalah,
                kata_betul: cleanBetul,
                ditambah_oleh: String(row && row.ditambah_oleh ? row.ditambah_oleh : 'SISTEM').trim(),
                created_at: row && row.created_at ? row.created_at : null
              });
            }
          });
        }
        customTypoLoaded = true;
        notifyDictionaryUpdated();
        window.dispatchEvent(new CustomEvent('customDictionaryRowsChanged'));

        if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
          window.refreshSpellcheckAdmin(true);
        }
        return customTypoMap;
      } catch (err) {
        return customTypoMap;
      } finally {
        customTypoLoadPromise = null;
      }
    })();

    return customTypoLoadPromise;
  }

  async function cleanupCustomCorrectionsRealtime(resetBackoff = true) {
    if (resetBackoff) {
      if (customTypoReconnectTimer) {
        clearTimeout(customTypoReconnectTimer);
        customTypoReconnectTimer = null;
      }
      customTypoReconnectAttempts = 0;
    }
    const client = window._supabase;
    const channelToRemove = customTypoChannel;
    customTypoChannel = null;
    if (channelToRemove && client && typeof client.removeChannel === 'function') {
      try {
        await client.removeChannel(channelToRemove);
      } catch (err) {}
    }
  }

  function scheduleCustomTypoReconnect() {
    if (window.DB_CONNECTED !== true || !getActiveStaffSession() || document.visibilityState === 'hidden') {
      return;
    }
    if (customTypoReconnectAttempts >= MAX_DICT_RECONNECT_ATTEMPTS || customTypoReconnectTimer) {
      return;
    }
    customTypoReconnectAttempts += 1;
    const delayMs = 4000 * customTypoReconnectAttempts;
    customTypoReconnectTimer = setTimeout(() => {
      customTypoReconnectTimer = null;
      if (window.DB_CONNECTED === true && getActiveStaffSession()) {
        subscribeCustomCorrectionsRealtime(true);
      }
    }, delayMs);
  }

  async function subscribeCustomCorrectionsRealtime(forceResubscribe = false) {
    if (isSubscribingCustomTypo) {
      return customTypoChannel;
    }

    isSubscribingCustomTypo = true;
    try {
      const readyPromise = window.ENV_READY || window.appConfigReady;
      if (readyPromise && typeof readyPromise.then === 'function') {
        await readyPromise;
      }
      const client = window._supabase;
      if (window.DB_CONNECTED !== true || !getActiveStaffSession() || !client || typeof client.channel !== 'function') {
        await cleanupCustomCorrectionsRealtime(true);
        return null;
      }

      if (customTypoChannel) {
        const currentState = customTypoChannel.state;
        if (!forceResubscribe && (currentState === 'joined' || currentState === 'joining')) {
          return customTypoChannel;
        }
        await cleanupCustomCorrectionsRealtime(false);
      }

      if (window.DB_CONNECTED !== true || !getActiveStaffSession()) {
        return null;
      }

      customTypoChannelSeq += 1;
      const channelName = `memo-kamus-pembetulan-realtime-${customTypoChannelSeq}`;

      const channel = client
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: getActiveSchemaName(),
            table: 'memo_kamus_pembetulan'
          },
          () => {
            loadCustomCorrectionsFromSupabase(true);
          }
        );

      customTypoChannel = channel;

      channel.subscribe((status) => {
        if (customTypoChannel !== channel) {
          if (status === 'SUBSCRIBED' && client && typeof client.removeChannel === 'function') {
            client.removeChannel(channel).catch(() => {});
          }
          return;
        }

        if (status === 'SUBSCRIBED') {
          customTypoReconnectAttempts = 0;
          if (customTypoReconnectTimer) {
            clearTimeout(customTypoReconnectTimer);
            customTypoReconnectTimer = null;
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          cleanupCustomCorrectionsRealtime(false);
          scheduleCustomTypoReconnect();
        } else if (status === 'CLOSED') {
          cleanupCustomCorrectionsRealtime(false);
        }
      });

      return channel;
    } catch (err) {
      return null;
    } finally {
      isSubscribingCustomTypo = false;
    }
  }

  async function persistCustomCorrectionToSupabase(rawWrong, rawRight) {
    const cleanSalah = normalizeSpellPhrase(rawWrong);
    const cleanBetul = normalizeSpellPhrase(rawRight);
    if (cleanSalah.length < 2 || cleanBetul.length < 2 || cleanSalah === cleanBetul) {
      return { inserted: false, alreadyExisted: false };
    }
    if (customTypoMap.has(cleanSalah)) {
      return { inserted: false, alreadyExisted: true };
    }

    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
    const client = window._supabase;
    if (window.DB_CONNECTED !== true || !client || typeof client.rpc !== 'function') {
      throw new Error('Sambungan pangkalan data belum sedia.');
    }
    const creds = getAdminSessionCredentials();
    const { error } = await client.rpc('add_kamus_pembetulan', {
      p_kata_salah: cleanSalah,
      p_kata_betul: cleanBetul,
      p_email: creds.email,
      p_role: creds.role
    });
    if (error) {
      const errCode = String(error.code || '');
      const errMsg = String(error.message || '').toLowerCase();
      if (errCode === '23505' || errMsg.includes('duplicate') || errMsg.includes('unique')) {
        customTypoMap.set(cleanSalah, cleanBetul);
        return { inserted: false, alreadyExisted: true };
      }
      throw error;
    }
    customTypoMap.set(cleanSalah, cleanBetul);
    return { inserted: true, alreadyExisted: false };
  }

  async function removeCustomCorrectionRowByIdFromSupabase(rowId) {
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
    const client = window._supabase;
    if (window.DB_CONNECTED !== true || !client || typeof client.rpc !== 'function') {
      throw new Error('Sambungan pangkalan data belum sedia.');
    }
    const creds = getAdminSessionCredentials();
    const numericId = Number(rowId);
    const { error } = await client.rpc('delete_kamus_pembetulan_by_id', {
      p_id: numericId,
      p_email: creds.email,
      p_role: creds.role
    });
    if (error) throw error;
  }

  async function cleanupDuplicateCustomCorrectionsFromSupabase(duplicateEntries) {
    if (!Array.isArray(duplicateEntries) || duplicateEntries.length === 0) {
      return 0;
    }
    const readyPromise = window.ENV_READY || window.appConfigReady;
    if (readyPromise && typeof readyPromise.then === 'function') {
      await readyPromise;
    }
    const client = window._supabase;
    if (window.DB_CONNECTED !== true || !client || typeof client.rpc !== 'function') {
      throw new Error('Sambungan pangkalan data belum sedia.');
    }
    const creds = getAdminSessionCredentials();
    const targetIds = duplicateEntries
      .map(item => Number(item.id))
      .filter(idVal => Number.isFinite(idVal) && idVal > 0);

    const { data, error } = await client.rpc('cleanup_kamus_pembetulan_duplicates', {
      p_ids: targetIds.length > 0 ? targetIds : null,
      p_email: creds.email,
      p_role: creds.role
    });
    if (error) throw error;
    return typeof data === 'number' ? data : targetIds.length;
  }

  function analyzeCustomCorrectionEntries() {
    const seenSalah = new Set();
    return customTypoRows.map(row => {
      const normalizedSalah = row.kata_salah;
      const isRepeatedInTable = seenSalah.has(normalizedSalah);
      if (!isRepeatedInTable) {
        seenSalah.add(normalizedSalah);
      }
      const isSameWord = normalizedSalah === row.kata_betul;
      const isAlreadyValidWord = !isRepeatedInTable && !normalizedSalah.includes(' ') && (customDictWords.has(normalizedSalah) || isBuiltInDictionaryWord(normalizedSalah));
      const isDuplicate = isRepeatedInTable || isSameWord || isAlreadyValidWord;
      let duplicateLabel = 'UNIK';
      if (isRepeatedInTable) {
        duplicateLabel = 'DUPLICATE (BERGANDA)';
      } else if (isSameWord) {
        duplicateLabel = 'DUPLICATE (KATA SAMA)';
      } else if (isAlreadyValidWord) {
        duplicateLabel = 'DUPLICATE (KAMUS SAH)';
      }
      return {
        id: row.id,
        rawKataSalah: row.rawKataSalah,
        rawKataBetul: row.rawKataBetul,
        kata_salah: normalizedSalah,
        kata_betul: row.kata_betul,
        ditambah_oleh: row.ditambah_oleh,
        created_at: row.created_at,
        isRepeatedInTable: isRepeatedInTable,
        isAlreadyValidWord: isAlreadyValidWord,
        isDuplicate: isDuplicate,
        duplicateLabel: duplicateLabel
      };
    });
  }

  const BM_ROOT_WORDS = [
    'ABAD', 'ABAI', 'ABJAD', 'ACARA', 'ACUAN', 'ADAB', 'ADAKAH', 'ADALAH', 'ADAT', 'ADEGAN',
    'ADIK', 'ADIL', 'ADUAN', 'AGAMA', 'AGAR', 'AGEN', 'AGENSI', 'AGIH', 'AGIHAN', 'AGONG',
    'AGUNG', 'AHAD', 'AHLI', 'AHWAL', 'AIR', 'AJAK', 'AJAR', 'AJEN', 'AJK', 'AJU', 'AJUAN',
    'AKAUN', 'AKAUNTAN', 'AKHIR', 'AKHIRAT', 'AKHLAK', 'AKIBAT', 'AKSES', 'AKTA', 'AKTIF',
    'AKTIVITI', 'AKUR', 'ALAM', 'ALAMAT', 'ALANG', 'ALAS', 'ALAT', 'ALATAN', 'ALIH', 'ALIRAN',
    'ALLAH', 'ALOR', 'ALU', 'ALUAN', 'AM', 'AMAL', 'AMALAN', 'AMALI', 'AMAN', 'AMANAH',
    'AMANAT', 'AMARAN', 'AMAT', 'AMBIL', 'AMBILAN', 'AMPU', 'AMPUN', 'ANAK', 'ANALISA',
    'ANALISIS', 'ANCAM', 'ANCAMAN', 'ANDA', 'ANDAI', 'ANEKA', 'ANGGAR', 'ANGGARAN', 'ANGGOTA',
    'ANGGUK', 'ANGIN', 'ANGKA', 'ANGKAT', 'ANGKATAN', 'ANGKUT', 'ANGKUTAN', 'ANIAYA', 'ANJUR',
    'ANJURAN', 'ANTARA', 'ANTARABANGSA', 'ANUGERAH', 'APA', 'APABILA', 'APAKAH', 'APALAGI',
    'API', 'APLIKASI', 'ARAH', 'ARAHAN', 'ARAS', 'ARKIB', 'ARTIKEL', 'ARUS', 'ASAH', 'ASAL',
    'ASAS', 'ASASI', 'ASET', 'ASING', 'ASLI', 'ASPEK', 'ASPIRASI', 'ASRAMA', 'ASUH', 'ASUHAN',
    'ATAS', 'ATASI', 'ATAU', 'ATAUPUN', 'ATUR', 'ATURAN', 'AUDIT', 'AUDITOR',
    'AWAL', 'AWAM', 'AWAS', 'AWASAN', 'AYAH', 'AYAT', 'AYER', 'AZAM', 'AZAS', 'BAB', 'BABIT',
    'BACA', 'BACAAN', 'BADAN', 'BAGAI', 'BAGAIMANA', 'BAGI', 'BAGINDA', 'BAGUS', 'BAHAGI',
    'BAHAGIAN', 'BAHAN', 'BAHASA', 'BAHAYA', 'BAHAWA', 'BAHAWASANYA', 'BAHKAN', 'BAHRU',
    'BAHU', 'BAIK', 'BAIKI', 'BAJA', 'BAJET', 'BAJU', 'BAKA', 'BAKAL', 'BAKAR', 'BAKAT',
    'BAKI', 'BAKTI', 'BAKU', 'BALAI', 'BALAK', 'BALAS', 'BALASAN', 'BALIK', 'BALING',
    'BANCI', 'BANCIAN', 'BANDAR', 'BANDING', 'BANDINGAN', 'BANGGA', 'BANGKIT', 'BANGSA',
    'BANGUN', 'BANGUNAN', 'BANJIR', 'BANK', 'BANTAH', 'BANTAHAN', 'BANTU', 'BANTUAN',
    'BANYAK', 'BAPA', 'BARA', 'BARANG', 'BARANGAN', 'BARAT', 'BARIS', 'BARISAN', 'BARU',
    'BAS', 'BASAH', 'BASI', 'BASMI', 'BATAL', 'BATANG', 'BATAS', 'BATASAN', 'BATU', 'BAWA',
    'BAWAH', 'BAWAHAN', 'BAYANG', 'BAYAR', 'BAYARAN', 'BEBAN', 'BEBAS', 'BEBERAPA', 'BEDAH',
    'BEG', 'BEKAL', 'BEKALAN', 'BEKAS', 'BEKERJA', 'BEKU', 'BELA', 'BELAJAR', 'BELAKANG',
    'BELANJA', 'BELANJAWAN', 'BELAS', 'BELI', 'BELIA', 'BELIAU', 'BELUM', 'BENAR', 'BENCANA',
    'BENDA', 'BENDAHARI', 'BENDERA', 'BENGKEL', 'BENTANG', 'BENTANGAN', 'BENTUK', 'BERANI',
    'BERAPA', 'BERAS', 'BERAT', 'BERI', 'BERITA', 'BERITAHU', 'BERKAT', 'BERLAKU', 'BERSAMA',
    'BERSIH', 'BESAR', 'BESI', 'BESOK', 'BETUL', 'BEZA', 'BIAR', 'BIASA', 'BIASISWA', 'BIAYA',
    'BIAYAAN', 'BIBIR', 'BICARA', 'BIDANG', 'BIDARA', 'BIJAK', 'BIJAKSANA', 'BIL', 'BILA',
    'BILANG', 'BILANGAN', 'BILIK', 'BIMBANG', 'BIMBING', 'BIMBINGAN', 'BINA', 'BINAAN',
    'BINCANG', 'BINCANGAN', 'BINTANG', 'BIODATA', 'BIOLOGI', 'BIRO', 'BIROKRASI', 'BISING',
    'BISNES', 'BLOK', 'BOLEH', 'BOMBA', 'BONGKAR', 'BORANG', 'BORONG', 'BOS', 'BUAH', 'BUAI',
    'BUAL', 'BUANG', 'BUAT', 'BUATAN', 'BUBAR', 'BUDAK', 'BUDAYA', 'BUDI', 'BUKA', 'BUKAN',
    'BUKTI', 'BUKU', 'BULAN', 'BULANAN', 'BULAT', 'BUMI', 'BUMIPUTERA', 'BUNGA', 'BUNGKUS',
    'BUNYI', 'BURUH', 'BURUK', 'BUSUK', 'BUTIR', 'BUTIRAN', 'CABANG', 'CABAR', 'CABARAN',
    'CABUT', 'CACAT', 'CADANG', 'CADANGAN', 'CAHAYA', 'CAIR', 'CAKAP', 'CAKERA', 'CALON',
    'CAMPUR', 'CAMPURAN', 'CANGGIH', 'CANTIK', 'CAPAI', 'CAPAIAN', 'CARA', 'CARI', 'CARIAN',
    'CARTA', 'CARUMAN', 'CAT', 'CATAT', 'CATATAN', 'CAWANGAN', 'CEDERA', 'CEGAH', 'CEGAHAN',
    'CEKAP', 'CEKERA', 'CELA', 'CELAH', 'CEMERLANG', 'CENDERAHATI', 'CENDERAMATA', 'CERAH',
    'CERAMAH', 'CERDAS', 'CERIA', 'CERITA', 'CERMAT', 'CERMIN', 'CETAK', 'CETAKAN', 'CHINA',
    'CINA', 'CIPTA', 'CIPTAAN', 'CIRI', 'CITA', 'CITRA', 'COCOK', 'CONTOH', 'CORAK', 'CUAI',
    'CUACA', 'CUBA', 'CUBAAN', 'CUCI', 'CUKAI', 'CUKUP', 'CURI', 'CUTI', 'DADA', 'DAERAH',
    'DAFTAR', 'DAGANG', 'DAGANGAN', 'DAHULU', 'DAKWA', 'DAKWAAN', 'DAKWAH', 'DALAM',
    'DALAMAN', 'DAMAI', 'DAN', 'DANA', 'DAPAT', 'DAPATAN', 'DARAH', 'DARAT', 'DARI',
    'DARIPADA', 'DARJAH', 'DARURAT', 'DASAR', 'DATA', 'DATANG', 'DATIN', 'DATO', 'DATUK',
    'DAYA', 'DEBAT', 'DEBU', 'DEDAH', 'DEDAHAN', 'DEDIKASI', 'DEFINISI', 'DEKAT', 'DELEGASI',
    'DELIMA', 'DEMAM', 'DEMI', 'DEMOKRASI', 'DENDA', 'DENGAN', 'DENGAR', 'DENGGI', 'DEPAN',
    'DERMA', 'DESA', 'DESAK', 'DESAKAN', 'DETIK', 'DEWAN', 'DEWASA', 'DI', 'DIA', 'DIALOG',
    'DIAM', 'DIDIK', 'DIDIKAN', 'DIGITAL', 'DIKTAT', 'DINAMIK', 'DINDING', 'DINGIN', 'DINI',
    'DIPLOMA', 'DIPLOMATIK', 'DIRI', 'DISIPLIN', 'DOA', 'DOKTOR', 'DOKUMEN', 'DOKUMENTASI',
    'DOMESTIK', 'DORONG', 'DORONGAN', 'DOS', 'DOSA', 'DUA', 'DUDUK', 'DUGA', 'DUGAAN',
    'DUIT', 'DUKA', 'DUKACITA', 'DUKUNG', 'DUNIA', 'DURIAN', 'DUTA', 'EDAR', 'EDARAN',
    'EDISI', 'EFEKTIF', 'EFISIEN', 'EJA', 'EJAAN', 'EJEK', 'EJEN', 'EKONOMI', 'EKOSISTEM',
    'EKSEKUTIF', 'EKSPERIMEN', 'EKSPORT', 'EKSPO', 'EKSTRA', 'ELAUN', 'ELEKTRIK',
    'ELEKTRONIK', 'ELEMEN', 'ELIT', 'ELOK', 'EMAK', 'EMAS', 'EMEL', 'EMOSI', 'EMPAT', 'ENAK',
    'ENAM', 'ENDORS', 'ENJIN', 'ENTITI', 'ERA', 'ERAT', 'ERTI', 'ESA', 'ESOK', 'ETIKA',
    'FAEDAH', 'FAHAM', 'FAHAMAN', 'FAIL', 'FAJAR', 'FAKTOR', 'FAKULTI', 'FALSAFAH', 'FASA',
    'FASIH', 'FASILITI', 'FATWA', 'FENOMENA', 'FESTIVAL', 'FIKIR', 'FIKIRAN', 'FILEM',
    'FIZIK', 'FIZIKAL', 'FLEKSIBEL', 'FOKUS', 'FORMAT', 'FORMULA', 'FORUM', 'FOTO',
    'FUNGSI', 'GABUNG', 'GABUNGAN', 'GADEK', 'GADIS', 'GAJI', 'GAJAH', 'GALAK', 'GALAKAN',
    'GALI', 'GAMBAR', 'GAMBARAN', 'GANDA', 'GANGGU', 'GANGGUAN', 'GANJARAN', 'GANTI',
    'GANTIAN', 'GANTUNG', 'GARIS', 'GARISAN', 'GAS', 'GAUL', 'GAYA', 'GEJALA', 'GELANGGANG',
    'GELAR', 'GELARAN', 'GELOMBANG', 'GEMAR', 'GEMBIRA', 'GEMILANG', 'GEMPA', 'GENERASI',
    'GEOGRAFI', 'GERAK', 'GERAKAN', 'GERAN', 'GERGASI', 'GETAH', 'GIAT', 'GIGI', 'GILIR',
    'GILIRAN', 'GLOBAL', 'GOLONG', 'GOLONGAN', 'GOTONG', 'ROYONG', 'GRAFIK', 'GRED',
    'GUBAL', 'GUBALAN', 'GUGUR', 'GULA', 'GUNA', 'GUNAAN', 'GURU', 'HABIS', 'HAD', 'HADAP',
    'HADAPAN', 'HADIAH', 'HADIR', 'HADIRIN', 'HAFAL', 'HAFALAN', 'HAIWAN', 'HAJAT', 'HAJI',
    'HAK', 'HAKIKI', 'HAKIM', 'HAL', 'HALA', 'HALAMAN', 'HALANG', 'HALANGAN', 'HALUS',
    'HAMBA', 'HAMIL', 'HAMPIR', 'HANCUR', 'HANTAR', 'HANTARAN', 'HANYA', 'HAPUS', 'HAPUSAN',
    'HARAP', 'HARAPAN', 'HARGA', 'HARGAI', 'HARI', 'HARIAN', 'HARMONI', 'HARTA', 'HARTANAH',
    'HARUS', 'HASIL', 'HASILAN', 'HASRAT', 'HATI', 'HAWA', 'HEBAH', 'HEBAHAN', 'HEBAT',
    'HELAI', 'HEMAT', 'HENDAK', 'HENTI', 'HERET', 'HIAS', 'HIASAN', 'HIBUR', 'HIBURAN',
    'HIDANG', 'HIDANGAN', 'HIDUP', 'HIJAU', 'HIJRAH', 'HIKMAH', 'HILANG', 'HIMPUN',
    'HIMPUNAN', 'HINA', 'HINGGA', 'HIRAU', 'HITAM', 'HITUNG', 'HITUNGAN', 'HOBI', 'HORMAT',
    'HORMATI', 'HOSPITAL', 'HUBUNG', 'HUBUNGAN', 'HUJAN', 'HUJUNG', 'HUKUM', 'HUKUMAN',
    'HULU', 'HURAI', 'HURAIAN', 'HURUF', 'HUTAN', 'HUTANG', 'IA', 'IAITU', 'IALAH', 'IBADAH',
    'IBADAT', 'IBU', 'IDEA', 'IDENTITI', 'IKHLAS', 'IKHTIAR', 'IKLAN', 'IKLIM',
    'IKRAR', 'IKTIRAF', 'IKUT', 'IKUTAN', 'ILHAM', 'ILMU', 'ILMIAH', 'IMAM', 'IMBANG',
    'IMBANGAN', 'IMBUHAN', 'IMEJ', 'IMPAK', 'IMPLIKASI', 'IMPORT', 'IMUNISASI', 'INAP',
    'INDAH', 'INDEKS', 'INDIVIDU', 'INDUK', 'INDUSTRI', 'INFO', 'INFOGRAFIK', 'INFRASTRUKTUR',
    'INGAT', 'INGATAN', 'INGGERIS', 'INGIN', 'INI', 'INISIATIF', 'INOVASI', 'INOVATIF',
    'INSAN', 'INSENTIF', 'INSIDEN', 'INSPEKTORAT', 'INSTITUSI', 'INSTITUT', 'INSTRUMEN',
    'INTEGRASI', 'INTEGRITI', 'INTELEK', 'INTENSIF', 'INTERAKSI', 'INTERAKTIF', 'INTERVENSI',
    'INTI', 'INTIPATI', 'INVENTORI', 'INVESTIGASI', 'IRING', 'IRINGAN', 'ISLAM', 'ISLAMIAH',
    'ISNIN', 'ISTIADAT', 'ISTILAH', 'ISTIMEWA', 'ISTIREHAT', 'ISU', 'ISYARAT', 'ISYTIHAR',
    'ITEM', 'ITU', 'IZIN', 'JABATAN', 'JADI', 'JADUAL', 'JAGA', 'JAGAAN', 'JAGUH', 'JAHAT',
    'JAHIT', 'JAJAH', 'JAJAHAN', 'JAKIM', 'JALAN', 'JALANAN', 'JALIN', 'JALINAN', 'JALUR',
    'JAM', 'JAMBATAN', 'JAMIN', 'JAMINAN', 'JAMU', 'JAMUAN', 'JANA', 'JANAAN', 'JANGKA',
    'JANGKAAN', 'JANGKIT', 'JANGKITAN', 'JANJI', 'JANTINA', 'JANTUNG', 'JANUARI', 'JARAK',
    'JARANG', 'JARI', 'JARING', 'JARINGAN', 'JASA', 'JASMANI', 'JATI', 'JATUH', 'JAUH',
    'JAWAB', 'JAWAPAN', 'JAWAT', 'JAWATAN', 'JAWATANKUASA', 'JAYA', 'JEJAK', 'JELAS',
    'JELASKAN', 'JELMA', 'JEMAAH', 'JEMPUT', 'JEMPUTAN', 'JENAMA', 'JENAYAH', 'JENDELA',
    'JENIS', 'JENTERA', 'JEREBU', 'JERIH', 'JIHAD', 'JIKA', 'JIKALAU', 'JILID', 'JIMAT',
    'JINAK', 'JIRAN', 'JISIM', 'JIWA', 'JODOH', 'JOHAN', 'JOHOR', 'JOM', 'JUAL', 'JUALAN',
    'JUANG', 'JUARA', 'JUGA', 'JUJUR', 'JULAI', 'JULAT', 'JULUNG', 'JUMAAT', 'JUMLAH',
    'JUMPA', 'JUMPAAN', 'JUN', 'JUNIOR', 'JURANG', 'JURI', 'JURNAL', 'JURU', 'JURUAUDIT',
    'JURUBAHASA', 'JURUGAMBAR', 'JURULATIH', 'JURURAWAT', 'JURUTEKNIK', 'JURUTERA',
    'JURUTERBANG', 'JURUUKUR', 'JURUWANG', 'JUSA', 'JUTA', 'KABEL', 'KABINET', 'KABUR',
    'KACA', 'KACAU', 'KAD', 'KADANG', 'KADAR', 'KADER', 'KAEDAH', 'KAFETERIA', 'KAGUM',
    'KAHWIN', 'KAIT', 'KAITAN', 'KAJI', 'KAJIAN', 'KAKAK', 'KAKI', 'KAKITANGAN', 'KALAH',
    'KALANGAN', 'KALAU', 'KALENDAR', 'KALI', 'KALIBER', 'KAMERA', 'KAMI', 'KHAMIS', 'KAMPUNG',
    'KAMUS', 'KANAK', 'KANAN', 'KANDUNG', 'KANDUNGAN', 'KANTIN', 'KAPAL', 'KAPASITI',
    'KARANG', 'KARANGAN', 'KARIER', 'KARNIVAL', 'KARYA', 'KASAR', 'KASIH', 'KASUT', 'KATA',
    'KATAAN', 'KATALOG', 'KATEGORI', 'KAUM', 'KAUNSELING', 'KAUNSELOR', 'KAUNTER', 'KAWAL',
    'KAWALAN', 'KAWAN', 'KAWASAN', 'KAYA', 'KAYU', 'KE', 'KEADAAN', 'KEADILAN', 'KEAGAMAAN',
    'KEAHLIAN', 'KEBAIKAN', 'KEBAJIKAN', 'KEBAKARAN', 'KEBANGGAAN', 'KEBANGSAAN', 'KEBENARAN',
    'KEBERKESANAN', 'KEBERSIHAN', 'KEBITARAAN', 'KEBOLEHAN', 'KEBOLEHPASARAN', 'KEBUDAYAAN',
    'KECEMASAN', 'KECEMERLANGAN', 'KECERDASAN', 'KECERIAAN', 'KECIL', 'KECUALI', 'KEDAH',
    'KEDAI', 'KEDATANGAN', 'KEDIAMAN', 'KEDUDUKAN', 'KEEMPAT', 'KEENAM',
    'KEGAGALAN', 'KEGIATAN', 'KEGUNAAN', 'KEHADIRAN', 'KEHENDAK', 'KEHIDUPAN', 'KEHILANGAN',
    'KEHORMAT', 'KEINGINAN', 'KEJAYAAN', 'KEJOHANAN', 'KEJUT', 'KEJUTAN', 'KEKAL',
    'KEKANGAN', 'KEKELIRUAN', 'KEKEMASAN', 'KEKERAPAN', 'KEKOSONGAN', 'KEKUATAN',
    'KEKURANGAN', 'KELAB', 'KELAHIRAN', 'KELAK', 'KELAKUAN', 'KELANCARAN', 'KELANGSUNGAN',
    'KELANTAN', 'KELAS', 'KELAYAKAN', 'KELEBIHAN', 'KELEMAHAN', 'KELEMAK', 'KELENGKAPAN',
    'KELESTARIAN', 'KELIHATAN', 'KELIMA', 'KELIRU', 'KELOLA', 'KELOLAAN', 'KELOMPOK',
    'KELUAR', 'KELUARAN', 'KELUARGA', 'KELULUSAN', 'KEM', 'KEMAHIRAN', 'KEMAJUAN',
    'KEMAKMURAN', 'KEMALANGAN', 'KEMANUSIAAN', 'KEMAS', 'KEMASKINI', 'KEMASUKAN', 'KEMBALI',
    'KEMBANG', 'KEMBANGAN', 'KEMBARA', 'KEMENTERIAN', 'KEMERDEKAAN', 'KEMISKINAN',
    'KEMUDAHAN', 'KEMUDIAN', 'KEMUNCAK', 'KEMUNGKINAN', 'KEMURUNGAN', 'KENA', 'KENAIKAN',
    'KENAL', 'KENALAN', 'KENANG', 'KENANGAN', 'KENAPA', 'KENDERAAN', 'KENDALI', 'KENDALIAN',
    'KENDIRI', 'KENYATAAN', 'KEPADA', 'KEPAKARAN', 'KEPELBAGAIAN', 'KEPENTINGAN',
    'KEPERCAYAAN', 'KEPERLUAN', 'KEPIMPINAN', 'KEPRIHATINAN', 'KEPUASAN', 'KEPUTUSAN',
    'KERANA', 'KERANI', 'KERAP', 'KERAS', 'KERAJAAN', 'KERJAYA', 'KERJA', 'KERJASAMA',
    'KERTAS', 'KES', 'KESADARAN', 'KESAHIHAN', 'KESALAHAN', 'KESAN', 'KESATUAN',
    'KESEJAHTERAAN', 'KESELAMATAN', 'KESELARASAN', 'KESELURUHAN', 'KESEMPATAN',
    'KESEPADUAN', 'KESERAGAMAN', 'KESETIAAN', 'KESIHATAN', 'KESILAPAN', 'KESIMPULAN',
    'KESINAMBUNGAN', 'KESOPANAN', 'KESUKARAN', 'KESULTANAN', 'KESUSASTERAAN', 'KETARA',
    'KETAT', 'KETENGAH', 'KETERANGAN', 'KETERLIBATAN', 'KETETAPAN', 'KETIBAAN', 'KETIGA',
    'KETUA', 'KEUNGGULAN', 'KEUNIKAN', 'KEUPAYAAN', 'KEUTAMAAN', 'KEWANGAN', 'KEWAJIPAN',
    'KEWIBAWAAN', 'KHABAR', 'KHAS', 'KHASIAT', 'KHAT', 'KHATAM', 'KHEMAH', 'KHIANAT',
    'KHIDMAT', 'KHILAF', 'KHUSUS', 'KHUSUSNYA', 'KILANG', 'KINI', 'KIRA', 'KIRAAN', 'KIRI',
    'KIRIM', 'KIRIMAN', 'KISAH', 'KIT', 'KITA', 'KITAR', 'KITARAN', 'KLASIFIKASI', 'KLASIK',
    'KLINIK', 'KLUSTER', 'KOD', 'KOKURIKULUM', 'KOLABORASI', 'KOLABORATIF', 'KOLEJ',
    'KOLEKSI', 'KOLOKIUM', 'KOMEN', 'KOMERSIAL', 'KOMITMEN', 'KOMPETENSI', 'KOMPLEKS',
    'KOMPONEN', 'KOMPUTER', 'KOMUNIKASI', 'KOMUNITI', 'KONDUKTIF', 'KONFERENS', 'KONFLIK',
    'KONGSI', 'KONGSIAN', 'KONSEP', 'KONSISTEN', 'KONSULTASI', 'KONTEN', 'KONTRAK',
    'KONTRAKTOR', 'KONVENSYEN', 'KONVO', 'KONVOKESYEN', 'KOORDINASI', 'KOORDINATOR',
    'KOPERASI', 'KOPI', 'KORPORAT', 'KOS', 'KOSONG', 'KOTA', 'KOTAK', 'KOTOR', 'KREDIT',
    'KREATIF', 'KREATIVITI', 'KRITERIA', 'KRITIKAL', 'KRITIS', 'KRONOLOGI', 'KUALA',
    'KUALITI', 'KUANTITI', 'KUASA', 'KUAT', 'KUBUR', 'KUCING', 'KUKU',
    'KUKUH', 'KULIAH', 'KULIT', 'KUMPUL', 'KUMPULAN', 'KUNCI', 'KUNING', 'KUNJUNG',
    'KUNJUNGAN', 'KURANG', 'KURIKULUM', 'KURNIA', 'KURNIAAN', 'KURSUS', 'KUTIP', 'KUTIPAN',
    'LABUAN', 'LADANG', 'LAGI', 'LAGU', 'LAHIR', 'LAIN', 'LAJU', 'LAKAR', 'LAKARAN',
    'LAKI', 'LAKSANA', 'LAKU', 'LALAI', 'LALU', 'LALUAN', 'LAMA', 'LAMAN', 'LAMBANG',
    'LAMBAT', 'LAMPIR', 'LAMPIRAN', 'LAMPU', 'LANCAR', 'LANDAS', 'LANDASAN', 'LANGGAR',
    'LANGKAH', 'LANGSUNG', 'LANJUT', 'LANJUTAN', 'LANTIK', 'LANTIKAN', 'LAPANG', 'LAPANGAN',
    'LAPOR', 'LAPORAN', 'LARANG', 'LARANGAN', 'LARAS', 'LARI', 'LARIAN', 'LASAK', 'LATAR',
    'LATIH', 'LATIHAN', 'LAUT', 'LAWAK', 'LAWAN', 'LAWAT', 'LAWATAN', 'LAYAK', 'LAYAN',
    'LAYANAN', 'LAYAR', 'LAZIM', 'LEBAR', 'LEBIH', 'LEBUR', 'LECAH', 'LEDAKAN', 'LEGA',
    'LEGASI', 'LEHER', 'LEKAT', 'LELAKI', 'LEMAH', 'LEMAK', 'LEMBAGA', 'LEMBAP', 'LEMBAH',
    'LEMBUT', 'LEMPAR', 'LENDU', 'LENGKAP', 'LENGKAPAN', 'LENYAP', 'LEPAS', 'LEPASAN',
    'LESTARI', 'LETAK', 'LETIH', 'LEWAT', 'LIAR', 'LIBAT', 'LICIN', 'LIDAH', 'LIGA',
    'LIHAT', 'LIMA', 'LIMPAH', 'LINDUNG', 'LINDUNGAN', 'LINGGI', 'LINGKUNGAN', 'LINTAS',
    'LINTASAN', 'LIPUT', 'LIPUTAN', 'LISAN', 'LISEN', 'LITAR', 'LIWAT', 'LOGAM', 'LOGIK',
    'LOGISTIK', 'LOHONG', 'LOKASI', 'LOMPAT', 'LONJAK', 'LONJAKAN', 'LORONG', 'LUANG',
    'LUAR', 'LUAS', 'LUBANG', 'LUBOK', 'LUCU', 'LUKA', 'LUKIS', 'LUKISAN', 'LULUS',
    'LULUSAN', 'LUMBA', 'LUMPUR', 'LUNAS', 'LUPA', 'LUPUS', 'LURUS', 'LUSA', 'LUTSINAR',
    'MAAF', 'MABUK', 'MAC', 'MACAM', 'MACHAP', 'MADANI', 'MADRASAH', 'MAHAL', 'MAHAMERU',
    'MAHASISWA', 'MAHIR', 'MAHKAMAH', 'MAHU', 'MAIN', 'MAINAN', 'MAJIKAN', 'MAJLIS',
    'MAJU', 'MAJUK', 'MAKA', 'MAKAN', 'MAKANAN', 'MAKHLUK', 'MAKIN', 'MAKLUM', 'MAKLUMAN',
    'MAKLUMAT', 'MAKMAL', 'MAKMUR', 'MAKNA', 'MAKSIMA', 'MAKSIMUM', 'MAKSUD', 'MAKTAB',
    'MALAH', 'MALAM', 'MALANG', 'MALAS', 'MALAYSIA', 'MALU', 'MAMPU', 'MANA', 'MANAKALA',
    'MANDAT', 'MANDATORI', 'MANDI', 'MANFAAT', 'MANGSA', 'MANIS', 'MANUAL', 'MANUSIA',
    'MARA', 'MARAH', 'MARUAH', 'MASA', 'MASALAH', 'MASIH', 'MASIN', 'MASING',
    'MASJID', 'MASUK', 'MASUKAN', 'MASYARAKAT', 'MATA', 'MATANG', 'MATEMATIK', 'MATI',
    'MATLAMAT', 'MATRIKULASI', 'MAU', 'MAULIDUR', 'MAUT', 'MAWAR', 'MAYA', 'MAYAT',
    'MEDAN', 'MEDIA', 'MEGA', 'MEI', 'MEJA', 'MEKANISME', 'MELAKA', 'MELALUI', 'MELAYU',
    'MELIBATKAN', 'MELIPUTI', 'MEMANG', 'MEMBANTU', 'MEMBAWA', 'MEMBELI', 'MEMBERI',
    'MEMBINA', 'MEMBUAT', 'MEMBUKA', 'MEMENUHI', 'MEMERLUKAN', 'MEMILIH', 'MEMINTA',
    'MEMOHON', 'MEMORI', 'MEMPERKASA', 'MEMPERKUKUH', 'MEMPEROLEH', 'MEMPROSES',
    'MEMPUNYAI', 'MEMUDAHKAN', 'MEMULAKAN', 'MEMUPUK', 'MEMUTUSKAN', 'MENANG', 'MENANTI',
    'MENARIK', 'MENCADANGKAN', 'MENCAPAI', 'MENCARI', 'MENCETAK', 'MENCIPTA', 'MENDAPAT',
    'MENDATANG', 'MENDAFTAR', 'MENDALAMI', 'MENDIDIK', 'MENDORONG', 'MENDUDUKI',
    'MENEGAK', 'MENEMUI', 'MENENGAH', 'MENENTUKAN', 'MENERANGKAN', 'MENERIMA', 'MENERUSKAN',
    'MENETAPKAN', 'MENGADAKAN', 'MENGAJAR', 'MENGAKUI', 'MENGALAMI', 'MENGAMBIL',
    'MENGANALISIS', 'MENGANGKAT', 'MENGARAHKAN', 'MENGATASI', 'MENGAWAL', 'MENGAWASI',
    'MENGELAKKAN', 'MENGELOLA', 'MENGELUARKAN', 'MENGEMASKINI', 'MENGEMBANGKAN',
    'MENGEMUKAKAN', 'MENGENAI', 'MENGENAL', 'MENGERATKAN', 'MENGESAHKAN',
    'MENGESAN', 'MENGETAHUI', 'MENGETUAI', 'MENGGALAKKAN', 'MENGGANTIKAN', 'MENGGUBAL',
    'MENGGUNAKAN', 'MENGHADAPI', 'MENGHADIRI', 'MENGHANTAR', 'MENGHAPUSKAN', 'MENGHARGAI',
    'MENGHASILKAN', 'MENGHUBUNGI', 'MENGIKUT', 'MENGIKUTI', 'MENGIRINGI', 'MENGISI',
    'MENGKAJI', 'MENGOPTIMUMKAN', 'MENGUASAI', 'MENGUBAH', 'MENGUKUH', 'MENGUKUHKAN',
    'MENGUMPUL', 'MENGUMUMKAN', 'MENGUNJUNGI', 'MENGURANGKAN', 'MENGURUS', 'MENGURUSKAN',
    'MENGUTAMAKAN', 'MENILAI', 'MENIMBANG', 'MENINGKAT', 'MENINGKATKAN', 'MENINJAU',
    'MENJADI', 'MENJAGA', 'MENJALANKAN', 'MENJALIN', 'MENJAMIN', 'MENJANA', 'MENJAWAB',
    'MENJAYAKAN', 'MENJELANG', 'MENJELASKAN', 'MENJEMPUT', 'MENJENAMA', 'MENJIMATKAN',
    'MENONTON', 'MENTADBIR', 'MENTAH', 'MENTERI', 'MENTOR', 'MENU', 'MENUA', 'MENUJU',
    'MENULIS', 'MENUMPUKAN', 'MENUNAIKAN', 'MENUNJUKKAN', 'MENUNTUT', 'MENURUN',
    'MENURUT', 'MENUTUP', 'MENYAMBUT', 'MENYAMPAIKAN', 'MENYANGKAL', 'MENYATAKAN',
    'MENYEDIAKAN', 'MENYELARAS', 'MENYELARASKAN', 'MENYELENGGARA', 'MENYELESAIKAN',
    'MENYELIA', 'MENYELIDIK', 'MENYELURUH', 'MENYEMAK', 'MENYERTAI', 'MENYERU',
    'MENYIAPKAN', 'MENYIARKAN', 'MENYIMPAN', 'MENYOKONG', 'MENYUMBANG', 'MENYUSUN',
    'MERAH', 'MERAIKAN', 'MERANCANG', 'MERANGKA', 'MERANGKUMI', 'MERASMIKAN', 'MERATA',
    'MERDEKA', 'MEREKA', 'MEREKOD', 'MEREKODKAN', 'MERENTAS', 'MERIAH', 'MERIT',
    'MEROSOT', 'MERUJUK', 'MERUMUS', 'MERUPAKAN', 'MESIN', 'MESRA', 'MESTI', 'MESYUARAT',
    'METER', 'METODOLOGI', 'MEWAH', 'MEWAKILI', 'MEWARISI', 'MEWUJUDKAN', 'MEYAKINKAN',
    'MIKRO', 'MILIK', 'MILIKAN', 'MIMPI', 'MINAT', 'MINDA', 'MINGGU', 'MINGGUAN', 'MINIMA',
    'MINIMUM', 'MINIT', 'MINTA', 'MINUM', 'MINUMAN', 'MINYAK', 'MISAL', 'MISALNYA', 'MISI',
    'MISKIN', 'MISTERI', 'MITOS', 'MOBIL', 'MOBILITI', 'MODAL', 'MODEN', 'MODUL', 'MODUS',
    'MOHON', 'MOLEK', 'MOMEN', 'MONITOR', 'MONOPOLI', 'MORAL', 'MOTIVASI', 'MOTOR', 'MUAT',
    'MUATAN', 'MUDA', 'MUDAH', 'MUDAHAN', 'MUFARAKAH', 'MUAFAKAT', 'MUHIBAH', 'MUHIBBAH',
    'MUKA', 'MUKADIMAH', 'MUKIM', 'MUKTAMAD', 'MULA', 'MULAI', 'MULIA', 'MULUT', 'MUNCUL',
    'MUNDUR', 'MUNGKIN', 'MUNSYI', 'MURAH', 'MURID', 'MURNI', 'MUSIM', 'MUSLIM', 'MUSNAH',
    'MUSTAHAK', 'MUSTAHIL', 'MUSUH', 'MUSYAWARAH', 'MUTAKHIR', 'MUTLAK', 'MUTU', 'MUZIK',
    'MUZIUM', 'NADI', 'NAFAS', 'NAFI', 'NAFKAH', 'NAIB', 'NAIK', 'NAJIB', 'NAJIS', 'NAKAL',
    'NAMA', 'NAMPAK', 'NAMUN', 'NANING', 'NANTI', 'NASIB', 'NASIHAT', 'NASIONAL', 'NASKHAH',
    'NAUNG', 'NAUNGAN', 'NEGARA', 'NEGARAWAN', 'NEGATIF', 'NEGERI', 'NELAYAN', 'NENEK',
    'NETRAL', 'NIAGA', 'NIAT', 'NIKAH', 'NIKMAT', 'NILAI', 'NILAIAN', 'NILAM', 'NISBAH',
    'NISCAYA', 'NODA', 'NOMBOR', 'NORMA', 'NORMAL', 'NOTA', 'NOTIS', 'NOVEMBER', 'NUANSA',
    'NUKLEAR', 'NURANI', 'NUSANTARA', 'NYATA', 'NYATAAN', 'NYAWA', 'NYENYAK',
    'OBJEK', 'OBJEKTIF', 'OKTOBER', 'OLAH', 'OLAHAN', 'OLAHRAGA', 'OLEH', 'OLIMPIK',
    'OMBAK', 'OPERASI', 'OPERATOR', 'OPTIMA', 'OPTIMUM', 'ORANG', 'ORGANISASI', 'ORIENTASI',
    'ORISINAL', 'OTAK', 'OTOMATIK', 'OTOT', 'OUTREACH', 'PABILA', 'PACU', 'PACUAN', 'PADA',
    'PADAHAL', 'PADAM', 'PADAN', 'PADANAN', 'PADANG', 'PADAT', 'PADU', 'PADUAN', 'PAGAR',
    'PAGI', 'PAHANG', 'PAHAT', 'PAHIT', 'PAIP', 'PAJAK', 'PAKAR', 'PAKAI', 'PAKAIAN',
    'PAKAT', 'PAKATAN', 'PAKSA', 'PAKU', 'PALING', 'PALSU', 'PAMER', 'PAMERAN', 'PANAS',
    'PANCAR', 'PANCARAN', 'PANDAI', 'PANDANG', 'PANDANGAN', 'PANDU', 'PANDUAN', 'PANEL',
    'PANGGIL', 'PANGGILAN', 'PANGGUNG', 'PANGKALAN', 'PANGKAT', 'PANGKU', 'PANGKUAN',
    'PANJANG', 'PANJAT', 'PANTAI', 'PANTAS', 'PANTAU', 'PANTAUAN', 'PANTUN', 'PAPAN',
    'PAPAR', 'PAPARAN', 'PARA', 'PARADIGMA', 'PARAS', 'PARIT', 'PARLIMEN', 'PARTI',
    'PASANG', 'PASANGAN', 'PASAR', 'PASARAN', 'PASCA', 'PASIF', 'PASIR', 'PASPORT',
    'PASTI', 'PASUKAN', 'PATAH', 'PATRIOTIK', 'PATRIOTISME', 'PATUH', 'PATUHAN', 'PATUT',
    'PAUT', 'PAUTAN', 'PAYA', 'PAYAH', 'PAYUNG', 'PECAH', 'PECAHAN', 'PEDAGANG', 'PEDALAMAN',
    'PEDOMAN', 'PEDULI', 'PEGAWAI', 'PEGANG', 'PEGANGAN', 'PEJABAT', 'PEKA', 'PEKAN',
    'PEKERTI', 'PEKELILING', 'PEKERJA', 'PEKERJAAN', 'PELABURAN', 'PELAJAR', 'PELAJARAN',
    'PELAKSANA', 'PELAKSANAAN', 'PELAN', 'PELANCARAN', 'PELANCONG', 'PELANCONGAN',
    'PELANGGAN', 'PELANTIKAN', 'PELAPORAN', 'PELARASAN', 'PELBAGAI', 'PELEPASAN',
    'PELETAKAN', 'PELIHARA', 'PELIHARAAN', 'PELIK', 'PELITA', 'PELOPOR', 'PELUANG',
    'PELUH', 'PELUK', 'PELUPUSAN', 'PEMADAM', 'PEMAHAMAN', 'PEMAKAIAN', 'PEMAKLUMAN',
    'PEMANDU', 'PEMANGKIN', 'PEMANGKU', 'PEMANTAPAN', 'PEMANTAU', 'PEMANTAUAN',
    'PEMASANGAN', 'PEMASARAN', 'PEMATUHAN', 'PEMBAHARUAN', 'PEMBAHAGIAN', 'PEMBAIKAN',
    'PEMBAKARAN', 'PEMBALAKAN', 'PEMBANGKANG', 'PEMBANGUN', 'PEMBANGUNAN', 'PEMBANTU',
    'PEMBASMIAN', 'PEMBAWA', 'PEMBAYAR', 'PEMBAYARAN', 'PEMBAZIRAN', 'PEMBEKAL',
    'PEMBEKALAN', 'PEMBELAAN', 'PEMBELAJARAN', 'PEMBELI', 'PEMBELIAN', 'PEMBENTANGAN',
    'PEMBENTUKAN', 'PEMBERI', 'PEMBERIAN', 'PEMBERITAHUAN', 'PEMBERSIHAN', 'PEMBINA',
    'PEMBINAAN', 'PEMBIMBING', 'PEMBOHONGAN', 'PEMBONGKARAN', 'PEMBUATAN', 'PEMBUBARAN',
    'PEMBUKAAN', 'PEMBUKTIAN', 'PEMBUNGKUSAN', 'PEMBURUAN', 'PEMEGANG', 'PEMELIHARAAN',
    'PEMENANG', 'PEMENTORAN', 'PEMERHATI', 'PEMERHATIAN', 'PEMERIKSA', 'PEMERIKSAAN',
    'PEMERINTAH', 'PEMERINTAHAN', 'PEMEROLEHAN', 'PEMILIH', 'PEMILIHAN', 'PEMILIK',
    'PEMILIKAN', 'PEMIMPIN', 'PEMINDAHAN', 'PEMINJAM', 'PEMINJAMAN', 'PEMODENAN',
    'PEMOHON', 'PEMOHONAN', 'PEMOTONGAN', 'PEMPROSESAN', 'PEMUDA', 'PEMUDAHCARA',
    'PEMULIHAN', 'PEMULIHARAAN', 'PEMUNGUT', 'PEMUPUKAN', 'PEMURNIAAN', 'PEMUSATAN',
    'PEMUSNAHAN', 'PEMUTUSAN', 'PENA', 'PENAFSIRAN', 'PENAGIHAN', 'PENAHANAN', 'PENAIKAN',
    'PENAJAMAN', 'PENAKSIRAN', 'PENALTI', 'PENAMAAN', 'PENAMBAHBAIKAN', 'PENAMBAHAN',
    'PENAMATAN', 'PENAMPILAN', 'PENANAMAN', 'PENANDA', 'PENANDAAN', 'PENANDAARASAN',
    'PENANGGUHAN', 'PENANGKAPAN', 'PENANTIAN', 'PENARAFAN', 'PENARIKAN', 'PENASIHAT',
    'PENAWARAN', 'PENAYANGAN', 'PENCAPAIAN', 'PENCARIAN', 'PENCATAT', 'PENCATATAN',
    'PENCEGAHAN', 'PENCEMARAN', 'PENCEN', 'PENCERAMAH', 'PENCEROBOHAN', 'PENCETAKAN',
    'PENCIPTA', 'PENCIPTAAN', 'PENCUCIAN', 'PENCALONAN', 'PENDAFTARAN', 'PENDAHULUAN',
    'PENDAKWAAN', 'PENDALAMAN', 'PENDAMPINGAN', 'PENDAPAT', 'PENDAPATAN', 'PENDARATAN',
    'PENDATANG', 'PENDEK', 'PENDEKATAN', 'PENDEDAHAN', 'PENDENGARAN', 'PENDERMA',
    'PENDIDIK', 'PENDIDIKAN', 'PENDINGIN', 'PENDUDUK', 'PENDUKUNG', 'PENEBANGAN',
    'PENEKANAN', 'PENELITIAN', 'PENEMPATAN', 'PENEMUAN', 'PENENTU', 'PENENTUAN',
    'PENERAJU', 'PENERANGAN', 'PENERBIT', 'PENERBITAN', 'PENERIMA', 'PENERIMAAN',
    'PENEROKAAN', 'PENERUSAN', 'PENETAPAN', 'PENGABAIAN', 'PENGADIL', 'PENGADILAN',
    'PENGADUAN', 'PENGAJARAN', 'PENGAJI', 'PENGAJIAN', 'PENGAKAP', 'PENGAKUAN',
    'PENGALAMAN', 'PENGALIHAN', 'PENGALIRAN', 'PENGAMAL', 'PENGAMALAN', 'PENGAMBILAN',
    'PENGANALISIS', 'PENGANGGURAN', 'PENGANGKUTAN', 'PENGANIAYAAN', 'PENGANJUR',
    'PENGANJURAN', 'PENGANUGERAHAN', 'PENGARAH', 'PENGARUH', 'PENGASINGAN', 'PENGASUHAN',
    'PENGATURCARAAN', 'PENGAUDITAN', 'PENGAWAL', 'PENGAWALAN', 'PENGAWAS', 'PENGAWASAN',
    'PENGEBOMAN', 'PENGECUALIAN', 'PENGEDAR', 'PENGEDARAN', 'PENGEKALAN', 'PENGELOLA',
    'PENGELOLAAN', 'PENGELOMPOKAN', 'PENGELUAR', 'PENGELUARAN', 'PENGEMASKINIAN',
    'PENGEMBARAAN', 'PENGEMBANGAN', 'PENGEMUKAAN', 'PENGENALAN', 'PENGENDALI',
    'PENGENDALIAN', 'PENGERUSI', 'PENGESAHAN', 'PENGESANAN', 'PENGETAHUAN', 'PENGETUA',
    'PENGGAL', 'PENGGALAKAN', 'PENGGANTIAN', 'PENGGANTUNGAN', 'PENGGARISAN', 'PENGGERA',
    'PENGGERAK', 'PENGGUBAL', 'PENGGUBALAN', 'PENGGUGURAN', 'PENGGUNA', 'PENGGUNAAN',
    'PENGHABISAN', 'PENGHADAN', 'PENGHANTAR', 'PENGHANTARAN', 'PENGHAPUSAN', 'PENGHARGAAN',
    'PENGHASILAN', 'PENGHEBAHAN', 'PENGHENTIAN', 'PENGHIJRAHAN', 'PENGHIMPUNAN',
    'PENGHORMATAN', 'PENGHUBUNG', 'PENGHUNI', 'PENGIKLANAN', 'PENGIKTIRAFAN', 'PENGINAPAN',
    'PENGIRAAN', 'PENGIRING', 'PENGISIAN', 'PENGISYTIHARAN', 'PENGKALAN', 'PENGKELASAN',
    'PENGKHUSUSAN', 'PENGKOMPUTERAN', 'PENGKONSOLIDASIAN', 'PENGOPTIMUMAN', 'PENGORBANAN',
    'PENGUASA', 'PENGUASAAN', 'PENGUATKUASA', 'PENGUATKUASAAN', 'PENGUBAHSUAIAN',
    'PENGUJIAN', 'PENGUKURAN', 'PENGUKUHAN', 'PENGULANGAN', 'PENGUMPUL', 'PENGUMPULAN',
    'PENGUMUMAN', 'PENGUNDI', 'PENGUNDIAN', 'PENGUNDURAN', 'PENGUNJUNG', 'PENGURANGAN',
    'PENGURUS', 'PENGURUSAN', 'PENGUSUL', 'PENGUTAMAAN', 'PENGUTIP', 'PENGUTIPAN',
    'PENIAGA', 'PENILAI', 'PENILAIAN', 'PENIMBANG', 'PENINGKATAN', 'PENINJAUAN',
    'PENIPUAN', 'PENJAGA', 'PENJAGAAN', 'PENJAJAHAN', 'PENJANAAN', 'PENJAWAT', 'PENJELASAN',
    'PENJEMPUTAN', 'PENJENAMAAN', 'PENJIMATAN', 'PENJUAL', 'PENJUALAN', 'PENJURIAN',
    'PENOLAKAN', 'PENOLONG', 'PENONTON', 'PENSYARAH', 'PENTADBIR', 'PENTADBIRAN',
    'PENTAKSIR', 'PENTAKSIRAN', 'PENTAS', 'PENTING', 'PENUAAN', 'PENUBUHAN', 'PENUGASAN',
    'PENUH', 'PENUKARAN', 'PENULARAN', 'PENULIS', 'PENULISAN', 'PENUMPUAN', 'PENUNAIAN',
    'PENUNJUK', 'PENUNTUT', 'PENURUNAN', 'PENUTUP', 'PENUTUPAN', 'PENYADURAN', 'PENYAKIT',
    'PENYALAHGUNAAN', 'PENYALURAN', 'PENYAMBUT', 'PENYAMPAI', 'PENYAMPAIAN', 'PENYANDANG',
    'PENYARINGAN', 'PENYATA', 'PENYATAAN', 'PENYATUAN', 'PENYEDIA', 'PENYEDIAAN',
    'PENYEGARAN', 'PENYELAMAT', 'PENYELARAS', 'PENYELARASAN', 'PENYELENGGARA',
    'PENYELENGGARAAN', 'PENYELESAIAN', 'PENYELIA', 'PENYELIAAN', 'PENYELIDIK',
    'PENYELIDIKAN', 'PENYELUDUPAN', 'PENYEMAAN', 'PENYEMAK', 'PENYEMAKAN', 'PENYEMPURNAAN',
    'PENYERTAAN', 'PENYERAGAMAN', 'PENYERAHAN', 'PENYERAPAN', 'PENYIASAT', 'PENYIASATAN',
    'PENYIAPAN', 'PENYIARAN', 'PENYIMPAN', 'PENYIMPANAN', 'PENYINGKIRAN', 'PENYISIHAN',
    'PENYOKONG', 'PENYUMBANG', 'PENYUNTING', 'PENYUSUNAN', 'PENYUSUTAN', 'PEPERANGAN',
    'PEPERIKSAAN', 'PERABOT', 'PERADUAN', 'PERAGUT', 'PERAHU', 'PERAK', 'PERAKAM',
    'PERAKUAN', 'PERALATAN', 'PERALIHAN', 'PERANAN', 'PERANCANG', 'PERANCANGAN',
    'PERANG', 'PERANGKAAN', 'PERANGKAP', 'PERANGKAT', 'PERANTARA', 'PERANTARAAN',
    'PERASMI', 'PERASMIAN', 'PERATURAN', 'PERAWATAN', 'PERAYAAN', 'PERBADANAN',
    'PERBAHASAN', 'PERBAIKAN', 'PERBANDARAN', 'PERBANDINGAN', 'PERBANGUNAN', 'PERBANTUAN',
    'PERBARISAN', 'PERBAURAN', 'PERBELANJAAN', 'PERBENDAHARAAN', 'PERBEZAAN',
    'PERBINCANGAN', 'PERBUALAN', 'PERBUATAN', 'PERCUBAAN', 'PERCUMA', 'PERDAGANGAN',
    'PERDANA', 'PERDARAHAN', 'PEREBUTAN', 'PEREDARAN', 'PEREKODAN', 'PEREMPUAN',
    'PERENCANAAN', 'PERENGGAN', 'PERGADUHAN', 'PERGERAKAN', 'PERGI', 'PERGURUAN',
    'PERHATIAN', 'PERHIMPUNAN', 'PERHUBUNGAN', 'PERIBADI', 'PERIHAL', 'PERIKSA',
    'PERIMETER', 'PERINCI', 'PERINCIAN', 'PERINGATAN', 'PERINGKAT', 'PERINTAH',
    'PERINTIS', 'PERISAI', 'PERISTIWA', 'PERISYTIHARAN', 'PERJALANAN', 'PERJANJIAN',
    'PERJUANGAN', 'PERJUMPAAN', 'PERKARA', 'PERKASA', 'PERKATAAN', 'PERKAWALAN',
    'PERKAHWINAN', 'PERKEMBANGAN', 'PERKHEMAHAN', 'PERKHIDMATAN', 'PERKONGSIAN',
    'PERKUMPULAN', 'PERLADANGAN', 'PERLAWANAN', 'PERLEMBAGAAN', 'PERLINDUNGAN',
    'PERLIS', 'PERLU', 'PERLUASAN', 'PERMATA', 'PERMAINAN', 'PERMAISURI', 'PERMINTAAN',
    'PERMOHONAN', 'PERMUAFAKATAN', 'PERMULAAN', 'PERMUKAAN', 'PERNIAGAAN', 'PEROLEHAN',
    'PERPADUAN', 'PERPUSTAKAAN', 'PERSADA', 'PERSAINGAN', 'PERSAMAAN', 'PERSARAAN',
    'PERSATUAN', 'PERSEDIAAN', 'PERSEKITARAN', 'PERSEKOLAHAN', 'PERSEKUTUAN',
    'PERSEMBAHAN', 'PERSENDIRIAN', 'PERSIDANGAN', 'PERSIJILAN', 'PERSIMPANGAN',
    'PERSIAPAN', 'PERSONEL', 'PERSPEKTIF', 'PERTABALAN', 'PERTAHANAN', 'PERTAMA',
    'PERTANDINGAN', 'PERTANIAN', 'PERTANYAAN', 'PERTARUNGAN', 'PERTEMUAN', 'PERTENGAHAN',
    'PERTIKAIAN', 'PERTIMBANGAN', 'PERTUBUHAN', 'PERTUKARAN', 'PERTUMBUHAN',
    'PERTUNJUKAN', 'PERUBAHAN', 'PERUBATAN', 'PERUMAHAN', 'PERUNDANGAN', 'PERUNDING',
    'PERUNDINGAN', 'PERUNTUKAN', 'PERUSAHAAN', 'PERUTUSAN', 'PERWAKILAN', 'PERWATAKAN',
    'PESAKIT', 'PESAN', 'PESANAN', 'PESARA', 'PESAT', 'PESAWAT', 'PESERTA', 'PESISIR',
    'PESTA', 'PESURUHJAYA', 'PETA', 'PETANG', 'PETANI', 'PETI', 'PETIKAN', 'PETUGAS',
    'PETUNJUK', 'PIAGAM', 'PIALA', 'PIAWAI', 'PIAWAIAN', 'PIDATO', 'PIHAK', 'PILIH',
    'PILIHAN', 'PIMPIN', 'PIMPINAN', 'PINANG', 'PINDAH', 'PINDAHAN',
    'PINDA', 'PINDAAN', 'PINGAT', 'PINGGIR', 'PINJAM', 'PINJAMAN', 'PINTAR', 'PINTU',
    'PISAH', 'PISAU', 'PLAN', 'PLATFORM', 'PLENO', 'POLIS', 'POLISI', 'POLITEKNIK',
    'POLITIK', 'PONDOK', 'POPULASI', 'POPULAR', 'PORTAL', 'POS', 'POSITIF', 'POSTER',
    'POTENSI', 'POTONG', 'POTONGAN', 'PRA', 'PRAKTIKAL', 'PRAKTIS', 'PRASARANA',
    'PRASEKOLAH', 'PRESTASI', 'PRIHATIN', 'PRIMER', 'PRINSIP', 'PRIORITI', 'PRIVASI',
    'PRODUK', 'PRODUKTIF', 'PRODUKTIVITI', 'PROFESION', 'PROFESIONAL', 'PROFESIONALISME',
    'PROFESOR', 'PROFIL', 'PROGRAM', 'PROGRESIF', 'PROJEK', 'PROMOSI', 'PROSEDUR',
    'PROSES', 'PROTOKOL', 'PUAN', 'PUAS', 'PUASA', 'PUDAR', 'PUJI', 'PUJIAN', 'PUKAL',
    'PUKUL', 'PULA', 'PULANG', 'PULAU', 'PULIH', 'PULUH', 'PUN', 'PUNCA', 'PUNCAK',
    'PUNGUT', 'PUNGUTAN', 'PUPUK', 'PURA', 'PURATA', 'PUSAT', 'PUSING', 'PUSINGAN',
    'PUSTAKA', 'PUTAR', 'PUTARAN', 'PUTERA', 'PUTERI', 'PUTIH', 'PUTRAJAYA', 'PUTUS',
    'PUTUSAN', 'QARI', 'QARIAH', 'RABU', 'RACUN', 'RADANG', 'RADIO', 'RAGA', 'RAGAM',
    'RAGU', 'RAHASIA', 'RAHMAT', 'RAHSIA', 'RAI', 'RAJA', 'RAJIN', 'RAKAN', 'RAKAM',
    'RAKAMAN', 'RAKYAT', 'RAMADAN', 'RAMAI', 'RAMAL', 'RAMALAN', 'RAMPAS', 'RAMPASAN',
    'RANCANG', 'RANCANGAN', 'RANGKA', 'RANGKAI', 'RANGKAIAN', 'RANGKUM', 'RANGKUMAN',
    'RANGSANG', 'RANGSANGAN', 'RANTAI', 'RANTAIAN', 'RANTAU', 'RAPI', 'RAPAT', 'RASA',
    'RASMI', 'RASIONAL', 'RASUAH', 'RATA', 'RATUS', 'RAWAT', 'RAWATAN', 'RAYA', 'RAYU',
    'RAYUAN', 'REAKSI', 'REALITI', 'REBAH', 'REBUT', 'REDA', 'REFORMASI', 'REHAT',
    'REKA', 'REKAAN', 'REKOD', 'REKREASI', 'RELA', 'RELEVAN', 'REMAJA',
    'REMBIA', 'REMPAH', 'RENDAH', 'RENDAM', 'RENCANA', 'RENTAS', 'RENTETAN', 'REPUTASI',
    'RESIT', 'RESMI', 'RESOLUSI', 'RESPON', 'RESPONS', 'RESTORAN', 'RETAK', 'RIADAH',
    'RIBU', 'RIBUT', 'RINGAN', 'RINGGIT', 'RINGKAS', 'RINGKASAN', 'RINTANG', 'RINTANGAN',
    'RINTIS', 'RISALAH', 'RISIKO', 'ROBOTIK', 'RODA', 'ROHANI', 'ROKOK', 'ROMBAK',
    'ROMBAKAN', 'ROMBONGAN', 'ROSAK', 'ROTAN', 'ROTI', 'RUANG', 'RUANGAN', 'RUGI',
    'RUJUK', 'RUJUKAN', 'RUKUN', 'RUMAH', 'RUMIT', 'RUMPUN', 'RUMUS', 'RUMUSAN',
    'RUNDING', 'RUNDINGAN', 'RUNGUT', 'RUNGUTAN', 'RUPA', 'RUSUH', 'RUSUHAN', 'RUTIN',
    'SAAT', 'SABAH', 'SABAR', 'SABDA', 'SABIT', 'SABTU', 'SABUN', 'SADAR', 'SAH',
    'SAHABAT', 'SAHAJA', 'SAHAM', 'SAHIH', 'SAHSIAH', 'SAING', 'SAINGAN', 'SAINS',
    'SAINTIFIK', 'SAIZ', 'SAJI', 'SAJIAN', 'SAKIT', 'SAKSI', 'SAKTI', 'SALAH', 'SALAI',
    'SALAM', 'SALIN', 'SALINAN', 'SALING', 'SALUR', 'SALURAN', 'SAMA', 'SAMAR', 'SAMBUNG',
    'SAMBUNGAN', 'SAMBUT', 'SAMBUTAN', 'SAMPAH', 'SAMPAI', 'SAMPEL', 'SAMPING',
    'SAMPINGAN', 'SAMPUL', 'SANA', 'SANDAR', 'SANDARAN', 'SANGAT', 'SANGGUP', 'SANGKA',
    'SANGKAL', 'SANGKUT', 'SANJUNG', 'SANJUNGAN', 'SANTAI', 'SANTUN', 'SAPU', 'SARAN',
    'SARANAN', 'SARAPAN', 'SARAT', 'SARAWAK', 'SARING', 'SARINGAN', 'SARJANA', 'SASAR',
    'SASARAN', 'SASTERA', 'SATU', 'SAUDARA', 'SAUDARI', 'SAWAH', 'SAYA', 'SAYANG',
    'SAYAP', 'SAYEMBARA', 'SAYUR', 'SEBAB', 'SEBAGAI', 'SEBAGAIMANA', 'SEBAHAGIAN',
    'SEBAIK', 'SEBALIK', 'SEBALIKNYA', 'SEBANG', 'SEBAR', 'SEBARAN', 'SEBARANG',
    'SEBELAH', 'SEBELAS', 'SEBELUM', 'SEBELUMNYA', 'SEBENAR', 'SEBENARNYA', 'SEBERANG',
    'SEBUT', 'SEBUTAN', 'SECARA', 'SEDANG', 'SEDANGKAN', 'SEDAR',
    'SEDEKAH', 'SEDERHANA', 'SEDIA', 'SEDIAAN', 'SEDIH', 'SEDIKIT', 'SEDUT', 'SEGALA',
    'SEGAR', 'SEGERA', 'SEGI', 'SEHARI', 'SEHARIAN', 'SEHARUSNYA', 'SEHAT', 'SEHINGGA',
    'SEIMBANG', 'SEIRING', 'SEJAHTERA', 'SEJAK', 'SEJARAH', 'SEJUK', 'SEKAT', 'SEKATAN',
    'SEKIAN', 'SEKIRANYA', 'SEKITAR', 'SEKOLAH', 'SEKSYEN', 'SEKTOR', 'SEKUNDER',
    'SEKURANG', 'SEKURITI', 'SELAIN', 'SELAKU', 'SELALU', 'SELAMAT', 'SELANGOR',
    'SELARAS', 'SELASA', 'SELATAN', 'SELESA', 'SELESAI', 'SELEPAS', 'SELIA', 'SELIAAN',
    'SELIDIK', 'SELIMUT', 'SELISIH', 'SELOK', 'SELURUH', 'SEMAK', 'SEMAKAN', 'SEMANGAT',
    'SEMASA', 'SEMAT', 'SEMAIAN', 'SEMBILAN', 'SEMBUNYI', 'SEMENANJUNG', 'SEMENTARA',
    'SEMESTA', 'SEMESTER', 'SEMINAR', 'SEMOGA', 'SEMUA', 'SEMULA', 'SEMULAJADI', 'SENAM',
    'SENAMAN', 'SENANG', 'SENARAI', 'SENAWANG', 'SENDA', 'SENDI', 'SENDIRI', 'SENGAJA',
    'SENGIT', 'SENI', 'SENIOR', 'SENJATA', 'SENTIASA', 'SENTUH', 'SENTUHAN', 'SENYAP',
    'SENYUM', 'SEOLAH', 'SEORANG', 'SEPADU', 'SEPAKAT', 'SEPANJANG', 'SEPARUH',
    'SEPATUTNYA', 'SEPERTI', 'SEPTEMBER', 'SEPULUH', 'SERAGAM', 'SERAH', 'SERAHAN',
    'SERAI', 'SERANG', 'SERANGAN', 'SERANTA', 'SERAP', 'SERAPAN', 'SERASI', 'SERAT',
    'SERBA', 'SERBU', 'SERENTAK', 'SERI', 'SERING', 'SERIUS', 'SERTA', 'SERTAI',
    'SERU', 'SERUAN', 'SESAK', 'SESAMA', 'SESAT', 'SESAWANG', 'SESEORANG', 'SESI',
    'SESUAI', 'SESUATU', 'SET', 'SETAKAT', 'SETARA', 'SETARAF', 'SETELAH', 'SETEMPAT',
    'SETENGAH', 'SETERUSNYA', 'SETIA', 'SETIAP', 'SETIAUSAHA', 'SETUJU', 'SEWA',
    'SEWAAN', 'SEWAKTU', 'SEWENANG', 'SHAH', 'SYABAS', 'SYAHDAN', 'SYAHID', 'SYAIR',
    'SYAK', 'SYARAT', 'SYARAH', 'SYARAHAN', 'SYARIAH', 'SYARIKAT', 'SYEIKH', 'SYIF',
    'SYOR', 'SYUKUR', 'SYURA', 'SIA', 'SIANG', 'SIAP', 'SIAPA', 'SIAR', 'SIARAN',
    'SIASAT', 'SIASATAN', 'SIBUK', 'SIDANG', 'SIFAR', 'SIFAT', 'SIFIR', 'SIHAT',
    'SIHIR', 'SIJIL', 'SIKAP', 'SIKIT', 'SIKSA', 'SILA', 'SILANG', 'SILAP', 'SILAT',
    'SILIBUS', 'SIMBOL', 'SIMPAN', 'SIMPANAN', 'SIMPANG', 'SIMPOSIUM', 'SINAR',
    'SINARAN', 'SINDIR', 'SINGGAH', 'SINGKAT', 'SINGKATAN', 'SINI', 'SINOPSIS', 'SINERGI',
    'SINTESIS', 'SIRI', 'SISA', 'SISI', 'SISIP', 'SISIPAN', 'SISTEM', 'SISTEMATIK',
    'SISWA', 'SISWAZAH', 'SITU', 'SITUASI', 'SKALA', 'SKEMA', 'SKIM', 'SKOP', 'SKOR',
    'SKRIP', 'SLAID', 'SLOGAN', 'SOAL', 'SOALAN', 'SOKONG', 'SOKONGAN', 'SOLEH',
    'SOLIDARITI', 'SOLUSI', 'SOMBONG', 'SOPAN', 'SOROT', 'SOROTAN', 'SOSIAL',
    'SOSIOEKONOMI', 'SPESIFIK', 'SPESIFIKASI', 'SPIRITUAL', 'SPONTAN', 'STADIUM',
    'STAF', 'STANDARD', 'STESEN', 'STATISTIK', 'STATUS', 'STRATEGI', 'STRATEGIK',
    'STRUKTUR', 'STUDIO', 'SUAI', 'SUAMI', 'SUARA', 'SUASANA', 'SUATU', 'SUBJEK',
    'SUBSIDI', 'SUCI', 'SUDAH', 'SUDUT', 'SUKA', 'SUKAN', 'SUKAR', 'SUKARELA',
    'SUKARELAWAN', 'SUKAT', 'SUKATAN', 'SUKU', 'SULIT', 'SULTAN', 'SUMBANG',
    'SUMBANGAN', 'SUMBER', 'SUMPAH', 'SUNAT', 'SUNGAI', 'SUNGGUH', 'SUNTIK',
    'SUNTIKAN', 'SUNTING', 'SUNTINGAN', 'SUPAYA', 'SURAT', 'SURAU', 'SURUHANJAYA',
    'SUSAH', 'SUSUL', 'SUSULAN', 'SUSUN', 'SUSUNAN', 'SUSUT', 'SUTERA', 'SWASTA',
    'TAAT', 'TABAH', 'TABIAT', 'TABIKA', 'TABOH', 'TABUNG', 'TABUNGAN', 'TABUR',
    'TABURAN', 'TADBIR', 'TADIKA', 'TAFSIR', 'TAFSIRAN', 'TAGIH', 'TAGIHAN',
    'TAHAN', 'TAHANAN', 'TAHAP', 'TAHNIAH', 'TAHU', 'TAHUN', 'TAHUNAN', 'TAJA',
    'TAJAAN', 'TAJAM', 'TAJUK', 'TAKBIR', 'TAKDIR', 'TAKLIMAT', 'TAKLUK', 'TAKSIR',
    'TAKSIRAN', 'TAKUT', 'TAKWIM', 'TALAM', 'TALI', 'TALIAN', 'TAMADUN', 'TAMAN',
    'TAMAT', 'TAMBAH', 'TAMBAHAN', 'TAMIL', 'TAMPAL', 'TAMPIL', 'TAMPUNG', 'TANAH',
    'TANAM', 'TANAMAN', 'TANDA', 'TANDAS', 'TANDATANGAN', 'TANDING', 'TANDINGAN',
    'TANGAN', 'TANGGA', 'TANGGUH', 'TANGGUNG', 'TANGGUNGJAWAB', 'TANGKAP',
    'TANGKAPAN', 'TANGKAS', 'TANGKI', 'TANGKIS', 'TANJUNG', 'TANPA', 'TANYA',
    'TAPAK', 'TAPIS', 'TAPISAN', 'TARAF', 'TARIK', 'TARIKAN', 'TARIKH', 'TARING',
    'TATACARA', 'TATAKELAKUAN', 'TATANAN', 'TATATERTIB', 'TATIH', 'TAULIAH',
    'TAWAR', 'TAWARAN', 'TAYANG', 'TAYANGAN', 'TEBAL', 'TEBUS', 'TEDUH', 'TEGAK',
    'TEGANG', 'TEGAP', 'TEGAS', 'TEGUH', 'TEGUR', 'TEGURAN', 'TEKAN', 'TEKANAN',
    'TEKAD', 'TEKNIK', 'TEKNIKAL', 'TEKNOLOGI', 'TEKUN', 'TELADAN', 'TELAH',
    'TELEFON', 'TELEKOMUNIKASI', 'TELEVISYEN', 'TELINGA', 'TELITI', 'TELUK',
    'TELUR', 'TEMA', 'TEMASYA', 'TEMBAK', 'TEMBUS', 'TEMPAH', 'TEMPAHAN', 'TEMPAT',
    'TEMPATAN', 'TEMPOH', 'TEMU', 'TEMUDUGA', 'TEMUI', 'TENAGA', 'TENANG', 'TENDER',
    'TENGAH', 'TENGGARA', 'TENGOK', 'TENTANG', 'TENTERA', 'TENTU', 'TEORI', 'TEPAT',
    'TEPI', 'TERANG', 'TERAP', 'TERAPAN', 'TERAS', 'TERATUR', 'TERBAHAGI', 'TERBAHARU',
    'TERBAIK', 'TERBANG', 'TERBANYAK', 'TERBATAS', 'TERBIT', 'TERBITAN', 'TERBUKA',
    'TERBUKTI', 'TERCAPAI', 'TERCATAT', 'TERCETUS', 'TERCIPTA', 'TERDAHULU', 'TERDAPAT',
    'TERDEDAH', 'TERDIRI', 'TERENGGANU', 'TERHAD', 'TERHADAP', 'TERHASIL', 'TERIMA',
    'TERIMAAN', 'TERJAMIN', 'TERJEMAH', 'TERJEMAHAN', 'TERJUN', 'TERKAWAL', 'TERKEMUKA',
    'TERKENAL', 'TERKESAN', 'TERKINI', 'TERLAKSANA', 'TERLALU', 'TERLAMPAU', 'TERLEBIH',
    'TERLETAK', 'TERLIBAT', 'TERMA', 'TERMASUK', 'TERNAKAN', 'TERNYATA', 'TEROKA',
    'TEROKAI', 'TERPAKSA', 'TERPANTAU', 'TERPELIHARA', 'TERPERINCI', 'TERPILIH',
    'TERPUJI', 'TERSEBAR', 'TERSEBUT', 'TERSEDIA', 'TERSENARAI', 'TERSEMBUNYI',
    'TERSUSUN', 'TERTENTU', 'TERTIB', 'TERTINGGI', 'TERTUMPU', 'TERTUTUP', 'TERUS',
    'TERUTAMA', 'TERUTAMANYA', 'TESIS', 'TETAP', 'TETAPI', 'TETAMU', 'TEWAS', 'TIADA',
    'TIANG', 'TIAP', 'TIBA', 'TIDAK', 'TIDUR', 'TIGA', 'TIKET', 'TILAM', 'TILAWAH',
    'TIMANG', 'TIMBALAN', 'TIMBANG', 'TIMBANGAN', 'TIMBUL', 'TIMUR', 'TINDAK',
    'TINDAKAN', 'TINGGAL', 'TINGGI', 'TINGKAT', 'TINGKATAN', 'TINJAU', 'TINJAUAN',
    'TIPIS', 'TIRAI', 'TIRU', 'TITAH', 'TITIK', 'TIUP', 'TOKOH', 'TOLAK', 'TOLAKAN',
    'TOLERANSI', 'TOLONG', 'TOMPOK', 'TONGGAK', 'TONJOL', 'TONTON', 'TOPIK', 'TRADISI',
    'TRADISIONAL', 'TRAFIK', 'TRAGEDI', 'TRANSAKSI', 'TRANSFORMASI', 'TRANSISI',
    'TRANSMISI', 'TRANSPARAN', 'TREN', 'TREND', 'TUA', 'TUAH', 'TUAN', 'TUBUH',
    'TUDUH', 'TUDUHAN', 'TUGAS', 'TUGASAN', 'TUHAN', 'TUJU', 'TUJUAN', 'TUJUH',
    'TUKAR', 'TUKARAN', 'TULANG', 'TULEN', 'TULIS', 'TULISAN', 'TULUS', 'TUMBUH',
    'TUMBUHAN', 'TUMPANG', 'TUMPU', 'TUMPUAN', 'TUNAI', 'TUNAS', 'TUNDA', 'TUNDUK',
    'TUNGGAK', 'TUNGGAL', 'TUNGGU', 'TUNJANG', 'TUNJUK', 'TUNTUT',
    'TUNTUTAN', 'TURUN', 'TURUT', 'TURUTAN', 'TUTUP', 'TUTUPAN', 'UBAH', 'UBAHAN',
    'UBAT', 'UBATAN', 'UCAP', 'UCAPAN', 'UDANG', 'UDARA', 'UFUK', 'UGUT',
    'UGUTAN', 'UJI', 'UJIAN', 'UKIR', 'UKIRAN', 'UKUR', 'UKURAN', 'ULAMA',
    'ULANG', 'ULANGAN', 'ULANGKAJI', 'ULAS', 'ULASAN', 'ULUNG', 'UMAT', 'UMRAH',
    'UMUM', 'UMUR', 'UNDANG', 'UNDANGAN', 'UNDI', 'UNDIAN', 'UNDUR', 'UNGGUL',
    'UNGKAP', 'UNGKAPAN', 'UNIK', 'UNIT', 'UNIVERSITI', 'UNJUR', 'UNJURAN', 'UNSUR',
    'UNTUK', 'UNTUNG', 'UPACARA', 'UPAH', 'UPAYA', 'URAI', 'URUS', 'URUSAN', 'URUSETIA',
    'URUSNIAGA', 'USAH', 'USAHA', 'USAHAWAN', 'USIA', 'USUL', 'UTAMA', 'UTARA',
    'UTUS', 'UTUSAN', 'VAKSIN', 'VARIASI', 'VERSI', 'VIDEO', 'VIRAL', 'VISI',
    'VISUAL', 'VOKASIONAL', 'VOLTAN', 'WACANA', 'WADAH', 'WAFAT', 'WAHAI', 'WAJAH',
    'WAJAR', 'WAJIB', 'WAKAF', 'WAKIL', 'WAKTU', 'WALAU', 'WALAUPUN', 'WANG',
    'WANGI', 'WANITA', 'WARGA', 'WARGANEGARA', 'WARIS', 'WARISAN', 'WARNA', 'WARTA',
    'WARTAWAN', 'WASIT', 'WASPADA', 'WATAK', 'WATAN', 'WAWASAN', 'WAWANCARA', 'WAYANG',
    'WEB', 'WENANG', 'WIBAWA', 'WILAYAH', 'WIRA', 'WIRAWATI', 'WUJUD', 'YAHUDI',
    'YAKIN', 'YAKNI', 'YANG', 'YATIM', 'YAYASAN', 'YURAN', 'ZAHIR', 'ZAKAT', 'ZAMAN',
    'ZIARAH', 'ZIKIR', 'ZON', 'ZUHUR',
    'ADA', 'AKU', 'APA', 'API', 'APRESIASI', 'ASA', 'AYU', 'BAK', 'BAN', 'BAT', 'BAU',
    'BEG', 'BESTARI', 'BIN', 'BOM', 'BOR', 'BOS', 'BOT', 'CAT', 'CEK', 'CIK', 'DIA',
    'DOA', 'DOS', 'DUA', 'EJA', 'ELA', 'ELU', 'ERA', 'ESA', 'GAS', 'GEL', 'GEN', 'GOL',
    'GUA', 'GUGUSAN', 'HAD', 'HAI', 'HAK', 'HAL', 'IBU', 'INI', 'INSANIAH', 'ITU', 'JAM',
    'JOM', 'JUS', 'KAD', 'KAH', 'KAK', 'KARAMAH', 'KAU', 'KEK', 'KEM', 'KES', 'KIT',
    'KOD', 'KOS', 'KRU', 'LAH', 'LAP', 'LOK', 'LOT', 'MAK', 'MAS', 'MEI', 'MEL', 'MIN',
    'MOD', 'NAK', 'NIL', 'NYA', 'OK', 'PAK', 'PAM', 'PAS', 'PAU', 'PEK', 'PEL', 'PEMBUDAYAAN',
    'PEMERKASAAN', 'PEN', 'PENATARAN', 'PENGUPAYAAN', 'PIL', 'PIN', 'POS', 'PRA', 'PRO',
    'PUN', 'RAK', 'RAM', 'REL', 'REM', 'ROD', 'ROH', 'ROK', 'ROS', 'ROT', 'RUH', 'RUM',
    'SAH', 'SAP', 'SAT', 'SE', 'SEL', 'SEN', 'SET', 'SIA', 'SIM', 'SOP', 'SOS', 'SUB',
    'SULUNG', 'SUP', 'SYOR', 'TAK', 'TAM', 'TAN', 'TAP', 'TAS', 'TAU', 'TEH', 'TEK', 'TEL',
    'TERBILANG', 'TIN', 'TIP', 'TOK', 'TOL', 'TON', 'TOP', 'TUA', 'UBI', 'UJI', 'ULI',
    'ULU', 'UMI', 'UNI', 'VALIDASI', 'VERIFIKASI', 'WAH', 'WAK', 'WAN', 'WAP', 'WAU',
    'WEB', 'WEBINAR', 'WOK', 'WOL', 'YAH', 'YAK', 'YAM', 'YEN', 'YUK', 'ZAT', 'ZIP', 'ZOO'
  ];

  const EN_ROOT_WORDS = [
    'ABOUT', 'ABOVE', 'ACADEMIC', 'ACCEPT', 'ACCESS', 'ACCORDING', 'ACCOUNT', 'ACHIEVE',
    'ACHIEVEMENT', 'ACTION', 'ACTIVE', 'ACTIVITY', 'ACTUAL', 'ADD', 'ADDITIONAL', 'ADDRESS',
    'ADMINISTRATION', 'ADMINISTRATIVE', 'ADMISSION', 'ADVANCE', 'ADVANCED', 'ADVICE',
    'ADVISORY', 'AFFAIR', 'AFFAIRS', 'AFTER', 'AGAINST', 'AGENCY', 'AGENDA', 'AGREEMENT',
    'AHEAD', 'AID', 'AIM', 'ALL', 'ALLOCATION', 'ALLOW', 'ALLOWANCE', 'ALONG', 'ALSO',
    'ALTERNATIVE', 'ALUMNI', 'AMENDMENT', 'AMONG', 'AMOUNT', 'ANALYSIS', 'AND', 'ANNUAL',
    'ANNOUNCEMENT', 'ANSWER', 'ANY', 'APPLICATION', 'APPLY', 'APPOINTMENT', 'APPROACH',
    'APPROVAL', 'APPROVE', 'APRIL', 'AREA', 'ARRANGE', 'ARRANGEMENT', 'ARTICLE', 'ARTS',
    'AS', 'ASSESSMENT', 'ASSET', 'ASSIGN', 'ASSIGNMENT', 'ASSIST', 'ASSISTANCE', 'ASSISTANT',
    'ASSOCIATION', 'AT', 'ATTACH', 'ATTACHMENT', 'ATTEND', 'ATTENDANCE', 'ATTENTION',
    'AUDIT', 'AUGUST', 'AUTHORITY', 'AVAILABLE', 'AWARD', 'AWARENESS', 'BACK', 'BACKGROUND',
    'BALANCE', 'BANK', 'BASE', 'BASED', 'BASIC', 'BASIS', 'BE', 'BEFORE', 'BEGIN',
    'BEHAVIOR', 'BEHAVIOUR', 'BEHIND', 'BEING', 'BELOW', 'BENEFIT', 'BEST', 'BETTER',
    'BETWEEN', 'BEYOND', 'BILL', 'BOARD', 'BODY', 'BOOK', 'BOTH', 'BRANCH', 'BREAK',
    'BRIEF', 'BRIEFING', 'BUDGET', 'BUILD', 'BUILDING', 'BULLETIN', 'BUREAU', 'BUSINESS',
    'BUT', 'BY', 'CALENDAR', 'CALL', 'CAMP', 'CAMPAIGN', 'CAMPUS', 'CAN', 'CANCEL',
    'CANCELLATION', 'CANDIDATE', 'CAPACITY', 'CAPITAL', 'CARE', 'CAREER', 'CASE', 'CASH',
    'CATEGORY', 'CENTER', 'CENTRE', 'CENTRAL', 'CEREMONY', 'CERTIFICATE', 'CERTIFICATION',
    'CHAIRMAN', 'CHALLENGE', 'CHAMPIONSHIP', 'CHANGE', 'CHANNEL', 'CHAPTER', 'CHARGE',
    'CHART', 'CHECK', 'CHECKLIST', 'CHIEF', 'CHILD', 'CHILDREN', 'CHOICE', 'CIRCULAR',
    'CITY', 'CIVIL', 'CLAIM', 'CLARIFICATION', 'CLASS', 'CLEAN', 'CLEAR', 'CLERICAL',
    'CLIENT', 'CLOSE', 'CLOSING', 'CLUB', 'COACH', 'COACHING', 'CODE', 'COLLABORATION',
    'COLLECTION', 'COLLEGE', 'COLLOQUIUM', 'COME', 'COMMISSION', 'COMMITMENT', 'COMMITTEE',
    'COMMON', 'COMMUNICATION', 'COMMUNITY', 'COMPANY', 'COMPARISON', 'COMPETENCY',
    'COMPETITION', 'COMPLETE', 'COMPLETION', 'COMPLIANCE', 'COMPONENT', 'COMPUTER',
    'CONCEPT', 'CONCERN', 'CONCLUSION', 'CONDITION', 'CONDUCT', 'CONFERENCE', 'CONFIRM',
    'CONFIRMATION', 'CONGRATULATIONS', 'CONNECTION', 'CONSENT', 'CONSIDERATION',
    'CONSTRUCTION', 'CONSULTATION', 'CONTACT', 'CONTENT', 'CONTEST', 'CONTEXT',
    'CONTINUOUS', 'CONTRACT', 'CONTRIBUTION', 'CONTROL', 'CONVENTION', 'COOPERATION',
    'COORDINATE', 'COORDINATION', 'COORDINATOR', 'COPY', 'CORE', 'CORPORATE', 'CORRECT',
    'CORRECTION', 'CORRESPONDENCE', 'COST', 'COUNCIL', 'COUNSELING', 'COUNSELLING',
    'COUNTER', 'COUNTRY', 'COUNTY', 'COURSE', 'COVER', 'CREATE', 'CREATIVE', 'CREATIVITY',
    'CRITERIA', 'CRITICAL', 'CULTURAL', 'CULTURE', 'CURRENT', 'CURRICULUM', 'CUSTOMER',
    'CYCLE', 'DAILY', 'DATA', 'DATABASE', 'DATE', 'DAY', 'DEADLINE', 'DEAL', 'DECEMBER',
    'DECISION', 'DECLARATION', 'DELAY', 'DELEGATE', 'DELEGATION', 'DELIVERY', 'DEPARTMENT',
    'DEPUTY', 'DESIGN', 'DETAIL', 'DETAILS', 'DETERMINATION', 'DEVELOP', 'DEVELOPMENT',
    'DEVICE', 'DIALOGUE', 'DIGITAL', 'DIRECT', 'DIRECTION', 'DIRECTOR', 'DIRECTORATE',
    'DIRECTORY', 'DISCIPLINE', 'DISCUSSION', 'DISPLAY', 'DISTRIBUTION', 'DISTRICT',
    'DIVISION', 'DOCUMENT', 'DOCUMENTATION', 'DOMAIN', 'DONATION', 'DRAFT', 'DRIVE',
    'DUE', 'DURING', 'DUTY', 'EACH', 'EARLY', 'ECONOMIC', 'EDUCATION', 'EDUCATIONAL',
    'EFFECT', 'EFFECTIVE', 'EFFICIENCY', 'EFFORT', 'ELECTION', 'ELECTRONIC', 'ELEMENT',
    'ELIGIBILITY', 'EMAIL', 'EMERGENCY', 'EMPLOYEE', 'EMPLOYMENT', 'ENABLE', 'END',
    'ENDORSEMENT', 'ENERGY', 'ENFORCEMENT', 'ENGAGEMENT', 'ENGINEERING', 'ENGLISH',
    'ENHANCE', 'ENHANCEMENT', 'ENQUIRY', 'ENROLLMENT', 'ENSURE', 'ENTERPRISE', 'ENTRY',
    'ENVIRONMENT', 'EQUIPMENT', 'ERROR', 'ESTABLISHMENT', 'ETHICS', 'EVALUATION', 'EVENT',
    'EVERY', 'EVIDENCE', 'EXAM', 'EXAMINATION', 'EXAMPLE', 'EXCELLENCE', 'EXCHANGE',
    'EXECUTIVE', 'EXERCISE', 'EXHIBITION', 'EXISTING', 'EXPENDITURE', 'EXPENSE',
    'EXPERIENCE', 'EXPERT', 'EXPLANATION', 'EXPORT', 'EXTENSION', 'EXTERNAL', 'EXTRA',
    'FACILITY', 'FACT', 'FACTOR', 'FACULTY', 'FAILURE', 'FAIR', 'FAMILY', 'FEBRUARY',
    'FEDERAL', 'FEE', 'FEEDBACK', 'FELLOWSHIP', 'FESTIVAL', 'FIELD', 'FILE', 'FILING',
    'FINAL', 'FINANCE', 'FINANCIAL', 'FINDING', 'FIRST', 'FISCAL', 'FOCUS', 'FOLLOW',
    'FOLLOWING', 'FOOD', 'FOR', 'FORCE', 'FOREIGN', 'FORM', 'FORMAL', 'FORMAT', 'FORUM',
    'FORWARD', 'FOUNDATION', 'FRAMEWORK', 'FREE', 'FROM', 'FRONT', 'FULL', 'FUNCTION',
    'FUND', 'FUNDING', 'FURTHER', 'FUTURE', 'GAME', 'GENERAL', 'GENERATION', 'GLOBAL',
    'GOAL', 'GOOD', 'GOVERNANCE', 'GOVERNMENT', 'GRADE', 'GRADUATE', 'GRANT', 'GREEN',
    'GROUP', 'GROWTH', 'GUIDANCE', 'GUIDE', 'GUIDELINE', 'GUIDELINES', 'HALL', 'HAND',
    'HANDBOOK', 'HEAD', 'HEADMASTER', 'HEADQUARTERS', 'HEALTH', 'HELP', 'HIGH', 'HIGHER',
    'HIGHLIGHT', 'HISTORY', 'HOLD', 'HOLIDAY', 'HOME', 'HONOR', 'HONOUR', 'HOSPITAL',
    'HOST', 'HOUR', 'HOUSE', 'HOW', 'HUMAN', 'HYBRID', 'IDEA', 'IDENTIFICATION', 'IDENTITY',
    'IF', 'IMPACT', 'IMPLEMENTATION', 'IMPORTANT', 'IMPROVE', 'IMPROVEMENT', 'IN',
    'INCENTIVE', 'INCIDENT', 'INCLUDE', 'INCLUDING', 'INCOME', 'INCREASE', 'INDEPENDENT',
    'INDEX', 'INDICATOR', 'INDIVIDUAL', 'INDUSTRIAL', 'INDUSTRY', 'INFORMATION',
    'INFRASTRUCTURE', 'INITIATIVE', 'INNOVATION', 'INNOVATIVE', 'INPUT', 'INQUIRY',
    'INSPECTION', 'INSPECTORATE', 'INSTALLATION', 'INSTITUTE', 'INSTITUTION', 'INSTRUCTION',
    'INSTRUMENT', 'INSURANCE', 'INTEGRATION', 'INTEGRITY', 'INTELLIGENCE', 'INTENSIVE',
    'INTERACTION', 'INTERACTIVE', 'INTEREST', 'INTERNAL', 'INTERNATIONAL', 'INTERNET',
    'INTERNSHIP', 'INTERVENTION', 'INTERVIEW', 'INTO', 'INTRODUCTION', 'INVENTORY',
    'INVESTIGATION', 'INVESTMENT', 'INVITATION', 'INVITE', 'INVOLVEMENT', 'IS', 'ISSUE',
    'IT', 'ITEM', 'ITS', 'JANUARY', 'JOB', 'JOIN', 'JOINT', 'JOURNAL', 'JULY', 'JUNE',
    'JUNIOR', 'JUSTICE', 'KEEP', 'KEY', 'KINDERGARTEN', 'KNOWLEDGE', 'LAB', 'LABORATORY',
    'LANGUAGE', 'LARGE', 'LAST', 'LATE', 'LATEST', 'LAUNCH', 'LAW', 'LEAD', 'LEADER',
    'LEADERSHIP', 'LEARNING', 'LEAVE', 'LECTURE', 'LEGAL', 'LETTER', 'LEVEL', 'LIBRARY',
    'LICENSE', 'LIFE', 'LINE', 'LINK', 'LIST', 'LITERACY', 'LIVE', 'LOCAL', 'LOCATION',
    'LOG', 'LOGISTICS', 'LONG', 'LOOK', 'LOW', 'LOWER', 'MAIN', 'MAINTENANCE', 'MAJOR',
    'MAKE', 'MANAGEMENT', 'MANAGER', 'MANDATORY', 'MANUAL', 'MARCH', 'MARK', 'MARKET',
    'MARKETING', 'MASTER', 'MATERIAL', 'MATHEMATICS', 'MATTER', 'MAXIMUM', 'MAY', 'MEAL',
    'MEASURE', 'MEDIA', 'MEDICAL', 'MEDIUM', 'MEETING', 'MEMBER', 'MEMBERSHIP', 'MEMO',
    'MEMORANDUM', 'MENTAL', 'MENTOR', 'MENTORING', 'MESSAGE', 'METHOD', 'METHODOLOGY',
    'MID', 'MINISTRY', 'MINOR', 'MINUTE', 'MINUTES', 'MISSION', 'MOBILE', 'MODEL',
    'MODERN', 'MODULE', 'MONITOR', 'MONITORING', 'MONTH', 'MONTHLY', 'MORE', 'MORNING',
    'MOST', 'MOTION', 'MOTIVATION', 'MOVE', 'MOVEMENT', 'MULTI', 'NATIONAL', 'NATURAL',
    'NATURE', 'NEED', 'NETWORK', 'NEW', 'NEWS', 'NEWSLETTER', 'NEXT', 'NIGHT', 'NO',
    'NOMINATION', 'NON', 'NORMAL', 'NORTH', 'NOT', 'NOTE', 'NOTICE', 'NOTIFICATION',
    'NOVEMBER', 'NUMBER', 'OBJECTIVE', 'OBSERVATION', 'OCTOBER', 'OF', 'OFF', 'OFFER',
    'OFFICE', 'OFFICER', 'OFFICIAL', 'OFFLINE', 'ON', 'ONE', 'ONLINE', 'ONLY', 'OPEN',
    'OPENING', 'OPERATION', 'OPERATIONAL', 'OPPORTUNITY', 'OPTION', 'OR', 'ORDER',
    'ORGANIZATION', 'ORIENTATION', 'ORIGINAL', 'OTHER', 'OUR', 'OUT', 'OUTCOME', 'OUTLINE',
    'OUTPUT', 'OUTREACH', 'OVER', 'OVERALL', 'OVERSEAS', 'OVERVIEW', 'OWN', 'PACKAGE',
    'PAGE', 'PANEL', 'PAPER', 'PARENT', 'PARENTS', 'PART', 'PARTICIPANT', 'PARTICIPATION',
    'PARTNER', 'PARTNERSHIP', 'PASS', 'PAST', 'PATH', 'PAYMENT', 'PEACE', 'PENALTY',
    'PENDING', 'PEOPLE', 'PER', 'PERCENT', 'PERFORMANCE', 'PERIOD', 'PERMANENT',
    'PERMISSION', 'PERMIT', 'PERSON', 'PERSONAL', 'PERSONNEL', 'PERSPECTIVE', 'PHASE',
    'PHYSICAL', 'PILOT', 'PLACE', 'PLACEMENT', 'PLAN', 'PLANNING', 'PLATFORM', 'PLEASE',
    'POINT', 'POLICY', 'PORTAL', 'POSITION', 'POSITIVE', 'POST', 'POSTPONEMENT',
    'POTENTIAL', 'POWER', 'PRACTICAL', 'PRACTICE', 'PRE', 'PREPARATION', 'PRESENT',
    'PRESENTATION', 'PRESIDENT', 'PRESS', 'PREVENTION', 'PRIMARY', 'PRINCIPAL',
    'PRINCIPLE', 'PRINT', 'PRINTING', 'PRIORITY', 'PRIVACY', 'PRIVATE', 'PRIZE',
    'PROBLEM', 'PROCEDURE', 'PROCEEDING', 'PROCESS', 'PROCESSING', 'PROCUREMENT',
    'PRODUCT', 'PRODUCTION', 'PRODUCTIVITY', 'PROFESSION', 'PROFESSIONAL', 'PROFILE',
    'PROGRAM', 'PROGRAMME', 'PROGRESS', 'PROJECT', 'PROMOTION', 'PROPOSAL', 'PROTECTION',
    'PROTOCOL', 'PROVIDE', 'PROVIDER', 'PROVISION', 'PUBLIC', 'PUBLICATION', 'PURCHASE',
    'PURPOSE', 'QUALITY', 'QUARTER', 'QUARTERLY', 'QUERY', 'QUESTION', 'QUESTIONNAIRE',
    'QUICK', 'QUOTA', 'QUOTE', 'RACE', 'RATE', 'RATING', 'REACH', 'READING', 'READY',
    'REAL', 'REASON', 'RECEIPT', 'RECEIVE', 'RECENT', 'RECEPTION', 'RECOGNITION',
    'RECOMMENDATION', 'RECORD', 'RECORDS', 'RECOVERY', 'RECRUITMENT', 'REDUCTION',
    'REFER', 'REFERENCE', 'REFERRAL', 'REFORM', 'REFRESHMENT', 'REGION', 'REGIONAL',
    'REGISTER', 'REGISTRATION', 'REGULAR', 'REGULATION', 'REHABILITATION', 'RELATED',
    'RELATION', 'RELATIONS', 'RELEASE', 'RELEVANT', 'RELIEF', 'REMARK', 'REMINDER',
    'REMOTE', 'REMOVAL', 'RENEWAL', 'REPAIR', 'REPLACEMENT', 'REPLY', 'REPORT',
    'REPORTING', 'REPRESENTATIVE', 'REQUEST', 'REQUIREMENT', 'RESEARCH', 'RESERVATION',
    'RESIDENCE', 'RESOLUTION', 'RESOURCE', 'RESOURCES', 'RESPONSE', 'RESPONSIBILITY',
    'REST', 'RESULT', 'RESULTS', 'RETIREMENT', 'RETURN', 'REVIEW', 'REVISION', 'REWARD',
    'RIGHT', 'RISK', 'ROAD', 'ROBOTICS', 'ROLE', 'ROOM', 'ROUND', 'ROUTINE', 'RULE',
    'RULES', 'RUN', 'RURAL', 'SAFE', 'SAFETY', 'SALARY', 'SALE', 'SAMPLE', 'SAVING',
    'SCALE', 'SCHEDULE', 'SCHEME', 'SCHOLARSHIP', 'SCHOOL', 'SCHOOLS', 'SCIENCE',
    'SCOPE', 'SCORE', 'SCREENING', 'SEARCH', 'SEASON', 'SECOND', 'SECONDARY',
    'SECRETARIAT', 'SECRETARY', 'SECTION', 'SECTOR', 'SECURITY', 'SELECTION', 'SELF',
    'SEMESTER', 'SEMINAR', 'SENIOR', 'SENT', 'SEPTEMBER', 'SERIES', 'SERVICE', 'SERVICES',
    'SESSION', 'SET', 'SETTING', 'SETTLEMENT', 'SEVERAL', 'SHARE', 'SHARING', 'SHEET',
    'SHIFT', 'SHORT', 'SHOW', 'SIDE', 'SIGN', 'SIGNATURE', 'SIMPLE', 'SINGLE', 'SITE',
    'SITUATION', 'SKILL', 'SKILLS', 'SMALL', 'SMART', 'SOCIAL', 'SOCIETY', 'SOFTWARE',
    'SOLUTION', 'SOME', 'SOURCE', 'SOUTH', 'SPACE', 'SPECIAL', 'SPECIFIC', 'SPEECH',
    'SPEED', 'SPORT', 'SPORTS', 'STAFF', 'STAGE', 'STAKEHOLDER', 'STANDARD', 'STANDARDS',
    'START', 'STATE', 'STATEMENT', 'STATISTICS', 'STATUS', 'STEP', 'STOCK', 'STORAGE',
    'STRATEGIC', 'STRATEGY', 'STREAM', 'STRENGTH', 'STUDENT', 'STUDENTS', 'STUDY',
    'STYLE', 'SUB', 'SUBJECT', 'SUBMISSION', 'SUBMIT', 'SUBSCRIPTION', 'SUCCESS',
    'SUMMARY', 'SUMMER', 'SUMMIT', 'SUPERVISION', 'SUPERVISOR', 'SUPPLY', 'SUPPORT',
    'SURVEY', 'SUSTAINABILITY', 'SUSTAINABLE', 'SYMPOSIUM', 'SYSTEM', 'TABLE', 'TAKE',
    'TALENT', 'TARGET', 'TASK', 'TAX', 'TEACHER', 'TEACHERS', 'TEACHING', 'TEAM',
    'TECHNICAL', 'TECHNIQUE', 'TECHNOLOGY', 'TEMPLATE', 'TEMPORARY', 'TENDER', 'TERM',
    'TERMS', 'TEST', 'TESTING', 'TEXT', 'THAN', 'THANK', 'THAT', 'THE', 'THEIR', 'THEM',
    'THEME', 'THEN', 'THERE', 'THESE', 'THEY', 'THIS', 'THOSE', 'THROUGH', 'TIME',
    'TIMELINE', 'TITLE', 'TO', 'TODAY', 'TOGETHER', 'TOOL', 'TOPIC', 'TOTAL', 'TOUR',
    'TOURNAMENT', 'TOWN', 'TRACK', 'TRACKING', 'TRADE', 'TRADITIONAL', 'TRAFFIC',
    'TRAINING', 'TRANSACTION', 'TRANSFER', 'TRANSFORMATION', 'TRANSITION', 'TRANSLATION',
    'TRANSPORT', 'TRAVEL', 'TREATMENT', 'TREND', 'TRIAL', 'TRIP', 'TRUST', 'TUESDAY',
    'TURN', 'TYPE', 'UNDER', 'UNIT', 'UNITED', 'UNITY', 'UNIVERSITY', 'UNTIL', 'UP',
    'UPDATE', 'UPDATES', 'UPGRADING', 'UPLOAD', 'UPPER', 'URBAN', 'URGENT', 'USE',
    'USER', 'USING', 'UTILITY', 'VACANCY', 'VACATION', 'VALIDATION', 'VALUE', 'VALUES',
    'VEHICLE', 'VENUE', 'VERIFICATION', 'VERSION', 'VIA', 'VICE', 'VIDEO', 'VIEW',
    'VILLAGE', 'VIOLATION', 'VIRTUAL', 'VISION', 'VISIT', 'VISITOR', 'VOCATIONAL',
    'VOLUNTARY', 'VOLUNTEER', 'VOTE', 'WAGE', 'WAIT', 'WAITING', 'WALK', 'WARNING',
    'WASTE', 'WATER', 'WAY', 'WE', 'WEB', 'WEBINAR', 'WEBSITE', 'WEDNESDAY', 'WEEK',
    'WEEKLY', 'WELFARE', 'WELL', 'WEST', 'WHAT', 'WHEN', 'WHERE', 'WHICH', 'WHILE',
    'WHITE', 'WHO', 'WHOLE', 'WHY', 'WIDE', 'WILL', 'WIN', 'WINNER', 'WITH', 'WITHIN',
    'WITHOUT', 'WOMAN', 'WOMEN', 'WORD', 'WORK', 'WORKER', 'WORKING', 'WORKSHOP',
    'WORLD', 'WRITE', 'WRITING', 'WRITTEN', 'YEAR', 'YEARLY', 'YES', 'YESTERDAY', 'YOU',
    'YOUR', 'YOUTH', 'ZONE',
    'ANALYSE', 'ANALYZE', 'ARTIST', 'ATHLETE', 'AUTHORISE', 'AUTHORIZE', 'BEAUTY',
    'BILINGUAL', 'CALIBRE', 'CALIBER', 'CATEGORISE', 'CATEGORIZE', 'CHEER', 'CLINIC',
    'COLOR', 'COLOUR', 'COMPULSORY', 'COUNSEL', 'CREDENTIAL', 'CUSTOMISE', 'CUSTOMIZE',
    'DENTIST', 'DIAGNOSE', 'DIGITALISE', 'DIGITALIZE', 'ECOLOGY', 'EMPHASISE', 'EMPHASIZE',
    'ENROL', 'ENROLL', 'EQUIP', 'FAVOR', 'FAVOUR', 'FIBER', 'FIBRE', 'FINALISE', 'FINALIZE',
    'GRADUATION', 'HARMONISE', 'HARMONIZE', 'HONOURABLE', 'HONORABLE', 'HYGIENE', 'INCLUSIVE',
    'INFECT', 'INNOVATE', 'JOURNALISM', 'LABOR', 'LABOUR', 'LITER', 'LITRE', 'MARVEL',
    'MAXIMISE', 'MAXIMIZE', 'MECHANIC', 'MINIMISE', 'MINIMIZE', 'MOBILISE', 'MOBILIZE',
    'MODERNISE', 'MODERNIZE', 'MULTICULTURAL', 'MULTILINGUAL', 'NUTRITION', 'OPTIMISE',
    'OPTIMIZE', 'ORGANISE', 'ORGANIZE', 'PEDAGOGY', 'PHARMACY', 'PORTFOLIO', 'PRELIMINARY',
    'PRIORITISE', 'PRIORITIZE', 'PSYCHOLOGY', 'RECOGNISE', 'RECOGNIZE', 'RESPECT',
    'ROBOT', 'SEAM', 'SPECIALISE', 'SPECIALIZE', 'STANDARDISE', 'STANDARDIZE', 'STEM',
    'SUMMARISE', 'SUMMARIZE', 'SYNCHRONISE', 'SYNCHRONIZE', 'THEATER', 'THEATRE', 'THERAPY',
    'THOUGHT', 'TOURISM', 'UTILISE', 'UTILIZE', 'VICTORY', 'WIRE', 'WONDER', 'WORTH',
    'ACT', 'AGE', 'AGO', 'ARE', 'ARM', 'ASK', 'BAD', 'BAN', 'BAR', 'BED', 'BIG', 'BIT',
    'BOX', 'BOY', 'BUS', 'BUY', 'CAR', 'CAT', 'CUP', 'CUT', 'DID', 'EAR', 'ERA', 'EYE',
    'FAR', 'FEW', 'FIT', 'FIX', 'FLY', 'FUN', 'GAP', 'GET', 'GOD', 'GOT', 'GUN', 'HAD',
    'HAS', 'HER', 'HIM', 'HIS', 'HIT', 'HOT', 'ICE', 'ILL', 'KID', 'LAY', 'LED', 'LEG',
    'LET', 'LIE', 'LOT', 'MAN', 'MAP', 'MEN', 'MET', 'MIX', 'NET', 'NOR', 'NOW', 'OLD',
    'OUR', 'OWN', 'PAY', 'PEN', 'PET', 'PIN', 'PRO', 'PUT', 'RAW', 'RED', 'RID', 'ROW',
    'RUN', 'SAD', 'SAT', 'SAW', 'SAY', 'SEA', 'SEE', 'SHE', 'SIT', 'SIX', 'SKY', 'SON',
    'SUB', 'SUM', 'SUN', 'TEN', 'TIE', 'TIP', 'TOO', 'TOP', 'TRY', 'TWO', 'VAN', 'WAR',
    'WAS', 'WET', 'WIN', 'WON', 'YET'
  ];

  const WHITELIST_TERMS = new Set([
    'KPM', 'JPN', 'JPNM', 'PPD', 'PPDAG', 'USTP', 'SPM', 'SPB', 'SPS', 'SPK', 'SP',
    'PPPS', 'PPPD', 'PPD', 'SJKC', 'SJKT', 'SK', 'SMK', 'SBP', 'SMKA', 'SABK', 'KV',
    'IPG', 'IPGM', 'IAB', 'DELIMA', 'SPLKPM', 'APDM', 'MOEIS', 'IDME', 'SSDM', 'PAJSK',
    'SEGAK', 'PBD', 'UASA', 'UPKK', 'STPM', 'STAM', 'MUET', 'SPM', 'PT3', 'UPSR',
    'STEM', 'TVET', 'MBMMBI', 'DLP', 'HIP', 'NILAM', 'PSS', 'PKG', 'BTPN', 'BSTP',
    'BPSH', 'BPK', 'BPLTV', 'BPI', 'BSKK', 'LP', 'JN', 'PADU', 'HRMIS', 'EGOV',
    'EPEROLEHAN', 'ESPKWS', 'SKPM', 'SKPMG2', 'PBPPP', 'LNPT', 'EKGT', 'MYSTEP',
    'PIBG', 'PIBK', 'LPS', 'JPICT', 'ICT', 'AI', 'PDPR', 'PDP', 'RBT', 'TMK', 'PJPK',
    'PSV', 'PMZ', 'BA', 'BC', 'BT', 'BI', 'BM', 'MT', 'SN', 'SEJ', 'GEO', 'MAT',
    'RMT', 'KWAPM', 'BAP', 'SPBT', 'EMK', 'OKU', 'PPKI', 'MBK', 'B40', 'M40', 'T20',
    'SOP', 'KPI', 'SKT', 'MPK', 'FM', 'KIK', 'EKSA', 'ISO', 'COVID', 'KKM', 'JKR',
    'JPS', 'PDRM', 'APM', 'JPAM', 'AADK', 'LHDN', 'KWSP', 'PERKESO', 'JPA', 'SPA',
    'SPP', 'MAMPU', 'MDEC', 'FINAS', 'DBP', 'ITBM', 'YADIM', 'MAIM', 'JAIM', 'EXT',
    'RSVP', 'PDF', 'URL', 'ID', 'IC', 'NO', 'BIL', 'SBP', 'MRSM', 'UITM', 'UKM',
    'UM', 'USM', 'UPM', 'UTM', 'UUM', 'UTEM', 'UNIMAS', 'UMS', 'UPSI', 'UIAM',
    'USIM', 'UMT', 'UMP', 'UNIMAP', 'UNISZA', 'UMK', 'UPNM', 'IIUM', 'MMU', 'UTAR',
    'DG41', 'DG44', 'DG48', 'DG52', 'DG54', 'N19', 'N22', 'N26', 'N28', 'FA29', 'FT19',
    'W19', 'W22', 'S19', 'S22', 'C19', 'C22', 'H11', 'H14', 'KP11', 'KP14', 'PEJABAT',
    'PENDIDIKAN', 'DAERAH', 'ALOR', 'GAJAH', 'MELAKA', 'MASJID', 'TANAH', 'KELEMAK',
    'REMBIA', 'DURIAN', 'TUNGGAL', 'LENDU', 'TABOH', 'NANING', 'SUNGAI', 'UDANG',
    'KUALA', 'LINGGI', 'LUBOK', 'CHINA', 'SIMPANG', 'AMPAT', 'PULAU', 'SEBANG',
    'MACHAP', 'GADEK', 'PENGKALAN', 'BALAK', 'TANJUNG', 'BIDARA', 'AYER', 'PAABAS',
    'BRISU', 'TENGAH', 'JASIN', 'PUTRAJAYA', 'SELANGOR', 'JOHOR', 'NEGERI', 'SEMBILAN',
    'PERAK', 'PAHANG', 'TERENGGANU', 'KELANTAN', 'KEDAH', 'PERLIS', 'PINANG', 'SABAH',
    'SARAWAK', 'LABUAN', 'BIN', 'BINTI', 'HJ', 'HJH', 'DR', 'IR', 'TS', 'SR', 'YB',
    'YBM', 'YAB', 'YBHG', 'YH', 'YM', 'DATO', 'DATIN', 'DATUK', 'TAN', 'SRI', 'PUAN',
    'ENCIK', 'CIK', 'TUAN', 'USTAZ', 'USTAZAH', 'SKMM', 'SPRM', 'DOSM', 'FELDA', 'RISDA',
    'FAMA', 'MARDI', 'SIRIM', 'MIMOS', 'CIDB', 'NIOSH', 'MATRADE', 'MIDA', 'YAPEIM',
    'PUSPANITA', 'JKM', 'JPJ', 'JIM', 'PTPTN', 'KWAP', 'EPF', 'SOCSO', 'HRDF', 'HRDCORP',
    'KSSR', 'KSSM', 'DSKP', 'RPT', 'RPH', 'OPR', 'PLC', 'TS25', 'KBAT', 'PISA', 'TIMSS',
    'CEFR', 'LINUS', 'BKGK', 'KSIB', 'MPKK', 'JPKK', 'PBT', 'MBMB', 'MPAG', 'MPHTJ', 'MPJ',
    'SAMB', 'TNB', 'TM', 'UNIFI', 'SSM', 'MOF', 'MOE', 'MOH', 'KDN', 'KKDW', 'KPKT', 'KBS',
    'KPWKM', 'MOT', 'MOST', 'MOSTI', 'NRES', 'PETRA', 'KUSKOP', 'KPDN', 'MITI', 'MINDEF',
    'KLN', 'JPM', 'ICU', 'EPU', 'INTAN', 'IKIM', 'BAITULMAL', 'ZAKAT', 'PPZ', 'LZS', 'MAIS',
    'JAIN', 'UPEN', 'SUK', 'YBRS', 'PROF', 'MADYA', 'UST', 'USTZ', 'EN', 'PN', 'TN',
    'SDN', 'BHD', 'BERHAD', 'PLT', 'LLP', 'LTD', 'INC', 'ENTERPRISE', 'TRADING', 'HOLDINGS',
    'RESOURCES', 'SOLUTIONS', 'SERVICES', 'TECHNOLOGIES', 'CONSULTANCY', 'VENTURES',
    'SRJK', 'SMJK', 'SJK', 'SM', 'SMA', 'SMAP', 'SRA', 'SRIA', 'SRK', 'SRAI', 'SRKA',
    'TABIKA', 'KEMAS', 'PERPADUAN', 'JKNM', 'JKN', 'PKD', 'MKN'
  ]);

  const COMMON_TYPO_MAP = {
    'MESYURAT': 'MESYUARAT',
    'MESUARAT': 'MESYUARAT',
    'MEYSUARAT': 'MESYUARAT',
    'MESYUARA': 'MESYUARAT',
    'PENGURSAN': 'PENGURUSAN',
    'PENGRUSAN': 'PENGURUSAN',
    'PENGURUSN': 'PENGURUSAN',
    'PELAKSANAN': 'PELAKSANAAN',
    'PERLAKSANAAN': 'PELAKSANAAN',
    'PERLANTIKAN': 'PELANTIKAN',
    'PERLETAKAN': 'PELETAKAN',
    'PENGEMASKINAN': 'PENGEMASKINIAN',
    'KEMAKINI': 'KEMASKINI',
    'PENGHANTARN': 'PENGHANTARAN',
    'PENDAFTARN': 'PENDAFTARAN',
    'PENDAFTRAN': 'PENDAFTARAN',
    'PEMAKLUMNA': 'PEMAKLUMAN',
    'PEMAKLUAMN': 'PEMAKLUMAN',
    'PEMAKLUMN': 'PEMAKLUMAN',
    'PEMANTUAN': 'PEMANTAUAN',
    'PEMANTUANN': 'PEMANTAUAN',
    'PENYELARASN': 'PENYELARASAN',
    'PENYELARSAAN': 'PENYELARASAN',
    'PENTADBRAN': 'PENTADBIRAN',
    'PENTADBIRN': 'PENTADBIRAN',
    'PERKHIDMTAN': 'PERKHIDMATAN',
    'PERKHIDMATN': 'PERKHIDMATAN',
    'PENDIDIKN': 'PENDIDIKAN',
    'PENDIDIKNA': 'PENDIDIKAN',
    'PEMBELAJARN': 'PEMBELAJARAN',
    'PENTAKSIRN': 'PENTAKSIRAN',
    'PEPERIKSAN': 'PEPERIKSAAN',
    'PERMOHONN': 'PERMOHONAN',
    'PERMOHONNA': 'PERMOHONAN',
    'KELULUSN': 'KELULUSAN',
    'KEPUTUSN': 'KEPUTUSAN',
    'PERUNTUKN': 'PERUNTUKAN',
    'KEWANGN': 'KEWANGAN',
    'DOKUMN': 'DOKUMEN',
    'DOKUMNE': 'DOKUMEN',
    'MAKLUMT': 'MAKLUMAT',
    'MAKLUMTA': 'MAKLUMAT',
    'JEMPUTN': 'JEMPUTAN',
    'JEMPUTNA': 'JEMPUTAN',
    'TAKLIMT': 'TAKLIMAT',
    'TAKLIMTA': 'TAKLIMAT',
    'BENGKL': 'BENGKEL',
    'KURSS': 'KURSUS',
    'SEMINR': 'SEMINAR',
    'LAPORN': 'LAPORAN',
    'LAPORNA': 'LAPORAN',
    'TINDAKN': 'TINDAKAN',
    'TINDAKNA': 'TINDAKAN',
    'SEGER': 'SEGERA',
    'SEGRA': 'SEGERA',
    'RAMSI': 'RASMI',
    'SEKOLH': 'SEKOLAH',
    'SEKOALH': 'SEKOLAH',
    'DAERH': 'DAERAH',
    'NEGRI': 'NEGERI',
    'KEMENTERIN': 'KEMENTERIAN',
    'KEMENTERAIN': 'KEMENTERIAN',
    'JAWATANKUSA': 'JAWATANKUASA',
    'SETIAUSHA': 'SETIAUSAHA',
    'TANDATANGN': 'TANDATANGAN',
    'KERJASMA': 'KERJASAMA',
    'TANGGUNGJWAB': 'TANGGUNGJAWAB',
    'ANTARABNGSA': 'ANTARABANGSA',
    'KOKUIRKULUM': 'KOKURIKULUM',
    'KURKULUM': 'KURIKULUM',
    'ARAHNA': 'ARAHAN',
    'SURTA': 'SURAT',
    'PERKRA': 'PERKARA',
    'TAJK': 'TAJUK',
    'TARIK': 'TARIKH',
    'RUJUKN': 'RUJUKAN',
    'PEGAWI': 'PEGAWAI',
    'MURDI': 'MURID',
    'PELAJR': 'PELAJAR',
    'LATIHN': 'LATIHAN',
    'PROGRAMM': 'PROGRAM',
    'PROJE': 'PROJEK',
    'SISTM': 'SISTEM',
    'MANGEMENT': 'MANAGEMENT',
    'MANAGMENT': 'MANAGEMENT',
    'MEETNG': 'MEETING',
    'WORKSHP': 'WORKSHOP',
    'INVITATON': 'INVITATION',
    'DOCUMNT': 'DOCUMENT',
    'SUBMISION': 'SUBMISSION',
    'ATTENDENCE': 'ATTENDANCE',
    'CONFERANCE': 'CONFERENCE',
    'APPLICATON': 'APPLICATION',
    'INFORMATON': 'INFORMATION',
    'DEPARTMNT': 'DEPARTMENT',
    'EDUCATON': 'EDUCATION',
    'ASSESSMNT': 'ASSESSMENT',
    'DEVELOPMNT': 'DEVELOPMENT',
    'MAINTENENCE': 'MAINTENANCE',
    'MAINTANANCE': 'MAINTENANCE',
    'CALENDER': 'CALENDAR',
    'SCHDULE': 'SCHEDULE',
    'SHEDULE': 'SCHEDULE',
    'OFICIAL': 'OFFICIAL',
    'URGNT': 'URGENT',
    'IMMEDIATLY': 'IMMEDIATELY',
    'REGISTRATON': 'REGISTRATION',
    'PARTICIPATON': 'PARTICIPATION',
    'COORDINATON': 'COORDINATION',
    'IMPLEMENTATON': 'IMPLEMENTATION',
    'BERKERJA': 'BEKERJA',
    'IBUBAPA': 'IBU BAPA',
    'PILIHANRAYA': 'PILIHAN RAYA',
    'ATURCARA': 'ATUR CARA',
    'REKABENTUK': 'REKA BENTUK',
    'UBAHSUAI': 'UBAH SUAI',
    'SEBUTHARGA': 'SEBUT HARGA',
    'MENGENALPASTI': 'MENGENAL PASTI',
    'UJIKAJI': 'UJI KAJI',
    'TUNJUKAJAR': 'TUNJUK AJAR',
    'KUATKUASA': 'KUAT KUASA',
    'LANTIKN': 'LANTIKAN',
    'MESYUART': 'MESYUARAT',
    'PENGURSN': 'PENGURUSAN',
    'PELAKSAN': 'PELAKSANAAN',
    'KEMASKIN': 'KEMASKINI',
    'PROGRAMN': 'PROGRAM',
    'CADANGN': 'CADANGAN',
    'RUJUKN': 'RUJUKAN',
    'EDARN': 'EDARAN',
    'HEBAHN': 'HEBAHAN',
    'AGIHN': 'AGIHAN',
    'LATIHN': 'LATIHAN',
    'SEMAKN': 'SEMAKAN',
    'SRT': 'SURAT',
    'TJK': 'TAJUK',
    'TRK': 'TARIKH',
    'YNG': 'YANG',
    'DGN': 'DENGAN',
    'UTK': 'UNTUK',
    'KPD': 'KEPADA',
    'DRP': 'DARIPADA',
    'BGI': 'BAGI',
    'SLA': 'SILA',
    'HRI': 'HARI',
    'UNT': 'UNIT',
    'FIL': 'FAIL',
    'KRS': 'KURSUS',
    'BNGKL': 'BENGKEL',
    'PRGRM': 'PROGRAM',
    'MSYRT': 'MESYUARAT',
    'LPRN': 'LAPORAN',
    'JMTN': 'JEMPUTAN',
    'TNDKN': 'TINDAKAN',
    'PRKRA': 'PERKARA',
    'SKLH': 'SEKOLAH',
    'PGWAI': 'PEGAWAI',
    'KMTN': 'KEMENTERIAN',
    'JBTN': 'JABATAN'
  };

  const BM_SET = new Set(BM_ROOT_WORDS.map(w => w.toUpperCase()));
  const EN_SET = new Set(EN_ROOT_WORDS.map(w => w.toUpperCase()));
  const ALL_DICT_WORDS = Array.from(new Set([...BM_SET, ...EN_SET, ...WHITELIST_TERMS]));

  const MALAYSIAN_GIVEN_NAMES = new Set([
    'MUHAMMAD', 'MOHAMAD', 'MOHD', 'MUHAMAD', 'AHMAD', 'ABDUL', 'ABDULLAH', 'ABU', 'ADAM',
    'ADIB', 'ADLI', 'AFIF', 'AFIQ', 'AFIQAH', 'AIDIL', 'AIMAN', 'AIN', 'AINA', 'AINI',
    'AINUL', 'AISYAH', 'AKMAL', 'ALIF', 'ALIFF', 'ALIA', 'ALYA', 'AMALINA', 'AMIR', 'AMIRAH',
    'AMIRUL', 'AMMAR', 'AMRAN', 'ANAS', 'ANIS', 'ANUAR', 'ANWAR', 'AQIL', 'AQILAH', 'ARIF',
    'ARIFF', 'ARIFIN', 'ASHRAF', 'ASMA', 'ASRI', 'ASYRAF', 'ATIQAH', 'AZHAR', 'AZIM', 'AZIZ',
    'AZIZAH', 'AZLAN', 'AZLI', 'AZLINA', 'AZMAN', 'AZMI', 'AZRIL', 'AZRUL', 'BADRUL',
    'BAHARUDDIN', 'BAHARUDIN', 'BAHRIN', 'BAKRI', 'BASIR', 'CHE', 'DAUD', 'DIN', 'DZULKIFLI',
    'EFFENDI', 'EHSAN', 'ELIAS', 'EMIR', 'ERMA', 'EZANI', 'FADZIL', 'FADZLI', 'FAHMI', 'FAIZ',
    'FAIZAL', 'FAIZUL', 'FARAH', 'FARHANA', 'FARID', 'FARIDAH', 'FARIS', 'FATHIAH', 'FATIMAH',
    'FAUZI', 'FAUZIAH', 'FAZLI', 'FAZLINA', 'FIRDAUS', 'FITRI', 'FUAD', 'GHANI', 'GHAZALI',
    'HABIBAH', 'HADI', 'HAFIZ', 'HAFIZAH', 'HAFIZI', 'HAIRUL', 'HAKIM', 'HAKIMI', 'HALIM',
    'HALIMAH', 'HAMDAN', 'HAMID', 'HAMIDAH', 'HAMZAH', 'HANAFI', 'HANIF', 'HANIM', 'HANIS',
    'HARIS', 'HARITH', 'HARUN', 'HASAN', 'HASHIM', 'HASLINA', 'HASMAH', 'HASNAH', 'HASNI',
    'HASSAN', 'HATTA', 'HAYATI', 'HAZIQ', 'HAZIQAH', 'HAZWAN', 'HELMI', 'HIDAYAH', 'HIDAYAT',
    'HILMI', 'HISHAM', 'HUSAINI', 'HUSIN', 'HUSSAIN', 'HUSSIN', 'IBRAHIM', 'IDRIS', 'IHSAN',
    'IKMAL', 'ILYAS', 'IMRAN', 'IQBAL', 'IRFAN', 'IRWAN', 'ISA', 'ISHAK', 'ISKANDAR', 'ISMAIL',
    'IZZAT', 'IZZATI', 'JAAFAR', 'JAFAR', 'JALIL', 'JAMAL', 'JAMALUDDIN', 'JAMALUDIN',
    'JAMIL', 'JAMILAH', 'JOHARI', 'JUNAIDAH', 'JUNAIDI', 'KAMAL', 'KAMARUDDIN', 'KAMARUDIN',
    'KAMARUL', 'KAMARUZAMAN', 'KAMIL', 'KAMISAH', 'KARIM', 'KASIM', 'KASSIM', 'KHAIRIL',
    'KHAIRUDDIN', 'KHAIRUL', 'KHAIRUNNISA', 'KHALID', 'KHALIJAH', 'KHATIJAH', 'LATIF',
    'LATIFAH', 'LINA', 'LOKMAN', 'LUQMAN', 'MAHADZIR', 'MAHATHIR', 'MAHFUZ', 'MAHMUD',
    'MAIMUNAH', 'MAJID', 'MALEK', 'MALIK', 'MANAF', 'MANSOR', 'MARIAM', 'MARINA', 'MARZUKI',
    'MASITAH', 'MASLINA', 'MAZLAN', 'MAZLINA', 'MAZNAH', 'MEGAT', 'MISBAH', 'MOKHTAR', 'MUADZ',
    'MUAZ', 'MUHAIMIN', 'MUHSIN', 'MUKHRIZ', 'MUNIR', 'MUNIRAH', 'MUSA', 'MUSTAFA', 'MUSTAPHA',
    'NABIL', 'NABILAH', 'NADIA', 'NADIAH', 'NADZIRAH', 'NAIM', 'NAJWA', 'NASIR', 'NASRUL',
    'NATASHA', 'NAZIR', 'NAZMI', 'NAZRI', 'NIK', 'NIZAM', 'NOOR', 'NOORUL', 'NOR', 'NORA',
    'NORAINI', 'NORAZILA', 'NORAZLINA', 'NORAZMAN', 'NORDIN', 'NORFADILAH', 'NORFAIZAH',
    'NORHAFIZAH', 'NORHAYATI', 'NORHIDAYAH', 'NORISAH', 'NORIZAN', 'NORLAILA', 'NORLIDA',
    'NORLIZA', 'NORMALA', 'NORMAH', 'NORSIAH', 'NORUL', 'NORZITA', 'NUR', 'NURUL', 'OMAR',
    'OSMAN', 'OTHMAN', 'PUTRA', 'QISTINA', 'RABIATUL', 'RADZI', 'RAFIDAH', 'RAFIQ', 'RAHIM',
    'RAHIMAH', 'RAHMAN', 'RAMLAN', 'RAMLI', 'RASHID', 'RASHIDAH', 'RASUL', 'RAZAK', 'RAZALI',
    'RAZI', 'REDZUAN', 'RIDHWAN', 'RIDZUAN', 'RIZAL', 'ROHAIDA', 'ROHANA', 'ROHAYA', 'ROSLAN',
    'ROSLI', 'ROSLINA', 'ROSMAH', 'ROSMAN', 'ROSNANI', 'ROSNI', 'ROZANA', 'ROZITA', 'RUKIAH',
    'RUSLAN', 'RUSLI', 'SAAD', 'SAADIAH', 'SABRI', 'SABRINA', 'SADIQ', 'SAFAR', 'SAFIAH',
    'SAFIQ', 'SAIFUL', 'SALAMAH', 'SALEH', 'SALEHA', 'SALIM', 'SALINA', 'SALLEH', 'SALMAH',
    'SALMI', 'SALWANI', 'SAMAD', 'SAMSUDIN', 'SANUSI', 'SARAH', 'SARIFAH', 'SARIMAH', 'SAZALI',
    'SHAFIE', 'SHAFIQ', 'SHAFIQAH', 'SHAHARUDDIN', 'SHAHRIL', 'SHAHRUL', 'SHAKIR', 'SHAM',
    'SHAMSUDDIN', 'SHAMSUL', 'SHARIF', 'SHARIFAH', 'SHAZWAN', 'SHEIKH', 'SHUKOR', 'SHUKRI',
    'SIDEK', 'SITI', 'SOFEA', 'SOFIA', 'SOFIAN', 'SOLEHAH', 'SUFIAN', 'SUHAILA', 'SUHAIMI',
    'SULAIMAN', 'SURAYA', 'SURIATI', 'SUZANA', 'SYAFIQ', 'SYAFIQAH', 'SYAHIR', 'SYAHIRAH',
    'SYAHMI', 'SYAHRUL', 'SYAMIMI', 'SYAMSUL', 'SYARIFAH', 'SYAZWAN', 'SYAZWANI', 'SYED',
    'TAHIR', 'TAIB', 'TAJUDDIN', 'TALIB', 'TARMIZI', 'TAUFIK', 'THAQIF', 'UMAR', 'UMMI',
    'USMAN', 'UZAIR', 'WAHAB', 'WAHID', 'WAHIDA', 'WAN', 'WATI', 'YAAKOB', 'YAHAYA', 'YAHYA',
    'YASIN', 'YUSOF', 'YUSOFF', 'YUSRI', 'YUSUF', 'ZAHARAH', 'ZAHARI', 'ZAHID', 'ZAHIR',
    'ZAIN', 'ZAINAB', 'ZAINAL', 'ZAINI', 'ZAINON', 'ZAINUDDIN', 'ZAINUDIN', 'ZAINUL',
    'ZAKARIA', 'ZAKI', 'ZAKIAH', 'ZALINA', 'ZAMRI', 'ZARINA', 'ZUBAIDAH', 'ZUL', 'ZULFAHMI',
    'ZULFIKAR', 'ZULHELMI', 'ZULKARNAIN', 'ZULKEFLI', 'ZULKIFLI', 'ZURAIDAH', 'ZURINA',
    'LIM', 'LEE', 'NG', 'ONG', 'WONG', 'GOH', 'CHUA', 'CHAN', 'KOH', 'TEO', 'ANG', 'YEO',
    'HO', 'LOW', 'SIM', 'CHONG', 'CHIN', 'LOKE', 'FOO', 'YAP', 'CHEAH', 'LEONG', 'LAU',
    'KHOO', 'TEOH', 'OOI', 'SEOW', 'THAM', 'LAI', 'KWOK', 'FONG', 'MOK', 'CHOONG', 'POON',
    'SOO', 'SIA', 'KUEK', 'LING', 'TING', 'HENG', 'TANG', 'GAN', 'PHUA', 'CHEW', 'SIAH',
    'TAI', 'PANG', 'SOH', 'KUAN', 'LOO', 'LOH', 'KOAY', 'YEAP', 'CHEE', 'KEE', 'WEI', 'MING',
    'HUI', 'XIN', 'YI', 'JIA', 'JUN', 'YING', 'WEN', 'HAO', 'ZHI', 'YU', 'JIE', 'SHENG',
    'YONG', 'KAI', 'XUAN', 'CHING', 'LI', 'MEI', 'FANG', 'PING', 'YAN', 'HONG', 'GUO',
    'QIANG', 'CHENG', 'BOON', 'SENG', 'HOCK', 'BENG', 'KEAT', 'CHUAN', 'HIN', 'WAH', 'MUN',
    'FUN', 'YEE', 'PEK', 'SUAN', 'LIAN', 'HOON', 'KENG', 'CHAI', 'THIAM', 'SOON', 'SWEE',
    'SIEW', 'CHOO', 'POH', 'ENG', 'LENG', 'KIM', 'KOK', 'BAN', 'TAT', 'NAM', 'FOOK', 'LOONG',
    'SIONG', 'PENG', 'CHUN', 'HAN', 'JING', 'RUI', 'CHEN', 'YANG', 'LIN', 'WU', 'XU', 'SUN',
    'ZHOU', 'ZHU', 'MA', 'HE', 'GAO', 'LUO', 'ZHENG', 'XIE', 'SONG', 'FENG', 'DONG', 'YE',
    'JIANG', 'CAI', 'DING', 'REN', 'SHEN', 'LU', 'SU', 'FAN', 'SHI', 'YAO', 'ZOU', 'XIONG',
    'JIN', 'BAI', 'MAO', 'QIU', 'QIN', 'GU', 'HOU', 'SHAO', 'MENG', 'WAN', 'DUAN', 'LEI',
    'QIAN', 'YIN', 'CHANG', 'KANG', 'WANG', 'SHU', 'NI', 'SI', 'PEI', 'YUN', 'QI', 'FEI',
    'XUE', 'LAN', 'ZHEN', 'HUA', 'BEI', 'XI',
    'KUMAR', 'KUMARI', 'DEVI', 'RAJ', 'RAJU', 'RAJAN', 'RAMESH', 'SURESH', 'GANESH', 'MAHESH',
    'DINESH', 'RAJESH', 'MUKESH', 'NARESH', 'PRAKASH', 'VIKRAM', 'ARJUN', 'ARUN', 'ANAND',
    'ASHOK', 'BALA', 'BALAKRISHNAN', 'CHANDRAN', 'DEVAN', 'GOPAL', 'HARI', 'HARISH', 'JAYANTHI',
    'KALA', 'KALAI', 'KAMALA', 'KANNAN', 'KARTHIK', 'KAVITHA', 'KRISHNAN', 'LAKSHMI', 'LATHA',
    'LOGAN', 'LOGESWARI', 'MADHAVAN', 'MALAR', 'MALATHI', 'MANI', 'MANIAM', 'MANOGARAN',
    'MEENA', 'MOHAN', 'MURUGAN', 'MUTHU', 'NAGARAJAN', 'NAIR', 'NANDINI', 'NATHAN', 'NAVEEN',
    'NIRMALA', 'PADMA', 'PARAMESWARI', 'PILLAI', 'PONNIAH', 'PREMA', 'PRIYA', 'PUSHPA',
    'RADHA', 'RAGHAVAN', 'RAMACHANDRAN', 'RAMAN', 'RANI', 'RAVI', 'RAVICHANDRAN', 'RENUKA',
    'ROHINI', 'SARASWATHY', 'SARAVANAN', 'SATHIA', 'SELVAM', 'SELVARAJ', 'SHANKAR', 'SHANTHI',
    'SHARMILA', 'SIVA', 'SIVAKUMAR', 'SUBRAMANIAM', 'SUGANTHI', 'SUMATHI', 'SUNDARAM',
    'SURENDRAN', 'THAMBY', 'THILAGAVATHY', 'THIRU', 'UMA', 'USHA', 'VASANTHI', 'VELU',
    'VIJAY', 'VIJAYA', 'VIJAYAN', 'VIMALA', 'VINOD', 'YOGESWARI'
  ]);

  const PERSON_RELATION_MARKERS = new Set([
    'BIN', 'BINTI', 'B', 'BT', 'A/L', 'A/P', 'ANAK', 'AK', 'S/O', 'D/O'
  ]);

  const PERSON_SINGLE_TITLES = new Set([
    'EN', 'ENCIK', 'PN', 'PUAN', 'CIK', 'TN', 'TUAN', 'DR', 'DOKTOR', 'IR', 'TS', 'SR',
    'HJ', 'HAJI', 'HJH', 'HAJAH', 'USTAZ', 'USTAZAH', 'UST', 'USTZ', 'DATO', 'DATUK',
    'DATIN', 'YB', 'YAB', 'YBHG', 'YBM', 'YBRS', 'YM', 'YH', 'PROF', 'PROFESOR',
    'PENGETUA', 'PEGAWAI', 'CALON', 'PESERTA', 'PENCERAMAH', 'MURID', 'PELAJAR',
    'ALLAHYARHAM', 'ALLAHYARHAMAH', 'MENDIANG', 'SAUDARA', 'SAUDARI', 'CIKGU',
    'CHE', 'NIK', 'WAN', 'SYED', 'SHARIFAH', 'MEGAT', 'PUTERI', 'RAJA', 'TENGKU',
    'TUNKU', 'ENGKU', 'UNGKU'
  ]);

  const PERSON_MULTI_TITLES = new Set([
    'TAN SRI', 'PUAN SRI', 'DATO SRI', 'DATO SERI', 'DATUK SERI', 'DATUK SRI',
    'DATUK WIRA', 'DATUK SETIA', 'DATUK PANGLIMA', 'GURU BESAR', 'PENOLONG KANAN',
    'KETUA SEKTOR', 'KETUA UNIT', 'KETUA JABATAN', 'KETUA PENGARAH', 'TIMBALAN PENGARAH',
    'TIMBALAN PEGAWAI', 'PROF MADYA', 'PROFESOR MADYA'
  ]);

  const PERSON_STOP_WORDS = new Set([
    'DAN', 'SERTA', 'ATAU', 'DARIPADA', 'DARI', 'KEPADA', 'KE', 'DI', 'PADA', 'UNTUK',
    'BAGI', 'YANG', 'ADALAH', 'IALAH', 'TELAH', 'AKAN', 'SEDANG', 'DENGAN', 'SEBAGAI',
    'SELAKU', 'OLEH', 'TENTANG', 'MENGENAI', 'BERKENAAN', 'SEMPENA', 'ANJURAN', 'PERINGKAT',
    'DAERAH', 'NEGERI', 'KEBANGSAAN', 'ANTARABANGSA', 'SEKOLAH', 'PEJABAT', 'KEMENTERIAN',
    'JABATAN', 'SEKTOR', 'UNIT', 'PPD', 'PPDAG', 'JPN', 'JPNM', 'KPM', 'TAHUN', 'SESI',
    'BIL', 'NO', 'SIRI', 'FASA', 'KALI', 'DIJEMPUT', 'DILANTIK', 'BERTUGAS', 'HADIR',
    'MENGHADIRI', 'MENYERTAI', 'MEWAKILI', 'PROGRAM', 'BENGKEL', 'KURSUS', 'MESYUARAT',
    'TAKLIMAT', 'SEMINAR', 'PERTANDINGAN', 'KEJOHANAN', 'MAJLIS', 'LAWATAN', 'PEPERIKSAAN',
    'PENTAKSIRAN', 'LATIHAN', 'ANUGERAH', 'SURAT', 'MEMO', 'LAPORAN', 'BORANG', 'SENARAI'
  ]);

  let cachedPegawaiSignature = '';
  const cachedOfficerNameTokens = new Set();

  function getOfficerNameTokens() {
    const listAdmin = (typeof adminPegawaiData !== 'undefined' && Array.isArray(adminPegawaiData))
      ? adminPegawaiData
      : (Array.isArray(window.adminPegawaiData) ? window.adminPegawaiData : []);
    const listGlobal = (typeof globalPegawaiFlat !== 'undefined' && Array.isArray(globalPegawaiFlat))
      ? globalPegawaiFlat
      : (Array.isArray(window.globalPegawaiFlat) ? window.globalPegawaiFlat : []);

    const firstA = listAdmin.length > 0 ? String(listAdmin[0]?.nama || listAdmin[0] || '') : '';
    const lastA = listAdmin.length > 0 ? String(listAdmin[listAdmin.length - 1]?.nama || listAdmin[listAdmin.length - 1] || '') : '';
    const firstG = listGlobal.length > 0 ? String(listGlobal[0]?.nama || listGlobal[0] || '') : '';
    const lastG = listGlobal.length > 0 ? String(listGlobal[listGlobal.length - 1]?.nama || listGlobal[listGlobal.length - 1] || '') : '';
    const sig = `${listAdmin.length}|${listGlobal.length}|${firstA}|${lastA}|${firstG}|${lastG}`;

    if (sig === cachedPegawaiSignature) {
      return cachedOfficerNameTokens;
    }

    cachedPegawaiSignature = sig;
    cachedOfficerNameTokens.clear();

    const harvestList = (arr) => {
      for (let i = 0; i < arr.length; i++) {
        const entry = arr[i];
        const rawName = typeof entry === 'string'
          ? entry
          : String(entry && (entry.nama || entry.name || entry.nama_pegawai) ? (entry.nama || entry.name || entry.nama_pegawai) : '');
        if (!rawName) continue;
        const parts = rawName.toUpperCase().split(/[^A-ZÀ-ÖØ-Þ]+/).filter(Boolean);
        for (let j = 0; j < parts.length; j++) {
          const tok = parts[j];
          if (tok.length >= 2 && !PERSON_RELATION_MARKERS.has(tok) && !PERSON_SINGLE_TITLES.has(tok)) {
            cachedOfficerNameTokens.add(tok);
          }
        }
      }
    };

    harvestList(listAdmin);
    harvestList(listGlobal);
    return cachedOfficerNameTokens;
  }

  function getCustomDictionary() {
    return customDictWords;
  }

  function isValidMalayWord(word) {
    if (!word) return false;
    if (BM_SET.has(word)) return true;

    const suffixes = ['NYA', 'KAH', 'LAH', 'TAH', 'KAN', 'AN', 'I'];
    const prefixes = [
      'MEMPER', 'DIPER', 'KEBER', 'MENGE', 'PENGE',
      'MENG', 'MENY', 'MEM', 'MEN', 'ME',
      'PENG', 'PENY', 'PEM', 'PEN', 'PE',
      'PER', 'BER', 'BEL', 'BE', 'TER', 'TE', 'DI', 'KE', 'SE'
    ];

    const candidates = new Set([word]);

    suffixes.forEach(suf => {
      if (word.length > suf.length + 2 && word.endsWith(suf)) {
        candidates.add(word.slice(0, -suf.length));
      }
    });

    const expanded = new Set(candidates);
    candidates.forEach(cand => {
      prefixes.forEach(pre => {
        if (cand.length > pre.length + 2 && cand.startsWith(pre)) {
          const stem = cand.slice(pre.length);
          expanded.add(stem);
          if (pre === 'MENG' || pre === 'PENG') {
            expanded.add('K' + stem);
          } else if (pre === 'MENY' || pre === 'PENY') {
            expanded.add('S' + stem);
          } else if (pre === 'MEM' || pre === 'PEM') {
            expanded.add('P' + stem);
          } else if (pre === 'MEN' || pre === 'PEN') {
            expanded.add('T' + stem);
          }
        }
      });
    });

    for (const item of expanded) {
      if (BM_SET.has(item)) return true;
    }
    return false;
  }

  function buildEnglishSpellingVariants(word) {
    const variants = new Set([word]);

    if (word.includes('IS')) {
      variants.add(word.replace(/ISATION(S?)$/, 'IZATION$1'));
      variants.add(word.replace(/ISE([DS]?)$/, 'IZE$1'));
      variants.add(word.replace(/ISING$/, 'IZING'));
      variants.add(word.replace(/ISER(S?)$/, 'IZER$1'));
    }

    if (word.includes('OUR')) {
      variants.add(word.replace(/OUR(S?|ED|ING|FUL|ABLE|ITE|AL)$/, 'OR$1'));
    }

    if (/RE(S?)$/.test(word) && word.length > 4) {
      variants.add(word.replace(/RE(S?)$/, 'ER$1'));
    }

    if (word.includes('LL')) {
      variants.add(word.replace(/LL(ING|ED|ER|OR|ERS|ORS)$/, 'L$1'));
    }

    return variants;
  }

  function isValidEnglishWord(word, depth = 0) {
    if (!word || depth > 2) return false;
    if (EN_SET.has(word)) return true;

    const variants = buildEnglishSpellingVariants(word);
    for (const v of variants) {
      if (EN_SET.has(v)) return true;
    }

    const prefixes = [
      'INTER', 'MULTI', 'MICRO', 'POST', 'PRE', 'NON', 'SUB', 'RE', 'UN', 'CO'
    ];

    const rules = [
      { suf: 'IES', rep: 'Y' },
      { suf: 'IED', rep: 'Y' },
      { suf: 'ING', rep: '' },
      { suf: 'ING', rep: 'E' },
      { suf: 'ED', rep: '' },
      { suf: 'ED', rep: 'E' },
      { suf: 'ES', rep: '' },
      { suf: 'S', rep: '' },
      { suf: 'ATION', rep: '' },
      { suf: 'ATION', rep: 'E' },
      { suf: 'ATION', rep: 'ATE' },
      { suf: 'TION', rep: 'TE' },
      { suf: 'TION', rep: 'T' },
      { suf: 'TION', rep: '' },
      { suf: 'SION', rep: 'DE' },
      { suf: 'SION', rep: 'D' },
      { suf: 'SION', rep: 'S' },
      { suf: 'MENT', rep: '' },
      { suf: 'MENT', rep: 'E' },
      { suf: 'INESS', rep: 'Y' },
      { suf: 'NESS', rep: '' },
      { suf: 'ILITY', rep: 'LE' },
      { suf: 'ILITY', rep: 'BLE' },
      { suf: 'ITY', rep: '' },
      { suf: 'ITY', rep: 'E' },
      { suf: 'IAL', rep: 'Y' },
      { suf: 'IAL', rep: '' },
      { suf: 'IAL', rep: 'E' },
      { suf: 'AL', rep: '' },
      { suf: 'AL', rep: 'E' },
      { suf: 'ILY', rep: 'Y' },
      { suf: 'LY', rep: '' },
      { suf: 'LY', rep: 'E' },
      { suf: 'ABLE', rep: '' },
      { suf: 'ABLE', rep: 'E' },
      { suf: 'IBLE', rep: '' },
      { suf: 'IBLE', rep: 'E' },
      { suf: 'ER', rep: '' },
      { suf: 'ER', rep: 'E' },
      { suf: 'OR', rep: '' },
      { suf: 'OR', rep: 'E' },
      { suf: 'ATIVE', rep: '' },
      { suf: 'ATIVE', rep: 'E' },
      { suf: 'ATIVE', rep: 'ATE' },
      { suf: 'IVE', rep: '' },
      { suf: 'IVE', rep: 'E' },
      { suf: 'ICAL', rep: '' },
      { suf: 'ICAL', rep: 'E' },
      { suf: 'ICAL', rep: 'Y' },
      { suf: 'ICAL', rep: 'IC' },
      { suf: 'IC', rep: '' },
      { suf: 'IC', rep: 'E' },
      { suf: 'IC', rep: 'Y' },
      { suf: 'IOUS', rep: 'Y' },
      { suf: 'IOUS', rep: 'ION' },
      { suf: 'IOUS', rep: 'E' },
      { suf: 'OUS', rep: '' },
      { suf: 'OUS', rep: 'E' },
      { suf: 'OUS', rep: 'Y' },
      { suf: 'IFUL', rep: 'Y' },
      { suf: 'FUL', rep: '' },
      { suf: 'FUL', rep: 'E' },
      { suf: 'ILESS', rep: 'Y' },
      { suf: 'LESS', rep: '' },
      { suf: 'LESS', rep: 'E' },
      { suf: 'IST', rep: '' },
      { suf: 'IST', rep: 'E' },
      { suf: 'IST', rep: 'Y' },
      { suf: 'ISM', rep: '' },
      { suf: 'ISM', rep: 'E' },
      { suf: 'ISM', rep: 'Y' },
      { suf: 'IARY', rep: 'Y' },
      { suf: 'ARY', rep: '' },
      { suf: 'ARY', rep: 'E' },
      { suf: 'ARY', rep: 'ATE' },
      { suf: 'ORY', rep: '' },
      { suf: 'ORY', rep: 'E' },
      { suf: 'ORY', rep: 'ATE' },
      { suf: 'ANT', rep: '' },
      { suf: 'ANT', rep: 'E' },
      { suf: 'ANT', rep: 'ATE' },
      { suf: 'ENT', rep: '' },
      { suf: 'ENT', rep: 'E' },
      { suf: 'ANCE', rep: '' },
      { suf: 'ANCE', rep: 'E' },
      { suf: 'ANCE', rep: 'ANT' },
      { suf: 'ENCE', rep: '' },
      { suf: 'ENCE', rep: 'E' },
      { suf: 'ENCE', rep: 'ENT' },
      { suf: 'IZATION', rep: '' },
      { suf: 'IZATION', rep: 'E' },
      { suf: 'IZATION', rep: 'Y' },
      { suf: 'ISATION', rep: '' },
      { suf: 'ISATION', rep: 'E' },
      { suf: 'ISATION', rep: 'Y' },
      { suf: 'IZE', rep: '' },
      { suf: 'IZE', rep: 'E' },
      { suf: 'IZE', rep: 'Y' },
      { suf: 'ISE', rep: '' },
      { suf: 'ISE', rep: 'E' },
      { suf: 'ISE', rep: 'Y' }
    ];

    for (const v of variants) {
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        if (v.length > r.suf.length + 2 && v.endsWith(r.suf)) {
          const rawStem = v.slice(0, -r.suf.length);
          const stem = rawStem + r.rep;
          if (EN_SET.has(stem)) return true;
          if (
            (r.suf === 'ING' || r.suf === 'ED' || r.suf === 'ER' || r.suf === 'OR' || r.suf === 'AL') &&
            rawStem.length >= 4 &&
            rawStem[rawStem.length - 1] === rawStem[rawStem.length - 2] &&
            EN_SET.has(rawStem.slice(0, -1))
          ) {
            return true;
          }
        }
      }

      if (depth < 2) {
        for (let p = 0; p < prefixes.length; p++) {
          const pre = prefixes[p];
          if (v.length > pre.length + 2 && v.startsWith(pre)) {
            const rest = v.slice(pre.length);
            if (isValidEnglishWord(rest, depth + 1)) return true;
            if (rest.startsWith('-') && rest.length > 3 && isValidEnglishWord(rest.slice(1), depth + 1)) {
              return true;
            }
          }
        }
      }
    }

    return false;
  }

  function isRomanNumeral(word) {
    return /^(?=[MDCLXVI])M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(word);
  }

  function isAcronymToken(rawToken, contextInfo) {
    const token = normalizeSpellApostrophes(rawToken).trim();
    if (!token) return false;
    const upper = token.toUpperCase();

    if (COMMON_TYPO_MAP[upper] || customTypoMap.has(upper)) return false;

    if (/^(?:[A-Za-z]\.){2,}[A-Za-z]?$/.test(token)) {
      return true;
    }

    if (/^[eiEI][A-Z]{2,}[A-Za-z0-9]*$/.test(token) || /^[a-z]{1,2}[A-Z]{2,}[A-Za-z0-9]*$/.test(token)) {
      return true;
    }

    if (contextInfo && contextInfo.preserveOriginalCase && !contextInfo.isMostlyCapsLock) {
      if (!/^[A-Za-zÀ-ÖØ-öø-ÿ0-9.-]+$/.test(token)) {
        return false;
      }
      const lettersOnly = token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '');
      if (lettersOnly.length >= 2 && lettersOnly.length <= 12 && lettersOnly === lettersOnly.toUpperCase() && /[A-Z]/.test(lettersOnly)) {
        return true;
      }
    }

    return false;
  }

  function isKnownWord(rawWord, customDict, contextInfo) {
    if (!rawWord) return true;
    const upper = normalizeSpellApostrophes(rawWord).toUpperCase();

    if (upper.length <= 1) return true;
    if (/\d/.test(upper)) return true;
    if (isRomanNumeral(upper)) return true;
    if (WHITELIST_TERMS.has(upper)) return true;
    if (PERSON_RELATION_MARKERS.has(upper) || PERSON_SINGLE_TITLES.has(upper)) return true;
    if (customDict && customDict.has(upper)) return true;

    const officerTokens = getOfficerNameTokens();
    if (officerTokens && officerTokens.has(upper)) return true;
    if (MALAYSIAN_GIVEN_NAMES.has(upper)) return true;

    if (COMMON_TYPO_MAP[upper] || customTypoMap.has(upper)) return false;
    if (isAcronymToken(rawWord, contextInfo)) return true;

    if (upper.includes('-')) {
      const parts = upper.split('-').filter(Boolean);
      if (parts.length > 1) {
        if (['E', 'PRA', 'PASCA', 'SUB', 'ANTI', 'NON', 'PRE', 'POST', 'CO', 'INTER', 'MULTI', 'RE', 'UN', 'MICRO'].includes(parts[0])) {
          return isKnownWord(parts.slice(1).join('-'), customDict, contextInfo);
        }
        return parts.every(p => isKnownWord(p, customDict, contextInfo));
      }
    }

    if (isValidMalayWord(upper)) return true;
    if (isValidEnglishWord(upper)) return true;

    return false;
  }

  function damerauLevenshtein(a, b) {
    const lenA = a.length;
    const lenB = b.length;
    if (lenA === 0) return lenB;
    if (lenB === 0) return lenA;

    const dp = Array.from({ length: lenA + 1 }, () => new Array(lenB + 1).fill(0));
    for (let i = 0; i <= lenA; i++) dp[i][0] = i;
    for (let j = 0; j <= lenB; j++) dp[0][j] = j;

    for (let i = 1; i <= lenA; i++) {
      for (let j = 1; j <= lenB; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost
        );
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
        }
      }
    }
    return dp[lenA][lenB];
  }

  function detectProbableLanguage(word) {
    const mappedTarget = customTypoMap.get(word) || COMMON_TYPO_MAP[word];
    if (mappedTarget) {
      const target = mappedTarget;
      if (BM_SET.has(target) && !EN_SET.has(target)) return 'BM';
      if (EN_SET.has(target) && !BM_SET.has(target)) return 'EN';
    }
    if (/(TION|SION|MENT|NESS|ITY|ABLE|IBLE|ING|SH|TH|PH|WH|OUGH|IGHT)$/.test(word)) {
      return 'EN';
    }
    if (/^(MENG|MENY|PENG|PENY|BER|TER|PER|DI|KE)/.test(word) || /(KAN|NYA)$/.test(word)) {
      return 'BM';
    }
    return 'BM/EN';
  }

  function getSuggestionsForWord(word) {
    const upper = normalizeSpellApostrophes(word).toUpperCase();
    const results = [];
    const seen = new Set();

    if (customTypoMap.has(upper)) {
      const learnedMapped = customTypoMap.get(upper);
      results.push({ word: learnedMapped, distance: 1, confidence: 'HIGH' });
      seen.add(learnedMapped);
    }

    if (COMMON_TYPO_MAP[upper]) {
      const mapped = COMMON_TYPO_MAP[upper];
      results.push({ word: mapped, distance: 1, confidence: 'HIGH' });
      seen.add(mapped);
    }

    const maxDist = upper.length <= 4 ? 1 : 2;
    const scored = [];
    const candidatePool = customDictWords.size > 0
      ? Array.from(new Set([...ALL_DICT_WORDS, ...customDictWords]))
      : ALL_DICT_WORDS;

    for (let i = 0; i < candidatePool.length; i++) {
      const candidate = candidatePool[i];
      if (seen.has(candidate)) continue;
      if (Math.abs(candidate.length - upper.length) > maxDist) continue;
      if (candidate[0] !== upper[0] && candidate[candidate.length - 1] !== upper[upper.length - 1]) {
        continue;
      }

      const dist = damerauLevenshtein(upper, candidate);
      if (dist <= maxDist) {
        const prefixBonus = candidate[0] === upper[0] ? 0 : 0.25;
        scored.push({ word: candidate, distance: dist, score: dist + prefixBonus });
      }
    }

    scored.sort((a, b) => a.score - b.score || a.word.localeCompare(b.word));

    for (let i = 0; i < scored.length && results.length < 3; i++) {
      const item = scored[i];
      const isHigh = results.length === 0 && item.distance === 1 && scored.length === 1;
      results.push({
        word: item.word,
        distance: item.distance,
        confidence: isHigh ? 'HIGH' : 'MEDIUM'
      });
    }

    return results;
  }

  function isNameCandidateToken(tokObj, officerTokens) {
    if (!tokObj) return false;
    const clean = tokObj.cleanAlpha;
    if (!clean || clean.length < 2) return false;
    if (/\d/.test(clean)) return false;
    if (PERSON_STOP_WORDS.has(clean)) return false;
    if (COMMON_TYPO_MAP[clean] && !officerTokens.has(clean) && !MALAYSIAN_GIVEN_NAMES.has(clean)) {
      return false;
    }
    return /^[A-ZÀ-ÖØ-Þ]+(?:[-'\u2018\u2019\u02BC][A-ZÀ-ÖØ-Þ]+)*$/.test(clean);
  }

  function hasHardDelimiterBetween(rawText, prevEnd, nextStart) {
    if (nextStart <= prevEnd) return false;
    const gap = rawText.slice(prevEnd, nextStart);
    return /[,;:()[\]\n/]/.test(gap) || /\s-\s/.test(gap);
  }

  function analyzeTitleSpelling(titleText, customDict, options = {}) {
    const raw = String(titleText || '');
    if (!raw.trim()) return [];

    const activeDict = customDict || getCustomDictionary();
    const officerTokens = getOfficerNameTokens();
    const useMemoCache = activeDict === customDictWords;
    const cacheKey = useMemoCache
      ? `${customDictVersion}|${officerTokens.size}|${options && options.preserveOriginalCase ? 1 : 0}|${raw}`
      : '';

    if (useMemoCache && titleAnalysisCache.has(cacheKey)) {
      const cached = titleAnalysisCache.get(cacheKey);
      return cached.map(item => ({
        ...item,
        suggestions: item.suggestions.map(s => ({ ...s }))
      }));
    }

    const preserveOriginalCase = Boolean(options && options.preserveOriginalCase);
    const rawWords = raw.match(/[A-Za-zÀ-ÖØ-öø-ÿ]{4,}/g) || [];
    const upperWordCount = rawWords.filter(w => w === w.toUpperCase()).length;
    const isMostlyCapsLock = rawWords.length >= 2 && (upperWordCount / rawWords.length) >= 0.75;
    const contextInfo = {
      preserveOriginalCase: preserveOriginalCase,
      isMostlyCapsLock: isMostlyCapsLock
    };

    const tokenRegex = /[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:[-./'\u2018\u2019\u02BC=_+*@#$%^~`\\|!?<>&]+[A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*\.?/g;
    const tokens = [];
    let match;

    while ((match = tokenRegex.exec(raw)) !== null) {
      let tokText = match[0];
      let tokEnd = match.index + tokText.length;
      const dotCount = (tokText.match(/\./g) || []).length;

      if (dotCount === 1 && tokText.endsWith('.')) {
        const baseNoDot = tokText.slice(0, -1);
        const upperBase = baseNoDot.toUpperCase();
        if (!PERSON_SINGLE_TITLES.has(upperBase) && !PERSON_RELATION_MARKERS.has(upperBase) && !WHITELIST_TERMS.has(upperBase)) {
          tokText = baseNoDot;
          tokEnd = match.index + baseNoDot.length;
        }
      }

      const cleanAlpha = normalizeSpellApostrophes(tokText).toUpperCase().replace(/^\.+|\.+$/g, '');
      tokens.push({
        raw: tokText,
        upper: normalizeSpellApostrophes(tokText).toUpperCase(),
        cleanAlpha: cleanAlpha,
        start: match.index,
        end: tokEnd
      });
    }

    const excludedPersonIndices = new Set();

    for (let i = 0; i < tokens.length; i++) {
      const curr = tokens[i];
      const clean = curr.cleanAlpha;

      if (PERSON_RELATION_MARKERS.has(clean)) {
        excludedPersonIndices.add(i);

        let backCount = 0;
        for (let b = i - 1; b >= 0 && backCount < 4; b--) {
          if (hasHardDelimiterBetween(raw, tokens[b].end, tokens[b + 1].start)) break;
          if (PERSON_SINGLE_TITLES.has(tokens[b].cleanAlpha)) {
            excludedPersonIndices.add(b);
            break;
          }
          if (!isNameCandidateToken(tokens[b], officerTokens)) break;
          excludedPersonIndices.add(b);
          backCount++;
        }

        let fwdCount = 0;
        for (let f = i + 1; f < tokens.length && fwdCount < 4; f++) {
          if (hasHardDelimiterBetween(raw, tokens[f - 1].end, tokens[f].start)) break;
          if (!isNameCandidateToken(tokens[f], officerTokens)) break;
          excludedPersonIndices.add(f);
          fwdCount++;
        }
        continue;
      }

      let titleEndIdx = -1;
      if (i + 1 < tokens.length && !hasHardDelimiterBetween(raw, curr.end, tokens[i + 1].start)) {
        const pairPhrase = `${clean} ${tokens[i + 1].cleanAlpha}`;
        if (PERSON_MULTI_TITLES.has(pairPhrase)) {
          excludedPersonIndices.add(i);
          excludedPersonIndices.add(i + 1);
          titleEndIdx = i + 1;
        }
      }

      if (titleEndIdx === -1 && PERSON_SINGLE_TITLES.has(clean)) {
        excludedPersonIndices.add(i);
        titleEndIdx = i;
      }

      if (titleEndIdx !== -1) {
        let allowedRemaining = 5;
        for (let k = titleEndIdx + 1; k < tokens.length && allowedRemaining > 0; k++) {
          if (hasHardDelimiterBetween(raw, tokens[k - 1].end, tokens[k].start)) break;
          const nextTok = tokens[k];
          const nextClean = nextTok.cleanAlpha;

          if (PERSON_RELATION_MARKERS.has(nextClean)) {
            excludedPersonIndices.add(k);
            allowedRemaining = Math.max(allowedRemaining, 3);
            continue;
          }
          if (PERSON_SINGLE_TITLES.has(nextClean)) {
            excludedPersonIndices.add(k);
            continue;
          }
          if (!isNameCandidateToken(nextTok, officerTokens)) break;
          excludedPersonIndices.add(k);
          allowedRemaining--;
        }
      }
    }

    const issues = [];
    const phraseEntries = getSortedCustomPhraseEntries();

    for (let p = 0; p < phraseEntries.length; p++) {
      const entry = phraseEntries[p];
      const escapedParts = entry.kata_salah
        .split(' ')
        .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const phrasePattern = new RegExp(`(^|[^A-Za-zÀ-ÖØ-öø-ÿ0-9])(${escapedParts.join('\\s+')})(?=$|[^A-Za-zÀ-ÖØ-öø-ÿ0-9])`, 'gi');
      let pMatch;
      while ((pMatch = phrasePattern.exec(raw)) !== null) {
        const prefixLen = pMatch[1] ? pMatch[1].length : 0;
        const matchStart = pMatch.index + prefixLen;
        const matchEnd = matchStart + pMatch[2].length;
        const overlapsExisting = issues.some(existing => !(matchEnd <= existing.start || matchStart >= existing.end));
        if (!overlapsExisting) {
          issues.push({
            word: entry.kata_salah,
            start: matchStart,
            end: matchEnd,
            lang: detectProbableLanguage(entry.kata_betul),
            suggestions: [{ word: entry.kata_betul, distance: 1, confidence: 'HIGH' }],
            isPhrase: true
          });
        }
      }
    }

    for (let i = 0; i < tokens.length; i++) {
      if (excludedPersonIndices.has(i)) continue;
      const item = tokens[i];
      const token = item.raw;

      const coveredByPhrase = issues.some(existing => item.start >= existing.start && item.end <= existing.end);
      if (coveredByPhrase) continue;

      if (token.includes('@') && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(item.cleanAlpha)) {
        continue;
      }
      if (token.includes('/')) {
        if (/\d/.test(token) || PERSON_RELATION_MARKERS.has(item.cleanAlpha)) continue;
        const slashParts = item.cleanAlpha.split('/').filter(Boolean);
        if (slashParts.length > 1 && slashParts.every(part => isKnownWord(part, activeDict, contextInfo))) continue;
      }
      if (token.includes('&')) {
        const ampParts = item.cleanAlpha.split('&').filter(Boolean);
        if (ampParts.length > 1 && ampParts.every(part => isKnownWord(part, activeDict, contextInfo))) continue;
      }
      if (token.includes('.')) {
        if (isAcronymToken(token, contextInfo) || /^[A-Za-z0-9.-]+$/.test(token)) continue;
      }

      if (!isKnownWord(item.cleanAlpha || token, activeDict, contextInfo)) {
        const upperToken = (item.cleanAlpha || token).toUpperCase();
        const suggestions = getSuggestionsForWord(upperToken);
        const lang = detectProbableLanguage(upperToken);
        issues.push({
          word: upperToken,
          start: item.start,
          end: item.end,
          lang: lang,
          suggestions: suggestions
        });
      }
    }

    issues.sort((a, b) => a.start - b.start);

    if (useMemoCache) {
      if (titleAnalysisCache.size >= MAX_TITLE_CACHE_SIZE) {
        const oldestKey = titleAnalysisCache.keys().next().value;
        if (oldestKey !== undefined) {
          titleAnalysisCache.delete(oldestKey);
        }
      }
      titleAnalysisCache.set(cacheKey, issues.map(item => ({
        ...item,
        suggestions: item.suggestions.map(s => ({ ...s }))
      })));
    }

    return issues;
  }

  function getActiveMemoList() {
    if (typeof adminMemoData !== 'undefined' && Array.isArray(adminMemoData) && adminMemoData.length > 0) {
      return adminMemoData;
    }
    if (typeof allRecords !== 'undefined' && Array.isArray(allRecords) && allRecords.length > 0) {
      return allRecords;
    }
    return [];
  }

  function yieldMainThread() {
    return new Promise(resolve => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => resolve(), { timeout: 250 });
      } else {
        setTimeout(resolve, 0);
      }
    });
  }

  async function scanAllMemosForSpellingAsync(scanToken) {
    const memos = getActiveMemoList();
    const customDict = getCustomDictionary();
    const includeDari = isSuperAdminActive();
    const titleResults = [];
    const dariResults = [];
    const chunkSize = 40;

    for (let i = 0; i < memos.length; i++) {
      if (scanToken !== activeSpellScanToken || window.DB_CONNECTED !== true) {
        return null;
      }

      const m = memos[i];
      if (m && m.tajuk_program) {
        const normalizedDbTitle = String(m.tajuk_program || '').replace(/\s+/g, ' ').trim().toUpperCase();
        let skipTitle = false;
        if (processedSpellMemoTitles.has(m.id) && !spellcheckDraftEdits.has(m.id)) {
          if (processedSpellMemoTitles.get(m.id) === normalizedDbTitle) {
            skipTitle = true;
          } else {
            processedSpellMemoTitles.delete(m.id);
          }
        }

        if (!skipTitle) {
          const currentTitle = spellcheckDraftEdits.has(m.id)
            ? spellcheckDraftEdits.get(m.id)
            : normalizedDbTitle;

          const issues = analyzeTitleSpelling(currentTitle, customDict);
          if (issues.length > 0) {
            const hasHighConfidence = issues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
            titleResults.push({
              memo: m,
              currentTitle: currentTitle,
              originalTitle: normalizedDbTitle,
              issues: issues,
              hasHighConfidence: hasHighConfidence
            });
          }
        }
      }

      if (includeDari && m && m.dari !== null && m.dari !== undefined) {
        const normalizedDbDari = String(m.dari || '').replace(/\s+/g, ' ').trim().toUpperCase();
        if (normalizedDbDari) {
          let skipDari = false;
          if (processedSpellDariValues.has(m.id) && !dariDraftEdits.has(m.id)) {
            if (processedSpellDariValues.get(m.id) === normalizedDbDari) {
              skipDari = true;
            } else {
              processedSpellDariValues.delete(m.id);
            }
          }

          if (!skipDari) {
            const currentDari = dariDraftEdits.has(m.id)
              ? dariDraftEdits.get(m.id)
              : normalizedDbDari;

            const dariIssues = analyzeTitleSpelling(currentDari, customDict);
            if (dariIssues.length > 0) {
              const hasHighConfDari = dariIssues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
              dariResults.push({
                memo: m,
                currentTitle: currentDari,
                originalTitle: normalizedDbDari,
                issues: dariIssues,
                hasHighConfidence: hasHighConfDari
              });
            }
          }
        }
      }

      if ((i + 1) % chunkSize === 0 && i + 1 < memos.length) {
        await yieldMainThread();
        if (scanToken !== activeSpellScanToken || window.DB_CONNECTED !== true) {
          return null;
        }
      }
    }

    if (memos.length > 0) {
      hasCompletedInitialSpellScan = true;
    }
    spellcheckIssuesCache = titleResults;
    if (includeDari) {
      dariIssuesCache = dariResults;
    } else {
      dariIssuesCache = [];
      dariFilteredIssues = [];
      activeDariInlineDictKey = null;
      activeFullDariEditMemoId = null;
      activeSpellScope = 'TAJUK';
    }
    lastSpellScanWasSuperAdmin = includeDari;
    updateSpellcheckTabBadge();
    return { tajuk: titleResults, dari: dariResults };
  }

  function updateSpellcheckTabBadge() {
    const superAllowed = isSuperAdminActive();
    const tajukCount = spellcheckIssuesCache.length;
    const dariCount = superAllowed ? dariIssuesCache.length : 0;
    const totalCount = tajukCount + dariCount;

    const subTabBtn = document.getElementById('subTabBtnEjaan');
    if (subTabBtn) {
      const labelSpan = subTabBtn.querySelector('span:not(#badgeSpellcheckCount)');
      if (labelSpan) {
        labelSpan.textContent = superAllowed
          ? 'Semak Ejaan (Tajuk & Pengirim)'
          : 'Semak Ejaan Tajuk';
      }
    }

    const badgeTajuk = document.getElementById('badgeSpellScopeTajuk');
    if (badgeTajuk) {
      badgeTajuk.textContent = String(tajukCount);
      badgeTajuk.className = tajukCount > 0
        ? 'ml-1.5 px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-red-100 text-red-700'
        : 'ml-1.5 px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-100 text-emerald-700';
    }

    const badgeDari = document.getElementById('badgeSpellScopeDari');
    if (badgeDari) {
      badgeDari.textContent = String(dariCount);
      badgeDari.className = dariCount > 0
        ? 'ml-1.5 px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-red-100 text-red-700'
        : 'ml-1.5 px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-100 text-emerald-700';
    }

    const badge = document.getElementById('badgeSpellcheckCount');
    if (!badge) return;

    if (totalCount > 0) {
      badge.textContent = String(totalCount);
      badge.classList.remove('hidden');
    } else {
      badge.textContent = '0';
      badge.classList.add('hidden');
    }
  }

  function createSpellSvg(pathD, cls = 'w-4 h-4') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', cls);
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

  function buildSpellcheckShellIfNeeded() {
    const container = document.getElementById('adminSectionEjaan');
    if (!container || container.dataset.shellBuilt === 'true') return;

    container.dataset.shellBuilt = 'true';
    container.textContent = '';

    const headerBar = document.createElement('div');
    headerBar.className = 'p-4 sm:p-5 border-b border-slate-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.className = 'font-bold text-slate-800 text-base flex items-center';
    const icon = createSpellSvg('M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z', 'w-5 h-5 mr-2 text-indigo-600');
    const titleSpan = document.createElement('span');
    titleSpan.id = 'spellcheckShellTitleText';
    titleSpan.textContent = 'Utiliti Semakan & Pembetulan Ejaan Tajuk Surat (BM & EN)';
    h3.appendChild(icon);
    h3.appendChild(titleSpan);

    const subP = document.createElement('p');
    subP.id = 'spellcheckShellDescText';
    subP.className = 'text-xs text-slate-500 mt-1';
    subP.textContent = 'Mengesan kesilapan menaip pada Perkara / Tajuk Surat. Klik cadangan pembetulan atau tekan + Kamus untuk menyunting dan merekod terus ke kamus tanpa butang Simpan.';

    titleWrap.appendChild(h3);
    titleWrap.appendChild(subP);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'flex flex-wrap items-center gap-2';

    const btnDict = document.createElement('button');
    btnDict.type = 'button';
    btnDict.id = 'btnSpellcheckManageDict';
    btnDict.className = 'min-h-[40px] px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-bold transition-colors flex items-center shadow-sm';
    btnDict.appendChild(createSpellSvg('M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253', 'w-4 h-4 mr-1.5 text-indigo-600'));
    btnDict.appendChild(document.createTextNode('Kamus Khas'));
    btnDict.addEventListener('click', openCustomDictionaryModal);

    const btnBulk = document.createElement('button');
    btnBulk.type = 'button';
    btnBulk.id = 'btnSpellcheckBulkFix';
    btnBulk.className = 'min-h-[40px] px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors flex items-center shadow-sm disabled:opacity-40 disabled:cursor-not-allowed';
    btnBulk.appendChild(createSpellSvg('M5 13l4 4L19 7', 'w-4 h-4 mr-1.5'));
    btnBulk.appendChild(document.createTextNode('Baiki Pukal (Cadangan Tepat)'));
    btnBulk.addEventListener('click', () => window.applyBulkSpellFixes());

    actionsWrap.appendChild(btnDict);
    actionsWrap.appendChild(btnBulk);

    headerBar.appendChild(titleWrap);
    headerBar.appendChild(actionsWrap);
    container.appendChild(headerBar);

    const scopeBar = document.createElement('div');
    scopeBar.id = 'spellcheckScopeBar';
    scopeBar.className = 'hidden px-4 py-3 bg-indigo-50/70 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2';

    const scopeBtnsWrap = document.createElement('div');
    scopeBtnsWrap.className = 'flex flex-wrap items-center gap-2';

    const btnScopeTajuk = document.createElement('button');
    btnScopeTajuk.type = 'button';
    btnScopeTajuk.id = 'btnSpellScopeTajuk';
    btnScopeTajuk.className = 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm inline-flex items-center transition-colors cursor-pointer';
    btnScopeTajuk.appendChild(document.createTextNode('Tajuk Surat'));
    const badgeScopeTajuk = document.createElement('span');
    badgeScopeTajuk.id = 'badgeSpellScopeTajuk';
    badgeScopeTajuk.className = 'ml-1.5 px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-100 text-emerald-700';
    badgeScopeTajuk.textContent = '0';
    btnScopeTajuk.appendChild(badgeScopeTajuk);
    btnScopeTajuk.addEventListener('click', () => window.switchSpellcheckScope('TAJUK'));

    const btnScopeDari = document.createElement('button');
    btnScopeDari.type = 'button';
    btnScopeDari.id = 'btnSpellScopeDari';
    btnScopeDari.className = 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-600 border border-slate-300 hover:bg-slate-100 inline-flex items-center transition-colors cursor-pointer';
    btnScopeDari.appendChild(document.createTextNode('Daripada Siapa'));
    const badgeScopeDari = document.createElement('span');
    badgeScopeDari.id = 'badgeSpellScopeDari';
    badgeScopeDari.className = 'ml-1.5 px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-100 text-emerald-700';
    badgeScopeDari.textContent = '0';
    btnScopeDari.appendChild(badgeScopeDari);
    btnScopeDari.addEventListener('click', () => window.switchSpellcheckScope('DARI'));

    scopeBtnsWrap.appendChild(btnScopeTajuk);
    scopeBtnsWrap.appendChild(btnScopeDari);

    const roleNote = document.createElement('span');
    roleNote.className = 'text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-purple-100 text-purple-700 border border-purple-200 whitespace-nowrap';
    roleNote.textContent = 'Akses Khas: SUPER ADMIN';

    scopeBar.appendChild(scopeBtnsWrap);
    scopeBar.appendChild(roleNote);
    container.appendChild(scopeBar);

    const statsBar = document.createElement('div');
    statsBar.className = 'grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 bg-white border-b border-slate-200';

    const createStatCard = (label, valueId, badgeBg, badgeText) => {
      const card = document.createElement('div');
      card.className = 'p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between';
      const lbl = document.createElement('span');
      lbl.className = 'text-xs font-bold text-slate-600';
      lbl.textContent = label;
      const val = document.createElement('span');
      val.id = valueId;
      val.className = `px-2.5 py-1 rounded-lg text-sm font-extrabold ${badgeBg} ${badgeText}`;
      val.textContent = '0';
      card.appendChild(lbl);
      card.appendChild(val);
      return card;
    };

    statsBar.appendChild(createStatCard('Rekod Perlu Semakan', 'spellcheckSummaryIssues', 'bg-amber-100', 'text-amber-800'));
    statsBar.appendChild(createStatCard('Jumlah Perkataan Disyaki', 'spellcheckSummaryWords', 'bg-red-100', 'text-red-700'));
    statsBar.appendChild(createStatCard('Sedia Baiki Automatik', 'spellcheckSummaryHighConf', 'bg-emerald-100', 'text-emerald-700'));
    container.appendChild(statsBar);

    const filterBar = document.createElement('div');
    filterBar.className = 'p-4 bg-slate-50/60 border-b border-slate-200 flex flex-col sm:flex-row gap-3 justify-between items-center';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'relative w-full sm:w-80';
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.id = 'spellcheckSearchInput';
    searchInput.placeholder = 'Cari No. Rujukan, Tajuk, atau Perkataan...';
    searchInput.className = 'w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white';
    searchInput.addEventListener('input', () => {
      const state = getScopeState(getEffectiveScope(activeSpellScope));
      state.currentPage = 1;
      applySpellcheckFilterAndRender();
    });
    const searchIcon = createSpellSvg('M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z', 'w-4 h-4 text-slate-400 absolute left-3 top-2.5');
    searchWrap.appendChild(searchInput);
    searchWrap.appendChild(searchIcon);

    const langSelect = document.createElement('select');
    langSelect.id = 'spellcheckFilterLang';
    langSelect.className = 'w-full sm:w-56 px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500';
    const opts = [
      { v: 'ALL', t: 'Semua Bahasa (BM & EN)' },
      { v: 'BM', t: 'Bahasa Melayu Sahaja' },
      { v: 'EN', t: 'Bahasa Inggeris Sahaja' },
      { v: 'HIGH', t: 'Cadangan Tepat Sahaja' }
    ];
    opts.forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.t;
      langSelect.appendChild(opt);
    });
    langSelect.addEventListener('change', () => {
      const state = getScopeState(getEffectiveScope(activeSpellScope));
      state.currentPage = 1;
      applySpellcheckFilterAndRender();
    });

    filterBar.appendChild(searchWrap);
    filterBar.appendChild(langSelect);
    container.appendChild(filterBar);

    const tableWrap = document.createElement('div');
    tableWrap.className = 'overflow-x-auto overflow-y-auto max-h-[560px] custom-scrollbar relative';

    const table = document.createElement('table');
    table.className = 'w-full text-left border-collapse min-w-[820px]';

    const thead = document.createElement('thead');
    thead.className = 'sticky top-0 bg-slate-100 z-10 shadow-sm text-slate-600 text-[11px] uppercase tracking-wider font-bold';
    const headRow = document.createElement('tr');
    const headers = [
      { text: 'ID & Rujukan', cls: 'p-3 border-b border-slate-200 w-44' },
      { text: 'Tajuk Surat & Sorotan Ejaan', cls: 'p-3 border-b border-slate-200', id: 'spellcheckFieldColHeader' },
      { text: 'Cadangan Pembetulan & Kamus', cls: 'p-3 border-b border-slate-200 w-80' }
    ];
    headers.forEach(h => {
      const th = document.createElement('th');
      if (h.id) th.id = h.id;
      th.className = h.cls;
      th.textContent = h.text;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.id = 'spellcheckTableBody';
    tbody.className = 'text-sm divide-y divide-slate-100';
    table.appendChild(tbody);

    tableWrap.appendChild(table);
    container.appendChild(tableWrap);

    const pagination = document.createElement('div');
    pagination.id = 'spellcheckPagination';
    pagination.className = 'hidden p-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs';
    container.appendChild(pagination);
  }

  function updateSummaryStats() {
    const targetScope = getEffectiveScope(activeSpellScope);
    const state = getScopeState(targetScope);
    const elIssues = document.getElementById('spellcheckSummaryIssues');
    const elWords = document.getElementById('spellcheckSummaryWords');
    const elHigh = document.getElementById('spellcheckSummaryHighConf');
    const btnBulk = document.getElementById('btnSpellcheckBulkFix');

    const totalIssues = state.issuesCache.length;
    let totalWords = 0;
    let highConfMemos = 0;

    state.issuesCache.forEach(item => {
      totalWords += item.issues.length;
      if (item.hasHighConfidence) highConfMemos++;
    });

    if (elIssues) elIssues.textContent = String(totalIssues);
    if (elWords) elWords.textContent = String(totalWords);
    if (elHigh) elHigh.textContent = String(highConfMemos);
    if (btnBulk) btnBulk.disabled = highConfMemos === 0;
  }

  function applySpellcheckFilterAndRender(preserveScroll = false) {
    const targetScope = getEffectiveScope(activeSpellScope);
    const state = getScopeState(targetScope);
    const query = (document.getElementById('spellcheckSearchInput')?.value || '').trim().toLowerCase();
    const filterMode = document.getElementById('spellcheckFilterLang')?.value || 'ALL';

    state.filteredIssues = state.issuesCache.filter(item => {
      if (filterMode === 'BM') {
        if (!item.issues.some(i => i.lang === 'BM' || i.lang === 'BM/EN')) return false;
      } else if (filterMode === 'EN') {
        if (!item.issues.some(i => i.lang === 'EN' || i.lang === 'BM/EN')) return false;
      } else if (filterMode === 'HIGH') {
        if (!item.hasHighConfidence) return false;
      }

      if (!query) return true;

      const rujMatch = String(item.memo.no_rujukan || '').toLowerCase().includes(query);
      const fieldMatch = item.currentTitle.toLowerCase().includes(query);
      const extraTitleMatch = targetScope === 'DARI' && String(item.memo.tajuk_program || '').toLowerCase().includes(query);
      const wordMatch = item.issues.some(i => i.word.toLowerCase().includes(query));
      return rujMatch || fieldMatch || extraTitleMatch || wordMatch;
    });

    renderSpellcheckTable(preserveScroll);
  }

  function buildHighlightedTitleNode(text, issues) {
    const container = document.createElement('div');
    container.className = 'text-xs font-semibold text-slate-800 leading-relaxed bg-slate-50 p-2.5 rounded-lg border border-slate-200 break-words';

    if (!issues || issues.length === 0) {
      container.textContent = text;
      return container;
    }

    let cursor = 0;
    issues.forEach(issue => {
      if (issue.start > cursor) {
        container.appendChild(document.createTextNode(text.slice(cursor, issue.start)));
      }

      const mark = document.createElement('span');
      mark.className = 'inline-block bg-red-100 text-red-800 font-extrabold px-1.5 py-0.5 rounded border border-red-300 underline decoration-wavy decoration-red-500 mx-0.5';
      mark.title = `Disyaki salah eja (${issue.lang})`;
      mark.textContent = text.slice(issue.start, issue.end);
      container.appendChild(mark);

      cursor = issue.end;
    });

    if (cursor < text.length) {
      container.appendChild(document.createTextNode(text.slice(cursor)));
    }

    return container;
  }

  

  function renderSpellcheckTable(preserveScroll = false) {
    const tbody = document.getElementById('spellcheckTableBody');
    if (!tbody) return;

    const targetScope = getEffectiveScope(activeSpellScope);
    const state = getScopeState(targetScope);
    const meta = getScopeMeta(targetScope);

    const tableWrap = tbody.closest('.overflow-x-auto');
    const prevScrollTop = preserveScroll && tableWrap ? tableWrap.scrollTop : 0;
    tbody.textContent = '';

    if (state.filteredIssues.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 3;
      td.className = 'p-10 text-center';

      const wrap = document.createElement('div');
      wrap.className = 'flex flex-col items-center justify-center text-slate-500';
      const checkCircle = createSpellSvg('M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z', 'w-10 h-10 text-emerald-500 mb-2');
      const title = document.createElement('p');
      title.className = 'font-bold text-sm text-slate-700';
      title.textContent = 'Tiada kesalahan ejaan dikesan.';
      const desc = document.createElement('p');
      desc.className = 'text-xs text-slate-400 mt-1';
      desc.textContent = meta.cleanMsg;

      wrap.appendChild(checkCircle);
      wrap.appendChild(title);
      wrap.appendChild(desc);
      td.appendChild(wrap);
      tr.appendChild(td);
      tbody.appendChild(tr);

      renderSpellcheckPagination(0);
      return;
    }

    const totalRecords = state.filteredIssues.length;
    const totalPages = Math.ceil(totalRecords / SPELLCHECK_PAGE_SIZE) || 1;
    if (state.currentPage > totalPages) state.currentPage = totalPages;
    if (state.currentPage < 1) state.currentPage = 1;

    const startIndex = (state.currentPage - 1) * SPELLCHECK_PAGE_SIZE;
    const pageItems = state.filteredIssues.slice(startIndex, startIndex + SPELLCHECK_PAGE_SIZE);

    const fragment = document.createDocumentFragment();

    pageItems.forEach(item => {
      const m = item.memo;
      const tr = document.createElement('tr');
      tr.className = 'hover:bg-slate-50/80 transition-colors';

      const tdRef = document.createElement('td');
      tdRef.className = 'p-3 border-b align-top';

      const divId = document.createElement('div');
      divId.className = 'text-[11px] font-mono text-slate-400';
      divId.textContent = '#' + m.id;

      const divNoRuj = document.createElement('div');
      divNoRuj.className = 'font-bold text-slate-700 text-xs uppercase mt-0.5 break-words';
      divNoRuj.textContent = m.no_rujukan || 'TIADA RUJUKAN';

      const divDate = document.createElement('div');
      divDate.className = 'text-[10px] text-slate-500 mt-1';
      divDate.textContent = m.tarikh_terima || '-';

      tdRef.appendChild(divId);
      tdRef.appendChild(divNoRuj);
      tdRef.appendChild(divDate);
      tr.appendChild(tdRef);

      const tdField = document.createElement('td');
      tdField.className = 'p-3 border-b align-top space-y-2';

      const isFullEditing = state.activeFullEditMemoId === m.id;
      const isSavingMemo = state.savingIds.has(m.id);

      if (isFullEditing) {
        const fieldTextarea = document.createElement('textarea');
        fieldTextarea.id = `${meta.fullInputPrefix}${m.id}`;
        fieldTextarea.rows = 3;
        fieldTextarea.disabled = isSavingMemo;
        fieldTextarea.value = state.fullEditDrafts.has(m.id)
          ? state.fullEditDrafts.get(m.id)
          : item.currentTitle;
        fieldTextarea.className = 'w-full text-xs font-semibold text-slate-800 leading-relaxed bg-amber-50/40 p-2.5 rounded-lg border-2 border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-300 uppercase resize-y';
        fieldTextarea.addEventListener('input', function() {
          const selStart = this.selectionStart;
          const selEnd = this.selectionEnd;
          const upperVal = this.value.toUpperCase();
          if (this.value !== upperVal) {
            this.value = upperVal;
            if (typeof this.setSelectionRange === 'function') {
              this.setSelectionRange(selStart, selEnd);
            }
          }
          state.fullEditDrafts.set(m.id, upperVal);
        });
        fieldTextarea.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && !ev.shiftKey) {
            ev.preventDefault();
            window.saveFullTitleEdit(m.id, targetScope);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            window.cancelFullTitleEdit(m.id, targetScope);
          }
        });
        tdField.appendChild(fieldTextarea);
      } else {
        tdField.appendChild(buildHighlightedTitleNode(item.currentTitle, item.issues));
      }

      if (targetScope === 'DARI' && m.tajuk_program) {
        const ctxDiv = document.createElement('div');
        ctxDiv.className = 'text-[10px] text-slate-500 bg-slate-50 border border-slate-200/80 px-2 py-1 rounded-md break-words uppercase';
        const ctxLabel = document.createElement('span');
        ctxLabel.className = 'font-bold text-slate-600';
        ctxLabel.textContent = 'Perkara: ';
        ctxDiv.appendChild(ctxLabel);
        ctxDiv.appendChild(document.createTextNode(String(m.tajuk_program || '')));
        tdField.appendChild(ctxDiv);
      }

      const actionsRow = document.createElement('div');
      actionsRow.className = 'flex flex-wrap items-center gap-2';

      const rawFileUrl = String(m.file_url || '').trim();
      const hasValidFileUrl = /^https?:\/\//i.test(rawFileUrl);

      if (hasValidFileUrl) {
        const btnOpenLetter = document.createElement('a');
        btnOpenLetter.href = rawFileUrl;
        btnOpenLetter.target = '_blank';
        btnOpenLetter.rel = 'noopener noreferrer';
        btnOpenLetter.className = 'min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 inline-flex items-center gap-1.5 transition-colors shadow-xs';
        btnOpenLetter.title = 'Buka salinan surat rasmi dalam tab baharu';
        btnOpenLetter.appendChild(createSpellSvg('M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14', 'w-3.5 h-3.5'));
        btnOpenLetter.appendChild(document.createTextNode('Buka Surat'));
        actionsRow.appendChild(btnOpenLetter);
      } else {
        const btnNoLetter = document.createElement('button');
        btnNoLetter.type = 'button';
        btnNoLetter.disabled = true;
        btnNoLetter.className = 'min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-400 border border-slate-200 inline-flex items-center gap-1.5 cursor-not-allowed';
        btnNoLetter.appendChild(createSpellSvg('M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14', 'w-3.5 h-3.5'));
        btnNoLetter.appendChild(document.createTextNode('Tiada Fail Surat'));
        actionsRow.appendChild(btnNoLetter);
      }

      if (isFullEditing) {
        const btnSaveFull = document.createElement('button');
        btnSaveFull.type = 'button';
        btnSaveFull.disabled = isSavingMemo;
        btnSaveFull.className = 'min-h-[32px] px-3 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 transition-colors shadow-xs disabled:opacity-50 disabled:cursor-not-allowed';
        btnSaveFull.appendChild(createSpellSvg('M5 13l4 4L19 7', 'w-3.5 h-3.5'));
        btnSaveFull.appendChild(document.createTextNode(meta.saveBtnLabel));
        btnSaveFull.addEventListener('click', () => {
          window.saveFullTitleEdit(m.id, targetScope);
        });

        const btnCancelFull = document.createElement('button');
        btnCancelFull.type = 'button';
        btnCancelFull.disabled = isSavingMemo;
        btnCancelFull.className = 'min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-200 hover:bg-slate-300 text-slate-700 inline-flex items-center transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
        btnCancelFull.textContent = 'Batal';
        btnCancelFull.addEventListener('click', () => {
          window.cancelFullTitleEdit(m.id, targetScope);
        });

        actionsRow.appendChild(btnSaveFull);
        actionsRow.appendChild(btnCancelFull);
      } else {
        const btnEditFull = document.createElement('button');
        btnEditFull.type = 'button';
        btnEditFull.disabled = isSavingMemo;
        btnEditFull.className = 'min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 inline-flex items-center gap-1.5 transition-colors shadow-xs disabled:opacity-50 disabled:cursor-not-allowed';
        btnEditFull.title = meta.fullEditBtnTitle;
        btnEditFull.appendChild(createSpellSvg('M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z', 'w-3.5 h-3.5'));
        btnEditFull.appendChild(document.createTextNode(meta.fullEditBtnLabel));
        btnEditFull.addEventListener('click', () => {
          window.startFullTitleEdit(m.id, targetScope);
        });
        actionsRow.appendChild(btnEditFull);
      }

      tdField.appendChild(actionsRow);

      if (isSavingMemo) {
        const savingBadge = document.createElement('div');
        savingBadge.className = 'inline-flex items-center px-2.5 py-1 rounded-md bg-indigo-50 border border-indigo-200 text-[11px] font-bold text-indigo-700';
        savingBadge.textContent = meta.savingBadgeText;
        tdField.appendChild(savingBadge);
      }

      tr.appendChild(tdField);

      const tdSug = document.createElement('td');
      tdSug.className = 'p-3 border-b align-top space-y-2.5';

      if (item.issues.length === 0) {
        const cleanBadge = document.createElement('div');
        cleanBadge.className = 'p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700 text-center';
        cleanBadge.textContent = 'Ejaan bersih — sedang menyimpan...';
        tdSug.appendChild(cleanBadge);
      }

      item.issues.forEach((issue, issueIdx) => {
        const inlineKey = `${targetScope}_${m.id}_${issueIdx}_${issue.word}`;
        const isInlineOpen = state.activeInlineDictKey === inlineKey;

        const block = document.createElement('div');
        block.className = 'p-2 rounded-lg bg-slate-50 border border-slate-200';

        const topLine = document.createElement('div');
        topLine.className = 'flex items-center justify-between gap-2 mb-1.5';

        const badWordSpan = document.createElement('span');
        badWordSpan.className = 'text-xs font-extrabold text-red-600';
        badWordSpan.textContent = issue.word;

        const langBadge = document.createElement('span');
        langBadge.className = 'text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700';
        langBadge.textContent = issue.lang;

        topLine.appendChild(badWordSpan);
        topLine.appendChild(langBadge);
        block.appendChild(topLine);

        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'flex flex-wrap gap-1.5';

        if (issue.suggestions.length > 0) {
          issue.suggestions.forEach(sug => {
            const btnSug = document.createElement('button');
            btnSug.type = 'button';
            btnSug.className = sug.confidence === 'HIGH'
              ? 'px-2 py-1 rounded text-[11px] font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border border-emerald-300 transition-colors'
              : 'px-2 py-1 rounded text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-colors';
            btnSug.textContent = sug.word;
            btnSug.title = `Klik untuk ganti "${issue.word}" dengan "${sug.word}"`;
            btnSug.addEventListener('click', () => {
              window.applySpellSuggestion(m.id, issue.start, issue.end, sug.word, targetScope);
            });
            chipsWrap.appendChild(btnSug);
          });
        } else {
          const noSugSpan = document.createElement('span');
          noSugSpan.className = 'text-[10px] italic text-slate-400';
          noSugSpan.textContent = 'Tiada cadangan automatik';
          chipsWrap.appendChild(noSugSpan);
        }

        if (!isInlineOpen) {
          const isWordPending = pendingDictWords.has(issue.word);
          const btnIgnore = document.createElement('button');
          btnIgnore.type = 'button';
          btnIgnore.setAttribute('data-dict-word', issue.word);
          btnIgnore.disabled = isWordPending || state.savingIds.has(m.id);
          btnIgnore.className = isWordPending
            ? 'spell-ignore-btn px-2 py-1 rounded text-[10px] font-bold bg-indigo-50 text-indigo-600 border border-indigo-200 opacity-60 cursor-not-allowed transition-colors'
            : 'spell-ignore-btn px-2 py-1 rounded text-[10px] font-bold bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-300 transition-colors';
          btnIgnore.textContent = isWordPending ? 'Merekod...' : '+ Kamus';
          btnIgnore.title = `Buka kotak input untuk sahkan atau betulkan "${issue.word}" terus ke Kamus`;
          btnIgnore.addEventListener('click', () => {
            state.activeInlineDictKey = inlineKey;
            if (!state.inlineDictDraftValues.has(inlineKey)) {
              state.inlineDictDraftValues.set(inlineKey, issue.word);
            }
            renderSpellcheckTable(true);
            requestAnimationFrame(() => {
              const targetInput = document.getElementById(`${meta.dictInputPrefix}${m.id}_${issueIdx}`);
              if (targetInput) {
                targetInput.focus();
                targetInput.select();
              }
            });
          });
          chipsWrap.appendChild(btnIgnore);
        }

        block.appendChild(chipsWrap);

        if (isInlineOpen) {
          const inlineBox = document.createElement('div');
          inlineBox.className = 'mt-2 pt-2 border-t border-slate-200 space-y-1.5';

          const inlineLabel = document.createElement('div');
          inlineLabel.className = 'text-[10px] font-bold text-indigo-700';
          inlineLabel.textContent = 'Sahkan atau betulkan perkataan untuk disimpan ke Kamus:';
          inlineBox.appendChild(inlineLabel);

          const inlineRow = document.createElement('div');
          inlineRow.className = 'flex items-center gap-1.5';

          const dictInput = document.createElement('input');
          dictInput.type = 'text';
          dictInput.id = `${meta.dictInputPrefix}${m.id}_${issueIdx}`;
          dictInput.value = state.inlineDictDraftValues.get(inlineKey) || issue.word;
          dictInput.className = 'flex-1 min-w-0 px-2.5 py-1.5 border border-indigo-400 rounded-md text-xs font-extrabold uppercase text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500';
          dictInput.addEventListener('input', function() {
            state.inlineDictDraftValues.set(inlineKey, this.value.toUpperCase());
          });
          dictInput.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              window.confirmInlineDictWord(m.id, issueIdx, targetScope);
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              state.activeInlineDictKey = null;
              state.inlineDictDraftValues.delete(inlineKey);
              renderSpellcheckTable(true);
            }
          });

          const btnConfirmDict = document.createElement('button');
          btnConfirmDict.type = 'button';
          btnConfirmDict.id = `${meta.btnConfirmPrefix}${m.id}_${issueIdx}`;
          btnConfirmDict.className = 'px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shadow-sm transition-colors whitespace-nowrap disabled:opacity-50';
          btnConfirmDict.textContent = 'Rekod';
          btnConfirmDict.addEventListener('click', () => {
            window.confirmInlineDictWord(m.id, issueIdx, targetScope);
          });

          const btnCancelDict = document.createElement('button');
          btnCancelDict.type = 'button';
          btnCancelDict.className = 'px-2 py-1.5 rounded-md bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-bold transition-colors whitespace-nowrap';
          btnCancelDict.textContent = 'Batal';
          btnCancelDict.addEventListener('click', () => {
            state.activeInlineDictKey = null;
            state.inlineDictDraftValues.delete(inlineKey);
            renderSpellcheckTable(true);
          });

          inlineRow.appendChild(dictInput);
          inlineRow.appendChild(btnConfirmDict);
          inlineRow.appendChild(btnCancelDict);
          inlineBox.appendChild(inlineRow);
          block.appendChild(inlineBox);
        }

        tdSug.appendChild(block);
      });

      tr.appendChild(tdSug);

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
    if (preserveScroll && tableWrap) {
      tableWrap.scrollTop = prevScrollTop;
    }
    renderSpellcheckPagination(totalRecords);
  }

  function renderSpellcheckPagination(totalRecords) {
    const container = document.getElementById('spellcheckPagination');
    if (!container) return;

    if (totalRecords === 0) {
      container.textContent = '';
      container.classList.add('hidden');
      return;
    }

    const state = getScopeState(getEffectiveScope(activeSpellScope));
    container.classList.remove('hidden');
    container.textContent = '';

    const totalPages = Math.ceil(totalRecords / SPELLCHECK_PAGE_SIZE) || 1;
    const startRecord = (state.currentPage - 1) * SPELLCHECK_PAGE_SIZE + 1;
    const endRecord = Math.min(state.currentPage * SPELLCHECK_PAGE_SIZE, totalRecords);

    const infoDiv = document.createElement('div');
    infoDiv.className = 'text-slate-500 font-medium';
    infoDiv.textContent = `Menunjukkan ${startRecord} - ${endRecord} daripada ${totalRecords} rekod (Halaman ${state.currentPage}/${totalPages})`;

    const navDiv = document.createElement('div');
    navDiv.className = 'flex items-center space-x-2';

    const btnPrev = document.createElement('button');
    btnPrev.type = 'button';
    btnPrev.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed';
    btnPrev.disabled = state.currentPage <= 1;
    btnPrev.textContent = 'Sebelumnya';
    btnPrev.addEventListener('click', () => {
      if (state.currentPage > 1) {
        state.currentPage -= 1;
        renderSpellcheckTable();
      }
    });

    const btnNext = document.createElement('button');
    btnNext.type = 'button';
    btnNext.className = 'px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed';
    btnNext.disabled = state.currentPage >= totalPages;
    btnNext.textContent = 'Seterusnya';
    btnNext.addEventListener('click', () => {
      if (state.currentPage < totalPages) {
        state.currentPage += 1;
        renderSpellcheckTable();
      }
    });

    navDiv.appendChild(btnPrev);
    navDiv.appendChild(btnNext);

    container.appendChild(infoDiv);
    container.appendChild(navDiv);
  }

  window.applySpellSuggestion = function(memoId, startIdx, endIdx, replacementWord, scopeOverride) {
    const rawScope = normalizeSpellScope(scopeOverride || activeSpellScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) {
      return;
    }

    const state = getScopeState(rawScope);
    const meta = getScopeMeta(rawScope);
    const item = state.issuesCache.find(x => x.memo.id === memoId);
    const currentText = item
      ? String(item.currentTitle || '').toUpperCase()
      : (state.draftEdits.get(memoId) || '');

    if (!currentText) return;

    const wrongSegment = normalizeSpellPhrase(currentText.slice(startIdx, endIdx));
    const cleanReplacement = normalizeSpellPhrase(replacementWord);

    const updatedText = (
      currentText.slice(0, startIdx) +
      cleanReplacement +
      currentText.slice(endIdx)
    ).replace(/\s+/g, ' ').trim().toUpperCase();

    if (wrongSegment.length >= 2 && cleanReplacement.length >= 2 && wrongSegment !== cleanReplacement && !customTypoMap.has(wrongSegment) && !pendingTypoPairs.has(wrongSegment)) {
      pendingTypoPairs.add(wrongSegment);
      persistCustomCorrectionToSupabase(wrongSegment, cleanReplacement)
        .then(res => {
          if (res && res.inserted) {
            notifyDictionaryUpdated();
            const customDict = getCustomDictionary();
            spellcheckIssuesCache.forEach(cached => {
              if (rawScope !== 'TAJUK' || cached.memo.id !== memoId) {
                cached.issues = analyzeTitleSpelling(cached.currentTitle, customDict);
                cached.hasHighConfidence = cached.issues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
              }
            });
            if (isSuperAdminActive()) {
              dariIssuesCache.forEach(cached => {
                if (rawScope !== 'DARI' || cached.memo.id !== memoId) {
                  cached.issues = analyzeTitleSpelling(cached.currentTitle, customDict);
                  cached.hasHighConfidence = cached.issues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
                }
              });
            }
            updateSummaryStats();
            if (isSpellcheckSectionVisible()) {
              applySpellcheckFilterAndRender(true);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          pendingTypoPairs.delete(wrongSegment);
        });
    }

    state.activeInlineDictKey = null;
    state.inlineDictDraftValues.clear();
    if (state.activeFullEditMemoId === memoId) {
      state.activeFullEditMemoId = null;
      state.fullEditDrafts.delete(memoId);
    }
    state.draftEdits.set(memoId, updatedText);

    const previousText = item ? item.originalTitle : '';
    if (item) {
      const customDict = getCustomDictionary();
      item.currentTitle = updatedText;
      item.issues = analyzeTitleSpelling(updatedText, customDict);
      item.hasHighConfidence = item.issues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
      if (item.issues.length === 0 && updatedText === previousText) {
        state.issuesCache = state.issuesCache.filter(x => x.memo.id !== memoId);
        updateSpellcheckTabBadge();
      }
    }

    updateSummaryStats();
    renderSpellcheckTable(true);

    if (updatedText !== previousText) {
      persistCorrectedMemoField(memoId, updatedText, `${meta.label} #${memoId} dikemaskini secara automatik.`, rawScope);
    }
  };

  function setIgnoreButtonsState(cleanWord, isLoading) {
    const buttons = document.querySelectorAll('.spell-ignore-btn');
    buttons.forEach(btn => {
      if (btn.getAttribute('data-dict-word') === cleanWord) {
        btn.disabled = isLoading;
        btn.textContent = isLoading ? 'Merekod...' : '+ Kamus';
        if (isLoading) {
          btn.className = 'spell-ignore-btn px-2 py-1 rounded text-[10px] font-bold bg-indigo-50 text-indigo-600 border border-indigo-200 opacity-60 cursor-not-allowed transition-colors';
        } else {
          btn.className = 'spell-ignore-btn px-2 py-1 rounded text-[10px] font-bold bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 transition-colors';
        }
      }
    });
  }

  function showDictionaryProcessingToast(cleanWord) {
    if (typeof window.Swal === 'undefined') return;
    window.Swal.fire({
      toast: true,
      position: 'top-end',
      title: `Merekod "${cleanWord}" ke Kamus...`,
      showConfirmButton: false,
      allowOutsideClick: false,
      allowEscapeKey: false,
      didOpen: () => {
        if (typeof window.Swal.showLoading === 'function') {
          window.Swal.showLoading();
        }
      },
      customClass: {
        popup: 'rounded-xl shadow-lg border border-indigo-200 text-xs font-bold'
      }
    });
  }

  function closeDictionaryProcessingToast() {
    if (typeof window.Swal !== 'undefined' && typeof window.Swal.isVisible === 'function' && window.Swal.isVisible()) {
      window.Swal.close();
    }
  }

  function showSpellcheckSuccessToast(message) {
    if (typeof window.Swal !== 'undefined') {
      window.Swal.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: message,
        showConfirmButton: false,
        timer: 1800,
        timerProgressBar: true,
        customClass: {
          popup: 'rounded-xl shadow-lg border border-emerald-200 text-xs font-bold'
        }
      });
      return;
    }
    if (typeof window.showMessage === 'function') {
      window.showMessage(message, 'success');
    }
  }

  function showSpellcheckInfoToast(message) {
    if (typeof window.Swal !== 'undefined') {
      window.Swal.fire({
        toast: true,
        position: 'top-end',
        icon: 'info',
        title: message,
        showConfirmButton: false,
        timer: 2200,
        timerProgressBar: true,
        customClass: {
          popup: 'rounded-xl shadow-lg border border-indigo-200 text-xs font-bold'
        }
      });
      return;
    }
    if (typeof window.showMessage === 'function') {
      window.showMessage(message, 'info');
    }
  }

  function applyDictionaryWordAddedLocally(cleanWord) {
    const customDict = getCustomDictionary();
    const autoSaveJobs = [];

    const pruneScopeCache = (scope) => {
      const state = getScopeState(scope);
      const nextIssuesCache = [];
      for (let i = 0; i < state.issuesCache.length; i++) {
        const item = state.issuesCache[i];
        const hadWord = item.issues.some(iss => iss.word === cleanWord);
        if (!hadWord) {
          nextIssuesCache.push(item);
          continue;
        }

        const updatedIssues = analyzeTitleSpelling(item.currentTitle, customDict);
        if (updatedIssues.length > 0) {
          item.issues = updatedIssues;
          item.hasHighConfidence = updatedIssues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
          nextIssuesCache.push(item);
        } else if (item.currentTitle !== item.originalTitle) {
          item.issues = [];
          item.hasHighConfidence = false;
          nextIssuesCache.push(item);
          autoSaveJobs.push({ memoId: item.memo.id, scope: scope });
        }
      }
      state.issuesCache = nextIssuesCache;
    };

    pruneScopeCache('TAJUK');
    if (isSuperAdminActive()) {
      pruneScopeCache('DARI');
    }

    updateSpellcheckTabBadge();

    if (isSpellcheckSectionVisible()) {
      buildSpellcheckShellIfNeeded();
      syncSpellcheckRoleUI();
      updateSummaryStats();
      applySpellcheckFilterAndRender(true);
    }

    autoSaveJobs.forEach(job => {
      window.saveSingleSpellFix(job.memoId, { isAutoSave: true, scope: job.scope });
    });
  }

  window.ignoreSpellWord = async function(word) {
    const cleanWord = normalizeSpellPhrase(word);
    if (!cleanWord || pendingDictWords.has(cleanWord)) return;

    pendingDictWords.add(cleanWord);
    setIgnoreButtonsState(cleanWord, true);
    showDictionaryProcessingToast(cleanWord);

    try {
      if (!customDictLoaded) {
        await loadCustomDictionaryFromSupabase(false);
      }

      if (isWordAlreadyInAnyDictionary(cleanWord)) {
        closeDictionaryProcessingToast();
        applyDictionaryWordAddedLocally(cleanWord);
        showSpellcheckInfoToast(`"${cleanWord}" sudah wujud dalam kamus.`);
        return;
      }

      const saveRes = await persistCustomWordToSupabase(cleanWord);
      notifyDictionaryUpdated();
      closeDictionaryProcessingToast();
      applyDictionaryWordAddedLocally(cleanWord);
      if (saveRes && saveRes.alreadyExisted) {
        showSpellcheckInfoToast(`"${cleanWord}" sudah wujud dalam kamus.`);
      } else {
        showSpellcheckSuccessToast(`"${cleanWord}" disimpan ke Kamus Khas.`);
      }
    } catch (err) {
      closeDictionaryProcessingToast();
      setIgnoreButtonsState(cleanWord, false);
      if (typeof window.showMessage === 'function') {
        window.showMessage('Gagal menyimpan ke kamus berpusat: ' + (err.message || 'Ralat pangkalan data.'), 'error');
      }
    } finally {
      pendingDictWords.delete(cleanWord);
    }
  };

  window.confirmInlineDictWord = async function(memoId, issueIdx, scopeOverride) {
    const rawScope = normalizeSpellScope(scopeOverride || activeSpellScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) {
      return;
    }

    const state = getScopeState(rawScope);
    const meta = getScopeMeta(rawScope);
    if (state.savingIds.has(memoId)) return;

    const item = state.issuesCache.find(x => x.memo.id === memoId);
    if (!item || !Array.isArray(item.issues) || !item.issues[issueIdx]) return;

    const issue = item.issues[issueIdx];
    const inlineKey = `${rawScope}_${memoId}_${issueIdx}_${issue.word}`;
    const inputEl = document.getElementById(`${meta.dictInputPrefix}${memoId}_${issueIdx}`);
    const btnConfirm = document.getElementById(`${meta.btnConfirmPrefix}${memoId}_${issueIdx}`);

    const rawInput = inputEl
      ? inputEl.value
      : (state.inlineDictDraftValues.get(inlineKey) || issue.word);
    const cleanCorrected = normalizeSpellPhrase(rawInput);

    if (!cleanCorrected) {
      if (typeof window.showMessage === 'function') {
        window.showMessage('Sila masukkan perkataan yang sah sebelum merekod ke kamus.', 'error');
      }
      if (inputEl) inputEl.focus();
      return;
    }

    const parsedTokens = cleanCorrected
      .split(/\s+/)
      .map(t => t.replace(/^[.,;:!?()"']+|[.,;:!?()"']+$/g, ''))
      .filter(t => t.length >= 2);
    const uniqueTokens = Array.from(new Set(parsedTokens.length > 0 ? parsedTokens : [cleanCorrected]));

    if (uniqueTokens.some(w => pendingDictWords.has(w))) return;

    uniqueTokens.forEach(w => pendingDictWords.add(w));
    if (inputEl) inputEl.disabled = true;
    if (btnConfirm) {
      btnConfirm.disabled = true;
      btnConfirm.textContent = 'Merekod...';
    }
    showDictionaryProcessingToast(cleanCorrected);

    try {
      if (!customDictLoaded) {
        await loadCustomDictionaryFromSupabase(false);
      }

      const newWordsToPersist = uniqueTokens.filter(w => !isWordAlreadyInAnyDictionary(w));
      let newlyInsertedCount = 0;

      for (let i = 0; i < newWordsToPersist.length; i++) {
        const wordItem = newWordsToPersist[i];
        const saveRes = await persistCustomWordToSupabase(wordItem);
        if (saveRes && saveRes.inserted) {
          newlyInsertedCount++;
        }
      }

      if (newlyInsertedCount > 0) {
        notifyDictionaryUpdated();
      }
      closeDictionaryProcessingToast();

      state.activeInlineDictKey = null;
      state.inlineDictDraftValues.delete(inlineKey);
      if (state.activeFullEditMemoId === memoId) {
        state.activeFullEditMemoId = null;
        state.fullEditDrafts.delete(memoId);
      }

      if (cleanCorrected === issue.word) {
        uniqueTokens.forEach(w => applyDictionaryWordAddedLocally(w));
        if (newlyInsertedCount > 0) {
          showSpellcheckSuccessToast(`"${cleanCorrected}" disimpan ke Kamus Khas.`);
        } else {
          showSpellcheckInfoToast(`"${cleanCorrected}" sudah wujud dalam kamus.`);
        }
      } else {
        let typoSaveRes = { inserted: false, alreadyExisted: false };
        try {
          typoSaveRes = await persistCustomCorrectionToSupabase(issue.word, cleanCorrected);
        } catch (typoErr) {}

        uniqueTokens.forEach(w => applyDictionaryWordAddedLocally(w));

        const updatedText = (
          item.currentTitle.slice(0, issue.start) +
          cleanCorrected +
          item.currentTitle.slice(issue.end)
        ).replace(/\s+/g, ' ').trim().toUpperCase();

        const successMsg = (newlyInsertedCount > 0 || (typoSaveRes && typoSaveRes.inserted))
          ? `"${issue.word}" -> "${cleanCorrected}" direkod ke Kamus & ${meta.itemLabel} #${memoId} dikemaskini.`
          : `"${cleanCorrected}" sudah wujud dalam kamus. ${meta.label} #${memoId} dikemaskini.`;

        if (typoSaveRes && typoSaveRes.inserted) {
          notifyDictionaryUpdated();
        }

        await persistCorrectedMemoField(
          memoId,
          updatedText,
          successMsg,
          rawScope
        );
      }
    } catch (err) {
      closeDictionaryProcessingToast();
      if (inputEl) inputEl.disabled = false;
      if (btnConfirm) {
        btnConfirm.disabled = false;
        btnConfirm.textContent = 'Rekod';
      }
      if (typeof window.showMessage === 'function') {
        window.showMessage('Gagal menyimpan ke kamus berpusat: ' + (err.message || 'Ralat pangkalan data.'), 'error');
      }
    } finally {
      uniqueTokens.forEach(w => pendingDictWords.delete(w));
    }
  };

  async function openCustomDictionaryModal() {
    await Promise.all([
      loadCustomDictionaryFromSupabase(true),
      loadCustomCorrectionsFromSupabase(true)
    ]);

    if (typeof window.Swal === 'undefined') return;

    let activeModalTab = 'TYPO';
    let filterMode = 'ALL';
    let typoFilterMode = 'ALL';
    let isBulkCleaning = false;
    let isTypoBulkCleaning = false;

    const container = document.createElement('div');
    container.className = 'text-left space-y-3';

    const tabBar = document.createElement('div');
    tabBar.className = 'flex items-center gap-2 border-b border-slate-200 pb-2';

    const btnTabTypo = document.createElement('button');
    btnTabTypo.type = 'button';
    btnTabTypo.className = 'px-3 py-1.5 rounded-lg text-xs font-bold transition-colors';

    const btnTabValid = document.createElement('button');
    btnTabValid.type = 'button';
    btnTabValid.className = 'px-3 py-1.5 rounded-lg text-xs font-bold transition-colors';

    tabBar.appendChild(btnTabTypo);
    tabBar.appendChild(btnTabValid);
    container.appendChild(tabBar);

    const typoSection = document.createElement('div');
    typoSection.className = 'space-y-3';

    const typoDesc = document.createElement('p');
    typoDesc.className = 'text-xs text-slate-600';
    typoDesc.textContent = 'Simpan pasangan perkataan atau frasa asal yang salah berserta pembetulan rasmi supaya sistem mencadangkannya secara automatik pada rekod lain. Rekod mestilah unik dan duplicate boleh dibuang:';
    typoSection.appendChild(typoDesc);

    const typoFormGrid = document.createElement('div');
    typoFormGrid.className = 'grid grid-cols-1 sm:grid-cols-12 gap-2 items-center';

    const typoWrongWrap = document.createElement('div');
    typoWrongWrap.className = 'relative sm:col-span-5';
    const typoWrongInput = document.createElement('input');
    typoWrongInput.type = 'text';
    typoWrongInput.placeholder = 'Kata / Frasa Silap (Asal)...';
    typoWrongInput.className = 'w-full px-3 py-2 border border-red-300 rounded-lg text-xs font-bold uppercase focus:outline-none focus:ring-2 focus:ring-red-400 bg-red-50/30';
    typoWrongWrap.appendChild(typoWrongInput);

    const typoRightWrap = document.createElement('div');
    typoRightWrap.className = 'relative sm:col-span-5';
    const typoRightInput = document.createElement('input');
    typoRightInput.type = 'text';
    typoRightInput.placeholder = 'Pembetulan Betul...';
    typoRightInput.className = 'w-full px-3 py-2 border border-emerald-300 rounded-lg text-xs font-bold uppercase focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-emerald-50/30';
    typoRightWrap.appendChild(typoRightInput);

    const typoAddBtn = document.createElement('button');
    typoAddBtn.type = 'button';
    typoAddBtn.className = 'sm:col-span-2 w-full px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed';
    typoAddBtn.textContent = 'Rekod';

    typoFormGrid.appendChild(typoWrongWrap);
    typoFormGrid.appendChild(typoRightWrap);
    typoFormGrid.appendChild(typoAddBtn);
    typoSection.appendChild(typoFormGrid);

    const typoNotice = document.createElement('div');
    typoNotice.className = 'hidden text-[11px] font-bold px-3 py-2 rounded-lg border';
    typoSection.appendChild(typoNotice);

    const setTypoNotice = (text, tone = 'info') => {
      if (!text) {
        typoNotice.classList.add('hidden');
        typoNotice.textContent = '';
        return;
      }
      typoNotice.textContent = text;
      if (tone === 'success') {
        typoNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-700';
      } else if (tone === 'danger') {
        typoNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-red-50 border-red-200 text-red-700';
      } else if (tone === 'warning') {
        typoNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-amber-50 border-amber-200 text-amber-800';
      } else {
        typoNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-indigo-50 border-indigo-200 text-indigo-700';
      }
    };

    const typoToolbar = document.createElement('div');
    typoToolbar.className = 'flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200';

    const typoFilterGroup = document.createElement('div');
    typoFilterGroup.className = 'flex items-center gap-1.5';

    const btnTypoFilterAll = document.createElement('button');
    btnTypoFilterAll.type = 'button';
    btnTypoFilterAll.className = 'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors';

    const btnTypoFilterDup = document.createElement('button');
    btnTypoFilterDup.type = 'button';
    btnTypoFilterDup.className = 'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors';

    typoFilterGroup.appendChild(btnTypoFilterAll);
    typoFilterGroup.appendChild(btnTypoFilterDup);

    const btnPurgeTypoDuplicates = document.createElement('button');
    btnPurgeTypoDuplicates.type = 'button';
    btnPurgeTypoDuplicates.className = 'px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold shadow-sm transition-colors flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed';

    typoToolbar.appendChild(typoFilterGroup);
    typoToolbar.appendChild(btnPurgeTypoDuplicates);
    typoSection.appendChild(typoToolbar);

    const typoTableWrap = document.createElement('div');
    typoTableWrap.className = 'max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200 bg-white';

    const typoTable = document.createElement('table');
    typoTable.className = 'w-full text-left border-collapse min-w-[600px]';

    const typoThead = document.createElement('thead');
    typoThead.className = 'sticky top-0 bg-slate-100 z-10 text-slate-600 text-[10px] uppercase tracking-wider font-bold border-b border-slate-200';
    const typoHeadRow = document.createElement('tr');
    [
      { text: 'ID', cls: 'p-2.5 w-12' },
      { text: 'Kata / Frasa Silap', cls: 'p-2.5' },
      { text: 'Pembetulan Betul', cls: 'p-2.5' },
      { text: 'Status', cls: 'p-2.5 w-40' },
      { text: 'Direkod Oleh', cls: 'p-2.5 w-32' },
      { text: 'Tindakan', cls: 'p-2.5 text-center w-20' }
    ].forEach(col => {
      const th = document.createElement('th');
      th.className = col.cls;
      th.textContent = col.text;
      typoHeadRow.appendChild(th);
    });
    typoThead.appendChild(typoHeadRow);
    typoTable.appendChild(typoThead);

    const typoTbody = document.createElement('tbody');
    typoTbody.className = 'text-xs divide-y divide-slate-100';
    typoTable.appendChild(typoTbody);
    typoTableWrap.appendChild(typoTable);
    typoSection.appendChild(typoTableWrap);
    container.appendChild(typoSection);

    const validSection = document.createElement('div');
    validSection.className = 'hidden space-y-3';

    const desc = document.createElement('p');
    desc.className = 'text-xs text-slate-600';
    desc.textContent = 'Taip istilah di bawah untuk menyemak hasil carian / duplicate secara langsung sebelum menambah, atau urus dan buang rekod duplicate terus daripada jadual:';
    validSection.appendChild(desc);

    const addRow = document.createElement('div');
    addRow.className = 'flex items-center gap-2';

    const inputWrap = document.createElement('div');
    inputWrap.className = 'relative flex-1';

    const addInput = document.createElement('input');
    addInput.type = 'text';
    addInput.placeholder = 'Taip untuk cari / semak duplicate atau tambah istilah...';
    addInput.className = 'w-full pl-9 pr-8 py-2 border border-slate-300 rounded-lg text-xs font-bold uppercase focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white';

    const searchSvg = createSpellSvg('M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z', 'w-4 h-4 text-slate-400 absolute left-3 top-2.5');

    const clearInputBtn = document.createElement('button');
    clearInputBtn.type = 'button';
    clearInputBtn.className = 'hidden absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 font-extrabold text-sm';
    clearInputBtn.textContent = '×';
    clearInputBtn.title = 'Kosongkan carian';

    inputWrap.appendChild(searchSvg);
    inputWrap.appendChild(addInput);
    inputWrap.appendChild(clearInputBtn);

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed';
    addBtn.textContent = 'Tambah';

    addRow.appendChild(inputWrap);
    addRow.appendChild(addBtn);
    validSection.appendChild(addRow);

    const modalNotice = document.createElement('div');
    modalNotice.className = 'hidden text-[11px] font-bold px-3 py-2 rounded-lg border';
    validSection.appendChild(modalNotice);

    const setModalNotice = (text, tone = 'info') => {
      if (!text) {
        modalNotice.classList.add('hidden');
        modalNotice.textContent = '';
        return;
      }
      modalNotice.textContent = text;
      if (tone === 'success') {
        modalNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-700';
      } else if (tone === 'danger') {
        modalNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-red-50 border-red-200 text-red-700';
      } else if (tone === 'warning') {
        modalNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-amber-50 border-amber-200 text-amber-800';
      } else {
        modalNotice.className = 'text-[11px] font-bold px-3 py-2 rounded-lg border bg-indigo-50 border-indigo-200 text-indigo-700';
      }
    };

    const toolbar = document.createElement('div');
    toolbar.className = 'flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200';

    const filterGroup = document.createElement('div');
    filterGroup.className = 'flex items-center gap-1.5';

    const btnFilterAll = document.createElement('button');
    btnFilterAll.type = 'button';
    btnFilterAll.className = 'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors';

    const btnFilterDup = document.createElement('button');
    btnFilterDup.type = 'button';
    btnFilterDup.className = 'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors';

    filterGroup.appendChild(btnFilterAll);
    filterGroup.appendChild(btnFilterDup);

    const btnPurgeDuplicates = document.createElement('button');
    btnPurgeDuplicates.type = 'button';
    btnPurgeDuplicates.className = 'px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold shadow-sm transition-colors flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed';

    toolbar.appendChild(filterGroup);
    toolbar.appendChild(btnPurgeDuplicates);
    validSection.appendChild(toolbar);

    const tableWrap = document.createElement('div');
    tableWrap.className = 'max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200 bg-white';

    const table = document.createElement('table');
    table.className = 'w-full text-left border-collapse min-w-[540px]';

    const thead = document.createElement('thead');
    thead.className = 'sticky top-0 bg-slate-100 z-10 text-slate-600 text-[10px] uppercase tracking-wider font-bold border-b border-slate-200';
    const headRow = document.createElement('tr');
    [
      { text: 'ID', cls: 'p-2.5 w-14' },
      { text: 'Perkataan / Istilah', cls: 'p-2.5' },
      { text: 'Status', cls: 'p-2.5 w-44' },
      { text: 'Direkod Oleh', cls: 'p-2.5 w-36' },
      { text: 'Tindakan', cls: 'p-2.5 text-center w-24' }
    ].forEach(col => {
      const th = document.createElement('th');
      th.className = col.cls;
      th.textContent = col.text;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.className = 'text-xs divide-y divide-slate-100';
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    validSection.appendChild(tableWrap);
    container.appendChild(validSection);

    const buildHighlightedMatchText = (wordText, queryText) => {
      const span = document.createElement('span');
      if (!queryText) {
        span.textContent = wordText;
        return span;
      }
      const idx = wordText.indexOf(queryText);
      if (idx === -1) {
        span.textContent = wordText;
        return span;
      }
      if (idx > 0) {
        span.appendChild(document.createTextNode(wordText.slice(0, idx)));
      }
      const mark = document.createElement('mark');
      mark.className = 'bg-amber-200 text-slate-900 px-0.5 rounded font-extrabold';
      mark.textContent = wordText.slice(idx, idx + queryText.length);
      span.appendChild(mark);
      if (idx + queryText.length < wordText.length) {
        span.appendChild(document.createTextNode(wordText.slice(idx + queryText.length)));
      }
      return span;
    };

    const evaluateLiveQueryBanner = (queryTerm, analyzedList) => {
      if (!queryTerm) {
        addBtn.disabled = true;
        setModalNotice('');
        return;
      }

      const exactMatches = analyzedList.filter(item => item.perkataan === queryTerm);
      const partialMatches = analyzedList.filter(item => item.perkataan.includes(queryTerm));

      if (exactMatches.length > 0) {
        addBtn.disabled = true;
        const idsText = exactMatches.map(m => `#${m.id}`).join(', ');
        setModalNotice(
          `DUPLICATE DITEMUI: "${queryTerm}" sudah wujud dalam Kamus Khas (${exactMatches.length} rekod: ${idsText}).`,
          'danger'
        );
        return;
      }

      if (queryTerm.length >= 2 && isBuiltInDictionaryWord(queryTerm)) {
        addBtn.disabled = true;
        setModalNotice(
          `DUPLICATE KAMUS UTAMA: "${queryTerm}" sudah wujud dalam kamus standard BM/EN (tidak perlu ditambah).`,
          'warning'
        );
        return;
      }

      addBtn.disabled = queryTerm.length < 2;
      if (partialMatches.length > 0) {
        setModalNotice(
          `Hasil carian: ${partialMatches.length} istilah hampir serupa ditemui dalam jadual Kamus Khas di bawah.`,
          'info'
        );
      } else if (queryTerm.length >= 2) {
        setModalNotice(
          `Tiada duplicate ditemui bagi "${queryTerm}". Sedia untuk ditambah ke Kamus Khas.`,
          'success'
        );
      } else {
        setModalNotice('');
      }
    };

    const renderDictionaryTable = () => {
      const queryTerm = normalizeSpellPhrase(addInput.value);
      clearInputBtn.classList.toggle('hidden', queryTerm.length === 0);

      const analyzedList = analyzeCustomDictionaryEntries();
      const duplicateEntries = analyzedList.filter(item => item.isDuplicate);

      btnFilterAll.textContent = `Semua (${analyzedList.length})`;
      btnFilterAll.className = filterMode === 'ALL'
        ? 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-600 text-white shadow-sm'
        : 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white text-slate-600 border border-slate-300 hover:bg-slate-50';

      btnFilterDup.textContent = `Duplicate (${duplicateEntries.length})`;
      btnFilterDup.className = filterMode === 'DUP'
        ? 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-red-600 text-white shadow-sm'
        : 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white text-slate-700 border border-slate-300 hover:bg-slate-50';

      btnPurgeDuplicates.disabled = isBulkCleaning || duplicateEntries.length === 0;
      btnPurgeDuplicates.textContent = isBulkCleaning
        ? 'Membuang Duplicate...'
        : `Buang Duplicate (${duplicateEntries.length})`;

      evaluateLiveQueryBanner(queryTerm, analyzedList);

      let rowsToDisplay = analyzedList;
      if (filterMode === 'DUP') {
        rowsToDisplay = rowsToDisplay.filter(item => item.isDuplicate);
      }
      if (queryTerm) {
        rowsToDisplay = rowsToDisplay.filter(item =>
          item.perkataan.includes(queryTerm) ||
          item.ditambah_oleh.toUpperCase().includes(queryTerm)
        );
      }

      tbody.textContent = '';
      if (rowsToDisplay.length === 0) {
        const emptyTr = document.createElement('tr');
        const emptyTd = document.createElement('td');
        emptyTd.colSpan = 5;
        emptyTd.className = 'p-6 text-center text-xs italic text-slate-400';
        emptyTd.textContent = queryTerm
          ? `Tiada rekod padanan bagi "${queryTerm}" dalam paparan ini.`
          : (filterMode === 'DUP' ? 'Tiada rekod duplicate dalam Kamus Khas.' : 'Tiada istilah khas disimpan lagi.');
        emptyTr.appendChild(emptyTd);
        tbody.appendChild(emptyTr);
        return;
      }

      const fragment = document.createDocumentFragment();
      rowsToDisplay.forEach(entry => {
        const tr = document.createElement('tr');
        tr.className = entry.isDuplicate
          ? 'bg-red-50/50 hover:bg-red-50 transition-colors'
          : 'hover:bg-slate-50 transition-colors';

        const tdId = document.createElement('td');
        tdId.className = 'p-2.5 font-mono text-[11px] text-slate-400';
        tdId.textContent = `#${entry.id}`;
        tr.appendChild(tdId);

        const tdWord = document.createElement('td');
        tdWord.className = 'p-2.5 font-extrabold text-slate-800';
        tdWord.appendChild(buildHighlightedMatchText(entry.perkataan, queryTerm));
        tr.appendChild(tdWord);

        const tdStatus = document.createElement('td');
        tdStatus.className = 'p-2.5';
        const badge = document.createElement('span');
        if (entry.isRepeatedInTable) {
          badge.className = 'inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-red-100 text-red-700 border border-red-200';
        } else if (entry.isBuiltInDup) {
          badge.className = 'inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200';
        } else {
          badge.className = 'inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
        }
        badge.textContent = entry.duplicateLabel;
        tdStatus.appendChild(badge);
        tr.appendChild(tdStatus);

        const tdMeta = document.createElement('td');
        tdMeta.className = 'p-2.5 text-[10px] text-slate-500';
        const byDiv = document.createElement('div');
        byDiv.className = 'font-semibold text-slate-600 truncate max-w-[130px]';
        byDiv.title = entry.ditambah_oleh;
        byDiv.textContent = entry.ditambah_oleh;
        const dateDiv = document.createElement('div');
        dateDiv.textContent = formatDictDateTime(entry.created_at);
        tdMeta.appendChild(byDiv);
        tdMeta.appendChild(dateDiv);
        tr.appendChild(tdMeta);

        const tdAction = document.createElement('td');
        tdAction.className = 'p-2.5 text-center';
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = entry.isDuplicate
          ? 'px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold shadow-sm transition-colors'
          : 'px-2.5 py-1 rounded-md bg-slate-100 hover:bg-red-100 text-slate-600 hover:text-red-700 text-[10px] font-bold transition-colors';
        delBtn.textContent = entry.isDuplicate ? 'Buang' : 'Padam';
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          delBtn.textContent = '...';
          try {
            await removeCustomWordRowByIdFromSupabase(entry.id, entry.rawPerkataan);
            await loadCustomDictionaryFromSupabase(true);
            renderDictionaryTable();
            if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
              window.refreshSpellcheckAdmin(true, true);
            }
          } catch (err) {
            delBtn.disabled = false;
            delBtn.textContent = entry.isDuplicate ? 'Buang' : 'Padam';
            if (typeof window.showMessage === 'function') {
              window.showMessage('Gagal memadam istilah: ' + (err.message || 'Ralat pangkalan data.'), 'error');
            }
          }
        });
        tdAction.appendChild(delBtn);
        tr.appendChild(tdAction);

        fragment.appendChild(tr);
      });
      tbody.appendChild(fragment);
    };

    const renderTypoCorrectionsTable = () => {
      const queryWrong = normalizeSpellPhrase(typoWrongInput.value);
      const queryRight = normalizeSpellPhrase(typoRightInput.value);
      const analyzedList = analyzeCustomCorrectionEntries();
      const duplicateEntries = analyzedList.filter(item => item.isDuplicate);

      btnTabTypo.textContent = `Rekod Kata Silap (${analyzedList.length})`;
      btnTabValid.textContent = `Perkataan Sah (${customDictRows.length})`;

      btnTypoFilterAll.textContent = `Semua (${analyzedList.length})`;
      btnTypoFilterAll.className = typoFilterMode === 'ALL'
        ? 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-600 text-white shadow-sm'
        : 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white text-slate-600 border border-slate-300 hover:bg-slate-50';

      btnTypoFilterDup.textContent = `Duplicate (${duplicateEntries.length})`;
      btnTypoFilterDup.className = typoFilterMode === 'DUP'
        ? 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-red-600 text-white shadow-sm'
        : 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white text-slate-700 border border-slate-300 hover:bg-slate-50';

      btnPurgeTypoDuplicates.disabled = isTypoBulkCleaning || duplicateEntries.length === 0;
      btnPurgeTypoDuplicates.textContent = isTypoBulkCleaning
        ? 'Membuang Duplicate...'
        : `Buang Duplicate (${duplicateEntries.length})`;

      if (!queryWrong && !queryRight) {
        typoAddBtn.disabled = true;
        setTypoNotice('');
      } else {
        const exactSalahMatches = queryWrong ? analyzedList.filter(item => item.kata_salah === queryWrong) : [];
        if (exactSalahMatches.length > 0) {
          typoAddBtn.disabled = true;
          const idsText = exactSalahMatches.map(m => `#${m.id}`).join(', ');
          setTypoNotice(
            `DUPLICATE DITEMUI: Kata/frasa silap "${queryWrong}" sudah wujud (${exactSalahMatches.length} rekod: ${idsText}).`,
            'danger'
          );
        } else if (queryWrong && queryRight && queryWrong === queryRight) {
          typoAddBtn.disabled = true;
          setTypoNotice('Kata/frasa silap dan pembetulan betul tidak boleh sama.', 'warning');
        } else if (queryWrong.length >= 2 && queryRight.length >= 2) {
          typoAddBtn.disabled = false;
          setTypoNotice(`Rekod unik sedia disimpan: "${queryWrong}" -> "${queryRight}".`, 'success');
        } else {
          typoAddBtn.disabled = true;
          setTypoNotice('Masukkan sekurang-kurangnya 2 aksara untuk kata/frasa silap dan pembetulan betul.', 'info');
        }
      }

      let rowsToDisplay = analyzedList;
      if (typoFilterMode === 'DUP') {
        rowsToDisplay = rowsToDisplay.filter(item => item.isDuplicate);
      }
      if (queryWrong || queryRight) {
        rowsToDisplay = rowsToDisplay.filter(item =>
          (queryWrong && (item.kata_salah.includes(queryWrong) || item.kata_betul.includes(queryWrong))) ||
          (queryRight && (item.kata_betul.includes(queryRight) || item.kata_salah.includes(queryRight)))
        );
      }

      typoTbody.textContent = '';
      if (rowsToDisplay.length === 0) {
        const emptyTr = document.createElement('tr');
        const emptyTd = document.createElement('td');
        emptyTd.colSpan = 6;
        emptyTd.className = 'p-6 text-center text-xs italic text-slate-400';
        emptyTd.textContent = typoFilterMode === 'DUP'
          ? 'Tiada rekod duplicate dalam senarai kata silap.'
          : 'Tiada rekod kata atau frasa silap disimpan lagi.';
        emptyTr.appendChild(emptyTd);
        typoTbody.appendChild(emptyTr);
        return;
      }

      const fragment = document.createDocumentFragment();
      rowsToDisplay.forEach(entry => {
        const tr = document.createElement('tr');
        tr.className = entry.isDuplicate
          ? 'bg-red-50/50 hover:bg-red-50 transition-colors'
          : 'hover:bg-slate-50 transition-colors';

        const tdId = document.createElement('td');
        tdId.className = 'p-2.5 font-mono text-[11px] text-slate-400';
        tdId.textContent = `#${entry.id}`;
        tr.appendChild(tdId);

        const tdSalah = document.createElement('td');
        tdSalah.className = 'p-2.5 font-extrabold text-red-700';
        tdSalah.appendChild(buildHighlightedMatchText(entry.kata_salah, queryWrong));
        tr.appendChild(tdSalah);

        const tdBetul = document.createElement('td');
        tdBetul.className = 'p-2.5 font-extrabold text-emerald-700';
        tdBetul.appendChild(buildHighlightedMatchText(entry.kata_betul, queryRight));
        tr.appendChild(tdBetul);

        const tdStatus = document.createElement('td');
        tdStatus.className = 'p-2.5';
        const badge = document.createElement('span');
        if (entry.isRepeatedInTable) {
          badge.className = 'inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-red-100 text-red-700 border border-red-200';
        } else if (entry.isDuplicate) {
          badge.className = 'inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200';
        } else {
          badge.className = 'inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
        }
        badge.textContent = entry.duplicateLabel;
        tdStatus.appendChild(badge);
        tr.appendChild(tdStatus);

        const tdMeta = document.createElement('td');
        tdMeta.className = 'p-2.5 text-[10px] text-slate-500';
        const byDiv = document.createElement('div');
        byDiv.className = 'font-semibold text-slate-600 truncate max-w-[120px]';
        byDiv.title = entry.ditambah_oleh;
        byDiv.textContent = entry.ditambah_oleh;
        const dateDiv = document.createElement('div');
        dateDiv.textContent = formatDictDateTime(entry.created_at);
        tdMeta.appendChild(byDiv);
        tdMeta.appendChild(dateDiv);
        tr.appendChild(tdMeta);

        const tdAction = document.createElement('td');
        tdAction.className = 'p-2.5 text-center';
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = entry.isDuplicate
          ? 'px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold shadow-sm transition-colors'
          : 'px-2.5 py-1 rounded-md bg-slate-100 hover:bg-red-100 text-slate-600 hover:text-red-700 text-[10px] font-bold transition-colors';
        delBtn.textContent = entry.isDuplicate ? 'Buang' : 'Padam';
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          delBtn.textContent = '...';
          try {
            await removeCustomCorrectionRowByIdFromSupabase(entry.id);
            await loadCustomCorrectionsFromSupabase(true);
            renderTypoCorrectionsTable();
            if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
              window.refreshSpellcheckAdmin(true, true);
            }
          } catch (err) {
            delBtn.disabled = false;
            delBtn.textContent = entry.isDuplicate ? 'Buang' : 'Padam';
            if (typeof window.showMessage === 'function') {
              window.showMessage('Gagal memadam rekod kata silap: ' + (err.message || 'Ralat pangkalan data.'), 'error');
            }
          }
        });
        tdAction.appendChild(delBtn);
        tr.appendChild(tdAction);

        fragment.appendChild(tr);
      });
      typoTbody.appendChild(fragment);
    };

    const switchModalTab = (targetTab) => {
      activeModalTab = targetTab;
      if (activeModalTab === 'TYPO') {
        btnTabTypo.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm';
        btnTabValid.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 text-slate-600 hover:bg-slate-200';
        typoSection.classList.remove('hidden');
        validSection.classList.add('hidden');
        renderTypoCorrectionsTable();
      } else {
        btnTabValid.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm';
        btnTabTypo.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 text-slate-600 hover:bg-slate-200';
        validSection.classList.remove('hidden');
        typoSection.classList.add('hidden');
        renderDictionaryTable();
      }
    };

    btnTabTypo.addEventListener('click', () => switchModalTab('TYPO'));
    btnTabValid.addEventListener('click', () => switchModalTab('VALID'));

    btnTypoFilterAll.addEventListener('click', () => {
      typoFilterMode = 'ALL';
      renderTypoCorrectionsTable();
    });

    btnTypoFilterDup.addEventListener('click', () => {
      typoFilterMode = 'DUP';
      renderTypoCorrectionsTable();
    });

    btnPurgeTypoDuplicates.addEventListener('click', async () => {
      const duplicateEntries = analyzeCustomCorrectionEntries().filter(item => item.isDuplicate);
      if (duplicateEntries.length === 0 || isTypoBulkCleaning) return;
      isTypoBulkCleaning = true;
      renderTypoCorrectionsTable();
      try {
        const removedCount = await cleanupDuplicateCustomCorrectionsFromSupabase(duplicateEntries);
        await loadCustomCorrectionsFromSupabase(true);
        typoFilterMode = 'ALL';
        setTypoNotice(`Berjaya membuang ${removedCount} rekod duplicate daripada senarai kata silap.`, 'success');
        if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
          window.refreshSpellcheckAdmin(true, true);
        }
      } catch (err) {
        setTypoNotice('Gagal membuang rekod duplicate: ' + (err.message || 'Ralat pangkalan data.'), 'danger');
      } finally {
        isTypoBulkCleaning = false;
        renderTypoCorrectionsTable();
      }
    });

    typoWrongInput.addEventListener('input', () => {
      typoWrongInput.value = typoWrongInput.value.toUpperCase();
      renderTypoCorrectionsTable();
    });

    typoRightInput.addEventListener('input', () => {
      typoRightInput.value = typoRightInput.value.toUpperCase();
      renderTypoCorrectionsTable();
    });

    typoAddBtn.addEventListener('click', async () => {
      const cleanSalah = normalizeSpellPhrase(typoWrongInput.value);
      const cleanBetul = normalizeSpellPhrase(typoRightInput.value);
      if (cleanSalah.length < 2 || cleanBetul.length < 2 || cleanSalah === cleanBetul) return;
      if (customTypoMap.has(cleanSalah)) {
        setTypoNotice(`DUPLICATE DITEMUI: "${cleanSalah}" sudah wujud dalam rekod kata silap.`, 'danger');
        return;
      }
      typoAddBtn.disabled = true;
      try {
        const saveRes = await persistCustomCorrectionToSupabase(cleanSalah, cleanBetul);
        typoWrongInput.value = '';
        typoRightInput.value = '';
        await loadCustomCorrectionsFromSupabase(true);
        if (saveRes && saveRes.alreadyExisted) {
          setTypoNotice(`DUPLICATE DITEMUI: "${cleanSalah}" sudah wujud dalam rekod kata silap.`, 'danger');
        } else {
          setTypoNotice(`Pasangan "${cleanSalah}" -> "${cleanBetul}" berjaya direkodkan.`, 'success');
        }
        renderTypoCorrectionsTable();
        if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
          window.refreshSpellcheckAdmin(true, true);
        }
      } catch (err) {
        if (typeof window.showMessage === 'function') {
          window.showMessage('Gagal menyimpan rekod kata silap: ' + (err.message || 'Ralat pangkalan data.'), 'error');
        }
      } finally {
        renderTypoCorrectionsTable();
      }
    });

    btnFilterAll.addEventListener('click', () => {
      filterMode = 'ALL';
      renderDictionaryTable();
    });

    btnFilterDup.addEventListener('click', () => {
      filterMode = 'DUP';
      renderDictionaryTable();
    });

    btnPurgeDuplicates.addEventListener('click', async () => {
      const duplicateEntries = analyzeCustomDictionaryEntries().filter(item => item.isDuplicate);
      if (duplicateEntries.length === 0 || isBulkCleaning) return;
      isBulkCleaning = true;
      renderDictionaryTable();
      try {
        const removedCount = await cleanupDuplicateCustomWordsFromSupabase(duplicateEntries);
        await loadCustomDictionaryFromSupabase(true);
        filterMode = 'ALL';
        setModalNotice(`Berjaya membuang ${removedCount} rekod duplicate daripada jadual Kamus Khas.`, 'success');
        if (isSystemAdminActive() || isSpellcheckSectionVisible()) {
          window.refreshSpellcheckAdmin(true, true);
        }
      } catch (err) {
        setModalNotice('Gagal membuang rekod duplicate: ' + (err.message || 'Ralat pangkalan data.'), 'danger');
      } finally {
        isBulkCleaning = false;
        renderDictionaryTable();
      }
    });

    clearInputBtn.addEventListener('click', () => {
      addInput.value = '';
      renderDictionaryTable();
      addInput.focus();
    });

    addInput.addEventListener('input', () => {
      addInput.value = addInput.value.toUpperCase();
      renderDictionaryTable();
    });

    addInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        addBtn.click();
      }
    });

    addBtn.addEventListener('click', async () => {
      const newWord = normalizeSpellPhrase(addInput.value);
      if (newWord.length < 2) return;
      setModalNotice('');
      if (customDictWords.has(newWord)) {
        setModalNotice(`DUPLICATE DITEMUI: "${newWord}" sudah wujud dalam Kamus Khas.`, 'danger');
        addInput.focus();
        addInput.select();
        return;
      }
      if (isBuiltInDictionaryWord(newWord)) {
        setModalNotice(`DUPLICATE KAMUS UTAMA: "${newWord}" sudah wujud dalam kamus standard BM/EN (tidak perlu ditambah).`, 'warning');
        addInput.focus();
        addInput.select();
        return;
      }
      addBtn.disabled = true;
      try {
        const saveRes = await persistCustomWordToSupabase(newWord);
        addInput.value = '';
        await loadCustomDictionaryFromSupabase(true);
        if (saveRes && saveRes.alreadyExisted) {
          setModalNotice(`DUPLICATE DITEMUI: "${newWord}" sudah wujud dalam Kamus Khas.`, 'danger');
        } else {
          applyDictionaryWordAddedLocally(newWord);
          setModalNotice(`"${newWord}" berjaya ditambah ke Kamus Khas.`, 'success');
        }
        renderDictionaryTable();
      } catch (err) {
        if (typeof window.showMessage === 'function') {
          window.showMessage('Gagal menambah istilah: ' + (err.message || 'Ralat pangkalan data.'), 'error');
        }
      } finally {
        renderDictionaryTable();
      }
    });

    const onExternalRowsChanged = () => {
      renderTypoCorrectionsTable();
      renderDictionaryTable();
    };
    window.addEventListener('customDictionaryRowsChanged', onExternalRowsChanged);

    switchModalTab('TYPO');

    window.Swal.fire({
      title: 'Kamus Khas Berpusat (Supabase)',
      html: container,
      width: '54rem',
      confirmButtonColor: '#4f46e5',
      confirmButtonText: 'Tutup',
      didClose: () => {
        window.removeEventListener('customDictionaryRowsChanged', onExternalRowsChanged);
      },
      customClass: { popup: 'rounded-2xl', confirmButton: 'text-sm font-bold' }
    });
  }

  async function persistCorrectedMemoField(memoId, newValue, customSuccessMessage = '', scopeOverride = 'TAJUK') {
    const rawScope = normalizeSpellScope(scopeOverride || activeSpellScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) {
      if (typeof window.showMessage === 'function') {
        window.showMessage('Akses Ditolak: Pembetulan ruang Daripada Siapa terhad kepada SUPER ADMIN sahaja.', 'error');
      }
      return;
    }

    const state = getScopeState(rawScope);
    const meta = getScopeMeta(rawScope);

    if (state.savingIds.has(memoId)) {
      return;
    }

    if (window.DB_CONNECTED !== true) {
      if (typeof window.showMessage === 'function') {
        window.showMessage('Tiada sambungan langsung ke pangkalan data.', 'error');
      }
      return;
    }

    const cleanValue = String(newValue || '').replace(/\s+/g, ' ').trim().toUpperCase();
    if (!cleanValue) {
      if (typeof window.showMessage === 'function') {
        window.showMessage(meta.emptyErrorMsg, 'error');
      }
      return;
    }

    state.savingIds.add(memoId);
    if (isSpellcheckSectionVisible()) {
      renderSpellcheckTable(true);
    }

    try {
      if (window.appConfigReady && typeof window.appConfigReady.then === 'function') {
        await window.appConfigReady;
      }

      const client = window._supabase;
      if (!client) throw new Error('Klien Supabase belum sedia.');

      const updatePayload = {};
      updatePayload[meta.dbField] = cleanValue;

      const { error } = await client
        .from('memo_rekod')
        .update(updatePayload)
        .eq('id', memoId);

      if (error) throw error;

      if (typeof adminMemoData !== 'undefined' && Array.isArray(adminMemoData)) {
        const target = adminMemoData.find(x => x.id === memoId);
        if (target) target[meta.dbField] = cleanValue;
      }
      if (typeof allRecords !== 'undefined' && Array.isArray(allRecords)) {
        const targetPublic = allRecords.find(x => x.id === memoId);
        if (targetPublic) targetPublic[meta.dbField] = cleanValue;
      }

      const customDict = getCustomDictionary();
      const remainingIssues = analyzeTitleSpelling(cleanValue, customDict);
      const cachedItem = state.issuesCache.find(x => x.memo.id === memoId);

      if (remainingIssues.length === 0) {
        state.draftEdits.delete(memoId);
        state.processedMap.set(memoId, cleanValue);
        state.issuesCache = state.issuesCache.filter(x => x.memo.id !== memoId);
      } else if (cachedItem) {
        state.processedMap.delete(memoId);
        cachedItem.currentTitle = cleanValue;
        cachedItem.originalTitle = cleanValue;
        cachedItem.issues = remainingIssues;
        cachedItem.hasHighConfidence = remainingIssues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
        state.draftEdits.set(memoId, cleanValue);
      }

      updateSpellcheckTabBadge();
      if (isSpellcheckSectionVisible()) {
        syncSpellcheckRoleUI();
        updateSummaryStats();
        applySpellcheckFilterAndRender(true);
      }

      if (window.CacheService) {
        await window.CacheService.clearStore('memo_rekod');
      }

      if (typeof loadAdminMemo === 'function') {
        loadAdminMemo();
      }
      if (typeof loadDashboardData === 'function') {
        loadDashboardData();
      }

      showSpellcheckSuccessToast(
        customSuccessMessage || `${meta.label} #${memoId} berjaya dikemaskini secara automatik.`
      );
    } catch (err) {
      if (typeof window.showMessage === 'function') {
        window.showMessage('Gagal menyimpan pembetulan ejaan: ' + err.message, 'error');
      }
    } finally {
      state.savingIds.delete(memoId);
      if (isSpellcheckSectionVisible()) {
        renderSpellcheckTable(true);
      }
    }
  }

  window.startFullTitleEdit = function(memoId, scopeOverride) {
    const rawScope = normalizeSpellScope(scopeOverride || activeSpellScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) return;

    const state = getScopeState(rawScope);
    const meta = getScopeMeta(rawScope);
    if (state.savingIds.has(memoId)) return;
    const item = state.issuesCache.find(x => x.memo.id === memoId);
    if (!item) return;

    state.activeInlineDictKey = null;
    state.activeFullEditMemoId = memoId;
    if (!state.fullEditDrafts.has(memoId)) {
      state.fullEditDrafts.set(memoId, item.currentTitle);
    }
    renderSpellcheckTable(true);
    requestAnimationFrame(() => {
      const textareaEl = document.getElementById(`${meta.fullInputPrefix}${memoId}`);
      if (textareaEl) {
        textareaEl.focus();
        if (typeof textareaEl.setSelectionRange === 'function') {
          const endPos = textareaEl.value.length;
          textareaEl.setSelectionRange(endPos, endPos);
        }
      }
    });
  };

  window.cancelFullTitleEdit = function(memoId, scopeOverride) {
    const rawScope = normalizeSpellScope(scopeOverride || activeSpellScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) return;

    const state = getScopeState(rawScope);
    if (state.activeFullEditMemoId === memoId) {
      state.activeFullEditMemoId = null;
    }
    state.fullEditDrafts.delete(memoId);
    renderSpellcheckTable(true);
  };

  window.saveFullTitleEdit = async function(memoId, scopeOverride) {
    const rawScope = normalizeSpellScope(scopeOverride || activeSpellScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) return;

    const state = getScopeState(rawScope);
    const meta = getScopeMeta(rawScope);
    if (state.savingIds.has(memoId)) return;
    const item = state.issuesCache.find(x => x.memo.id === memoId);
    const inputEl = document.getElementById(`${meta.fullInputPrefix}${memoId}`);
    const rawVal = inputEl
      ? inputEl.value
      : (state.fullEditDrafts.has(memoId) ? state.fullEditDrafts.get(memoId) : (item ? item.currentTitle : ''));
    const cleanValue = String(rawVal || '').replace(/\s+/g, ' ').trim().toUpperCase();

    if (!cleanValue) {
      if (typeof window.showMessage === 'function') {
        window.showMessage(meta.emptyErrorMsg, 'error');
      }
      if (inputEl) inputEl.focus();
      return;
    }

    state.activeFullEditMemoId = null;
    state.fullEditDrafts.delete(memoId);

    if (item && cleanValue === item.originalTitle) {
      renderSpellcheckTable(true);
      showSpellcheckInfoToast(`Tiada perubahan pada ${meta.itemLabel}.`);
      return;
    }

    await persistCorrectedMemoField(
      memoId,
      cleanValue,
      `${meta.label} #${memoId} berjaya dikemaskini.`,
      rawScope
    );
  };

  window.saveSingleSpellFix = async function(memoId, optionsOrScope = null) {
    const requestedScope = typeof optionsOrScope === 'string'
      ? optionsOrScope
      : (optionsOrScope && optionsOrScope.scope ? optionsOrScope.scope : activeSpellScope);
    const rawScope = normalizeSpellScope(requestedScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) return;

    const state = getScopeState(rawScope);
    const cachedItem = state.issuesCache.find(x => x.memo.id === memoId);
    const targetValue = cachedItem ? cachedItem.currentTitle : (state.draftEdits.get(memoId) || '');
    if (!targetValue) return;
    await persistCorrectedMemoField(memoId, targetValue, '', rawScope);
  };

  window.applyBulkSpellFixes = async function(scopeOverride) {
    if (window.DB_CONNECTED !== true) return;

    const rawScope = normalizeSpellScope(scopeOverride || activeSpellScope);
    if (rawScope === 'DARI' && !isSuperAdminActive()) return;

    const state = getScopeState(rawScope);
    const meta = getScopeMeta(rawScope);
    const candidates = state.issuesCache.filter(item => item.hasHighConfidence);
    if (candidates.length === 0) {
      if (typeof window.showMessage === 'function') {
        window.showMessage('Tiada cadangan ejaan berkeyakinan tinggi untuk pembaikan pukal.', 'info');
      }
      return;
    }

    if (typeof window.Swal !== 'undefined') {
      const confirmRes = await window.Swal.fire({
        title: 'Baiki Ejaan Secara Pukal',
        text: `Sistem akan membetulkan ${candidates.length} rekod ${meta.itemLabel} menggunakan cadangan ejaan tepat secara automatik. Teruskan?`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#059669',
        cancelButtonColor: '#94a3b8',
        confirmButtonText: 'Ya, Baiki Pukal',
        cancelButtonText: 'Batal',
        customClass: { popup: 'rounded-2xl', confirmButton: 'text-sm font-bold', cancelButton: 'text-sm font-bold' }
      });

      if (!confirmRes.isConfirmed) return;
    }

    const btnBulk = document.getElementById('btnSpellcheckBulkFix');
    if (btnBulk) {
      btnBulk.disabled = true;
      btnBulk.textContent = 'Memproses Pukal...';
    }

    let successCount = 0;
    let failCount = 0;
    const clearedIds = new Set();

    try {
      if (window.appConfigReady && typeof window.appConfigReady.then === 'function') {
        await window.appConfigReady;
      }

      const client = window._supabase;
      if (!client) throw new Error('Klien Supabase belum sedia.');

      const customDict = getCustomDictionary();

      for (let i = 0; i < candidates.length; i++) {
        const item = candidates[i];
        let text = item.currentTitle;
        const sortedIssues = [...item.issues].sort((a, b) => b.start - a.start);

        sortedIssues.forEach(iss => {
          if (iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH') {
            text = text.slice(0, iss.start) + iss.suggestions[0].word + text.slice(iss.end);
          }
        });

        text = text.replace(/\s+/g, ' ').trim().toUpperCase();
        if (text === item.originalTitle) continue;

        const updatePayload = {};
        updatePayload[meta.dbField] = text;

        const { error } = await client
          .from('memo_rekod')
          .update(updatePayload)
          .eq('id', item.memo.id);

        if (!error) {
          successCount++;
          if (typeof adminMemoData !== 'undefined' && Array.isArray(adminMemoData)) {
            const target = adminMemoData.find(x => x.id === item.memo.id);
            if (target) target[meta.dbField] = text;
          }
          if (typeof allRecords !== 'undefined' && Array.isArray(allRecords)) {
            const targetPublic = allRecords.find(x => x.id === item.memo.id);
            if (targetPublic) targetPublic[meta.dbField] = text;
          }

          const remainingIssues = analyzeTitleSpelling(text, customDict);
          if (remainingIssues.length === 0) {
            state.draftEdits.delete(item.memo.id);
            state.processedMap.set(item.memo.id, text);
            clearedIds.add(item.memo.id);
          } else {
            state.processedMap.delete(item.memo.id);
            state.draftEdits.set(item.memo.id, text);
            item.currentTitle = text;
            item.originalTitle = text;
            item.issues = remainingIssues;
            item.hasHighConfidence = remainingIssues.some(iss => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH');
          }
        } else {
          failCount++;
        }
      }

      state.issuesCache = state.issuesCache.filter(x => !clearedIds.has(x.memo.id));
      updateSpellcheckTabBadge();
      if (isSpellcheckSectionVisible()) {
        syncSpellcheckRoleUI();
        updateSummaryStats();
        applySpellcheckFilterAndRender(true);
      }

      if (window.CacheService) {
        await window.CacheService.clearStore('memo_rekod');
      }
      if (typeof loadAdminMemo === 'function') {
        loadAdminMemo();
      }
      if (typeof loadDashboardData === 'function') {
        loadDashboardData();
      }

      if (typeof window.showMessage === 'function') {
        window.showMessage(`Baiki pukal (${meta.label}) selesai. Berjaya: ${successCount}, Gagal: ${failCount}.`, successCount > 0 ? 'success' : 'error');
      }
    } catch (err) {
      if (typeof window.showMessage === 'function') {
        window.showMessage('Ralat operasi baiki pukal: ' + err.message, 'error');
      }
    } finally {
      const currentState = getScopeState(getEffectiveScope(activeSpellScope));
      if (btnBulk) {
        btnBulk.textContent = 'Baiki Pukal (Cadangan Tepat)';
        btnBulk.disabled = currentState.issuesCache.filter(x => x.hasHighConfidence).length === 0;
      }
    }
  };

  window.switchSpellcheckScope = function(scope) {
    const requested = normalizeSpellScope(scope);
    if (requested === 'DARI' && !isSuperAdminActive()) {
      return;
    }
    activeSpellScope = requested;
    const state = getScopeState(requested);
    state.currentPage = 1;
    syncSpellcheckRoleUI();
    updateSummaryStats();
    applySpellcheckFilterAndRender(false);
  };

  window.getSpellcheckIssueCount = function(scope) {
    if (scope) {
      const target = normalizeSpellScope(scope);
      if (target === 'DARI') {
        return isSuperAdminActive() ? dariIssuesCache.length : 0;
      }
      return spellcheckIssuesCache.length;
    }
    return spellcheckIssuesCache.length + (isSuperAdminActive() ? dariIssuesCache.length : 0);
  };

  window.refreshSpellcheckAdmin = async function(skipRemoteFetch = false, preserveScroll = true) {
    if (!isSystemAdminActive() && !isSpellcheckSectionVisible()) {
      return;
    }
    activeSpellScanToken += 1;
    const currentToken = activeSpellScanToken;
    if (!skipRemoteFetch && (!customDictLoaded || !customTypoLoaded)) {
      await Promise.all([
        customDictLoaded ? Promise.resolve() : loadCustomDictionaryFromSupabase(),
        customTypoLoaded ? Promise.resolve() : loadCustomCorrectionsFromSupabase()
      ]);
      if (currentToken !== activeSpellScanToken) return;
    }
    const results = await scanAllMemosForSpellingAsync(currentToken);
    if (!results || currentToken !== activeSpellScanToken) {
      return;
    }
    if (isSpellcheckSectionVisible()) {
      buildSpellcheckShellIfNeeded();
      syncSpellcheckRoleUI();
      updateSummaryStats();
      const effectiveScope = getEffectiveScope(activeSpellScope);
      const state = getScopeState(effectiveScope);
      const meta = getScopeMeta(effectiveScope);
      const activeEl = document.activeElement;
      const isEditingFullField = Boolean(
        state.activeFullEditMemoId !== null &&
        activeEl &&
        activeEl.id === `${meta.fullInputPrefix}${state.activeFullEditMemoId}`
      );
      if (!isEditingFullField) {
        applySpellcheckFilterAndRender(preserveScroll);
      }
    }
  };

  window.initSpellcheckAdmin = async function() {
    buildSpellcheckShellIfNeeded();
    if (!customDictLoaded || !customTypoLoaded) {
      await Promise.all([
        customDictLoaded ? Promise.resolve() : loadCustomDictionaryFromSupabase(false),
        customTypoLoaded ? Promise.resolve() : loadCustomCorrectionsFromSupabase(false)
      ]);
    }
    subscribeCustomDictionaryRealtime(false);
    subscribeCustomCorrectionsRealtime(false);
    syncSpellcheckRoleUI();
    const needsScan = !hasCompletedInitialSpellScan || (isSuperAdminActive() !== lastSpellScanWasSuperAdmin);
    if (needsScan) {
      await window.refreshSpellcheckAdmin(true, false);
    } else {
      updateSummaryStats();
      applySpellcheckFilterAndRender(true);
    }
  };

  function getWordCompletionSuggestions(rawPrefix, limit = 6) {
    const cleaned = normalizeSpellApostrophes(rawPrefix).trim().toUpperCase();
    if (cleaned.length < 2 || /[^A-Za-zÀ-ÖØ-öø-ÿ0-9'-]/.test(cleaned)) {
      return [];
    }
    const prefix = cleaned;

    const maxItems = Math.max(1, Math.min(Number(limit) || 6, 12));
    const results = [];
    const seen = new Set();

    const pushCandidate = (word, priority) => {
      const clean = String(word || '').trim().toUpperCase();
      if (!clean || seen.has(clean)) return;
      if (clean === prefix) return;
      if (!clean.startsWith(prefix)) return;
      if (COMMON_TYPO_MAP[clean] || customTypoMap.has(clean)) return;
      seen.add(clean);
      results.push({ word: clean, priority: priority });
    };

    customDictWords.forEach(w => pushCandidate(w, 1));
    customTypoMap.forEach(target => {
      if (!target.includes(' ')) {
        pushCandidate(target, 1);
      }
    });
    WHITELIST_TERMS.forEach(w => pushCandidate(w, 2));
    for (let i = 0; i < ALL_DICT_WORDS.length; i++) {
      pushCandidate(ALL_DICT_WORDS[i], 3);
    }

    results.sort((a, b) => a.priority - b.priority || a.word.length - b.word.length || a.word.localeCompare(b.word));
    return results.slice(0, maxItems).map(item => item.word);
  }

  window.SpellcheckEngine = {
    analyzeText: function(rawText, options = {}) {
      if (!customDictLoaded && window.DB_CONNECTED === true && !customDictLoadPromise) {
        loadCustomDictionaryFromSupabase(false);
      }
      if (!customTypoLoaded && window.DB_CONNECTED === true && !customTypoLoadPromise) {
        loadCustomCorrectionsFromSupabase(false);
      }
      return analyzeTitleSpelling(rawText, customDictWords, options);
    },
    isAcronym: function(token, options = {}) {
      return isAcronymToken(token, options);
    },
    reloadDictionary: function(force = true) {
      return Promise.all([
        loadCustomDictionaryFromSupabase(force),
        loadCustomCorrectionsFromSupabase(force)
      ]);
    },
    isDictionaryLoaded: function() {
      return customDictLoaded && customTypoLoaded;
    },
    isSuperAdminAllowed: function() {
      return isSuperAdminActive();
    },
    getCustomWords: function() {
      return Array.from(customDictWords).sort();
    },
    getCustomCorrections: function() {
      return customTypoRows.map(r => ({
        id: r.id,
        kata_salah: r.kata_salah,
        kata_betul: r.kata_betul
      }));
    },
    suggestCompletions: function(rawPrefix, limit = 6) {
      if (!customDictLoaded && window.DB_CONNECTED === true && !customDictLoadPromise) {
        loadCustomDictionaryFromSupabase(false);
      }
      if (!customTypoLoaded && window.DB_CONNECTED === true && !customTypoLoadPromise) {
        loadCustomCorrectionsFromSupabase(false);
      }
      return getWordCompletionSuggestions(rawPrefix, limit);
    },
    ensureReady: function() {
      if (window.DB_CONNECTED === true) {
        if (!customDictLoaded && !customDictLoadPromise) {
          loadCustomDictionaryFromSupabase(false);
        }
        if (!customTypoLoaded && !customTypoLoadPromise) {
          loadCustomCorrectionsFromSupabase(false);
        }
        if (getActiveStaffSession()) {
          subscribeCustomDictionaryRealtime(false);
          subscribeCustomCorrectionsRealtime(false);
        }
      }
      return Promise.all([
        customDictLoadPromise || Promise.resolve(customDictWords),
        customTypoLoadPromise || Promise.resolve(customTypoMap)
      ]);
    }
  };

  window.addEventListener('dbConnectionStateChanged', (event) => {
    const isConnected = Boolean(event && event.detail && event.detail.connected);
    if (isConnected) {
      loadCustomDictionaryFromSupabase(false);
      loadCustomCorrectionsFromSupabase(false);
      if (getActiveStaffSession()) {
        subscribeCustomDictionaryRealtime(false);
        subscribeCustomCorrectionsRealtime(false);
      }
    } else {
      activeSpellScanToken += 1;
      lastSpellScanWasSuperAdmin = false;
      activeSpellScope = 'TAJUK';
      cleanupCustomDictionaryRealtime(true);
      cleanupCustomCorrectionsRealtime(true);
    }
  });

  window.addEventListener('pagehide', () => {
    activeSpellScanToken += 1;
    cleanupCustomDictionaryRealtime(true);
    cleanupCustomCorrectionsRealtime(true);
  });

  document.addEventListener('DOMContentLoaded', () => {
    if (window.DB_CONNECTED === true) {
      loadCustomDictionaryFromSupabase(false);
      loadCustomCorrectionsFromSupabase(false);
      if (getActiveStaffSession()) {
        subscribeCustomDictionaryRealtime(false);
        subscribeCustomCorrectionsRealtime(false);
      }
    }
  });
})();