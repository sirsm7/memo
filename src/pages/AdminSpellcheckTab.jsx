import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Edit3,
  Loader2,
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
import { formatDateMY, stripSektorCode } from '../lib/formatters.js';
import {
  getActiveWordContextAtCursor,
  splitTextByIssues
} from '../lib/spellcheck/engine.js';
import {
  analyzeSpellText,
  applyBulkSpellFieldFixes,
  ensureSpellcheckReady,
  getEffectiveSpellScope,
  getSpellcheckScopeMeta,
  normalizeSpellScope,
  reloadSpellcheckDictionaries,
  scanMemosForSpelling,
  startSpellcheckRealtime,
  stopSpellcheckRealtime,
  subscribeSpellcheckUpdates,
  suggestSpellCompletions,
  updateMemoSpellField
} from '../lib/spellcheck/service.js';

const PAGE_SIZE = 15;
const AUTOCOMPLETE_DEBOUNCE_MS = 90;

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

export function AdminSpellcheckTab({
  session = null,
  memos = [],
  dbConnected = true,
  onBack = null,
  onRefresh = null
}) {
  const { showAlert, showConfirm } = useDialog();
  const { showError, showSuccess, showWarning } = useToast();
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
  const [isScanning, setIsScanning] = useState(false);
  const [isBulkFixing, setIsBulkFixing] = useState(false);
  const [bulkProgressText, setBulkProgressText] = useState('');

  const [tajukDrafts, setTajukDrafts] = useState(() => new Map());
  const [dariDrafts, setDariDrafts] = useState(() => new Map());
  const [processedTajuk, setProcessedTajuk] = useState(() => new Map());
  const [processedDari, setProcessedDari] = useState(() => new Map());
  const [ignoredWords, setIgnoredWords] = useState(() => new Set());
  const [savingMemoId, setSavingMemoId] = useState(null);

  const [fullEditMemoId, setFullEditMemoId] = useState(null);
  const [fullEditText, setFullEditText] = useState('');
  const [fullEditCaret, setFullEditCaret] = useState(0);
  const [fullEditFocused, setFullEditFocused] = useState(false);
  const [debouncedEditState, setDebouncedEditState] = useState({ text: '', caret: 0 });
  const [dictModalOpen, setDictModalOpen] = useState(false);

  const fullEditInputRef = useRef(null);
  const scanCancelRef = useRef(false);
  const mountedRef = useRef(true);

  const activeScope = getEffectiveSpellScope(scope, session);
  const scopeMeta = getSpellcheckScopeMeta(activeScope, session);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scanCancelRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (!isSuperAdmin && normalizeSpellScope(scope) === 'DARI') {
      setScope('TAJUK');
      setFullEditMemoId(null);
    }
  }, [isSuperAdmin, scope]);

  const runScan = useCallback(
    async (options = {}) => {
      if (!isAdmin || !dbConnected || !isDbConnected()) {
        return;
      }

      const forceReloadDict = Boolean(options.forceReloadDict);
      scanCancelRef.current = true;
      await Promise.resolve();
      scanCancelRef.current = false;

      if (mountedRef.current) {
        setIsScanning(true);
      }

      try {
        await ensureSpellcheckReady({
          forceReload: forceReloadDict,
          withRealtime: true,
          session
        });

        const scanRes = await scanMemosForSpelling(memos, {
          includeDari: isSuperAdmin,
          tajukDrafts,
          dariDrafts,
          processedTajuk,
          processedDari,
          shouldCancel: () => scanCancelRef.current
        });

        if (!scanRes || !mountedRef.current) {
          return;
        }

        setTajukResults(scanRes.tajuk || []);
        setDariResults(scanRes.dari || []);
      } finally {
        if (mountedRef.current) {
          setIsScanning(false);
        }
      }
    },
    [
      isAdmin,
      dbConnected,
      session,
      memos,
      isSuperAdmin,
      tajukDrafts,
      dariDrafts,
      processedTajuk,
      processedDari
    ]
  );

  useEffect(() => {
    if (!isAdmin) {
      return undefined;
    }

    runScan({ forceReloadDict: false });

    const unsubscribe = subscribeSpellcheckUpdates(() => {
      if (mountedRef.current) {
        runScan({ forceReloadDict: false });
      }
    });

    if (dbConnected) {
      startSpellcheckRealtime();
    }

    return () => {
      unsubscribe();
      stopSpellcheckRealtime();
    };
  }, [isAdmin, dbConnected, runScan]);

  useEffect(() => {
    if (fullEditMemoId === null) {
      return undefined;
    }
    const timerId = window.setTimeout(() => {
      setDebouncedEditState({ text: fullEditText, caret: fullEditCaret });
    }, AUTOCOMPLETE_DEBOUNCE_MS);
    return () => window.clearTimeout(timerId);
  }, [fullEditMemoId, fullEditText, fullEditCaret]);

  const activeResults = activeScope === 'DARI' ? dariResults : tajukResults;

  const filteredResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeResults.filter((item) => {
      const visibleIssues = (item.issues || []).filter(
        (iss) => !ignoredWords.has(iss.word)
      );
      if (visibleIssues.length === 0) return false;
      if (filterMode === 'HIGH' && !item.hasHighConfidence) return false;
      if (q) {
        const hay = [
          item.currentTitle,
          item.memo?.no_rujukan,
          item.memo?.dari,
          item.memo?.sektor,
          item.memo?.unit
        ]
          .map((v) => String(v || '').toLowerCase())
          .join(' ');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeResults, ignoredWords, filterMode, searchQuery]);

  const highConfidenceCount = useMemo(
    () => filteredResults.filter((item) => item.hasHighConfidence).length,
    [filteredResults]
  );

  const pagedResults = useMemo(() => {
    const totalPages = Math.max(1, Math.ceil(filteredResults.length / PAGE_SIZE));
    const safePage = Math.min(currentPage, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredResults.slice(start, start + PAGE_SIZE);
  }, [filteredResults, currentPage]);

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
    (memoId, value, remainingIssues) => {
      const isDari = activeScope === 'DARI';
      const setDrafts = isDari ? setDariDrafts : setTajukDrafts;
      const setProcessed = isDari ? setProcessedDari : setProcessedTajuk;
      const setResults = isDari ? setDariResults : setTajukResults;

      setDrafts((prev) => {
        const next = new Map(prev);
        if (remainingIssues.length === 0) {
          next.delete(memoId);
        } else {
          next.set(memoId, value);
        }
        return next;
      });

      setProcessed((prev) => {
        const next = new Map(prev);
        if (remainingIssues.length === 0) {
          next.set(memoId, value);
        } else {
          next.delete(memoId);
        }
        return next;
      });

      setResults((prev) =>
        prev
          .map((item) => {
            if (item.memo?.id !== memoId) return item;
            const hasHigh = remainingIssues.some(
              (iss) => iss.suggestions?.[0]?.confidence === 'HIGH'
            );
            return {
              ...item,
              currentTitle: value,
              originalTitle: value,
              issues: remainingIssues,
              hasHighConfidence: hasHigh
            };
          })
          .filter((item) => item.issues.length > 0)
      );
    },
    [activeScope]
  );

  const handleSaveField = async (memoId, value) => {
    if (savingMemoId !== null) return;
    setSavingMemoId(memoId);
    try {
      const res = await updateMemoSpellField(memoId, activeScope, value, session);
      syncMemoInState(memoId, res.value, res.remainingIssues);
      if (fullEditMemoId === memoId && res.remainingIssues.length === 0) {
        setFullEditMemoId(null);
        setFullEditText('');
      }
      showSuccess(`${scopeMeta.label} berjaya dikemaskini.`);
      if (typeof onRefresh === 'function') {
        await onRefresh();
      }
    } catch (err) {
      showError(err?.message || 'Gagal menyimpan kemaskini ejaan.');
    } finally {
      if (mountedRef.current) setSavingMemoId(null);
    }
  };

  const handleInlineSuggestion = async (item, issue, suggestionWord) => {
    const { text: updated } = applyReplacementToText(
      item.currentTitle,
      issue.start,
      issue.end,
      suggestionWord,
      false
    );
    await handleSaveField(item.memo.id, updated);
  };

  const handleIgnoreWord = (word) => {
    setIgnoredWords((prev) => {
      const next = new Set(prev);
      next.add(String(word || '').toUpperCase());
      return next;
    });
  };

  const handleBulkFix = async () => {
    if (isBulkFixing || highConfidenceCount === 0) return;
    const candidates = filteredResults.filter((item) => item.hasHighConfidence);

    const confirmed = await showConfirm({
      tone: 'warning',
      confirmVariant: 'warning',
      title: 'Sahkan Pembetulan Pukal',
      message: `Sistem akan membetulkan cadangan berkeyakinan tinggi (HIGH) bagi ${candidates.length} rekod ${scopeMeta.itemLabel}.`,
      confirmText: 'Teruskan',
      cancelText: 'Batal'
    });
    if (!confirmed) return;

    setIsBulkFixing(true);
    setBulkProgressText(`Memproses 0/${candidates.length}...`);

    try {
      const res = await applyBulkSpellFieldFixes(
        candidates,
        activeScope,
        session,
        (done, total, id) => {
          if (mountedRef.current) {
            setBulkProgressText(`Memproses ${done}/${total} (ID #${id})...`);
          }
        }
      );

      res.updatedItems.forEach((upd) => {
        syncMemoInState(upd.id, upd.value, upd.remainingIssues);
      });

      if (res.failCount > 0) {
        showWarning(
          `Selesai: ${res.successCount} dikemaskini, ${res.failCount} gagal.`
        );
      } else {
        showSuccess(`Selesai: ${res.successCount} rekod berjaya dibetulkan.`);
      }

      if (typeof onRefresh === 'function') {
        await onRefresh();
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
      <section className="p-6 sm:p-10">
        <EmptyState
          icon={BookOpen}
          tone="warning"
          title="Akses Pentadbir Diperlukan"
          description="Tab Imbasan Ejaan Pukal hanya tersedia untuk akaun ADMIN atau SUPER ADMIN."
        />
      </section>
    );
  }

  return (
    <section className="p-5 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Audit Linguistik • BM &amp; EN
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
            Imbasan Ejaan Pukal Memo
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDictModalOpen(true)}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-4 h-4" aria-hidden="true" />
            <span>Kamus Khas</span>
          </button>
          <button
            type="button"
            disabled={isScanning}
            onClick={() => runScan({ forceReloadDict: true })}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-4 h-4 ${isScanning ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden="true"
            />
            <span>Imbas Semula</span>
          </button>
          {typeof onBack === 'function' && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Kembali</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setScope('TAJUK');
                setCurrentPage(1);
                setFullEditMemoId(null);
              }}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold cursor-pointer tabular-nums ${
                activeScope === 'TAJUK'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              Tajuk Surat ({tajukResults.length})
            </button>
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => {
                  setScope('DARI');
                  setCurrentPage(1);
                  setFullEditMemoId(null);
                }}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold cursor-pointer tabular-nums ${
                  activeScope === 'DARI'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                Daripada Siapa ({dariResults.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFilterMode((prev) => (prev === 'HIGH' ? 'ALL' : 'HIGH'));
                setCurrentPage(1);
              }}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold cursor-pointer tabular-nums ${
                filterMode === 'HIGH'
                  ? 'bg-amber-600 text-white'
                  : 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200 border border-amber-200 dark:border-amber-800'
              }`}
            >
              Keyakinan Tinggi ({highConfidenceCount})
            </button>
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
              disabled={isBulkFixing || highConfidenceCount === 0}
              onClick={handleBulkFix}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 tabular-nums"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>
                {isBulkFixing
                  ? bulkProgressText || 'Memproses...'
                  : `Betul Pukal (${highConfidenceCount})`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {fullEditMemoId !== null && (
        <div className="bg-indigo-50/90 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-indigo-800 dark:text-indigo-200 tabular-nums">
              {scopeMeta.fullEditBtnLabel} — Rekod #{fullEditMemoId}
            </h2>
            <button
              type="button"
              onClick={() => setFullEditMemoId(null)}
              aria-label="Tutup penyunting penuh"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-indigo-100 dark:hover:bg-indigo-900/60 cursor-pointer"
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
            className="w-full px-3.5 py-2.5 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 uppercase-input text-sm font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />

          {editorAnalysis.completions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 mr-1">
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
                  className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold bg-white hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-300 cursor-pointer"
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
                    className="inline-block bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-200 font-extrabold px-1 py-0.5 rounded mx-0.5"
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
              onClick={() => setFullEditMemoId(null)}
              className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={savingMemoId === fullEditMemoId}
              onClick={() => handleSaveField(fullEditMemoId, fullEditText)}
              className="min-h-[40px] px-5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {savingMemoId === fullEditMemoId ? (
                <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Save className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{scopeMeta.saveBtnLabel}</span>
            </button>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {pagedResults.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            tone="success"
            title={isScanning ? 'Sedang mengimbas rekod memo...' : 'Tiada isu ejaan dikesan.'}
            description={
              isScanning
                ? 'Sila tunggu sebentar sementara enjin menganalisis rekod.'
                : scopeMeta.cleanMsg
            }
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pagedResults.map((item) => {
              const memo = item.memo;
              const visibleIssues = (item.issues || []).filter(
                (iss) => !ignoredWords.has(iss.word)
              );
              const isSaving = savingMemoId === memo.id;

              return (
                <article key={memo.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
                        <span className="font-mono font-bold text-slate-500 dark:text-slate-400">
                          #{memo.id}
                        </span>
                        <span className="font-bold text-indigo-600 dark:text-indigo-400">
                          {memo.no_rujukan || 'TIADA RUJUKAN'}
                        </span>
                        <span className="text-slate-400">•</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatDateMY(memo.tarikh_terima)}
                        </span>
                        <span className="text-slate-400">•</span>
                        <span className="text-slate-600 dark:text-slate-300 font-semibold">
                          {stripSektorCode(memo.sektor) || '-'}
                        </span>
                      </div>
                      <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100 break-words">
                        {item.currentTitle}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => {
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
                      className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{scopeMeta.fullEditBtnLabel}</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {visibleIssues.map((iss, idx) => (
                      <div
                        key={`${iss.word}-${iss.start}-${idx}`}
                        className="flex flex-wrap items-center gap-2 bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 rounded-xl px-3 py-2"
                      >
                        <AlertTriangle
                          className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-xs font-extrabold text-red-700 dark:text-red-300">
                          {iss.word} ({iss.lang})
                        </span>

                        {(iss.suggestions || []).map((sug) => (
                          <button
                            key={sug.word}
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleInlineSuggestion(item, iss, sug.word)}
                            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-40 ${
                              sug.confidence === 'HIGH'
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                : 'bg-white hover:bg-indigo-50 text-indigo-700 dark:bg-slate-900 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700'
                            }`}
                          >
                            {sug.word}
                          </button>
                        ))}

                        <button
                          type="button"
                          onClick={() => handleIgnoreWord(iss.word)}
                          className="ml-auto min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-300 border border-slate-300 dark:border-slate-700 cursor-pointer"
                        >
                          Abaikan
                        </button>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <PaginationBar
          currentPage={currentPage}
          totalItems={filteredResults.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="rekod disyaki"
        />
      </div>

      <CustomDictionaryModal
        open={dictModalOpen}
        onClose={() => setDictModalOpen(false)}
        session={session}
        onDictionaryChanged={() => runScan({ forceReloadDict: true })}
      />
    </section>
  );
}

export default AdminSpellcheckTab;