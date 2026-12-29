import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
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
  X,
} from "lucide-react";
import { CustomDictionaryModal } from "../components/CustomDictionaryModal.jsx";
import { useDialog } from "../components/DialogModal.jsx";
import { useToast } from "../components/ToastProvider.jsx";
import { EmptyState, PaginationBar } from "../components/UiPrimitives.jsx";
import { isSuperAdminUser, isSystemAdminUser } from "../lib/auth.js";
import { isDbConnected } from "../lib/config.js";
import {
  formatDateMY,
  isSafeHttpUrl,
  normalizeTextUpper,
  stripSektorCode,
} from "../lib/formatters.js";
import {
  applyCorrectionToScanResults,
  applyValidWordsToScanResults,
  getActiveWordContextAtCursor,
  normalizeSpellPhrase,
  splitTextByIssues,
} from "../lib/spellcheck/engine.js";
import {
  addCustomCorrection,
  addCustomWordsBatch,
  analyzeSpellText,
  applyBulkSpellFieldFixes,
  ensureSpellcheckReady,
  getEffectiveSpellScope,
  getSpellcheckScopeMeta,
  normalizeSpellScope,
  scanMemosForSpelling,
  startSpellcheckRealtime,
  subscribeSpellcheckUpdates,
  suggestSpellCompletions,
  updateMemoSpellField,
} from "../lib/spellcheck/service.js";

const PAGE_SIZE = 20;
const AUTOCOMPLETE_DEBOUNCE_MS = 90;
const RESCAN_DEBOUNCE_MS = 150;

function applyReplacementToText(
  rawText,
  startIdx,
  endIdx,
  replacementWord,
  appendSpace = false,
) {
  const source = String(rawText || "");
  const cleanWord = String(replacementWord || "")
    .trim()
    .toUpperCase();
  if (!source || !cleanWord) {
    return { text: source, caret: source.length };
  }

  const safeStart = Math.max(0, Math.min(Number(startIdx) || 0, source.length));
  const safeEnd = Math.max(
    safeStart,
    Math.min(Number(endIdx) || safeStart, source.length),
  );
  const afterText = source.slice(safeEnd);
  const suffixSpace = appendSpace && !/^\s/.test(afterText) ? " " : "";
  const collapsedPrefix = (
    source.slice(0, safeStart) +
    cleanWord +
    suffixSpace
  ).replace(/\s{2,}/g, " ");
  const collapsedAfter = afterText.replace(/\s{2,}/g, " ");
  const updatedText = (collapsedPrefix + collapsedAfter).replace(
    /\s{2,}/g,
    " ",
  );
  const nextCaret = Math.min(collapsedPrefix.length, updatedText.length);

  return { text: updatedText, caret: nextCaret };
}

