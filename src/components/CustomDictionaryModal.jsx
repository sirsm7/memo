import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BookOpen, Loader2, Search, Trash2, X } from "lucide-react";
import { DialogModal } from "./DialogModal.jsx";
import { useToast } from "./ToastProvider.jsx";
import { formatIsoDateMY } from "../lib/formatters.js";
import {
  isBuiltInDictionaryWord,
  normalizeSpellApostrophes,
  normalizeSpellPhrase,
} from "../lib/spellcheck/engine.js";
import {
  addCustomCorrection,
  addCustomWord,
  analyzeCustomCorrectionEntries,
  analyzeCustomDictionaryEntries,
  cleanupDuplicateCustomCorrections,
  cleanupDuplicateCustomWords,
  deleteCustomCorrectionById,
  deleteCustomWordById,
  getCustomCorrectionMap,
  getCustomCorrectionRows,
  getCustomWordRows,
  isDictionaryLoaded,
  reloadSpellcheckDictionaries,
  subscribeSpellcheckUpdates,
} from "../lib/spellcheck/service.js";

const NOTICE_STYLES = Object.freeze({
  success:
    "bg-success-soft border-success/35 border-l-4 border-l-success text-success-ink",
  danger:
    "bg-critical-soft border-critical/35 border-l-4 border-l-critical text-critical-ink",
  warning:
    "bg-warning-soft border-warning/40 border-l-4 border-l-accent-secondary text-warning-ink",
  info: "bg-info-soft border-info/30 border-l-4 border-l-accent-primary text-info-ink",
});

function HighlightedMatch({ text, query }) {
  const source = String(text || "");
  if (!query) {
    return <span>{source}</span>;
  }
  const idx = source.indexOf(query);
  if (idx === -1) {
    return <span>{source}</span>;
  }
  return (
    <span>
      {idx > 0 && source.slice(0, idx)}
      <mark className="bg-melaka-yellow text-melaka-blue px-0.5 rounded font-extrabold">
        {source.slice(idx, idx + query.length)}
      </mark>
      {idx + query.length < source.length && source.slice(idx + query.length)}
    </span>
  );
}

function NoticeBanner({ notice }) {
  if (!notice || !notice.text) {
    return null;
  }
  const toneClass = NOTICE_STYLES[notice.tone] || NOTICE_STYLES.info;
  const isUrgent = notice.tone === "danger" || notice.tone === "warning";
  return (
    <div
      role={isUrgent ? "alert" : "status"}
      aria-live={isUrgent ? "assertive" : "polite"}
      className={`text-xs font-bold px-3.5 py-2.5 rounded-lg border leading-snug ${toneClass}`}
    >
      {notice.text}
    </div>
  );
}

