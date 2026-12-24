import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  X
} from 'lucide-react';
import { CustomDictionaryModal } from '../components/CustomDictionaryModal.jsx';
import { useDialog } from '../components/DialogModal.jsx';
import { useToast } from '../components/ToastProvider.jsx';
import { EmptyState, PaginationBar } from '../components/UiPrimitives.jsx';
import { isSuperAdminUser, isSystemAdminUser } from '../lib/auth.js';
import { isDbConnected } from '../lib/config.js';
import {
  formatDateMY,
  isSafeHttpUrl,
  normalizeTextUpper,
  stripSektorCode
} from '../lib/formatters.js';
import {
  getActiveWordContextAtCursor,
  normalizeSpellPhrase,
  splitTextByIssues
} from '../lib/spellcheck/engine.js';
import {
  addCustomCorrection,
  addCustomWord,
  analyzeSpellText,
  applyBulkSpellFieldFixes,
  ensureSpellcheckReady,
  getEffectiveSpellScope,
  getSpellcheckScopeMeta,
  isWordAlreadyInAnyDictionary,
  normalizeSpellScope,
  scanMemosForSpelling,
  startSpellcheckRealtime,
  subscribeSpellcheckUpdates,
  suggestSpellCompletions,
  updateMemoSpellField
} from '../lib/spellcheck/service.js';

const PAGE_SIZE = 20;
const AUTOCOMPLETE_DEBOUNCE_MS = 90;
const RESCAN_DEBOUNCE_MS = 150;

function applyReplacementToText(rawText, startIdx, endIdx, replacementWord, appendSpace = false) {
  const source = String(rawText || '');
  const cleanWord = String(replacementWord || '').trim().toUpperCase();
  if (!source || !cleanWord) {
    return { text: source, caret: source.length };
  }

  const safeStart = Math.max(0, Math.min(Number(startIdx) || 0, source.length));
  const safeEnd = Math.max(safeStart, Math.min(Number(endIdx) || safeStart, source.length));
  const afterText = source.slice(safeEnd);
  const suffixSpace = appendSpace && !/^\s/.test(afterText) ? ' ' : '';
  const collapsedPrefix = (source.slice(0, safeStart) + cleanWord + suffixSpace).replace(
    /\s{2,}/g,
    ' '
  );
  const collapsedAfter = afterText.replace(/\s{2,}/g, ' ');
  const updatedText = (collapsedPrefix + collapsedAfter).replace(/\s{2,}/g, ' ');
  const nextCaret = Math.min(collapsedPrefix.length, updatedText.length);

  return { text: updatedText, caret: nextCaret };
}

function matchesFilterMode(issue, mode) {
  if (!issue) return false;
  if (mode === 'ALL') return true;
  const lang = String(issue.lang || '').toUpperCase();
  if (mode === 'BM') {
    return lang === 'BM' || lang === 'BM/EN';
  }
  if (mode === 'EN') {
    return lang === 'EN' || lang === 'BM/EN';
  }
  if (mode === 'HIGH') {
    return (
      Array.isArray(issue.suggestions) &&
      issue.suggestions.length > 0 &&
      issue.suggestions[0].confidence === 'HIGH'
    );
  }
  return true;
}

function countVisibleIssueMemos(results, ignoredSet) {
  if (!Array.isArray(results) || results.length === 0) {
    return 0;
  }
  let count = 0;
  for (let i = 0; i < results.length; i += 1) {
    const issues = results[i]?.issues || [];
    if (issues.some((iss) => !ignoredSet.has(iss.word))) {
      count += 1;
    }
  }
  return count;
}

function buildIssueKey(memoId, issue) {
  return `${memoId}-${issue.start}-${issue.word}`;
}