function matchesFilterMode(issue, mode) {
  if (!issue) return false;
  if (mode === "ALL") return true;
  const lang = String(issue.lang || "").toUpperCase();
  if (mode === "BM") {
    return lang === "BM" || lang === "BM/EN";
  }
  if (mode === "EN") {
    return lang === "EN" || lang === "BM/EN";
  }
  if (mode === "HIGH") {
    return (
      Array.isArray(issue.suggestions) &&
      issue.suggestions.length > 0 &&
      issue.suggestions[0].confidence === "HIGH"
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

const MAX_INCREMENTAL_MEMOS = 30;

function buildIssueKey(memoId, issue) {
  return `${memoId}-${issue.start}-${issue.word}`;
}

function buildMemosSnapshotMap(memosList) {
  const map = new Map();
  const list = Array.isArray(memosList) ? memosList : [];
  for (let i = 0; i < list.length; i += 1) {
    const m = list[i];
    if (!m || m.id === undefined || m.id === null) continue;
    map.set(String(m.id), {
      tajuk: normalizeTextUpper(m.tajuk_program),
      dari: normalizeTextUpper(m.dari),
      ref: m,
    });
  }
  return map;
}

function buildIncrementalResultItem(memo, normalizedText, issues) {
  const hasHighConfidence = issues.some(
    (iss) =>
      Array.isArray(iss.suggestions) &&
      iss.suggestions.length > 0 &&
      iss.suggestions[0].confidence === "HIGH",
  );
  return {
    memo,
    currentTitle: normalizedText,
    originalTitle: normalizedText,
    issues,
    hasHighConfidence,
  };
}

function patchMemoMetadataInResults(results, memoById) {
  if (!Array.isArray(results) || results.length === 0 || memoById.size === 0) {
    return results;
  }
  let changed = false;
  const next = results.map((item) => {
    const idKey = String(item.memo?.id);
    if (!memoById.has(idKey)) return item;
    const latestMemo = memoById.get(idKey);
    if (item.memo === latestMemo) return item;
    changed = true;
    return { ...item, memo: latestMemo };
  });
  return changed ? next : results;
}

function applyIncrementalFieldPatches(results, removedIds, patches) {
  if (
    !Array.isArray(results) ||
    (removedIds.size === 0 && patches.size === 0)
  ) {
    return results;
  }
  let changed = false;
  const next = [];
  const handled = new Set();

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    const idKey = String(item.memo?.id);
    if (removedIds.has(idKey)) {
      changed = true;
      continue;
    }
    if (patches.has(idKey)) {
      handled.add(idKey);
      changed = true;
      const patch = patches.get(idKey);
      if (patch.issues.length > 0) {
        next.push(
          buildIncrementalResultItem(patch.memo, patch.text, patch.issues),
        );
      }
      continue;
    }
    next.push(item);
  }

  const addedItems = [];
  patches.forEach((patch, idKey) => {
    if (handled.has(idKey) || patch.issues.length === 0) {
      return;
    }
    changed = true;
    addedItems.push(
      buildIncrementalResultItem(patch.memo, patch.text, patch.issues),
    );
  });

  if (!changed) return results;
  return addedItems.length > 0 ? addedItems.concat(next) : next;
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
  onIssueCountChange = null,
}) {
  const { showConfirm } = useDialog();
  const { showError, showInfo, showSuccess, showWarning } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, "");

  const isAdmin = isSystemAdminUser(session);
  const isSuperAdmin = isSuperAdminUser(session);

  const [scope, setScope] = useState("TAJUK");
  const [filterMode, setFilterMode] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const [tajukResults, setTajukResults] = useState([]);
  const [dariResults, setDariResults] = useState([]);
  const [isManualScanning, setIsManualScanning] = useState(false);
  const [isBackgroundScanning, setIsBackgroundScanning] = useState(false);
  const [hasCompletedScan, setHasCompletedScan] = useState(false);
  const [isBulkFixing, setIsBulkFixing] = useState(false);
  const [bulkProgressText, setBulkProgressText] = useState("");

  const isBusyInitialScan =
    !hasCompletedScan && (isManualScanning || isBackgroundScanning);

  const [ignoredWords, setIgnoredWords] = useState(() => new Set());
  const [savingMemoIds, setSavingMemoIds] = useState(() => new Set());

  const [activeInlineDictKey, setActiveInlineDictKey] = useState(null);
  const [inlineDictValue, setInlineDictValue] = useState("");
  const [savingInlineDictKeys, setSavingInlineDictKeys] = useState(
    () => new Set(),
  );

  const isAnySaving = savingMemoIds.size > 0 || savingInlineDictKeys.size > 0;

  const [fullEditMemoId, setFullEditMemoId] = useState(null);
  const [fullEditText, setFullEditText] = useState("");
  const [fullEditCaret, setFullEditCaret] = useState(0);
  const [fullEditFocused, setFullEditFocused] = useState(false);
  const [debouncedEditState, setDebouncedEditState] = useState({
    text: "",
    caret: 0,
  });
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
  const savingMemoIdsRef = useRef(new Set());
  const savingInlineDictKeysRef = useRef(new Set());
  const activeInlineDictKeyRef = useRef(null);
  const fullEditMemoIdRef = useRef(null);
  const dictModalOpenRef = useRef(false);
  const prevMemosSnapshotRef = useRef(new Map());
  const prevIncludeDariRef = useRef(isSuperAdmin);

  memosRef.current = memos;
  sessionRef.current = session;
  isActiveRef.current = isActive;
  onPatchMemosRef.current = onPatchMemos;
  onIssueCountChangeRef.current = onIssueCountChange;
  activeInlineDictKeyRef.current = activeInlineDictKey;
  fullEditMemoIdRef.current = fullEditMemoId;
  dictModalOpenRef.current = dictModalOpen;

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
    if (!isSuperAdmin && normalizeSpellScope(scope) === "DARI") {
      setScope("TAJUK");
      setFullEditMemoId(null);
      activeInlineDictKeyRef.current = null;
      setActiveInlineDictKey(null);
      setInlineDictValue("");
    }
  }, [isSuperAdmin, scope]);

  const addSavingMemoId = useCallback((id) => {
    savingMemoIdsRef.current.add(id);
    setSavingMemoIds(new Set(savingMemoIdsRef.current));
  }, []);

  const removeSavingMemoId = useCallback((id) => {
    if (!savingMemoIdsRef.current.delete(id)) return;
    setSavingMemoIds(new Set(savingMemoIdsRef.current));
  }, []);

  const addSavingInlineDictKey = useCallback((key) => {
    savingInlineDictKeysRef.current.add(key);
    setSavingInlineDictKeys(new Set(savingInlineDictKeysRef.current));
  }, []);

  const removeSavingInlineDictKey = useCallback((key) => {
    if (!savingInlineDictKeysRef.current.delete(key)) return;
    setSavingInlineDictKeys(new Set(savingInlineDictKeysRef.current));
  }, []);

  const applyValidWordsLocal = useCallback((terms) => {
    if (!Array.isArray(terms) || terms.length === 0) return;
    setTajukResults((prev) => applyValidWordsToScanResults(prev, terms));
    setDariResults((prev) => applyValidWordsToScanResults(prev, terms));
  }, []);

  const applyCorrectionLocal = useCallback((kataSalah, kataBetul) => {
    if (!kataSalah || !kataBetul) return;
    setTajukResults((prev) =>
      applyCorrectionToScanResults(prev, kataSalah, kataBetul),
    );
    setDariResults((prev) =>
      applyCorrectionToScanResults(prev, kataSalah, kataBetul),
    );
  }, []);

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
            session: sessionRef.current,
          });
        } finally {
          if (forceReloadDict) {
            manualReloadCountRef.current = Math.max(
              0,
              manualReloadCountRef.current - 1,
            );
          }
        }

        if (!mountedRef.current || scanSeqRef.current !== seq) {
          return;
        }

        const memosSnapshot = Array.isArray(memosRef.current)
          ? memosRef.current
          : [];
        const scanRes = await scanMemosForSpelling(memosSnapshot, {
          includeDari: isSuperAdmin,
          tajukDrafts: tajukDraftsRef.current,
          dariDrafts: dariDraftsRef.current,
          processedTajuk: processedTajukRef.current,
          processedDari: processedDariRef.current,
          shouldCancel: () => !mountedRef.current || scanSeqRef.current !== seq,
        });

        if (!scanRes || !mountedRef.current || scanSeqRef.current !== seq) {
          return;
        }

        const latestList =
          memosRef.current !== memosSnapshot && Array.isArray(memosRef.current)
            ? memosRef.current
            : null;
        const latestMap = latestList ? buildMemosSnapshotMap(latestList) : null;

        const reconcileItems = (
          rawItems,
          draftsMap,
          processedMap,
          fieldKey,
        ) => {
          const items = Array.isArray(rawItems) ? rawItems : [];
          const out = [];
          for (let i = 0; i < items.length; i += 1) {
            const item = items[i];
            const id = item.memo?.id;
            const idKey = String(id);
            const latestEntry = latestMap ? latestMap.get(idKey) : null;
            if (latestMap && !latestEntry) {
              continue;
            }
            if (draftsMap.has(id)) {
              const draftVal = normalizeTextUpper(draftsMap.get(id));
              if (draftVal && draftVal !== item.currentTitle) {
                const reIssues = analyzeSpellText(draftVal, {
                  preserveOriginalCase: false,
                });
                if (reIssues.length > 0) {
                  out.push(
                    buildIncrementalResultItem(
                      latestEntry ? latestEntry.ref : item.memo,
                      draftVal,
                      reIssues,
                    ),
                  );
                }
                continue;
              }
            }
            const compareTitle = latestEntry
              ? latestEntry[fieldKey]
              : item.originalTitle;
            if (
              processedMap.has(id) &&
              processedMap.get(id) === compareTitle &&
              !draftsMap.has(id)
            ) {
              continue;
            }
            out.push(item);
          }
          return out;
        };

        prevMemosSnapshotRef.current = buildMemosSnapshotMap(memosSnapshot);
        prevIncludeDariRef.current = isSuperAdmin;
        hasCompletedScanRef.current = true;
        setHasCompletedScan(true);
        setTajukResults(
          reconcileItems(
            scanRes.tajuk,
            tajukDraftsRef.current,
            processedTajukRef.current,
            "tajuk",
          ),
        );
        setDariResults(
          isSuperAdmin
            ? reconcileItems(
                scanRes.dari,
                dariDraftsRef.current,
                processedDariRef.current,
                "dari",
              )
            : [],
        );
      } finally {
        if (mountedRef.current && scanSeqRef.current === seq) {
          setIsManualScanning(false);
          setIsBackgroundScanning(false);
        }
      }
    },
    [isAdmin, dbConnected, isSuperAdmin],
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
    [runScan],
  );

  useEffect(() => {
    if (!isAdmin) {
      return undefined;
    }

    const unsubscribe = subscribeSpellcheckUpdates((detail) => {
      if (
        !mountedRef.current ||
        !dbConnected ||
        manualReloadCountRef.current > 0 ||
        detail?.engineChanged === false
      ) {
        return;
      }

      const reason = String(detail?.reason || "");
      if (
        reason === "word-added" ||
        reason === "words-added" ||
        reason === "word-exists" ||
        reason === "realtime-word-added"
      ) {
        const terms =
          Array.isArray(detail?.words) && detail.words.length > 0
            ? detail.words
            : detail?.word
              ? [detail.word]
              : [];
        if (terms.length > 0) {
          applyValidWordsLocal(terms);
          return;
        }
      }

      if (
        reason === "correction-added" ||
        reason === "correction-exists" ||
        reason === "realtime-correction-added"
      ) {
        const kataSalah = String(detail?.kata_salah || "");
        const kataBetul = String(detail?.kata_betul || "");
        if (kataSalah && kataBetul) {
          applyCorrectionLocal(kataSalah, kataBetul);
          const needsFullScan =
            reason === "realtime-correction-added" ||
            kataSalah.includes(" ") ||
            dictModalOpenRef.current;
          if (!needsFullScan) {
            return;
          }
        }
      }

      scheduleScan(
        false,
        isActiveRef.current ? RESCAN_DEBOUNCE_MS : RESCAN_DEBOUNCE_MS * 2,
      );
    });

    if (dbConnected) {
      startSpellcheckRealtime();
    }

    return () => {
      unsubscribe();
    };
  }, [
    isAdmin,
    dbConnected,
    scheduleScan,
    applyValidWordsLocal,
    applyCorrectionLocal,
  ]);

  useEffect(() => {
    if (!isAdmin || !dbConnected) {
      return;
    }

    const list = Array.isArray(memos) ? memos : [];
    const currentSnapshot = buildMemosSnapshotMap(list);

    if (!hasCompletedScanRef.current) {
      runScan({ forceReloadDict: false, manual: false });
      return;
    }

    if (prevIncludeDariRef.current !== isSuperAdmin) {
      scheduleScan(
        false,
        isActiveRef.current ? RESCAN_DEBOUNCE_MS : RESCAN_DEBOUNCE_MS * 2,
      );
      return;
    }

    const prevSnapshot = prevMemosSnapshotRef.current;
    if (prevSnapshot.size === 0 && list.length > 0) {
      runScan({ forceReloadDict: false, manual: false });
      return;
    }

    const removedIds = new Set();
    prevSnapshot.forEach((prevEntry, idKey) => {
      if (!currentSnapshot.has(idKey)) {
        removedIds.add(idKey);
        const rawId = prevEntry.ref?.id;
        tajukDraftsRef.current.delete(rawId);
        dariDraftsRef.current.delete(rawId);
        processedTajukRef.current.delete(rawId);
        processedDariRef.current.delete(rawId);
      }
    });

    const changedTajukPatches = new Map();
    const changedDariPatches = new Map();
    const metadataUpdatedById = new Map();
    let changedMemoCount = 0;

    for (let i = 0; i < list.length; i += 1) {
      const m = list[i];
      if (!m || m.id === undefined || m.id === null) continue;
      const idKey = String(m.id);
      const currEntry = currentSnapshot.get(idKey);
      const prevEntry = prevSnapshot.get(idKey);

      const tajukChanged = !prevEntry || prevEntry.tajuk !== currEntry.tajuk;
      const dariChanged =
        isSuperAdmin && (!prevEntry || prevEntry.dari !== currEntry.dari);

      if (!tajukChanged && !dariChanged) {
        if (prevEntry && prevEntry.ref !== m) {
          metadataUpdatedById.set(idKey, m);
        }
        continue;
      }

      let matchedLocalTajuk = false;
      if (tajukChanged) {
        if (tajukDraftsRef.current.has(m.id)) {
          const draftTitle = normalizeTextUpper(
            tajukDraftsRef.current.get(m.id),
          );
          if (currEntry.tajuk === draftTitle) {
            tajukDraftsRef.current.delete(m.id);
            matchedLocalTajuk = true;
          }
        }
        if (
          !matchedLocalTajuk &&
          processedTajukRef.current.has(m.id) &&
          processedTajukRef.current.get(m.id) === currEntry.tajuk
        ) {
          matchedLocalTajuk = true;
        }
        if (matchedLocalTajuk) {
          metadataUpdatedById.set(idKey, m);
        }
      }

      let matchedLocalDari = false;
      if (dariChanged) {
        if (dariDraftsRef.current.has(m.id)) {
          const draftDari = normalizeTextUpper(dariDraftsRef.current.get(m.id));
          if (currEntry.dari === draftDari) {
            dariDraftsRef.current.delete(m.id);
            matchedLocalDari = true;
          }
        }
        if (
          !matchedLocalDari &&
          processedDariRef.current.has(m.id) &&
          processedDariRef.current.get(m.id) === currEntry.dari
        ) {
          matchedLocalDari = true;
        }
        if (matchedLocalDari) {
          metadataUpdatedById.set(idKey, m);
        }
      }

      const needsTajukEval = tajukChanged && !matchedLocalTajuk;
      const needsDariEval = dariChanged && !matchedLocalDari;

      if (needsTajukEval || needsDariEval) {
        changedMemoCount += 1;
        if (changedMemoCount > MAX_INCREMENTAL_MEMOS) {
          scheduleScan(
            false,
            isActiveRef.current ? RESCAN_DEBOUNCE_MS : RESCAN_DEBOUNCE_MS * 2,
          );
          return;
        }
        if (needsTajukEval) {
          processedTajukRef.current.delete(m.id);
          tajukDraftsRef.current.delete(m.id);
          const issues = currEntry.tajuk
            ? analyzeSpellText(currEntry.tajuk, { preserveOriginalCase: false })
            : [];
          changedTajukPatches.set(idKey, {
            memo: m,
            text: currEntry.tajuk,
            issues,
          });
        }
        if (needsDariEval) {
          processedDariRef.current.delete(m.id);
          dariDraftsRef.current.delete(m.id);
          const issues = currEntry.dari
            ? analyzeSpellText(currEntry.dari, { preserveOriginalCase: false })
            : [];
          changedDariPatches.set(idKey, {
            memo: m,
            text: currEntry.dari,
            issues,
          });
        }
      }
    }

    prevMemosSnapshotRef.current = currentSnapshot;

    if (
      removedIds.size > 0 ||
      changedTajukPatches.size > 0 ||
      metadataUpdatedById.size > 0
    ) {
      setTajukResults((prev) => {
        let next = applyIncrementalFieldPatches(
          prev,
          removedIds,
          changedTajukPatches,
        );
        if (metadataUpdatedById.size > 0) {
          next = patchMemoMetadataInResults(next, metadataUpdatedById);
        }
        return next;
      });
    }

    if (
      isSuperAdmin &&
      (removedIds.size > 0 ||
        changedDariPatches.size > 0 ||
        metadataUpdatedById.size > 0)
    ) {
      setDariResults((prev) => {
        let next = applyIncrementalFieldPatches(
          prev,
          removedIds,
          changedDariPatches,
        );
        if (metadataUpdatedById.size > 0) {
          next = patchMemoMetadataInResults(next, metadataUpdatedById);
        }
        return next;
      });
    }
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
        if (typeof el.select === "function") {
          el.select();
        }
      }
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeInlineDictKey]);

  const visibleTajukCount = useMemo(
    () => countVisibleIssueMemos(tajukResults, ignoredWords),
    [tajukResults, ignoredWords],
  );

  const visibleDariCount = useMemo(
    () => countVisibleIssueMemos(dariResults, ignoredWords),
    [dariResults, ignoredWords],
  );

  useEffect(() => {
    if (!hasCompletedScan) {
      return;
    }
    if (typeof onIssueCountChangeRef.current === "function") {
      const dariVal = isSuperAdmin ? visibleDariCount : 0;
      onIssueCountChangeRef.current({
        tajuk: visibleTajukCount,
        dari: dariVal,
        total: visibleTajukCount + dariVal,
      });
    }
  }, [hasCompletedScan, visibleTajukCount, visibleDariCount, isSuperAdmin]);

  const activeResults = activeScope === "DARI" ? dariResults : tajukResults;

  const visibleResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const output = [];

    for (let i = 0; i < activeResults.length; i += 1) {
      const item = activeResults[i];
      const visibleIssues = (item.issues || []).filter(
        (iss) => !ignoredWords.has(iss.word),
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
          ...visibleIssues.map((iss) => iss.word),
        ]
          .map((v) => String(v || "").toLowerCase())
          .join(" ");
        if (!hay.includes(q)) {
          continue;
        }
      }

      const displayIssues =
        filterMode === "ALL"
          ? visibleIssues
          : visibleIssues.filter((iss) => matchesFilterMode(iss, filterMode));

      if (displayIssues.length === 0) {
        continue;
      }

      const hasDisplayHighConfidence = displayIssues.some(
        (iss) =>
          Array.isArray(iss.suggestions) &&
          iss.suggestions.length > 0 &&
          iss.suggestions[0].confidence === "HIGH",
      );

      output.push({
        ...item,
        visibleIssues,
        displayIssues,
        hasDisplayHighConfidence,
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
          issues: item.displayIssues,
        })),
    [visibleResults],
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
      debouncedEditState.caret,
    );
    const completions =
      fullEditFocused && activeCtx.upperWord.length >= 2
        ? suggestSpellCompletions(activeCtx.upperWord, 8)
        : [];
    const rawIssues = analyzeSpellText(debouncedEditState.text, {
      preserveOriginalCase: false,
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
      issues.length > 0
        ? splitTextByIssues(debouncedEditState.text, issues)
        : [];
    return { activeCtx, completions, issues, segments };
  }, [fullEditMemoId, debouncedEditState, fullEditFocused, ignoredWords]);

  const syncMemoInState = useCallback(
    (memoId, value, remainingIssues, targetScope, updatedRow = null) => {
      const isDari = targetScope === "DARI";
      const draftsMap = isDari ? dariDraftsRef.current : tajukDraftsRef.current;
      const processedMap = isDari
        ? processedDariRef.current
        : processedTajukRef.current;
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
            if (String(item.memo?.id) !== String(memoId)) return item;
            const hasHigh = remainingIssues.some(
              (iss) => iss.suggestions?.[0]?.confidence === "HIGH",
            );
            const nextMemo = updatedRow
              ? { ...item.memo, ...updatedRow }
              : {
                  ...item.memo,
                  [isDari ? "dari" : "tajuk_program"]: value,
                };
            return {
              ...item,
              memo: nextMemo,
              currentTitle: value,
              originalTitle: value,
              issues: remainingIssues,
              hasHighConfidence: hasHigh,
            };
          })
          .filter((item) => item.issues.length > 0),
      );
    },
    [],
  );

  const handleCloseInlineDict = useCallback((expectedKey = null) => {
    if (
      expectedKey !== null &&
      activeInlineDictKeyRef.current !== expectedKey
    ) {
      return;
    }
    activeInlineDictKeyRef.current = null;
    setActiveInlineDictKey(null);
    setInlineDictValue("");
  }, []);

  const handleOpenInlineDict = (memoId, issue) => {
    const key = buildIssueKey(memoId, issue);
    activeInlineDictKeyRef.current = key;
    setActiveInlineDictKey(key);
    setInlineDictValue(
      String(issue.word || "")
        .trim()
        .toUpperCase(),
    );
  };

  const handleSaveField = async (
    memoId,
    value,
    scopeOverride = activeScope,
    options = {},
  ) => {
    if (!isAdmin || !dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return false;
    }
    if (savingMemoIdsRef.current.has(memoId) || isBulkFixing) return false;

    const targetScope = getEffectiveSpellScope(
      scopeOverride,
      sessionRef.current,
    );
    const targetMeta = getSpellcheckScopeMeta(targetScope, sessionRef.current);

    let needsFallbackRefresh = false;
    addSavingMemoId(memoId);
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
        {
          existingMemo,
          extraValidWords: options.extraValidWords,
        },
      );
      syncMemoInState(
        memoId,
        res.value,
        res.remainingIssues,
        targetScope,
        res.updatedRow,
      );
      if (res.updatedRow && typeof onPatchMemosRef.current === "function") {
        onPatchMemosRef.current(res.updatedRow);
      } else if (typeof onRefresh === "function") {
        needsFallbackRefresh = true;
      }
      if (
        mountedRef.current &&
        fullEditMemoIdRef.current === memoId &&
        res.remainingIssues.length === 0
      ) {
        setFullEditMemoId(null);
        setFullEditText("");
      }
      if (!options.silentToast) {
        showSuccess(`${targetMeta.label} berjaya dikemaskini.`);
      }
      if (mountedRef.current) {
        removeSavingMemoId(memoId);
      }
      if (needsFallbackRefresh && typeof onRefresh === "function") {
        Promise.resolve(onRefresh()).catch(() => {});
      }
      return true;
    } catch (err) {
      showError(err?.message || "Gagal menyimpan kemaskini ejaan.");
      return false;
    } finally {
      if (mountedRef.current) removeSavingMemoId(memoId);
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
      false,
    );
    const saved = await handleSaveField(item.memo.id, updated, targetScope, {
      existingMemo: item.memo,
    });
    if (saved && kataSalah && kataBetul && kataSalah !== kataBetul) {
      addCustomCorrection(kataSalah, kataBetul, sessionRef.current).catch(
        () => {},
      );
    }
  };

  const handleConfirmInlineDict = async (item, issue) => {
    if (!isAdmin || !dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }

    const memoId = item.memo.id;
    const issueKey = buildIssueKey(memoId, issue);
    if (savingInlineDictKeysRef.current.has(issueKey) || isBulkFixing) {
      return;
    }

    const origWord = normalizeSpellPhrase(issue.word);
    const targetValue = normalizeSpellPhrase(inlineDictValue);

    if (targetValue.length < 2) {
      showError(
        "Sila masukkan sekurang-kurangnya 2 aksara untuk direkodkan ke kamus.",
      );
      inlineDictInputRef.current?.focus();
      return;
    }

    const tokens = targetValue
      .split(/\s+/)
      .map((tok) => normalizeSpellPhrase(tok))
      .filter((tok) => tok.length >= 2);

    if (targetValue === origWord) {
      const validTerms = Array.from(
        new Set([origWord, ...tokens].filter(Boolean)),
      );
      addSavingInlineDictKey(issueKey);
      handleCloseInlineDict(issueKey);
      applyValidWordsLocal(validTerms);

      try {
        const wordRes = await addCustomWordsBatch(tokens, sessionRef.current);
        if (!mountedRef.current) return;

        if (wordRes.failedWords.length > 0) {
          scheduleScan(false, 0);
          if (wordRes.addedWords.length > 0) {
            showWarning(
              `Berjaya menambah "${wordRes.addedWords.join(", ")}", tetapi gagal menyimpan "${wordRes.failedWords.join(", ")}".`,
            );
          } else {
            showError(
              wordRes.firstError?.message ||
                `Gagal menambah "${wordRes.failedWords.join(", ")}" ke Kamus Khas.`,
            );
          }
          return;
        }

        if (wordRes.addedWords.length > 0) {
          showSuccess(
            `Berjaya menambah "${wordRes.addedWords.join(", ")}" ke Kamus Khas.`,
          );
        } else {
          showInfo(
            `Semua token (${wordRes.existedWords.length || tokens.length}) telah pun wujud dalam kamus.`,
          );
        }
      } catch (wordErr) {
        if (mountedRef.current) {
          scheduleScan(false, 0);
          showError(wordErr?.message || "Gagal merekodkan istilah ke kamus.");
        }
      } finally {
        if (mountedRef.current) {
          removeSavingInlineDictKey(issueKey);
        }
      }
      return;
    }

    if (savingMemoIdsRef.current.has(memoId)) {
      showInfo("Rekod ini sedang disimpan. Sila tunggu sebentar.");
      return;
    }

    const targetScope = activeScope;
    const targetMeta = scopeMeta;
    const validTokens = tokens.filter((tok) => tok !== origWord);
    const { text: updatedText } = applyReplacementToText(
      item.currentTitle,
      issue.start,
      issue.end,
      targetValue,
      false,
    );

    addSavingMemoId(memoId);
    addSavingInlineDictKey(issueKey);
    handleCloseInlineDict(issueKey);

    try {
      const wordsPromise =
        validTokens.length > 0
          ? addCustomWordsBatch(validTokens, sessionRef.current)
              .then((res) => ({ ok: true, res }))
              .catch((err) => ({ ok: false, error: err }))
          : Promise.resolve({
              ok: true,
              res: {
                addedWords: [],
                existedWords: [],
                failedWords: [],
                firstError: null,
              },
            });

      const corrPromise = addCustomCorrection(
        origWord,
        targetValue,
        sessionRef.current,
      )
        .then((res) => ({ ok: true, res }))
        .catch((err) => ({ ok: false, error: err }));

      const savePromise = (async () => {
        try {
          const res = await updateMemoSpellField(
            memoId,
            targetScope,
            updatedText,
            sessionRef.current,
            {
              existingMemo: item.memo,
              extraValidWords: validTokens,
            },
          );

          syncMemoInState(
            memoId,
            res.value,
            res.remainingIssues,
            targetScope,
            res.updatedRow,
          );

          if (res.updatedRow && typeof onPatchMemosRef.current === "function") {
            onPatchMemosRef.current(res.updatedRow);
          }

          if (
            mountedRef.current &&
            res.remainingIssues.length === 0 &&
            fullEditMemoIdRef.current === memoId
          ) {
            setFullEditMemoId(null);
            setFullEditText("");
          }

          return {
            ok: true,
            res,
            needsFallbackRefresh:
              !res.updatedRow && typeof onRefresh === "function",
          };
        } catch (err) {
          return { ok: false, error: err };
        } finally {
          if (mountedRef.current) {
            removeSavingMemoId(memoId);
          }
        }
      })();

      const [wordsOutcome, corrOutcome, saveOutcome] = await Promise.all([
        wordsPromise,
        corrPromise,
        savePromise,
      ]);

      let addedWords = [];
      let dictErrorMsg = "";
      let hasFailedValidWords = false;

      if (wordsOutcome.ok) {
        addedWords = wordsOutcome.res.addedWords || [];
        if ((wordsOutcome.res.failedWords || []).length > 0) {
          hasFailedValidWords = true;
          dictErrorMsg =
            wordsOutcome.res.firstError?.message ||
            "Ralat menyimpan perkataan sah.";
        }
      } else {
        hasFailedValidWords = validTokens.length > 0;
        dictErrorMsg =
          wordsOutcome.error?.message || "Ralat menyimpan perkataan sah.";
      }

      let correctionStatus = "skipped";
      let existingCorrectionTarget = "";
      if (corrOutcome.ok) {
        const corrRes = corrOutcome.res;
        if (corrRes?.inserted) {
          correctionStatus = "inserted";
        } else if (corrRes?.alreadyExisted) {
          correctionStatus = corrRes.isConflict ? "conflict" : "exists";
          existingCorrectionTarget = corrRes.kata_betul || "";
        }
      } else {
        correctionStatus = "failed";
        dictErrorMsg =
          dictErrorMsg ||
          corrOutcome.error?.message ||
          "Ralat menyimpan pembetulan.";
      }

      if (
        saveOutcome.ok &&
        saveOutcome.needsFallbackRefresh &&
        typeof onRefresh === "function"
      ) {
        Promise.resolve(onRefresh()).catch(() => {});
      }

      if (!mountedRef.current) return;

      if (hasFailedValidWords) {
        scheduleScan(false, 50);
      }

      if (!saveOutcome.ok) {
        showError(
          saveOutcome.error?.message || "Gagal menyimpan kemaskini ejaan.",
        );
        return;
      }

      if (correctionStatus === "failed" || dictErrorMsg) {
        showWarning(
          `${targetMeta.label} dikemaskini kepada "${targetValue}", tetapi sebahagian rekod kamus gagal disimpan.`,
        );
      } else if (correctionStatus === "inserted") {
        showSuccess(
          `Pembetulan "${origWord}" -> "${targetValue}" direkodkan ke kamus${
            addedWords.length > 0 ? ` (${addedWords.join(", ")})` : ""
          } & ${targetMeta.label} dikemaskini.`,
        );
      } else if (correctionStatus === "conflict") {
        showWarning(
          `${targetMeta.label} dikemaskini kepada "${targetValue}", tetapi rekod kamus sedia ada bagi "${origWord}" kekal dipetakan kepada "${existingCorrectionTarget || targetValue}".`,
        );
      } else {
        showSuccess(
          `${targetMeta.label} dikemaskini kepada "${targetValue}" (pasangan kamus sudah tersedia).`,
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        showError(err?.message || "Gagal merekodkan istilah ke kamus.");
      }
    } finally {
      if (mountedRef.current) {
        removeSavingInlineDictKey(issueKey);
      }
    }
  };

  const handleIgnoreWord = (word) => {
    const normalized = String(word || "")
      .trim()
      .toUpperCase();
    if (!normalized) return;
    setIgnoredWords((prev) => {
      const next = new Set(prev);
      next.add(normalized);
      return next;
    });
  };

  const handleBulkFix = async () => {
    if (!isAdmin || !dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }
    if (
      isBulkFixing ||
      isManualScanning ||
      savingMemoIdsRef.current.size > 0 ||
      savingInlineDictKeysRef.current.size > 0 ||
      bulkCandidates.length === 0
    ) {
      return;
    }

    const targetScope = activeScope;
    const targetMeta = scopeMeta;
    const candidatesSnapshot = [...bulkCandidates];

    const confirmed = await showConfirm({
      tone: "warning",
      confirmVariant: "warning",
      title: "Sahkan Pembetulan Pukal",
      message: `Sistem akan membetulkan cadangan berkeyakinan tinggi (HIGH) bagi ${candidatesSnapshot.length} rekod ${targetMeta.itemLabel}.`,
      confirmText: "Teruskan",
      cancelText: "Batal",
    });
    if (!confirmed || !mountedRef.current || !dbConnected || !isDbConnected())
      return;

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
        },
      );

      const patchedRows = [];
      res.updatedItems.forEach((upd) => {
        syncMemoInState(
          upd.id,
          upd.value,
          upd.remainingIssues,
          targetScope,
          upd.updatedRow,
        );
        if (upd.updatedRow) {
          patchedRows.push(upd.updatedRow);
        }
      });

      const allUpdatedHaveRows =
        res.updatedItems.length > 0 &&
        patchedRows.length === res.updatedItems.length;
      const canPatchLocally =
        typeof onPatchMemosRef.current === "function" && patchedRows.length > 0;

      if (canPatchLocally) {
        onPatchMemosRef.current(patchedRows);
      }

      if (res.failCount > 0) {
        showWarning(
          `Selesai: ${res.successCount} dikemaskini, ${res.failCount} gagal.`,
        );
      } else if (res.successCount === 0) {
        showInfo("Tiada perubahan baharu diperlukan pada rekod terpilih.");
      } else {
        showSuccess(`Selesai: ${res.successCount} rekod berjaya dibetulkan.`);
      }

      if (
        res.successCount > 0 &&
        (!canPatchLocally || !allUpdatedHaveRows) &&
        typeof onRefresh === "function"
      ) {
        Promise.resolve(onRefresh()).catch(() => {});
      }
    } catch (err) {
      showError(err?.message || "Pembetulan pukal gagal.");
    } finally {
      if (mountedRef.current) {
        setIsBulkFixing(false);
        setBulkProgressText("");
      }
    }
  };

  const handleApplyEditorReplacement = (
    startIdx,
    endIdx,
    word,
    appendSpace,
  ) => {
    const { text: nextText, caret: nextCaret } = applyReplacementToText(
      fullEditText,
      startIdx,
      endIdx,
      word,
      appendSpace,
    );
    setFullEditText(nextText);
    setFullEditCaret(nextCaret);
    setDebouncedEditState({ text: nextText, caret: nextCaret });
    window.requestAnimationFrame(() => {
      const el = fullEditInputRef.current;
      if (el && typeof el.setSelectionRange === "function") {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  if (!isAdmin) {
    return (
      <section className={embedded ? "p-4" : "p-6 sm:p-10"}>
        <EmptyState
          icon={BookOpen}
          tone="warning"
          title="Akses Pentadbir Diperlukan"
          description="Tab Imbasan Ejaan Pukal hanya tersedia untuk akaun ADMIN atau SUPER ADMIN."
          action={
            typeof onBack === "function" && (
              <button
                type="button"
                onClick={onBack}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
              >
                Kembali ke Menu Utama
              </button>
            )
          }
        />
      </section>
    );
  }

  const WrapperTag = embedded ? "div" : "section";
  const wrapperClass = embedded ? "space-y-4" : "p-5 sm:p-8 space-y-6";

  return (
    <WrapperTag className={wrapperClass}>
      {!embedded ? (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border-subtle pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-accent-primary">
              Audit Linguistik • BM &amp; EN
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight">
              Semak Ejaan Tajuk &amp; Imbasan Pukal
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!dbConnected || isBulkFixing}
              onClick={() => setDictModalOpen(true)}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-[#0B1730] shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50"
            >
              <BookOpen className="w-4 h-4" aria-hidden="true" />
              <span>Kamus Khas</span>
            </button>
            <button
              type="button"
              disabled={isManualScanning || isBulkFixing || !dbConnected}
              onClick={() => runScan({ forceReloadDict: true, manual: true })}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-surface-elevated hover:bg-accent-primary-soft text-ink border border-border-strong shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isManualScanning ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden="true"
              />
              <span>Imbas Semula</span>
            </button>
            {typeof onBack === "function" && (
              <button
                type="button"
                disabled={isBulkFixing}
                onClick={onBack}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50"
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
            <h2 className="font-display text-sm font-extrabold uppercase tracking-wider text-ink">
              Semak Ejaan Tajuk &amp; Audit Linguistik (BM / EN)
            </h2>
            <p className="text-xs text-ink-muted">
              Auto-rekod pembetulan ejaan dan tambah istilah khas terus ke
              pangkalan data.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!dbConnected || isBulkFixing}
              onClick={() => setDictModalOpen(true)}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-[#0B1730] shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50"
            >
              <BookOpen className="w-4 h-4" aria-hidden="true" />
              <span>Kamus Khas</span>
            </button>
            <button
              type="button"
              disabled={isManualScanning || isBulkFixing || !dbConnected}
              onClick={() => runScan({ forceReloadDict: true, manual: true })}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-surface-elevated hover:bg-accent-primary-soft text-ink border border-border-strong shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isManualScanning ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden="true"
              />
              <span>Imbas Semula</span>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 tabular-nums">
        <div className="bg-card-tint-rose rounded-2xl border border-critical/35 border-l-4 border-l-critical p-4 shadow-card-primary">
          <div className="flex items-center justify-between text-xs font-bold text-critical-ink">
            <span>Rekod Perlu Semakan</span>
            <FileText
              className="w-4 h-4 text-critical shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="font-display text-2xl font-extrabold text-critical-ink mt-1.5">
            {visibleResults.length}
          </p>
        </div>

        <div className="bg-card-tint-amber rounded-2xl border border-warning/40 border-l-4 border-l-accent-secondary p-4 shadow-card-primary">
          <div className="flex items-center justify-between text-xs font-bold text-warning-ink">
            <span>Jumlah Perkataan Disyaki</span>
            <AlertTriangle
              className="w-4 h-4 text-warning shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="font-display text-2xl font-extrabold text-warning-ink mt-1.5">
            {totalSuspectedWords}
          </p>
        </div>

        <div className="bg-card-tint-emerald rounded-2xl border border-success/35 border-l-4 border-l-success p-4 shadow-card-primary">
          <div className="flex items-center justify-between text-xs font-bold text-success-ink">
            <span>Sedia Baiki Automatik</span>
            <Sparkles
              className="w-4 h-4 text-success shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="font-display text-2xl font-extrabold text-success-ink mt-1.5">
            {bulkCandidates.length}
          </p>
        </div>
      </div>

      <div className="bg-surface-elevated rounded-2xl border border-border-subtle p-4 space-y-3 shadow-card-primary">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBulkFixing}
              onClick={() => {
                setScope("TAJUK");
                setCurrentPage(1);
                setFullEditMemoId(null);
                handleCloseInlineDict();
              }}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums disabled:opacity-50 ${
                activeScope === "TAJUK"
                  ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
                  : "bg-surface text-ink hover:bg-accent-primary-soft border border-border-subtle"
              }`}
            >
              <span>Tajuk Surat</span>
              <span
                className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-[10px] font-extrabold ${
                  visibleTajukCount > 0
                    ? `bg-melaka-red text-white ${activeScope === "TAJUK" ? "ring-1 ring-white/50 dark:ring-[#0B1730]/40" : ""}`
                    : activeScope === "TAJUK"
                      ? "bg-white/20 text-white dark:bg-[#0B1730]/15 dark:text-[#0B1730]"
                      : "bg-neutral-soft text-neutral-ink"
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
                  setScope("DARI");
                  setCurrentPage(1);
                  setFullEditMemoId(null);
                  handleCloseInlineDict();
                }}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums disabled:opacity-50 ${
                  activeScope === "DARI"
                    ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
                    : "bg-surface text-ink hover:bg-accent-primary-soft border border-border-subtle"
                }`}
              >
                <span>Daripada Siapa</span>
                <span
                  className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-[10px] font-extrabold ${
                    visibleDariCount > 0
                      ? `bg-melaka-red text-white ${activeScope === "DARI" ? "ring-1 ring-white/50 dark:ring-[#0B1730]/40" : ""}`
                      : activeScope === "DARI"
                        ? "bg-white/20 text-white dark:bg-[#0B1730]/15 dark:text-[#0B1730]"
                        : "bg-neutral-soft text-neutral-ink"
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
              className="min-h-[44px] px-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-bold text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150 disabled:opacity-50"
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
                className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-medium text-ink placeholder:text-ink-muted/80 focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <button
              type="button"
              disabled={
                isBulkFixing ||
                isManualScanning ||
                isAnySaving ||
                !dbConnected ||
                bulkCandidates.length === 0
              }
              onClick={handleBulkFix}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-melaka-yellow hover:bg-[#E5BC0E] text-melaka-blue border border-[#E5BC0E] shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed tabular-nums"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>
                {isBulkFixing
                  ? bulkProgressText || "Memproses..."
                  : `Betul Pukal (${bulkCandidates.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {fullEditMemoId !== null && (
        <div className="bg-info-soft border border-info/35 border-l-4 border-l-accent-primary rounded-2xl p-4 sm:p-5 space-y-3 shadow-card-primary">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-xs font-extrabold uppercase tracking-wider text-info-ink tabular-nums">
              {scopeMeta.fullEditBtnLabel} — Rekod #{fullEditMemoId}
            </h3>
            <button
              type="button"
              disabled={savingMemoIds.has(fullEditMemoId)}
              onClick={() => setFullEditMemoId(null)}
              aria-label="Tutup penyunting penuh"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-info-ink hover:text-critical-ink hover:bg-surface-elevated motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40"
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
            disabled={savingMemoIds.has(fullEditMemoId) || isBulkFixing}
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
              setFullEditCaret(
                e.target.selectionStart ?? e.target.value.length,
              );
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border border-accent-primary/45 bg-surface-elevated uppercase-input text-sm font-bold text-ink focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150 disabled:opacity-60"
          />

          {editorAnalysis.completions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-info-ink mr-1">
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
                      true,
                    )
                  }
                  className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-surface-elevated hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/35 shadow-xs motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                >
                  {word}
                </button>
              ))}
            </div>
          )}

          {editorAnalysis.segments.length > 0 && (
            <div className="text-xs font-semibold text-ink bg-surface-elevated p-3 rounded-xl border border-warning/40 border-l-4 border-l-accent-secondary leading-relaxed break-words uppercase">
              {editorAnalysis.segments.map((seg) =>
                seg.isIssue ? (
                  <span
                    key={seg.key}
                    className="inline-block bg-critical-soft text-critical-ink font-extrabold px-1 py-0.5 rounded border border-critical/35 underline decoration-wavy decoration-critical mx-0.5"
                  >
                    {seg.text}
                  </span>
                ) : (
                  <span key={seg.key}>{seg.text}</span>
                ),
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={savingMemoIds.has(fullEditMemoId)}
              onClick={() => setFullEditMemoId(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-surface-elevated hover:bg-surface text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={
                savingMemoIds.has(fullEditMemoId) ||
                isBulkFixing ||
                !dbConnected
              }
              onClick={() =>
                handleSaveField(fullEditMemoId, fullEditText, activeScope)
              }
              className="min-h-[44px] px-5 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {savingMemoIds.has(fullEditMemoId) ? (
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

      <div className="bg-surface-elevated rounded-2xl border border-border-subtle shadow-card-primary overflow-hidden">
        <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
        {pagedResults.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            tone="success"
            title={
              isManualScanning || isBusyInitialScan
                ? "Sedang mengimbas rekod memo..."
                : "Tiada isu ejaan dikesan."
            }
            description={
              isManualScanning || isBusyInitialScan
                ? "Sila tunggu sebentar sementara enjin menganalisis rekod."
                : scopeMeta.cleanMsg
            }
          />
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[960px]">
              <thead className="bg-surface text-ink-muted text-[11px] uppercase tracking-wider font-bold border-b border-border-subtle">
                <tr>
                  <th className="p-3 w-40">Rujukan &amp; Tarikh</th>
                  <th className="p-3 min-w-[260px]">
                    {scopeMeta.label} (Sorotan Ejaan)
                  </th>
                  <th className="p-3 min-w-[340px]">
                    Perkataan Disyaki &amp; Pembetulan
                  </th>
                  <th className="p-3 w-40 text-center">Surat &amp; Sunting</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-border-subtle">
                {pagedResults.map((item) => {
                  const memo = item.memo;
                  const isSaving = savingMemoIds.has(memo.id);
                  const isRowLocked = isSaving || isBulkFixing || !dbConnected;
                  const highlightedSegments = splitTextByIssues(
                    item.currentTitle,
                    item.displayIssues,
                  );
                  const hasSafeFile = isSafeHttpUrl(memo.file_url);

                  return (
                    <tr
                      key={memo.id}
                      className="hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150 align-top"
                    >
                      <td className="p-3 tabular-nums space-y-1">
                        <div className="font-mono font-bold text-ink-muted inline-flex items-center gap-1.5">
                          <span>#{memo.id}</span>
                          {isSaving && (
                            <Loader2
                              className="w-3.5 h-3.5 text-accent-primary animate-spin motion-reduce:animate-none shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <div className="font-mono font-extrabold text-accent-primary break-words">
                          {memo.no_rujukan || "TIADA RUJUKAN"}
                        </div>
                        <div className="text-[11px] text-ink-muted">
                          {formatDateMY(memo.tarikh_terima)}
                        </div>
                        <div className="text-[11px] font-semibold text-ink break-words">
                          {stripSektorCode(memo.sektor) || "-"}
                        </div>
                      </td>

                      <td className="p-3 space-y-2 max-w-md">
                        <div className="text-sm font-bold text-ink leading-relaxed break-words uppercase">
                          {highlightedSegments.map((seg) =>
                            seg.isIssue ? (
                              <span
                                key={seg.key}
                                className="inline-block bg-critical-soft text-critical-ink font-extrabold px-1 py-0.5 rounded border border-critical/35 underline decoration-wavy decoration-critical mx-0.5"
                              >
                                {seg.text}
                              </span>
                            ) : (
                              <span key={seg.key}>{seg.text}</span>
                            ),
                          )}
                        </div>

                        {activeScope === "DARI" && memo.tajuk_program && (
                          <p className="text-[11px] text-ink-muted bg-surface border border-border-subtle rounded-lg px-2.5 py-1.5 break-words">
                            <strong className="text-ink">Perkara:</strong>{" "}
                            {memo.tajuk_program}
                          </p>
                        )}
                      </td>

                      <td className="p-3 space-y-2">
                        {item.displayIssues.map((iss, idx) => {
                          const issueKey = buildIssueKey(memo.id, iss);
                          const isInlineOpen = activeInlineDictKey === issueKey;
                          const isIssueSaving =
                            savingInlineDictKeys.has(issueKey);
                          const inputId = `${baseId}-dict-${memo.id}-${idx}`;

                          return (
                            <div
                              key={issueKey}
                              className="bg-warning-soft border border-warning/40 border-l-4 border-l-accent-secondary rounded-xl p-2.5 space-y-2"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <AlertTriangle
                                  className="w-3.5 h-3.5 text-warning shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="text-xs font-extrabold text-critical-ink">
                                  {iss.word} ({iss.lang})
                                </span>

                                {(iss.suggestions || []).map((sug) => (
                                  <button
                                    key={sug.word}
                                    type="button"
                                    disabled={isRowLocked}
                                    onClick={() =>
                                      handleInlineSuggestion(
                                        item,
                                        iss,
                                        sug.word,
                                      )
                                    }
                                    className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40 ${
                                      sug.confidence === "HIGH"
                                        ? "bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-[#0B1730] shadow-xs"
                                        : "bg-surface-elevated hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/35"
                                    }`}
                                  >
                                    {sug.word}
                                  </button>
                                ))}

                                <div className="ml-auto flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isRowLocked || isIssueSaving}
                                    onClick={() =>
                                      isInlineOpen
                                        ? handleCloseInlineDict()
                                        : handleOpenInlineDict(memo.id, iss)
                                    }
                                    className="min-h-[44px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-info-soft hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/30 motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                  >
                                    <Plus
                                      className="w-3.5 h-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Kamus</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isIssueSaving}
                                    onClick={() => handleIgnoreWord(iss.word)}
                                    className="min-h-[44px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-surface-elevated hover:bg-surface text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40"
                                  >
                                    Abaikan
                                  </button>
                                </div>
                              </div>

                              {isInlineOpen && (
                                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-warning/35">
                                  <label htmlFor={inputId} className="sr-only">
                                    Rekod istilah atau pembetulan bagi{" "}
                                    {iss.word}
                                  </label>
                                  <input
                                    ref={inlineDictInputRef}
                                    id={inputId}
                                    type="text"
                                    value={inlineDictValue}
                                    disabled={isIssueSaving}
                                    onChange={(e) =>
                                      setInlineDictValue(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        handleConfirmInlineDict(item, iss);
                                      } else if (e.key === "Escape") {
                                        e.preventDefault();
                                        handleCloseInlineDict();
                                      }
                                    }}
                                    placeholder="Taip perkataan sah / pembetulan..."
                                    className="flex-1 min-w-[160px] min-h-[44px] px-3 py-1.5 rounded-lg border border-accent-primary/45 bg-surface-elevated uppercase-input text-xs font-bold text-ink placeholder:text-ink-muted/75 focus:outline-none focus:ring-2 focus:ring-accent-primary"
                                  />
                                  <button
                                    type="button"
                                    disabled={
                                      isIssueSaving ||
                                      isRowLocked ||
                                      !inlineDictValue.trim()
                                    }
                                    onClick={() =>
                                      handleConfirmInlineDict(item, iss)
                                    }
                                    className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-[#0B1730] motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                  >
                                    {isIssueSaving && (
                                      <Loader2
                                        className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>Rekod</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isIssueSaving}
                                    onClick={() => handleCloseInlineDict()}
                                    className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-surface-elevated hover:bg-surface text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40"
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
                              className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-info-soft hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/30 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center justify-center gap-1.5"
                            >
                              <span>Buka Surat</span>
                              <ExternalLink
                                className="w-3.5 h-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            </a>
                          ) : (
                            <button
                              type="button"
                              disabled
                              className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-neutral-soft text-neutral-ink/70 border border-border-subtle cursor-not-allowed"
                            >
                              Tiada Fail Surat
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isRowLocked}
                            onClick={() => {
                              handleCloseInlineDict();
                              setFullEditMemoId(memo.id);
                              setFullEditText(item.currentTitle);
                              setFullEditCaret(item.currentTitle.length);
                              setDebouncedEditState({
                                text: item.currentTitle,
                                caret: item.currentTitle.length,
                              });
                              window.requestAnimationFrame(() => {
                                fullEditInputRef.current?.focus();
                              });
                            }}
                            className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Edit3
                              className="w-3.5 h-3.5 shrink-0"
                              aria-hidden="true"
                            />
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