export function CustomDictionaryModal({
  open,
  onClose,
  session = null,
  onDictionaryChanged = null,
}) {
  const { showError } = useToast();
  const baseId = useId();
  const typoWrongInputId = `${baseId}-typo-wrong`;
  const typoRightInputId = `${baseId}-typo-right`;
  const validInputId = `${baseId}-valid-word`;
  const tabTypoId = `${baseId}-tab-typo`;
  const tabValidId = `${baseId}-tab-valid`;
  const panelTypoId = `${baseId}-panel-typo`;
  const panelValidId = `${baseId}-panel-valid`;
  const validInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState("TYPO");
  const [isLoading, setIsLoading] = useState(false);

  const [dictRows, setDictRows] = useState(() => getCustomWordRows());
  const [typoRows, setTypoRows] = useState(() => getCustomCorrectionRows());
  const [dictVersion, setDictVersion] = useState(0);

  const [typoWrong, setTypoWrong] = useState("");
  const [typoRight, setTypoRight] = useState("");
  const [typoFilter, setTypoFilter] = useState("ALL");
  const [typoActionNotice, setTypoActionNotice] = useState(null);
  const [isTypoAdding, setIsTypoAdding] = useState(false);
  const [isTypoBulkCleaning, setIsTypoBulkCleaning] = useState(false);
  const [deletingTypoKey, setDeletingTypoKey] = useState(null);

  const [validQuery, setValidQuery] = useState("");
  const [validFilter, setValidFilter] = useState("ALL");
  const [validActionNotice, setValidActionNotice] = useState(null);
  const [isValidAdding, setIsValidAdding] = useState(false);
  const [isValidBulkCleaning, setIsValidBulkCleaning] = useState(false);
  const [deletingValidKey, setDeletingValidKey] = useState(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    let cancelled = false;
    setActiveTab("TYPO");
    setTypoFilter("ALL");
    setValidFilter("ALL");
    setTypoActionNotice(null);
    setValidActionNotice(null);
    setDictRows(getCustomWordRows());
    setTypoRows(getCustomCorrectionRows());

    const alreadyLoaded = isDictionaryLoaded();
    setIsLoading(!alreadyLoaded);

    if (!alreadyLoaded) {
      reloadSpellcheckDictionaries(false)
        .then(() => {
          if (cancelled) return;
          setDictRows(getCustomWordRows());
          setTypoRows(getCustomCorrectionRows());
          setDictVersion((prev) => prev + 1);
        })
        .catch(() => {
          if (cancelled) return;
          setDictRows(getCustomWordRows());
          setTypoRows(getCustomCorrectionRows());
        })
        .finally(() => {
          if (!cancelled) {
            setIsLoading(false);
          }
        });
    }

    const unsubscribe = subscribeSpellcheckUpdates(() => {
      if (cancelled) return;
      setDictRows(getCustomWordRows());
      setTypoRows(getCustomCorrectionRows());
      setDictVersion((prev) => prev + 1);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [open]);

  const dictWordsSet = useMemo(
    () => new Set(dictRows.map((item) => item.perkataan).filter(Boolean)),
    [dictRows],
  );

  const analyzedCorrections = useMemo(
    () => analyzeCustomCorrectionEntries(typoRows),
    [typoRows, dictRows, dictVersion],
  );

  const duplicateCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.isExactDuplicate),
    [analyzedCorrections],
  );

  const conflictCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.isConflict),
    [analyzedCorrections],
  );

  const sameWordCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.statusKey === "SAME_WORD"),
    [analyzedCorrections],
  );

  const validWordCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.statusKey === "VALID_WORD"),
    [analyzedCorrections],
  );

  const analyzedWords = useMemo(
    () => analyzeCustomDictionaryEntries(dictRows),
    [dictRows],
  );

  const duplicateWords = useMemo(
    () => analyzedWords.filter((item) => item.isDuplicate),
    [analyzedWords],
  );

  const rawTypoWrong = normalizeSpellApostrophes(typoWrong)
    .replace(/\s+/g, " ")
    .trim();
  const cleanTypoWrong = rawTypoWrong.toUpperCase();
  const cleanTypoRight = normalizeSpellPhrase(typoRight);

  const typoEvaluation = useMemo(() => {
    if (!cleanTypoWrong && !cleanTypoRight) {
      return { canAdd: false, notice: null };
    }
    if (cleanTypoWrong && cleanTypoRight && cleanTypoWrong === cleanTypoRight) {
      return {
        canAdd: false,
        notice: {
          tone: "warning",
          text: `KATA SAMA: Kata/frasa silap dan pembetulan betul tidak boleh sama ("${cleanTypoWrong}").`,
        },
      };
    }

    const sameSalahMatches = cleanTypoWrong
      ? analyzedCorrections.filter((item) => item.kata_salah === cleanTypoWrong)
      : [];
    const exactPairMatches =
      cleanTypoWrong && cleanTypoRight
        ? sameSalahMatches.filter((item) => item.kata_betul === cleanTypoRight)
        : [];
    if (exactPairMatches.length > 0) {
      const idsText = exactPairMatches.map((item) => `#${item.id}`).join(", ");
      return {
        canAdd: false,
        notice: {
          tone: "danger",
          text: `DUPLICATE (SALINAN SAMA): Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" sudah wujud (${exactPairMatches.length} rekod: ${idsText}).`,
        },
      };
    }

    const activeTypoMap = getCustomCorrectionMap();
    const mappedBetul = cleanTypoWrong
      ? activeTypoMap.get(cleanTypoWrong)
      : null;

    if (sameSalahMatches.length === 0 && mappedBetul) {
      if (cleanTypoRight && mappedBetul === cleanTypoRight) {
        return {
          canAdd: false,
          notice: {
            tone: "danger",
            text: `DUPLICATE (SALINAN SAMA): Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" sedang disegerakkan ke jadual.`,
          },
        };
      }
      if (cleanTypoRight.length >= 2) {
        return {
          canAdd: false,
          notice: {
            tone: "warning",
            text: `KONFLIK (KATA SILAP SAMA): "${cleanTypoWrong}" sudah dipetakan kepada "${mappedBetul}". Padam rekod sedia ada jika mahu tukar kepada "${cleanTypoRight}".`,
          },
        };
      }
      return {
        canAdd: false,
        notice: {
          tone: "warning",
          text: `KATA SILAP SEDIA ADA: "${cleanTypoWrong}" telah dipetakan kepada "${mappedBetul}". Taip pembetulan betul untuk semakan salinan sama atau konflik.`,
        },
      };
    }

    if (sameSalahMatches.length > 0) {
      const idsText = sameSalahMatches.map((item) => `#${item.id}`).join(", ");
      const primaryBetul = mappedBetul || sameSalahMatches[0].kata_betul;
      if (cleanTypoRight.length >= 2) {
        return {
          canAdd: false,
          notice: {
            tone: "warning",
            text: `KONFLIK (KATA SILAP SAMA): "${cleanTypoWrong}" sudah dipetakan kepada "${primaryBetul}" (${sameSalahMatches.length} rekod: ${idsText}). Padam rekod sedia ada jika mahu tukar kepada "${cleanTypoRight}".`,
          },
        };
      }
      return {
        canAdd: false,
        notice: {
          tone: "warning",
          text: `KATA SILAP SEDIA ADA: "${cleanTypoWrong}" telah dipetakan kepada "${primaryBetul}" (${sameSalahMatches.length} rekod: ${idsText}). Taip pembetulan betul untuk semakan salinan sama atau konflik.`,
        },
      };
    }

    if (cleanTypoWrong.length >= 2 && cleanTypoRight.length >= 2) {
      const isValidSingleWord =
        !cleanTypoWrong.includes(" ") &&
        (dictWordsSet.has(cleanTypoWrong) ||
          isBuiltInDictionaryWord(rawTypoWrong));
      if (isValidSingleWord) {
        return {
          canAdd: true,
          notice: {
            tone: "info",
            text: `SEDIA ADA (KAMUS SAH): "${cleanTypoWrong}" wujud dalam kamus utama atau Perkataan Sah, tetapi masih boleh direkodkan sebagai pembetulan pilihan ("${cleanTypoWrong}" -> "${cleanTypoRight}").`,
          },
        };
      }
      return {
        canAdd: true,
        notice: {
          tone: "success",
          text: `Rekod unik sedia disimpan: "${cleanTypoWrong}" -> "${cleanTypoRight}".`,
        },
      };
    }
    return {
      canAdd: false,
      notice: {
        tone: "info",
        text: "Masukkan sekurang-kurangnya 2 aksara untuk kata/frasa silap dan pembetulan betul.",
      },
    };
  }, [
    analyzedCorrections,
    cleanTypoWrong,
    cleanTypoRight,
    rawTypoWrong,
    dictWordsSet,
    dictVersion,
  ]);

  const filteredCorrections = useMemo(() => {
    let list = analyzedCorrections;
    if (typoFilter === "DUP") {
      list = analyzedCorrections.filter((item) => item.isExactDuplicate);
    } else if (typoFilter === "CONFLICT") {
      list = analyzedCorrections.filter((item) => item.isConflict);
    } else if (typoFilter === "SAME") {
      list = analyzedCorrections.filter(
        (item) => item.statusKey === "SAME_WORD",
      );
    } else if (typoFilter === "VALID") {
      list = analyzedCorrections.filter(
        (item) => item.statusKey === "VALID_WORD",
      );
    }
    if (cleanTypoWrong || cleanTypoRight) {
      list = list.filter(
        (item) =>
          (cleanTypoWrong &&
            (item.kata_salah.includes(cleanTypoWrong) ||
              item.kata_betul.includes(cleanTypoWrong))) ||
          (cleanTypoRight &&
            (item.kata_betul.includes(cleanTypoRight) ||
              item.kata_salah.includes(cleanTypoRight))),
      );
    }
    return list;
  }, [analyzedCorrections, typoFilter, cleanTypoWrong, cleanTypoRight]);

  const rawValidQuery = normalizeSpellApostrophes(validQuery)
    .replace(/\s+/g, " ")
    .trim();
  const cleanValidQuery = rawValidQuery.toUpperCase();

  const validEvaluation = useMemo(() => {
    if (!cleanValidQuery) {
      return { canAdd: false, notice: null };
    }
    const exactMatches = analyzedWords.filter(
      (item) => item.perkataan === cleanValidQuery,
    );
    const partialMatches = analyzedWords.filter((item) =>
      item.perkataan.includes(cleanValidQuery),
    );
    if (exactMatches.length > 0) {
      const idsText = exactMatches.map((item) => `#${item.id}`).join(", ");
      return {
        canAdd: false,
        notice: {
          tone: "danger",
          text: `DUPLICATE DITEMUI: "${cleanValidQuery}" sudah wujud dalam Kamus Khas (${exactMatches.length} rekod: ${idsText}).`,
        },
      };
    }
    if (cleanValidQuery.length >= 2 && isBuiltInDictionaryWord(rawValidQuery)) {
      return {
        canAdd: false,
        notice: {
          tone: "warning",
          text: `DUPLICATE KAMUS UTAMA: "${cleanValidQuery}" sudah wujud dalam kamus standard BM/EN (tidak perlu ditambah).`,
        },
      };
    }
    if (partialMatches.length > 0) {
      return {
        canAdd: cleanValidQuery.length >= 2,
        notice: {
          tone: "info",
          text: `Hasil carian: ${partialMatches.length} istilah hampir serupa ditemui dalam jadual Kamus Khas di bawah.`,
        },
      };
    }
    if (cleanValidQuery.length >= 2) {
      return {
        canAdd: true,
        notice: {
          tone: "success",
          text: `Tiada duplicate ditemui bagi "${cleanValidQuery}". Sedia untuk ditambah ke Kamus Khas.`,
        },
      };
    }
    return { canAdd: false, notice: null };
  }, [analyzedWords, cleanValidQuery, rawValidQuery]);

  const filteredWords = useMemo(() => {
    let list =
      validFilter === "DUP"
        ? analyzedWords.filter((item) => item.isDuplicate)
        : analyzedWords;
    if (cleanValidQuery) {
      list = list.filter(
        (item) =>
          item.perkataan.includes(cleanValidQuery) ||
          item.ditambah_oleh.toUpperCase().includes(cleanValidQuery),
      );
    }
    return list;
  }, [analyzedWords, validFilter, cleanValidQuery]);

  const isMutating =
    isTypoAdding ||
    isTypoBulkCleaning ||
    isValidAdding ||
    isValidBulkCleaning ||
    deletingTypoKey !== null ||
    deletingValidKey !== null;

  const notifyParentChanged = () => {
    if (typeof onDictionaryChanged === "function") {
      onDictionaryChanged();
    }
  };

  const handleAddTypo = async (event) => {
    event.preventDefault();
    if (isTypoAdding || !typoEvaluation.canAdd) {
      return;
    }
    setIsTypoAdding(true);
    setTypoActionNotice(null);
    try {
      const saveRes = await addCustomCorrection(
        cleanTypoWrong,
        cleanTypoRight,
        session,
      );
      setTypoRows(getCustomCorrectionRows());
      if (saveRes?.alreadyExisted) {
        if (saveRes.isConflict) {
          setTypoActionNotice({
            tone: "warning",
            text: `KONFLIK (KATA SILAP SAMA): "${cleanTypoWrong}" sudah dipetakan kepada "${saveRes.kata_betul || cleanTypoRight}". Rekod pertama kekal aktif.`,
          });
        } else {
          setTypoActionNotice({
            tone: "danger",
            text: `DUPLICATE (SALINAN SAMA): Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" sudah wujud dalam rekod kata silap.`,
          });
        }
      } else {
        setTypoWrong("");
        setTypoRight("");
        setTypoActionNotice({
          tone: "success",
          text: `Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" berjaya direkodkan.`,
        });
        notifyParentChanged();
      }
    } catch (err) {
      showError(
        `Gagal menyimpan rekod kata silap: ${err?.message || "Ralat pangkalan data."}`,
      );
    } finally {
      setIsTypoAdding(false);
    }
  };

  const handleDeleteTypo = async (entry) => {
    const key = String(entry.id);
    if (deletingTypoKey !== null) {
      return;
    }
    setDeletingTypoKey(key);
    setTypoActionNotice(null);
    try {
      await deleteCustomCorrectionById(entry.id, session);
      setTypoRows(getCustomCorrectionRows());
      notifyParentChanged();
    } catch (err) {
      showError(
        `Gagal memadam rekod kata silap: ${err?.message || "Ralat pangkalan data."}`,
      );
    } finally {
      setDeletingTypoKey(null);
    }
  };

  const handlePurgeTypoDuplicates = async () => {
    if (duplicateCorrections.length === 0 || isTypoBulkCleaning) {
      return;
    }
    setIsTypoBulkCleaning(true);
    setTypoActionNotice(null);
    try {
      const removedCount = await cleanupDuplicateCustomCorrections(
        duplicateCorrections,
        session,
      );
      setTypoRows(getCustomCorrectionRows());
      setTypoFilter("ALL");
      setTypoActionNotice({
        tone: "success",
        text: `Berjaya membuang ${removedCount} rekod duplicate (salinan sama) daripada senarai kata silap.`,
      });
      if (removedCount > 0) {
        notifyParentChanged();
      }
    } catch (err) {
      setTypoActionNotice({
        tone: "danger",
        text: `Gagal membuang salinan sama: ${err?.message || "Ralat pangkalan data."}`,
      });
    } finally {
      setIsTypoBulkCleaning(false);
    }
  };

  const handleAddWord = async (event) => {
    event.preventDefault();
    if (isValidAdding || cleanValidQuery.length < 2) {
      return;
    }
    if (analyzedWords.some((item) => item.perkataan === cleanValidQuery)) {
      setValidActionNotice({
        tone: "danger",
        text: `DUPLICATE DITEMUI: "${cleanValidQuery}" sudah wujud dalam Kamus Khas.`,
      });
      validInputRef.current?.focus();
      validInputRef.current?.select();
      return;
    }
    if (isBuiltInDictionaryWord(rawValidQuery)) {
      setValidActionNotice({
        tone: "warning",
        text: `DUPLICATE KAMUS UTAMA: "${cleanValidQuery}" sudah wujud dalam kamus standard BM/EN (tidak perlu ditambah).`,
      });
      validInputRef.current?.focus();
      validInputRef.current?.select();
      return;
    }

    setIsValidAdding(true);
    setValidActionNotice(null);
    try {
      const saveRes = await addCustomWord(cleanValidQuery, session);
      setDictRows(getCustomWordRows());
      if (saveRes?.alreadyExisted) {
        setValidActionNotice({
          tone: "danger",
          text: `DUPLICATE DITEMUI: "${cleanValidQuery}" sudah wujud dalam Kamus Khas.`,
        });
      } else {
        setValidQuery("");
        setValidActionNotice({
          tone: "success",
          text: `"${cleanValidQuery}" berjaya ditambah ke Kamus Khas.`,
        });
        notifyParentChanged();
      }
    } catch (err) {
      showError(
        `Gagal menambah istilah: ${err?.message || "Ralat pangkalan data."}`,
      );
    } finally {
      setIsValidAdding(false);
    }
  };

  const handleDeleteWord = async (entry) => {
    const key = String(entry.id);
    if (deletingValidKey !== null) {
      return;
    }
    setDeletingValidKey(key);
    setValidActionNotice(null);
    try {
      await deleteCustomWordById(entry.id, entry.rawPerkataan, session);
      setDictRows(getCustomWordRows());
      notifyParentChanged();
    } catch (err) {
      showError(
        `Gagal memadam istilah: ${err?.message || "Ralat pangkalan data."}`,
      );
    } finally {
      setDeletingValidKey(null);
    }
  };

  const handlePurgeWordDuplicates = async () => {
    if (duplicateWords.length === 0 || isValidBulkCleaning) {
      return;
    }
    setIsValidBulkCleaning(true);
    setValidActionNotice(null);
    try {
      const removedCount = await cleanupDuplicateCustomWords(
        duplicateWords,
        session,
      );
      setDictRows(getCustomWordRows());
      setValidFilter("ALL");
      setValidActionNotice({
        tone: "success",
        text: `Berjaya membuang ${removedCount} rekod duplicate daripada jadual Kamus Khas.`,
      });
      if (removedCount > 0) {
        notifyParentChanged();
      }
    } catch (err) {
      setValidActionNotice({
        tone: "danger",
        text: `Gagal membuang rekod duplicate: ${err?.message || "Ralat pangkalan data."}`,
      });
    } finally {
      setIsValidBulkCleaning(false);
    }
  };

  const displayedTypoNotice = typoActionNotice || typoEvaluation.notice;
  const displayedValidNotice = validActionNotice || validEvaluation.notice;

  return (
    <DialogModal
      open={open}
      onClose={onClose}
      title="Kamus Khas Berpusat (Supabase)"
      subtitle="Urus pasangan pembetulan kata silap dan senarai istilah rasmi yang sah merentas semua pengguna."
      size="4xl"
      disableClose={isMutating}
      bodyClassName="p-4 sm:p-6 space-y-4"
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <BookOpen
              className="w-4 h-4 text-accent-primary shrink-0"
              aria-hidden="true"
            />
            <span>Diselaraskan secara masa nyata ke pangkalan data</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            disabled={isMutating}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] text-sm font-bold shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Tutup
          </button>
        </div>
      }
    >
      <div
        role="tablist"
        aria-label="Bahagian Kamus Khas"
        className="flex flex-wrap items-center gap-2 border-b border-border-subtle pb-3"
      >
        <button
          id={tabTypoId}
          type="button"
          role="tab"
          aria-selected={activeTab === "TYPO"}
          aria-controls={panelTypoId}
          onClick={() => setActiveTab("TYPO")}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
            activeTab === "TYPO"
              ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
              : "bg-surface text-ink hover:bg-accent-primary-soft border border-border-subtle"
          }`}
        >
          Rekod Kata Silap ({analyzedCorrections.length})
        </button>
        <button
          id={tabValidId}
          type="button"
          role="tab"
          aria-selected={activeTab === "VALID"}
          aria-controls={panelValidId}
          onClick={() => setActiveTab("VALID")}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
            activeTab === "VALID"
              ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
              : "bg-surface text-ink hover:bg-accent-primary-soft border border-border-subtle"
          }`}
        >
          Perkataan Sah ({analyzedWords.length})
        </button>
        {isLoading && (
          <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-info-ink">
            <Loader2
              className="w-4 h-4 text-accent-primary animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>Menyegerak kamus...</span>
          </span>
        )}
      </div>

      {activeTab === "TYPO" && (
        <div
          id={panelTypoId}
          role="tabpanel"
          aria-labelledby={tabTypoId}
          className="space-y-3"
        >
          <p className="text-xs text-ink-muted leading-relaxed">
            Simpan pasangan perkataan atau frasa asal yang salah berserta
            pembetulan rasmi supaya sistem mencadangkannya secara automatik pada
            rekod lain. Butang Buang Salinan Sama hanya memadam pasangan (kata
            silap, pembetulan) yang sama; rekod konflik, kata sama, dan kamus
            sah perlu disemak atau dipadam secara berasingan.
          </p>

          <form
            onSubmit={handleAddTypo}
            className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
          >
            <div className="sm:col-span-5 min-w-0">
              <label htmlFor={typoWrongInputId} className="sr-only">
                Kata atau frasa silap asal
              </label>
              <input
                id={typoWrongInputId}
                type="text"
                value={typoWrong}
                onChange={(event) => {
                  setTypoWrong(event.target.value);
                  setTypoActionNotice(null);
                }}
                placeholder="Kata / Frasa Silap (Asal)..."
                autoComplete="off"
                className="w-full min-h-[44px] px-3 py-2 border border-critical/40 rounded-lg text-xs font-bold uppercase-input text-ink placeholder:text-ink-muted/80 focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-critical bg-critical-soft motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <div className="sm:col-span-5 min-w-0">
              <label htmlFor={typoRightInputId} className="sr-only">
                Pembetulan betul
              </label>
              <input
                id={typoRightInputId}
                type="text"
                value={typoRight}
                onChange={(event) => {
                  setTypoRight(event.target.value);
                  setTypoActionNotice(null);
                }}
                placeholder="Pembetulan Betul..."
                autoComplete="off"
                className="w-full min-h-[44px] px-3 py-2 border border-success/40 rounded-lg text-xs font-bold uppercase-input text-ink placeholder:text-ink-muted/80 focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-success bg-success-soft motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <button
              type="submit"
              disabled={!typoEvaluation.canAdd || isTypoAdding}
              className="sm:col-span-2 w-full min-h-[44px] px-3 py-2 bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] text-xs font-bold rounded-lg shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              {isTypoAdding && (
                <Loader2
                  className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              )}
              <span>{isTypoAdding ? "Menyimpan..." : "Rekod"}</span>
            </button>
          </form>

          <NoticeBanner notice={displayedTypoNotice} />

          <div className="flex flex-wrap items-center justify-between gap-2 bg-surface px-3 py-2 rounded-xl border border-border-subtle">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTypoFilter("ALL")}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  typoFilter === "ALL"
                    ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
                    : "bg-surface-elevated text-ink border border-border-strong hover:bg-accent-primary-soft"
                }`}
              >
                Semua ({analyzedCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter("DUP")}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  typoFilter === "DUP"
                    ? "bg-melaka-red text-white shadow-xs"
                    : "bg-surface-elevated text-ink border border-border-strong hover:bg-critical-soft"
                }`}
              >
                Salinan Sama ({duplicateCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter("CONFLICT")}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  typoFilter === "CONFLICT"
                    ? "bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] shadow-xs"
                    : "bg-surface-elevated text-ink border border-border-strong hover:bg-warning-soft"
                }`}
              >
                Konflik ({conflictCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter("SAME")}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  typoFilter === "SAME"
                    ? "bg-orange-700 text-white dark:bg-orange-400 dark:text-[#0B1730] shadow-xs"
                    : "bg-surface-elevated text-ink border border-border-strong hover:bg-orange-100 dark:hover:bg-orange-950/60"
                }`}
              >
                Kata Sama ({sameWordCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter("VALID")}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  typoFilter === "VALID"
                    ? "bg-hero-end text-white shadow-xs"
                    : "bg-surface-elevated text-ink border border-border-strong hover:bg-info-soft"
                }`}
              >
                Kamus Sah ({validWordCorrections.length})
              </button>
            </div>

            <button
              type="button"
              onClick={handlePurgeTypoDuplicates}
              disabled={isTypoBulkCleaning || duplicateCorrections.length === 0}
              className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-melaka-red hover:bg-[#990000] text-white text-xs font-bold shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer tabular-nums"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isTypoBulkCleaning
                  ? "Membuang Salinan Sama..."
                  : `Buang Salinan Sama (${duplicateCorrections.length})`}
              </span>
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-border-subtle bg-surface-elevated custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[700px]">
              <thead className="sticky top-0 bg-surface z-10 text-ink-muted text-[10px] uppercase tracking-wider font-bold border-b border-border-subtle">
                <tr>
                  <th className="p-2.5 w-14">ID</th>
                  <th className="p-2.5">Kata / Frasa Silap</th>
                  <th className="p-2.5">Pembetulan Betul</th>
                  <th className="p-2.5 w-52">Status</th>
                  <th className="p-2.5 w-36">Direkod Oleh</th>
                  <th className="p-2.5 text-center w-24">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-border-subtle">
                {filteredCorrections.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="p-6 text-center text-xs italic text-ink-muted"
                    >
                      {typoFilter === "DUP"
                        ? "Tiada rekod salinan sama (duplicate) dalam senarai kata silap."
                        : typoFilter === "CONFLICT"
                          ? "Tiada rekod konflik kata silap dalam senarai ini."
                          : typoFilter === "SAME"
                            ? "Tiada rekod kata sama dalam senarai ini."
                            : typoFilter === "VALID"
                              ? "Tiada rekod sedia ada dalam kamus sah."
                              : "Tiada rekod kata atau frasa silap disimpan lagi."}
                    </td>
                  </tr>
                ) : (
                  filteredCorrections.map((entry) => {
                    const rowKey = String(entry.id);
                    const isDeleting = deletingTypoKey === rowKey;
                    const badgeClass =
                      entry.statusKey === "EXACT_DUP"
                        ? "bg-critical-soft text-critical-ink border-critical/30"
                        : entry.statusKey === "CONFLICT"
                          ? "bg-warning-soft text-warning-ink border-warning/40"
                          : entry.statusKey === "SAME_WORD"
                            ? "bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950/70 dark:text-orange-200 dark:border-orange-800"
                            : entry.statusKey === "VALID_WORD"
                              ? "bg-info-soft text-info-ink border-info/30"
                              : "bg-success-soft text-success-ink border-success/30";
                    const rowClass = entry.isExactDuplicate
                      ? "bg-critical-soft/60 hover:bg-critical-soft motion-safe:transition-colors motion-safe:duration-150"
                      : entry.isConflict
                        ? "bg-warning-soft/60 hover:bg-warning-soft motion-safe:transition-colors motion-safe:duration-150"
                        : "hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150";

                    return (
                      <tr key={rowKey} className={rowClass}>
                        <td className="p-2.5 font-mono text-[11px] text-ink-muted tabular-nums">
                          #{entry.id}
                        </td>
                        <td className="p-2.5 font-extrabold text-critical-ink break-words">
                          <HighlightedMatch
                            text={entry.kata_salah}
                            query={cleanTypoWrong}
                          />
                        </td>
                        <td className="p-2.5 font-extrabold text-success-ink break-words">
                          <HighlightedMatch
                            text={entry.kata_betul}
                            query={cleanTypoRight}
                          />
                        </td>
                        <td className="p-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold border whitespace-nowrap ${badgeClass}`}
                          >
                            {entry.duplicateLabel}
                          </span>
                          {entry.isConflict && entry.conflictingBetul && (
                            <div className="mt-1 text-[10px] font-semibold text-warning-ink break-words">
                              Aktif: {entry.conflictingBetul}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-[10px] text-ink-muted">
                          <div
                            title={entry.ditambah_oleh}
                            className="font-semibold text-ink truncate max-w-[130px]"
                          >
                            {entry.ditambah_oleh}
                          </div>
                          <div className="tabular-nums">
                            {formatIsoDateMY(entry.created_at)}
                          </div>
                        </td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteTypo(entry)}
                            disabled={
                              deletingTypoKey !== null || isTypoBulkCleaning
                            }
                            className={`min-h-[44px] px-3 py-1.5 rounded-md text-[11px] font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              entry.isExactDuplicate
                                ? "bg-melaka-red hover:bg-[#990000] text-white shadow-xs"
                                : "bg-surface hover:bg-critical-soft text-ink hover:text-critical-ink border border-border-subtle hover:border-critical/30"
                            }`}
                          >
                            {isDeleting
                              ? "..."
                              : entry.isExactDuplicate
                                ? "Buang"
                                : "Padam"}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "VALID" && (
        <div
          id={panelValidId}
          role="tabpanel"
          aria-labelledby={tabValidId}
          className="space-y-3"
        >
          <p className="text-xs text-ink-muted leading-relaxed">
            Taip istilah di bawah untuk menyemak hasil carian / duplicate secara
            langsung sebelum menambah, atau urus dan buang rekod duplicate terus
            daripada jadual:
          </p>

          <form onSubmit={handleAddWord} className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <label htmlFor={validInputId} className="sr-only">
                Cari atau tambah istilah sah
              </label>
              <Search
                className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={validInputRef}
                id={validInputId}
                type="text"
                value={validQuery}
                onChange={(event) => {
                  setValidQuery(event.target.value);
                  setValidActionNotice(null);
                }}
                placeholder="Taip untuk cari / semak duplicate atau tambah istilah..."
                autoComplete="off"
                className="w-full min-h-[44px] pl-9 pr-11 py-2 border border-border-strong rounded-lg text-xs font-bold uppercase-input text-ink placeholder:text-ink-muted/80 focus:outline-none focus:ring-2 focus:ring-accent-primary bg-surface-elevated motion-safe:transition-colors motion-safe:duration-150"
              />
              {validQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setValidQuery("");
                    setValidActionNotice(null);
                    validInputRef.current?.focus();
                  }}
                  aria-label="Kosongkan carian istilah"
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface rounded-lg motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={!validEvaluation.canAdd || isValidAdding}
              className="min-h-[44px] px-4 py-2 bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] text-xs font-bold rounded-lg shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1.5 shrink-0"
            >
              {isValidAdding && (
                <Loader2
                  className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              )}
              <span>{isValidAdding ? "Menambah..." : "Tambah"}</span>
            </button>
          </form>

          <NoticeBanner notice={displayedValidNotice} />

          <div className="flex flex-wrap items-center justify-between gap-2 bg-surface px-3 py-2 rounded-xl border border-border-subtle">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setValidFilter("ALL")}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  validFilter === "ALL"
                    ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
                    : "bg-surface-elevated text-ink border border-border-strong hover:bg-accent-primary-soft"
                }`}
              >
                Semua ({analyzedWords.length})
              </button>
              <button
                type="button"
                onClick={() => setValidFilter("DUP")}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  validFilter === "DUP"
                    ? "bg-melaka-red text-white shadow-xs"
                    : "bg-surface-elevated text-ink border border-border-strong hover:bg-critical-soft"
                }`}
              >
                Duplicate ({duplicateWords.length})
              </button>
            </div>

            <button
              type="button"
              onClick={handlePurgeWordDuplicates}
              disabled={isValidBulkCleaning || duplicateWords.length === 0}
              className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-melaka-red hover:bg-[#990000] text-white text-xs font-bold shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer tabular-nums"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isValidBulkCleaning
                  ? "Membuang Duplicate..."
                  : `Buang Duplicate (${duplicateWords.length})`}
              </span>
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-border-subtle bg-surface-elevated custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[560px]">
              <thead className="sticky top-0 bg-surface z-10 text-ink-muted text-[10px] uppercase tracking-wider font-bold border-b border-border-subtle">
                <tr>
                  <th className="p-2.5 w-14">ID</th>
                  <th className="p-2.5">Perkataan / Istilah</th>
                  <th className="p-2.5 w-44">Status</th>
                  <th className="p-2.5 w-36">Direkod Oleh</th>
                  <th className="p-2.5 text-center w-24">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-border-subtle">
                {filteredWords.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="p-6 text-center text-xs italic text-ink-muted"
                    >
                      {cleanValidQuery
                        ? `Tiada rekod padanan bagi "${cleanValidQuery}" dalam paparan ini.`
                        : validFilter === "DUP"
                          ? "Tiada rekod duplicate dalam Kamus Khas."
                          : "Tiada istilah khas disimpan lagi."}
                    </td>
                  </tr>
                ) : (
                  filteredWords.map((entry) => {
                    const rowKey = String(entry.id);
                    const isDeleting = deletingValidKey === rowKey;
                    const badgeClass = entry.isRepeatedInTable
                      ? "bg-critical-soft text-critical-ink border-critical/30"
                      : entry.isBuiltInDup
                        ? "bg-warning-soft text-warning-ink border-warning/40"
                        : "bg-success-soft text-success-ink border-success/30";

                    return (
                      <tr
                        key={rowKey}
                        className={
                          entry.isDuplicate
                            ? "bg-critical-soft/60 hover:bg-critical-soft motion-safe:transition-colors motion-safe:duration-150"
                            : "hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150"
                        }
                      >
                        <td className="p-2.5 font-mono text-[11px] text-ink-muted tabular-nums">
                          #{entry.id}
                        </td>
                        <td className="p-2.5 font-extrabold text-ink break-words">
                          <HighlightedMatch
                            text={entry.perkataan}
                            query={cleanValidQuery}
                          />
                        </td>
                        <td className="p-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold border whitespace-nowrap ${badgeClass}`}
                          >
                            {entry.duplicateLabel}
                          </span>
                        </td>
                        <td className="p-2.5 text-[10px] text-ink-muted">
                          <div
                            title={entry.ditambah_oleh}
                            className="font-semibold text-ink truncate max-w-[130px]"
                          >
                            {entry.ditambah_oleh}
                          </div>
                          <div className="tabular-nums">
                            {formatIsoDateMY(entry.created_at)}
                          </div>
                        </td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteWord(entry)}
                            disabled={
                              deletingValidKey !== null || isValidBulkCleaning
                            }
                            className={`min-h-[44px] px-3 py-1.5 rounded-md text-[11px] font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              entry.isDuplicate
                                ? "bg-melaka-red hover:bg-[#990000] text-white shadow-xs"
                                : "bg-surface hover:bg-critical-soft text-ink hover:text-critical-ink border border-border-subtle hover:border-critical/30"
                            }`}
                          >
                            {isDeleting
                              ? "..."
                              : entry.isDuplicate
                                ? "Buang"
                                : "Padam"}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </DialogModal>
  );
}

export default CustomDictionaryModal;