export function AdminSpellcheckTab({
  session = null,
  memos = [],
  dbConnected = true,
  embedded = false,
  isActive = true,
  onBack = null,
  onRefresh = null,
  onPatchMemos = null,
  onIssueCountChange = null
}) {
  const { showConfirm } = useDialog();
  const { showError, showInfo, showSuccess, showWarning } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');

  const isAdmin = isSystemAdminUser(session);
  const isSuperAdmin = isSuperAdminUser(session);

  const [scope, setScope] = useState('TAJUK');
  const [filterMode, setFilterMode] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const [tajukResults, setTajukResults] = useState([]);
  const [dariResults, setDariResults] = useState([]);
  const [isManualScanning, setIsManualScanning] = useState(false);
  const [isBackgroundScanning, setIsBackgroundScanning] = useState(false);
  const [hasCompletedScan, setHasCompletedScan] = useState(false);
  const [isBulkFixing, setIsBulkFixing] = useState(false);
  const [bulkProgressText, setBulkProgressText] = useState('');

  const isBusyInitialScan =
    !hasCompletedScan && (isManualScanning || isBackgroundScanning);

  const [ignoredWords, setIgnoredWords] = useState(() => new Set());
  const [savingMemoId, setSavingMemoId] = useState(null);

  const [activeInlineDictKey, setActiveInlineDictKey] = useState(null);
  const [inlineDictValue, setInlineDictValue] = useState('');
  const [isSavingInlineDict, setIsSavingInlineDict] = useState(false);

  const [fullEditMemoId, setFullEditMemoId] = useState(null);
  const [fullEditText, setFullEditText] = useState('');
  const [fullEditCaret, setFullEditCaret] = useState(0);
  const [fullEditFocused, setFullEditFocused] = useState(false);
  const [debouncedEditState, setDebouncedEditState] = useState({ text: '', caret: 0 });
  const [dictModalOpen, setDictModalOpen] = useState(false);

  const fullEditInputRef = useRef(null);
  const inlineDictInputRef = useRef(null);
  const mountedRef = useRef(true);
  const scanSeqRef = useRef(0);
  const rescanTimerRef = useRef(null);
  const memosRef = useRef(memos);
  const sessionRef = useRef(session);
  const isActiveRef = useRef(isActive);
  const onPatchMemosRef = useRef(onPatchMemos);
  const onIssueCountChangeRef = useRef(onIssueCountChange);
  const hasCompletedScanRef = useRef(false);
  const manualReloadCountRef = useRef(0);
  const tajukDraftsRef = useRef(new Map());
  const dariDraftsRef = useRef(new Map());
  const processedTajukRef = useRef(new Map());
  const processedDariRef = useRef(new Map());

  memosRef.current = memos;
  sessionRef.current = session;
  isActiveRef.current = isActive;
  onPatchMemosRef.current = onPatchMemos;
  onIssueCountChangeRef.current = onIssueCountChange;

  const activeScope = getEffectiveSpellScope(scope, session);
  const scopeMeta = getSpellcheckScopeMeta(activeScope, session);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scanSeqRef.current += 1;
      if (rescanTimerRef.current !== null) {
        window.clearTimeout(rescanTimerRef.current);
        rescanTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isSuperAdmin && normalizeSpellScope(scope) === 'DARI') {
      setScope('TAJUK');
      setFullEditMemoId(null);
      setActiveInlineDictKey(null);
    }
  }, [isSuperAdmin, scope]);

  const runScan = useCallback(
    async (options = {}) => {
      if (!isAdmin || !dbConnected || !isDbConnected()) {
        return;
      }

      const forceReloadDict = Boolean(options.forceReloadDict);
      const isManual = Boolean(options.manual);
      scanSeqRef.current += 1;
      const seq = scanSeqRef.current;

      if (rescanTimerRef.current !== null) {
        window.clearTimeout(rescanTimerRef.current);
        rescanTimerRef.current = null;
      }

      if (mountedRef.current) {
        if (isManual) {
          setIsBackgroundScanning(false);
          setIsManualScanning(true);
        } else {
          setIsManualScanning(false);
          setIsBackgroundScanning(true);
        }
      }

      try {
        if (forceReloadDict) {
          manualReloadCountRef.current += 1;
        }
        try {
          await ensureSpellcheckReady({
            forceReload: forceReloadDict,
            withRealtime: true,
            session: sessionRef.current
          });
        } finally {
          if (forceReloadDict) {
            manualReloadCountRef.current = Math.max(
              0,
              manualReloadCountRef.current - 1
            );
          }
        }

        if (!mountedRef.current || scanSeqRef.current !== seq) {
          return;
        }

        const scanRes = await scanMemosForSpelling(memosRef.current, {
          includeDari: isSuperAdmin,
          tajukDrafts: tajukDraftsRef.current,
          dariDrafts: dariDraftsRef.current,
          processedTajuk: processedTajukRef.current,
          processedDari: processedDariRef.current,
          shouldCancel: () => !mountedRef.current || scanSeqRef.current !== seq
        });

        if (!scanRes || !mountedRef.current || scanSeqRef.current !== seq) {
          return;
        }

        hasCompletedScanRef.current = true;
        setHasCompletedScan(true);
        setTajukResults(scanRes.tajuk || []);
        setDariResults(isSuperAdmin ? scanRes.dari || [] : []);
      } finally {
        if (mountedRef.current && scanSeqRef.current === seq) {
          setIsManualScanning(false);
          setIsBackgroundScanning(false);
        }
      }
    },
    [isAdmin, dbConnected, isSuperAdmin]
  );

  const scheduleScan = useCallback(
    (forceReloadDict = false, delayMs = RESCAN_DEBOUNCE_MS, manual = false) => {
      if (rescanTimerRef.current !== null) {
        window.clearTimeout(rescanTimerRef.current);
      }
      rescanTimerRef.current = window.setTimeout(() => {
        rescanTimerRef.current = null;
        if (mountedRef.current) {
          runScan({ forceReloadDict, manual });
        }
      }, delayMs);
    },
    [runScan]
  );

  useEffect(() => {
    if (!isAdmin) {
      return undefined;
    }

    const unsubscribe = subscribeSpellcheckUpdates((detail) => {
      if (
        mountedRef.current &&
        dbConnected &&
        manualReloadCountRef.current === 0 &&
        detail?.engineChanged !== false
      ) {
        scheduleScan(
          false,
          isActiveRef.current ? RESCAN_DEBOUNCE_MS : RESCAN_DEBOUNCE_MS * 2
        );
      }
    });

    if (dbConnected) {
      startSpellcheckRealtime();
    }

    return () => {
      unsubscribe();
    };
  }, [isAdmin, dbConnected, scheduleScan]);

  useEffect(() => {
    if (!isAdmin || !dbConnected) {
      return;
    }

    const list = Array.isArray(memos) ? memos : [];
    for (let i = 0; i < list.length; i += 1) {
      const m = list[i];
      if (!m || m.id === undefined || m.id === null) continue;
      if (tajukDraftsRef.current.has(m.id)) {
        const dbTitle = normalizeTextUpper(m.tajuk_program);
        const draftTitle = normalizeTextUpper(tajukDraftsRef.current.get(m.id));
        if (dbTitle === draftTitle) {
          tajukDraftsRef.current.delete(m.id);
        }
      }
      if (dariDraftsRef.current.has(m.id)) {
        const dbDari = normalizeTextUpper(m.dari);
        const draftDari = normalizeTextUpper(dariDraftsRef.current.get(m.id));
        if (dbDari === draftDari) {
          dariDraftsRef.current.delete(m.id);
        }
      }
    }

    if (!hasCompletedScanRef.current) {
      runScan({ forceReloadDict: false, manual: false });
      return;
    }

    scheduleScan(
      false,
      isActiveRef.current ? RESCAN_DEBOUNCE_MS : RESCAN_DEBOUNCE_MS * 2
    );
  }, [isAdmin, dbConnected, isSuperAdmin, memos, runScan, scheduleScan]);

  useEffect(() => {
    if (fullEditMemoId === null) {
      return undefined;
    }
    const timerId = window.setTimeout(() => {
      setDebouncedEditState({ text: fullEditText, caret: fullEditCaret });
    }, AUTOCOMPLETE_DEBOUNCE_MS);
    return () => window.clearTimeout(timerId);
  }, [fullEditMemoId, fullEditText, fullEditCaret]);

  useEffect(() => {
    if (activeInlineDictKey === null) {
      return undefined;
    }
    const frameId = window.requestAnimationFrame(() => {
      const el = inlineDictInputRef.current;
      if (el) {
        el.focus();
        if (typeof el.select === 'function') {
          el.select();
        }
      }
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeInlineDictKey]);

  const visibleTajukCount = useMemo(
    () => countVisibleIssueMemos(tajukResults, ignoredWords),
    [tajukResults, ignoredWords]
  );

  const visibleDariCount = useMemo(
    () => countVisibleIssueMemos(dariResults, ignoredWords),
    [dariResults, ignoredWords]
  );

  useEffect(() => {
    if (!hasCompletedScan) {
      return;
    }
    if (typeof onIssueCountChangeRef.current === 'function') {
      const dariVal = isSuperAdmin ? visibleDariCount : 0;
      onIssueCountChangeRef.current({
        tajuk: visibleTajukCount,
        dari: dariVal,
        total: visibleTajukCount + dariVal
      });
    }
  }, [hasCompletedScan, visibleTajukCount, visibleDariCount, isSuperAdmin]);

  const activeResults = activeScope === 'DARI' ? dariResults : tajukResults;

  const visibleResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const output = [];

    for (let i = 0; i < activeResults.length; i += 1) {
      const item = activeResults[i];
      const visibleIssues = (item.issues || []).filter(
        (iss) => !ignoredWords.has(iss.word)
      );
      if (visibleIssues.length === 0) {
        continue;
      }

      if (q) {
        const hay = [
          item.currentTitle,
          item.memo?.no_rujukan,
          item.memo?.dari,
          item.memo?.tajuk_program,
          item.memo?.sektor,
          item.memo?.unit,
          ...visibleIssues.map((iss) => iss.word)
        ]
          .map((v) => String(v || '').toLowerCase())
          .join(' ');
        if (!hay.includes(q)) {
          continue;
        }
      }

      const displayIssues =
        filterMode === 'ALL'
          ? visibleIssues
          : visibleIssues.filter((iss) => matchesFilterMode(iss, filterMode));

      if (displayIssues.length === 0) {
        continue;
      }

      const hasDisplayHighConfidence = displayIssues.some(
        (iss) =>
          Array.isArray(iss.suggestions) &&
          iss.suggestions.length > 0 &&
          iss.suggestions[0].confidence === 'HIGH'
      );

      output.push({
        ...item,
        visibleIssues,
        displayIssues,
        hasDisplayHighConfidence
      });
    }

    return output;
  }, [activeResults, ignoredWords, searchQuery, filterMode]);

  const totalSuspectedWords = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < visibleResults.length; i += 1) {
      sum += visibleResults[i].displayIssues.length;
    }
    return sum;
  }, [visibleResults]);

  const bulkCandidates = useMemo(
    () =>
      visibleResults
        .filter((item) => item.hasDisplayHighConfidence)
        .map((item) => ({
          ...item,
          issues: item.displayIssues
        })),
    [visibleResults]
  );

  const totalPages = Math.max(1, Math.ceil(visibleResults.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedResults = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return visibleResults.slice(start, start + PAGE_SIZE);
  }, [visibleResults, safePage]);

  const editorAnalysis = useMemo(() => {
    if (fullEditMemoId === null || !debouncedEditState.text.trim()) {
      return { activeCtx: null, completions: [], issues: [], segments: [] };
    }
    const activeCtx = getActiveWordContextAtCursor(
      debouncedEditState.text,
      debouncedEditState.caret
    );
    const completions =
      fullEditFocused && activeCtx.upperWord.length >= 2
        ? suggestSpellCompletions(activeCtx.upperWord, 8)
        : [];
    const rawIssues = analyzeSpellText(debouncedEditState.text, {
      preserveOriginalCase: false
    });
    const isCaretAtWordEnd =
      fullEditFocused &&
      activeCtx.caretPos === activeCtx.end &&
      activeCtx.upperWord.length >= 2;
    const issues = rawIssues.filter((iss) => {
      if (ignoredWords.has(iss.word)) return false;
      if (
        isCaretAtWordEnd &&
        completions.length > 0 &&
        iss.start === activeCtx.start &&
        iss.end === activeCtx.end
      ) {
        return false;
      }
      return true;
    });
    const segments =
      issues.length > 0 ? splitTextByIssues(debouncedEditState.text, issues) : [];
    return { activeCtx, completions, issues, segments };
  }, [fullEditMemoId, debouncedEditState, fullEditFocused, ignoredWords]);

  const syncMemoInState = useCallback(
    (memoId, value, remainingIssues, targetScope, updatedRow = null) => {
      const isDari = targetScope === 'DARI';
      const draftsMap = isDari ? dariDraftsRef.current : tajukDraftsRef.current;
      const processedMap = isDari ? processedDariRef.current : processedTajukRef.current;
      const setResults = isDari ? setDariResults : setTajukResults;

      if (remainingIssues.length === 0) {
        draftsMap.delete(memoId);
        processedMap.set(memoId, value);
      } else {
        draftsMap.set(memoId, value);
        processedMap.delete(memoId);
      }

      setResults((prev) =>
        prev
          .map((item) => {
            if (item.memo?.id !== memoId) return item;
            const hasHigh = remainingIssues.some(
              (iss) => iss.suggestions?.[0]?.confidence === 'HIGH'
            );
            const nextMemo = updatedRow
              ? { ...item.memo, ...updatedRow }
              : {
                  ...item.memo,
                  [isDari ? 'dari' : 'tajuk_program']: value
                };
            return {
              ...item,
              memo: nextMemo,
              currentTitle: value,
              originalTitle: value,
              issues: remainingIssues,
              hasHighConfidence: hasHigh
            };
          })
          .filter((item) => item.issues.length > 0)
      );
    },
    []
  );

  const handleCloseInlineDict = () => {
    setActiveInlineDictKey(null);
    setInlineDictValue('');
  };

  const handleOpenInlineDict = (memoId, issue) => {
    const key = buildIssueKey(memoId, issue);
    setActiveInlineDictKey(key);
    setInlineDictValue(String(issue.word || '').trim().toUpperCase());
  };

  const handleSaveField = async (memoId, value, scopeOverride = activeScope, options = {}) => {
    if (!isAdmin || !dbConnected || !isDbConnected()) {
      showError('Tiada sambungan langsung ke pangkalan data.');
      return false;
    }
    if (savingMemoId !== null || isBulkFixing) return false;

    const targetScope = getEffectiveSpellScope(scopeOverride, sessionRef.current);
    const targetMeta = getSpellcheckScopeMeta(targetScope, sessionRef.current);

    let needsFallbackRefresh = false;
    setSavingMemoId(memoId);
    try {
      const existingMemo =
        options.existingMemo ||
        (Array.isArray(memosRef.current)
          ? memosRef.current.find((m) => m && String(m.id) === String(memoId))
          : null);
      const res = await updateMemoSpellField(
        memoId,
        targetScope,
        value,
        sessionRef.current,
        { existingMemo }
      );
      syncMemoInState(
        memoId,
        res.value,
        res.remainingIssues,
        targetScope,
        res.updatedRow
      );
      if (res.updatedRow && typeof onPatchMemosRef.current === 'function') {
        onPatchMemosRef.current(res.updatedRow);
      } else if (typeof onRefresh === 'function') {
        needsFallbackRefresh = true;
      }
      if (
        mountedRef.current &&
        fullEditMemoId === memoId &&
        res.remainingIssues.length === 0
      ) {
        setFullEditMemoId(null);
        setFullEditText('');
      }
      if (!options.silentToast) {
        showSuccess(`${targetMeta.label} berjaya dikemaskini.`);
      }
      if (mountedRef.current) {
        setSavingMemoId(null);
      }
      if (needsFallbackRefresh && typeof onRefresh === 'function') {
        Promise.resolve(onRefresh()).catch(() => {});
      }
      return true;
    } catch (err) {
      showError(err?.message || 'Gagal menyimpan kemaskini ejaan.');
      return false;
    } finally {
      if (mountedRef.current) setSavingMemoId(null);
    }
  };

  const handleInlineSuggestion = async (item, issue, suggestionWord) => {
    const targetScope = activeScope;
    const kataSalah = normalizeSpellPhrase(issue.word);
    const kataBetul = normalizeSpellPhrase(suggestionWord);
    const { text: updated } = applyReplacementToText(
      item.currentTitle,
      issue.start,
      issue.end,
      suggestionWord,
      false
    );
    const saved = await handleSaveField(item.memo.id, updated, targetScope, {
      existingMemo: item.memo
    });
    if (saved && kataSalah && kataBetul && kataSalah !== kataBetul) {
      addCustomCorrection(kataSalah, kataBetul, sessionRef.current).catch(() => {});
    }
  };

  const handleConfirmInlineDict = async (item, issue) => {
    if (!isAdmin || !dbConnected || !isDbConnected()) {
      showError('Tiada sambungan langsung ke pangkalan data.');
      return;
    }
    if (isSavingInlineDict || savingMemoId !== null || isBulkFixing) {
      return;
    }

    const origWord = normalizeSpellPhrase(issue.word);
    const targetValue = normalizeSpellPhrase(inlineDictValue);

    if (targetValue.length < 2) {
      showError('Sila masukkan sekurang-kurangnya 2 aksara untuk direkodkan ke kamus.');
      inlineDictInputRef.current?.focus();
      return;
    }

    setIsSavingInlineDict(true);
    try {
      const tokens = targetValue
        .split(/\s+/)
        .map((tok) => normalizeSpellPhrase(tok))
        .filter((tok) => tok.length >= 2);

      if (targetValue === origWord) {
        const addedWords = [];
        let existedCount = 0;

        for (let i = 0; i < tokens.length; i += 1) {
          const tok = tokens[i];
          if (isWordAlreadyInAnyDictionary(tok)) {
            existedCount += 1;
            continue;
          }
          const wordRes = await addCustomWord(tok, sessionRef.current);
          if (wordRes?.inserted) {
            addedWords.push(tok);
          } else {
            existedCount += 1;
          }
        }

        if (!mountedRef.current) return;
        handleCloseInlineDict();

        if (addedWords.length > 0) {
          showSuccess(
            `Berjaya menambah "${addedWords.join(', ')}" ke Kamus Khas.`
          );
        } else {
          showInfo(
            `Semua token (${existedCount}) telah pun wujud dalam kamus.`
          );
        }
        return;
      }

      const addedWords = [];
      let dictErrorMsg = '';
      for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (isWordAlreadyInAnyDictionary(tok)) {
          continue;
        }
        try {
          const wordRes = await addCustomWord(tok, sessionRef.current);
          if (wordRes?.inserted) {
            addedWords.push(tok);
          }
        } catch (wordErr) {
          dictErrorMsg = wordErr?.message || 'Ralat menyimpan perkataan sah.';
        }
      }

      let correctionStatus = 'skipped';
      let existingCorrectionTarget = '';
      try {
        const corrRes = await addCustomCorrection(
          origWord,
          targetValue,
          sessionRef.current
        );
        if (corrRes?.inserted) {
          correctionStatus = 'inserted';
        } else if (corrRes?.alreadyExisted) {
          correctionStatus = corrRes.isConflict ? 'conflict' : 'exists';
          existingCorrectionTarget = corrRes.kata_betul || '';
        }
      } catch (corrErr) {
        correctionStatus = 'failed';
        dictErrorMsg = dictErrorMsg || corrErr?.message || 'Ralat menyimpan pembetulan.';
      }

      const { text: updatedText } = applyReplacementToText(
        item.currentTitle,
        issue.start,
        issue.end,
        targetValue,
        false
      );

      const saved = await handleSaveField(
        item.memo.id,
        updatedText,
        activeScope,
        { silentToast: true, existingMemo: item.memo }
      );

      if (!mountedRef.current) return;
      handleCloseInlineDict();

      if (saved) {
        if (correctionStatus === 'failed' || dictErrorMsg) {
          showWarning(
            `${scopeMeta.label} dikemaskini kepada "${targetValue}", tetapi sebahagian rekod kamus gagal disimpan.`
          );
        } else if (correctionStatus === 'inserted') {
          showSuccess(
            `Pembetulan "${origWord}" -> "${targetValue}" direkodkan ke kamus${
              addedWords.length > 0 ? ` (${addedWords.join(', ')})` : ''
            } & ${scopeMeta.label} dikemaskini.`
          );
        } else if (correctionStatus === 'conflict') {
          showWarning(
            `${scopeMeta.label} dikemaskini kepada "${targetValue}", tetapi rekod kamus sedia ada bagi "${origWord}" kekal dipetakan kepada "${existingCorrectionTarget || targetValue}".`
          );
        } else {
          showSuccess(
            `${scopeMeta.label} dikemaskini kepada "${targetValue}" (pasangan kamus sudah tersedia).`
          );
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        showError(err?.message || 'Gagal merekodkan istilah ke kamus.');
      }
    } finally {
      if (mountedRef.current) {
        setIsSavingInlineDict(false);
      }
    }
  };

  const handleIgnoreWord = (word) => {
    const normalized = String(word || '').trim().toUpperCase();
    if (!normalized) return;
    setIgnoredWords((prev) => {
      const next = new Set(prev);
      next.add(normalized);
      return next;
    });
  };

  const handleBulkFix = async () => {
    if (!isAdmin || !dbConnected || !isDbConnected()) {
      showError('Tiada sambungan langsung ke pangkalan data.');
      return;
    }
    if (
      isBulkFixing ||
      isManualScanning ||
      savingMemoId !== null ||
      isSavingInlineDict ||
      bulkCandidates.length === 0
    ) {
      return;
    }

    const targetScope = activeScope;
    const targetMeta = scopeMeta;
    const candidatesSnapshot = [...bulkCandidates];

    const confirmed = await showConfirm({
      tone: 'warning',
      confirmVariant: 'warning',
      title: 'Sahkan Pembetulan Pukal',
      message: `Sistem akan membetulkan cadangan berkeyakinan tinggi (HIGH) bagi ${candidatesSnapshot.length} rekod ${targetMeta.itemLabel}.`,
      confirmText: 'Teruskan',
      cancelText: 'Batal'
    });
    if (!confirmed || !mountedRef.current || !dbConnected || !isDbConnected()) return;

    if (rescanTimerRef.current !== null) {
      window.clearTimeout(rescanTimerRef.current);
      rescanTimerRef.current = null;
    }
    scanSeqRef.current += 1;
    setIsBackgroundScanning(false);
    setIsBulkFixing(true);
    setBulkProgressText(`Memproses 0/${candidatesSnapshot.length}...`);

    try {
      const res = await applyBulkSpellFieldFixes(
        candidatesSnapshot,
        targetScope,
        sessionRef.current,
        (done, total, id) => {
          if (mountedRef.current) {
            setBulkProgressText(`Memproses ${done}/${total} (ID #${id})...`);
          }
        }
      );

      const patchedRows = [];
      res.updatedItems.forEach((upd) => {
        syncMemoInState(
          upd.id,
          upd.value,
          upd.remainingIssues,
          targetScope,
          upd.updatedRow
        );
        if (upd.updatedRow) {
          patchedRows.push(upd.updatedRow);
        }
      });

      const allUpdatedHaveRows =
        res.updatedItems.length > 0 &&
        patchedRows.length === res.updatedItems.length;
      const canPatchLocally =
        typeof onPatchMemosRef.current === 'function' && patchedRows.length > 0;

      if (canPatchLocally) {
        onPatchMemosRef.current(patchedRows);
      }

      if (res.failCount > 0) {
        showWarning(
          `Selesai: ${res.successCount} dikemaskini, ${res.failCount} gagal.`
        );
      } else if (res.successCount === 0) {
        showInfo('Tiada perubahan baharu diperlukan pada rekod terpilih.');
      } else {
        showSuccess(`Selesai: ${res.successCount} rekod berjaya dibetulkan.`);
      }

      if (
        res.successCount > 0 &&
        (!canPatchLocally || !allUpdatedHaveRows) &&
        typeof onRefresh === 'function'
      ) {
        Promise.resolve(onRefresh()).catch(() => {});
      }
    } catch (err) {
      showError(err?.message || 'Pembetulan pukal gagal.');
    } finally {
      if (mountedRef.current) {
        setIsBulkFixing(false);
        setBulkProgressText('');
      }
    }
  };

  const handleApplyEditorReplacement = (startIdx, endIdx, word, appendSpace) => {
    const { text: nextText, caret: nextCaret } = applyReplacementToText(
      fullEditText,
      startIdx,
      endIdx,
      word,
      appendSpace
    );
    setFullEditText(nextText);
    setFullEditCaret(nextCaret);
    setDebouncedEditState({ text: nextText, caret: nextCaret });
    window.requestAnimationFrame(() => {
      const el = fullEditInputRef.current;
      if (el && typeof el.setSelectionRange === 'function') {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  if (!isAdmin) {
    return (
      <section className={embedded ? 'p-4' : 'p-6 sm:p-10'}>
        <EmptyState
          icon={BookOpen}
          tone="warning"
          title="Akses Pentadbir Diperlukan"
          description="Tab Imbasan Ejaan Pukal hanya tersedia untuk akaun ADMIN atau SUPER ADMIN."
          action={
            typeof onBack === 'function' && (
              <button
                type="button"
                onClick={onBack}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white transition-colors duration-150 cursor-pointer"
              >
                Kembali ke Menu Utama
              </button>
            )
          }
        />
      </section>
    );
  }

  const WrapperTag = embedded ? 'div' : 'section';
  const wrapperClass = embedded ? 'space-y-4' : 'p-5 sm:p-8 space-y-6';

  return (
    <WrapperTag className={wrapperClass}>
      {!embedded ? (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-700 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
              Audit Linguistik • BM &amp; EN
            </p>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
              Semak Ejaan Tajuk &amp; Imbasan Pukal
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!dbConnected || isBulkFixing}
              onClick={() => setDictModalOpen(true)}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <BookOpen className="w-4 h-4" aria-hidden="true" />
              <span>Kamus Khas</span>
            </button>
            <button
              type="button"
              disabled={isManualScanning || isBulkFixing || !dbConnected}
              onClick={() => runScan({ forceReloadDict: true, manual: true })}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isManualScanning ? 'animate-spin motion-reduce:animate-none' : ''}`}
                aria-hidden="true"
              />
              <span>Imbas Semula</span>
            </button>
            {typeof onBack === 'function' && (
              <button
                type="button"
                disabled={isBulkFixing}
                onClick={onBack}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Kembali</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
              Semak Ejaan Tajuk &amp; Audit Linguistik (BM / EN)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Auto-rekod pembetulan ejaan dan tambah istilah khas terus ke pangkalan data.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!dbConnected || isBulkFixing}
              onClick={() => setDictModalOpen(true)}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <BookOpen className="w-4 h-4" aria-hidden="true" />
              <span>Kamus Khas</span>
            </button>
            <button
              type="button"
              disabled={isManualScanning || isBulkFixing || !dbConnected}
              onClick={() => runScan({ forceReloadDict: true, manual: true })}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isManualScanning ? 'animate-spin motion-reduce:animate-none' : ''}`}
                aria-hidden="true"
              />
              <span>Imbas Semula</span>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 tabular-nums">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-red-900/70 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-red-700 dark:text-red-300">
            <span>Rekod Perlu Semakan</span>
            <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-red-700 dark:text-red-300 mt-1.5">
            {visibleResults.length}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-200 dark:border-amber-900/70 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-amber-800 dark:text-amber-300">
            <span>Jumlah Perkataan Disyaki</span>
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-amber-800 dark:text-amber-300 mt-1.5">
            {totalSuspectedWords}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-emerald-200 dark:border-emerald-900/70 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <span>Sedia Baiki Automatik</span>
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1.5">
            {bulkCandidates.length}
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-3 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBulkFixing}
              onClick={() => {
                setScope('TAJUK');
                setCurrentPage(1);
                setFullEditMemoId(null);
                handleCloseInlineDict();
              }}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer tabular-nums disabled:opacity-50 ${
                activeScope === 'TAJUK'
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <span>Tajuk Surat</span>
              <span
                className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-[10px] font-extrabold ${
                  visibleTajukCount > 0
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-300/70 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                }`}
              >
                {visibleTajukCount}
              </span>
            </button>

            {isSuperAdmin && (
              <button
                type="button"
                disabled={isBulkFixing}
                onClick={() => {
                  setScope('DARI');
                  setCurrentPage(1);
                  setFullEditMemoId(null);
                  handleCloseInlineDict();
                }}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer tabular-nums disabled:opacity-50 ${
                  activeScope === 'DARI'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <span>Daripada Siapa</span>
                <span
                  className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-[10px] font-extrabold ${
                    visibleDariCount > 0
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-300/70 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                  }`}
                >
                  {visibleDariCount}
                </span>
              </button>
            )}

            <select
              aria-label="Tapis bahasa atau keyakinan cadangan"
              value={filterMode}
              disabled={isBulkFixing}
              onChange={(e) => {
                setFilterMode(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 disabled:opacity-50"
            >
              <option value="ALL">Semua Bahasa &amp; Tahap (ALL)</option>
              <option value="BM">Bahasa Melayu (BM)</option>
              <option value="EN">Bahasa Inggeris (EN)</option>
              <option value="HIGH">Keyakinan Tinggi (HIGH)</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-64">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Cari rekod dalam imbasan ejaan"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari rujukan, tajuk, sektor..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              disabled={
                isBulkFixing ||
                isManualScanning ||
                savingMemoId !== null ||
                isSavingInlineDict ||
                !dbConnected ||
                bulkCandidates.length === 0
              }
              onClick={handleBulkFix}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white transition-colors duration-150 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 tabular-nums"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>
                {isBulkFixing
                  ? bulkProgressText || 'Memproses...'
                  : `Betul Pukal (${bulkCandidates.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {fullEditMemoId !== null && (
        <div className="bg-teal-50/90 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-teal-800 dark:text-teal-200 tabular-nums">
              {scopeMeta.fullEditBtnLabel} — Rekod #{fullEditMemoId}
            </h3>
            <button
              type="button"
              disabled={savingMemoId === fullEditMemoId}
              onClick={() => setFullEditMemoId(null)}
              aria-label="Tutup penyunting penuh"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors duration-150 cursor-pointer disabled:opacity-40"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <label htmlFor={`${baseId}-full-edit`} className="sr-only">
            {scopeMeta.label}
          </label>
          <textarea
            ref={fullEditInputRef}
            id={`${baseId}-full-edit`}
            rows={3}
            disabled={savingMemoId === fullEditMemoId || isBulkFixing}
            value={fullEditText}
            onFocus={(e) => {
              setFullEditFocused(true);
              setFullEditCaret(e.target.selectionStart ?? fullEditText.length);
            }}
            onBlur={() => setFullEditFocused(false)}
            onClick={(e) =>
              setFullEditCaret(e.target.selectionStart ?? fullEditText.length)
            }
            onKeyUp={(e) =>
              setFullEditCaret(e.target.selectionStart ?? fullEditText.length)
            }
            onChange={(e) => {
              setFullEditText(e.target.value);
              setFullEditCaret(e.target.selectionStart ?? e.target.value.length);
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 uppercase-input text-sm font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 transition-colors duration-150 disabled:opacity-60"
          />

          {editorAnalysis.completions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-teal-800 dark:text-teal-300 mr-1">
                Autolengkap:
              </span>
              {editorAnalysis.completions.map((word) => (
                <button
                  key={word}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    handleApplyEditorReplacement(
                      editorAnalysis.activeCtx.start,
                      editorAnalysis.activeCtx.end,
                      word,
                      true
                    )
                  }
                  className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-teal-700 text-teal-800 hover:text-white dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-teal-700 dark:hover:text-white border border-teal-300 dark:border-teal-700 transition-colors duration-150 cursor-pointer"
                >
                  {word}
                </button>
              ))}
            </div>
          )}

          {editorAnalysis.segments.length > 0 && (
            <div className="text-xs font-semibold bg-white dark:bg-slate-900 p-3 rounded-xl border border-amber-200 dark:border-amber-800 leading-relaxed break-words uppercase">
              {editorAnalysis.segments.map((seg) =>
                seg.isIssue ? (
                  <span
                    key={seg.key}
                    className="inline-block bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-200 font-extrabold px-1 py-0.5 rounded border border-red-300 dark:border-red-800 underline decoration-wavy decoration-red-500 mx-0.5"
                  >
                    {seg.text}
                  </span>
                ) : (
                  <span key={seg.key}>{seg.text}</span>
                )
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={savingMemoId === fullEditMemoId}
              onClick={() => setFullEditMemoId(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={savingMemoId === fullEditMemoId || isBulkFixing || !dbConnected}
              onClick={() => handleSaveField(fullEditMemoId, fullEditText, activeScope)}
              className="min-h-[44px] px-5 py-2 rounded-xl text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white transition-colors duration-150 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {savingMemoId === fullEditMemoId ? (
                <Loader2
                  className="w-4 h-4 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <Save className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{scopeMeta.saveBtnLabel}</span>
            </button>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        {pagedResults.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            tone="success"
            title={
              isManualScanning || isBusyInitialScan
                ? 'Sedang mengimbas rekod memo...'
                : 'Tiada isu ejaan dikesan.'
            }
            description={
              isManualScanning || isBusyInitialScan
                ? 'Sila tunggu sebentar sementara enjin menganalisis rekod.'
                : scopeMeta.cleanMsg
            }
          />
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[960px]">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-3 w-40">Rujukan &amp; Tarikh</th>
                  <th className="p-3 min-w-[260px]">{scopeMeta.label} (Sorotan Ejaan)</th>
                  <th className="p-3 min-w-[340px]">Perkataan Disyaki &amp; Pembetulan</th>
                  <th className="p-3 w-40 text-center">Surat &amp; Sunting</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                {pagedResults.map((item) => {
                  const memo = item.memo;
                  const isSaving = savingMemoId === memo.id;
                  const isRowLocked =
                    isSaving || isBulkFixing || isSavingInlineDict || !dbConnected;
                  const highlightedSegments = splitTextByIssues(
                    item.currentTitle,
                    item.displayIssues
                  );
                  const hasSafeFile = isSafeHttpUrl(memo.file_url);

                  return (
                    <tr
                      key={memo.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top"
                    >
                      <td className="p-3 tabular-nums space-y-1">
                        <div className="font-mono font-bold text-slate-500 dark:text-slate-400">
                          #{memo.id}
                        </div>
                        <div className="font-extrabold text-teal-700 dark:text-teal-300 break-words">
                          {memo.no_rujukan || 'TIADA RUJUKAN'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDateMY(memo.tarikh_terima)}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 break-words">
                          {stripSektorCode(memo.sektor) || '-'}
                        </div>
                      </td>

                      <td className="p-3 space-y-2 max-w-md">
                        <div className="text-sm font-bold text-slate-800 dark:text-slate-100 leading-relaxed break-words uppercase">
                          {highlightedSegments.map((seg) =>
                            seg.isIssue ? (
                              <span
                                key={seg.key}
                                className="inline-block bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-200 font-extrabold px-1 py-0.5 rounded border border-red-300 dark:border-red-800 underline decoration-wavy decoration-red-500 mx-0.5"
                              >
                                {seg.text}
                              </span>
                            ) : (
                              <span key={seg.key}>{seg.text}</span>
                            )
                          )}
                        </div>

                        {activeScope === 'DARI' && memo.tajuk_program && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 break-words">
                            <strong className="text-slate-700 dark:text-slate-200">
                              Perkara:
                            </strong>{' '}
                            {memo.tajuk_program}
                          </p>
                        )}
                      </td>

                      <td className="p-3 space-y-2">
                        {item.displayIssues.map((iss, idx) => {
                          const issueKey = buildIssueKey(memo.id, iss);
                          const isInlineOpen = activeInlineDictKey === issueKey;
                          const inputId = `${baseId}-dict-${memo.id}-${idx}`;

                          return (
                            <div
                              key={issueKey}
                              className="bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 rounded-xl p-2.5 space-y-2"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <AlertTriangle
                                  className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="text-xs font-extrabold text-red-700 dark:text-red-300">
                                  {iss.word} ({iss.lang})
                                </span>

                                {(iss.suggestions || []).map((sug) => (
                                  <button
                                    key={sug.word}
                                    type="button"
                                    disabled={isRowLocked || savingMemoId !== null}
                                    onClick={() =>
                                      handleInlineSuggestion(item, iss, sug.word)
                                    }
                                    className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors duration-150 cursor-pointer disabled:opacity-40 ${
                                      sug.confidence === 'HIGH'
                                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                        : 'bg-white hover:bg-teal-50 text-teal-800 dark:bg-slate-900 dark:hover:bg-teal-950/60 dark:text-teal-300 border border-teal-300 dark:border-teal-700'
                                    }`}
                                  >
                                    {sug.word}
                                  </button>
                                ))}

                                <div className="ml-auto flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isRowLocked}
                                    onClick={() =>
                                      isInlineOpen
                                        ? handleCloseInlineDict()
                                        : handleOpenInlineDict(memo.id, iss)
                                    }
                                    className="min-h-[44px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:hover:bg-teal-900/70 dark:text-teal-300 border border-teal-200 dark:border-teal-800 transition-colors duration-150 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                  >
                                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Kamus</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isSavingInlineDict}
                                    onClick={() => handleIgnoreWord(iss.word)}
                                    className="min-h-[44px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-300 border border-slate-300 dark:border-slate-700 cursor-pointer disabled:opacity-40"
                                  >
                                    Abaikan
                                  </button>
                                </div>
                              </div>

                              {isInlineOpen && (
                                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-200/70 dark:border-amber-800/50">
                                  <label htmlFor={inputId} className="sr-only">
                                    Rekod istilah atau pembetulan bagi {iss.word}
                                  </label>
                                  <input
                                    ref={inlineDictInputRef}
                                    id={inputId}
                                    type="text"
                                    value={inlineDictValue}
                                    disabled={isSavingInlineDict}
                                    onChange={(e) => setInlineDictValue(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleConfirmInlineDict(item, iss);
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        handleCloseInlineDict();
                                      }
                                    }}
                                    placeholder="Taip perkataan sah / pembetulan..."
                                    className="flex-1 min-w-[160px] min-h-[44px] px-3 py-1.5 rounded-lg border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 uppercase-input text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400"
                                  />
                                  <button
                                    type="button"
                                    disabled={isSavingInlineDict || !inlineDictValue.trim()}
                                    onClick={() => handleConfirmInlineDict(item, iss)}
                                    className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                  >
                                    {isSavingInlineDict && (
                                      <Loader2
                                        className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>Rekod</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSavingInlineDict}
                                    onClick={handleCloseInlineDict}
                                    className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-40"
                                  >
                                    Batal
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </td>

                      <td className="p-3 text-center">
                        <div className="flex flex-col items-stretch gap-2">
                          {hasSafeFile ? (
                            <a
                              href={memo.file_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:hover:bg-teal-900/70 dark:text-teal-300 border border-teal-200 dark:border-teal-800 transition-colors duration-150 inline-flex items-center justify-center gap-1.5"
                            >
                              <span>Buka Surat</span>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            </a>
                          ) : (
                            <button
                              type="button"
                              disabled
                              className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500 border border-slate-200 dark:border-slate-700 cursor-not-allowed"
                            >
                              Tiada Fail Surat
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isRowLocked || savingMemoId !== null}
                            onClick={() => {
                              handleCloseInlineDict();
                              setFullEditMemoId(memo.id);
                              setFullEditText(item.currentTitle);
                              setFullEditCaret(item.currentTitle.length);
                              setDebouncedEditState({
                                text: item.currentTitle,
                                caret: item.currentTitle.length
                              });
                              window.requestAnimationFrame(() => {
                                fullEditInputRef.current?.focus();
                              });
                            }}
                            className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Edit3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{scopeMeta.fullEditBtnLabel}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <PaginationBar
          currentPage={safePage}
          totalItems={visibleResults.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="rekod disyaki"
        />
      </div>

      <CustomDictionaryModal
        open={dictModalOpen}
        onClose={() => setDictModalOpen(false)}
        session={session}
      />
    </WrapperTag>
  );
}

export default AdminSpellcheckTab;