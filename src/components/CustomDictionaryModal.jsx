import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookOpen, Loader2, Search, Trash2, X } from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { useToast } from './ToastProvider.jsx';
import { formatIsoDateMY } from '../lib/formatters.js';
import {
  isBuiltInDictionaryWord,
  normalizeSpellApostrophes,
  normalizeSpellPhrase
} from '../lib/spellcheck/engine.js';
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
  subscribeSpellcheckUpdates
} from '../lib/spellcheck/service.js';

const NOTICE_STYLES = Object.freeze({
  success:
    'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-200',
  danger:
    'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/50 dark:border-red-800 dark:text-red-200',
  warning:
    'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-200',
  info:
    'bg-teal-50 border-teal-200 text-teal-800 dark:bg-teal-950/50 dark:border-teal-800 dark:text-teal-200'
});

function HighlightedMatch({ text, query }) {
  const source = String(text || '');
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
      <mark className="bg-amber-200 dark:bg-amber-700/70 text-slate-900 dark:text-amber-50 px-0.5 rounded font-extrabold">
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
  const isUrgent = notice.tone === 'danger' || notice.tone === 'warning';
  return (
    <div
      role={isUrgent ? 'alert' : 'status'}
      aria-live={isUrgent ? 'assertive' : 'polite'}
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
  onDictionaryChanged = null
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

  const [activeTab, setActiveTab] = useState('TYPO');
  const [isLoading, setIsLoading] = useState(false);

  const [dictRows, setDictRows] = useState(() => getCustomWordRows());
  const [typoRows, setTypoRows] = useState(() => getCustomCorrectionRows());
  const [dictVersion, setDictVersion] = useState(0);

  const [typoWrong, setTypoWrong] = useState('');
  const [typoRight, setTypoRight] = useState('');
  const [typoFilter, setTypoFilter] = useState('ALL');
  const [typoActionNotice, setTypoActionNotice] = useState(null);
  const [isTypoAdding, setIsTypoAdding] = useState(false);
  const [isTypoBulkCleaning, setIsTypoBulkCleaning] = useState(false);
  const [deletingTypoKey, setDeletingTypoKey] = useState(null);

  const [validQuery, setValidQuery] = useState('');
  const [validFilter, setValidFilter] = useState('ALL');
  const [validActionNotice, setValidActionNotice] = useState(null);
  const [isValidAdding, setIsValidAdding] = useState(false);
  const [isValidBulkCleaning, setIsValidBulkCleaning] = useState(false);
  const [deletingValidKey, setDeletingValidKey] = useState(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    let cancelled = false;
    setActiveTab('TYPO');
    setTypoFilter('ALL');
    setValidFilter('ALL');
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
    [dictRows]
  );

  const analyzedCorrections = useMemo(
    () => analyzeCustomCorrectionEntries(typoRows),
    [typoRows, dictRows, dictVersion]
  );

  const duplicateCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.isExactDuplicate),
    [analyzedCorrections]
  );

  const conflictCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.isConflict),
    [analyzedCorrections]
  );

  const sameWordCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.statusKey === 'SAME_WORD'),
    [analyzedCorrections]
  );

  const validWordCorrections = useMemo(
    () => analyzedCorrections.filter((item) => item.statusKey === 'VALID_WORD'),
    [analyzedCorrections]
  );

  const analyzedWords = useMemo(
    () => analyzeCustomDictionaryEntries(dictRows),
    [dictRows]
  );

  const duplicateWords = useMemo(
    () => analyzedWords.filter((item) => item.isDuplicate),
    [analyzedWords]
  );

  const rawTypoWrong = normalizeSpellApostrophes(typoWrong).replace(/\s+/g, ' ').trim();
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
          tone: 'warning',
          text: `KATA SAMA: Kata/frasa silap dan pembetulan betul tidak boleh sama ("${cleanTypoWrong}").`
        }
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
      const idsText = exactPairMatches.map((item) => `#${item.id}`).join(', ');
      return {
        canAdd: false,
        notice: {
          tone: 'danger',
          text: `DUPLICATE (SALINAN SAMA): Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" sudah wujud (${exactPairMatches.length} rekod: ${idsText}).`
        }
      };
    }

    const activeTypoMap = getCustomCorrectionMap();
    const mappedBetul = cleanTypoWrong ? activeTypoMap.get(cleanTypoWrong) : null;

    if (sameSalahMatches.length === 0 && mappedBetul) {
      if (cleanTypoRight && mappedBetul === cleanTypoRight) {
        return {
          canAdd: false,
          notice: {
            tone: 'danger',
            text: `DUPLICATE (SALINAN SAMA): Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" sedang disegerakkan ke jadual.`
          }
        };
      }
      if (cleanTypoRight.length >= 2) {
        return {
          canAdd: false,
          notice: {
            tone: 'warning',
            text: `KONFLIK (KATA SILAP SAMA): "${cleanTypoWrong}" sudah dipetakan kepada "${mappedBetul}". Padam rekod sedia ada jika mahu tukar kepada "${cleanTypoRight}".`
          }
        };
      }
      return {
        canAdd: false,
        notice: {
          tone: 'warning',
          text: `KATA SILAP SEDIA ADA: "${cleanTypoWrong}" telah dipetakan kepada "${mappedBetul}". Taip pembetulan betul untuk semakan salinan sama atau konflik.`
        }
      };
    }

    if (sameSalahMatches.length > 0) {
      const idsText = sameSalahMatches.map((item) => `#${item.id}`).join(', ');
      const primaryBetul = mappedBetul || sameSalahMatches[0].kata_betul;
      if (cleanTypoRight.length >= 2) {
        return {
          canAdd: false,
          notice: {
            tone: 'warning',
            text: `KONFLIK (KATA SILAP SAMA): "${cleanTypoWrong}" sudah dipetakan kepada "${primaryBetul}" (${sameSalahMatches.length} rekod: ${idsText}). Padam rekod sedia ada jika mahu tukar kepada "${cleanTypoRight}".`
          }
        };
      }
      return {
        canAdd: false,
        notice: {
          tone: 'warning',
          text: `KATA SILAP SEDIA ADA: "${cleanTypoWrong}" telah dipetakan kepada "${primaryBetul}" (${sameSalahMatches.length} rekod: ${idsText}). Taip pembetulan betul untuk semakan salinan sama atau konflik.`
        }
      };
    }

    if (cleanTypoWrong.length >= 2 && cleanTypoRight.length >= 2) {
      const isValidSingleWord =
        !cleanTypoWrong.includes(' ') &&
        (dictWordsSet.has(cleanTypoWrong) || isBuiltInDictionaryWord(rawTypoWrong));
      if (isValidSingleWord) {
        return {
          canAdd: true,
          notice: {
            tone: 'info',
            text: `SEDIA ADA (KAMUS SAH): "${cleanTypoWrong}" wujud dalam kamus utama atau Perkataan Sah, tetapi masih boleh direkodkan sebagai pembetulan pilihan ("${cleanTypoWrong}" -> "${cleanTypoRight}").`
          }
        };
      }
      return {
        canAdd: true,
        notice: {
          tone: 'success',
          text: `Rekod unik sedia disimpan: "${cleanTypoWrong}" -> "${cleanTypoRight}".`
        }
      };
    }
    return {
      canAdd: false,
      notice: {
        tone: 'info',
        text: 'Masukkan sekurang-kurangnya 2 aksara untuk kata/frasa silap dan pembetulan betul.'
      }
    };
  }, [analyzedCorrections, cleanTypoWrong, cleanTypoRight, rawTypoWrong, dictWordsSet, dictVersion]);

  const filteredCorrections = useMemo(() => {
    let list = analyzedCorrections;
    if (typoFilter === 'DUP') {
      list = analyzedCorrections.filter((item) => item.isExactDuplicate);
    } else if (typoFilter === 'CONFLICT') {
      list = analyzedCorrections.filter((item) => item.isConflict);
    } else if (typoFilter === 'SAME') {
      list = analyzedCorrections.filter((item) => item.statusKey === 'SAME_WORD');
    } else if (typoFilter === 'VALID') {
      list = analyzedCorrections.filter((item) => item.statusKey === 'VALID_WORD');
    }
    if (cleanTypoWrong || cleanTypoRight) {
      list = list.filter(
        (item) =>
          (cleanTypoWrong &&
            (item.kata_salah.includes(cleanTypoWrong) ||
              item.kata_betul.includes(cleanTypoWrong))) ||
          (cleanTypoRight &&
            (item.kata_betul.includes(cleanTypoRight) ||
              item.kata_salah.includes(cleanTypoRight)))
      );
    }
    return list;
  }, [analyzedCorrections, typoFilter, cleanTypoWrong, cleanTypoRight]);

  const rawValidQuery = normalizeSpellApostrophes(validQuery).replace(/\s+/g, ' ').trim();
  const cleanValidQuery = rawValidQuery.toUpperCase();

  const validEvaluation = useMemo(() => {
    if (!cleanValidQuery) {
      return { canAdd: false, notice: null };
    }
    const exactMatches = analyzedWords.filter(
      (item) => item.perkataan === cleanValidQuery
    );
    const partialMatches = analyzedWords.filter((item) =>
      item.perkataan.includes(cleanValidQuery)
    );
    if (exactMatches.length > 0) {
      const idsText = exactMatches.map((item) => `#${item.id}`).join(', ');
      return {
        canAdd: false,
        notice: {
          tone: 'danger',
          text: `DUPLICATE DITEMUI: "${cleanValidQuery}" sudah wujud dalam Kamus Khas (${exactMatches.length} rekod: ${idsText}).`
        }
      };
    }
    if (cleanValidQuery.length >= 2 && isBuiltInDictionaryWord(rawValidQuery)) {
      return {
        canAdd: false,
        notice: {
          tone: 'warning',
          text: `DUPLICATE KAMUS UTAMA: "${cleanValidQuery}" sudah wujud dalam kamus standard BM/EN (tidak perlu ditambah).`
        }
      };
    }
    if (partialMatches.length > 0) {
      return {
        canAdd: cleanValidQuery.length >= 2,
        notice: {
          tone: 'info',
          text: `Hasil carian: ${partialMatches.length} istilah hampir serupa ditemui dalam jadual Kamus Khas di bawah.`
        }
      };
    }
    if (cleanValidQuery.length >= 2) {
      return {
        canAdd: true,
        notice: {
          tone: 'success',
          text: `Tiada duplicate ditemui bagi "${cleanValidQuery}". Sedia untuk ditambah ke Kamus Khas.`
        }
      };
    }
    return { canAdd: false, notice: null };
  }, [analyzedWords, cleanValidQuery, rawValidQuery]);

  const filteredWords = useMemo(() => {
    let list =
      validFilter === 'DUP'
        ? analyzedWords.filter((item) => item.isDuplicate)
        : analyzedWords;
    if (cleanValidQuery) {
      list = list.filter(
        (item) =>
          item.perkataan.includes(cleanValidQuery) ||
          item.ditambah_oleh.toUpperCase().includes(cleanValidQuery)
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
    if (typeof onDictionaryChanged === 'function') {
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
      const saveRes = await addCustomCorrection(cleanTypoWrong, cleanTypoRight, session);
      setTypoRows(getCustomCorrectionRows());
      if (saveRes?.alreadyExisted) {
        if (saveRes.isConflict) {
          setTypoActionNotice({
            tone: 'warning',
            text: `KONFLIK (KATA SILAP SAMA): "${cleanTypoWrong}" sudah dipetakan kepada "${saveRes.kata_betul || cleanTypoRight}". Rekod pertama kekal aktif.`
          });
        } else {
          setTypoActionNotice({
            tone: 'danger',
            text: `DUPLICATE (SALINAN SAMA): Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" sudah wujud dalam rekod kata silap.`
          });
        }
      } else {
        setTypoWrong('');
        setTypoRight('');
        setTypoActionNotice({
          tone: 'success',
          text: `Pasangan "${cleanTypoWrong}" -> "${cleanTypoRight}" berjaya direkodkan.`
        });
        notifyParentChanged();
      }
    } catch (err) {
      showError(
        `Gagal menyimpan rekod kata silap: ${err?.message || 'Ralat pangkalan data.'}`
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
        `Gagal memadam rekod kata silap: ${err?.message || 'Ralat pangkalan data.'}`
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
        session
      );
      setTypoRows(getCustomCorrectionRows());
      setTypoFilter('ALL');
      setTypoActionNotice({
        tone: 'success',
        text: `Berjaya membuang ${removedCount} rekod duplicate (salinan sama) daripada senarai kata silap.`
      });
      if (removedCount > 0) {
        notifyParentChanged();
      }
    } catch (err) {
      setTypoActionNotice({
        tone: 'danger',
        text: `Gagal membuang salinan sama: ${err?.message || 'Ralat pangkalan data.'}`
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
        tone: 'danger',
        text: `DUPLICATE DITEMUI: "${cleanValidQuery}" sudah wujud dalam Kamus Khas.`
      });
      validInputRef.current?.focus();
      validInputRef.current?.select();
      return;
    }
    if (isBuiltInDictionaryWord(rawValidQuery)) {
      setValidActionNotice({
        tone: 'warning',
        text: `DUPLICATE KAMUS UTAMA: "${cleanValidQuery}" sudah wujud dalam kamus standard BM/EN (tidak perlu ditambah).`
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
          tone: 'danger',
          text: `DUPLICATE DITEMUI: "${cleanValidQuery}" sudah wujud dalam Kamus Khas.`
        });
      } else {
        setValidQuery('');
        setValidActionNotice({
          tone: 'success',
          text: `"${cleanValidQuery}" berjaya ditambah ke Kamus Khas.`
        });
        notifyParentChanged();
      }
    } catch (err) {
      showError(
        `Gagal menambah istilah: ${err?.message || 'Ralat pangkalan data.'}`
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
        `Gagal memadam istilah: ${err?.message || 'Ralat pangkalan data.'}`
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
      const removedCount = await cleanupDuplicateCustomWords(duplicateWords, session);
      setDictRows(getCustomWordRows());
      setValidFilter('ALL');
      setValidActionNotice({
        tone: 'success',
        text: `Berjaya membuang ${removedCount} rekod duplicate daripada jadual Kamus Khas.`
      });
      if (removedCount > 0) {
        notifyParentChanged();
      }
    } catch (err) {
      setValidActionNotice({
        tone: 'danger',
        text: `Gagal membuang rekod duplicate: ${err?.message || 'Ralat pangkalan data.'}`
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
          <p className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <BookOpen className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
            <span>Diselaraskan secara masa nyata ke pangkalan data</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            disabled={isMutating}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold shadow-xs transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Tutup
          </button>
        </div>
      }
    >
      <div
        role="tablist"
        aria-label="Bahagian Kamus Khas"
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-3"
      >
        <button
          id={tabTypoId}
          type="button"
          role="tab"
          aria-selected={activeTab === 'TYPO'}
          aria-controls={panelTypoId}
          onClick={() => setActiveTab('TYPO')}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold transition-colors duration-150 cursor-pointer tabular-nums ${
            activeTab === 'TYPO'
              ? 'bg-teal-700 text-white shadow-xs'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          Rekod Kata Silap ({analyzedCorrections.length})
        </button>
        <button
          id={tabValidId}
          type="button"
          role="tab"
          aria-selected={activeTab === 'VALID'}
          aria-controls={panelValidId}
          onClick={() => setActiveTab('VALID')}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold transition-colors duration-150 cursor-pointer tabular-nums ${
            activeTab === 'VALID'
              ? 'bg-teal-700 text-white shadow-xs'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          Perkataan Sah ({analyzedWords.length})
        </button>
        {isLoading && (
          <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300">
            <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <span>Menyegerak kamus...</span>
          </span>
        )}
      </div>

      {activeTab === 'TYPO' && (
        <div
          id={panelTypoId}
          role="tabpanel"
          aria-labelledby={tabTypoId}
          className="space-y-3"
        >
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Simpan pasangan perkataan atau frasa asal yang salah berserta pembetulan rasmi supaya sistem mencadangkannya secara automatik pada rekod lain. Butang Buang Salinan Sama hanya memadam pasangan (kata silap, pembetulan) yang sama; rekod konflik, kata sama, dan kamus sah perlu disemak atau dipadam secara berasingan.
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
                className="w-full min-h-[44px] px-3 py-2 border border-red-300 dark:border-red-800 rounded-lg text-xs font-bold uppercase-input text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-red-400 bg-red-50/30 dark:bg-red-950/20"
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
                className="w-full min-h-[44px] px-3 py-2 border border-emerald-300 dark:border-emerald-800 rounded-lg text-xs font-bold uppercase-input text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/20"
              />
            </div>

            <button
              type="submit"
              disabled={!typoEvaluation.canAdd || isTypoAdding}
              className="sm:col-span-2 w-full min-h-[44px] px-3 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold rounded-lg transition-colors duration-150 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              {isTypoAdding && (
                <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              )}
              <span>{isTypoAdding ? 'Menyimpan...' : 'Rekod'}</span>
            </button>
          </form>

          <NoticeBanner notice={displayedTypoNotice} />

          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 dark:bg-slate-800/70 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTypoFilter('ALL')}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors duration-150 cursor-pointer tabular-nums ${
                  typoFilter === 'ALL'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700'
                }`}
              >
                Semua ({analyzedCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter('DUP')}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                  typoFilter === 'DUP'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700'
                }`}
              >
                Salinan Sama ({duplicateCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter('CONFLICT')}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                  typoFilter === 'CONFLICT'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700'
                }`}
              >
                Konflik ({conflictCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter('SAME')}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                  typoFilter === 'SAME'
                    ? 'bg-orange-600 text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700'
                }`}
              >
                Kata Sama ({sameWordCorrections.length})
              </button>
              <button
                type="button"
                onClick={() => setTypoFilter('VALID')}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                  typoFilter === 'VALID'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700'
                }`}
              >
                Kamus Sah ({validWordCorrections.length})
              </button>
            </div>

            <button
              type="button"
              onClick={handlePurgeTypoDuplicates}
              disabled={isTypoBulkCleaning || duplicateCorrections.length === 0}
              className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-xs transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer tabular-nums"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isTypoBulkCleaning
                  ? 'Membuang Salinan Sama...'
                  : `Buang Salinan Sama (${duplicateCorrections.length})`}
              </span>
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[700px]">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 z-10 text-slate-600 dark:text-slate-300 text-[10px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-2.5 w-14">ID</th>
                  <th className="p-2.5">Kata / Frasa Silap</th>
                  <th className="p-2.5">Pembetulan Betul</th>
                  <th className="p-2.5 w-52">Status</th>
                  <th className="p-2.5 w-36">Direkod Oleh</th>
                  <th className="p-2.5 text-center w-24">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                {filteredCorrections.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="p-6 text-center text-xs italic text-slate-500 dark:text-slate-400"
                    >
                      {typoFilter === 'DUP'
                        ? 'Tiada rekod salinan sama (duplicate) dalam senarai kata silap.'
                        : typoFilter === 'CONFLICT'
                          ? 'Tiada rekod konflik kata silap dalam senarai ini.'
                          : typoFilter === 'SAME'
                            ? 'Tiada rekod kata sama dalam senarai ini.'
                            : typoFilter === 'VALID'
                              ? 'Tiada rekod sedia ada dalam kamus sah.'
                              : 'Tiada rekod kata atau frasa silap disimpan lagi.'}
                    </td>
                  </tr>
                ) : (
                  filteredCorrections.map((entry) => {
                    const rowKey = String(entry.id);
                    const isDeleting = deletingTypoKey === rowKey;
                    const badgeClass =
                      entry.statusKey === 'EXACT_DUP'
                        ? 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-800'
                        : entry.statusKey === 'CONFLICT'
                          ? 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800'
                          : entry.statusKey === 'SAME_WORD'
                            ? 'bg-orange-100 text-orange-900 border-orange-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-800'
                            : entry.statusKey === 'VALID_WORD'
                              ? 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
                    const rowClass = entry.isExactDuplicate
                      ? 'bg-red-50/50 hover:bg-red-50 dark:bg-red-950/20 dark:hover:bg-red-950/35 transition-colors'
                      : entry.isConflict
                        ? 'bg-amber-50/40 hover:bg-amber-50/70 dark:bg-amber-950/15 dark:hover:bg-amber-950/30 transition-colors'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors';

                    return (
                      <tr key={rowKey} className={rowClass}>
                        <td className="p-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          #{entry.id}
                        </td>
                        <td className="p-2.5 font-extrabold text-red-700 dark:text-red-300 break-words">
                          <HighlightedMatch text={entry.kata_salah} query={cleanTypoWrong} />
                        </td>
                        <td className="p-2.5 font-extrabold text-emerald-700 dark:text-emerald-300 break-words">
                          <HighlightedMatch text={entry.kata_betul} query={cleanTypoRight} />
                        </td>
                        <td className="p-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold border whitespace-nowrap ${badgeClass}`}
                          >
                            {entry.duplicateLabel}
                          </span>
                          {entry.isConflict && entry.conflictingBetul && (
                            <div className="mt-1 text-[10px] font-semibold text-amber-800 dark:text-amber-300 break-words">
                              Aktif: {entry.conflictingBetul}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-[10px] text-slate-500 dark:text-slate-400">
                          <div
                            title={entry.ditambah_oleh}
                            className="font-semibold text-slate-700 dark:text-slate-200 truncate max-w-[130px]"
                          >
                            {entry.ditambah_oleh}
                          </div>
                          <div className="tabular-nums">{formatIsoDateMY(entry.created_at)}</div>
                        </td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteTypo(entry)}
                            disabled={deletingTypoKey !== null || isTypoBulkCleaning}
                            className={`min-h-[36px] px-2.5 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              entry.isExactDuplicate
                                ? 'bg-red-600 hover:bg-red-700 text-white shadow-xs'
                                : 'bg-slate-100 hover:bg-red-100 text-slate-700 hover:text-red-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-red-950/60 dark:hover:text-red-300'
                            }`}
                          >
                            {isDeleting ? '...' : entry.isExactDuplicate ? 'Buang' : 'Padam'}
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

      {activeTab === 'VALID' && (
        <div
          id={panelValidId}
          role="tabpanel"
          aria-labelledby={tabValidId}
          className="space-y-3"
        >
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Taip istilah di bawah untuk menyemak hasil carian / duplicate secara langsung sebelum menambah, atau urus dan buang rekod duplicate terus daripada jadual:
          </p>

          <form onSubmit={handleAddWord} className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <label htmlFor={validInputId} className="sr-only">
                Cari atau tambah istilah sah
              </label>
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
                className="w-full min-h-[44px] pl-9 pr-11 py-2 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-bold uppercase-input text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 bg-white dark:bg-slate-900"
              />
              {validQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setValidQuery('');
                    setValidActionNotice(null);
                    validInputRef.current?.focus();
                  }}
                  aria-label="Kosongkan carian istilah"
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={!validEvaluation.canAdd || isValidAdding}
              className="min-h-[44px] px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold rounded-lg transition-colors duration-150 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1.5 shrink-0"
            >
              {isValidAdding && (
                <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              )}
              <span>{isValidAdding ? 'Menambah...' : 'Tambah'}</span>
            </button>
          </form>

          <NoticeBanner notice={displayedValidNotice} />

          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 dark:bg-slate-800/70 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setValidFilter('ALL')}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors duration-150 cursor-pointer tabular-nums ${
                  validFilter === 'ALL'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700'
                }`}
              >
                Semua ({analyzedWords.length})
              </button>
              <button
                type="button"
                onClick={() => setValidFilter('DUP')}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                  validFilter === 'DUP'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700'
                }`}
              >
                Duplicate ({duplicateWords.length})
              </button>
            </div>

            <button
              type="button"
              onClick={handlePurgeWordDuplicates}
              disabled={isValidBulkCleaning || duplicateWords.length === 0}
              className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-xs transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer tabular-nums"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isValidBulkCleaning
                  ? 'Membuang Duplicate...'
                  : `Buang Duplicate (${duplicateWords.length})`}
              </span>
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[560px]">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 z-10 text-slate-600 dark:text-slate-300 text-[10px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-2.5 w-14">ID</th>
                  <th className="p-2.5">Perkataan / Istilah</th>
                  <th className="p-2.5 w-44">Status</th>
                  <th className="p-2.5 w-36">Direkod Oleh</th>
                  <th className="p-2.5 text-center w-24">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                {filteredWords.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="p-6 text-center text-xs italic text-slate-500 dark:text-slate-400"
                    >
                      {cleanValidQuery
                        ? `Tiada rekod padanan bagi "${cleanValidQuery}" dalam paparan ini.`
                        : validFilter === 'DUP'
                          ? 'Tiada rekod duplicate dalam Kamus Khas.'
                          : 'Tiada istilah khas disimpan lagi.'}
                    </td>
                  </tr>
                ) : (
                  filteredWords.map((entry) => {
                    const rowKey = String(entry.id);
                    const isDeleting = deletingValidKey === rowKey;
                    const badgeClass = entry.isRepeatedInTable
                      ? 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-800'
                      : entry.isBuiltInDup
                        ? 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';

                    return (
                      <tr
                        key={rowKey}
                        className={
                          entry.isDuplicate
                            ? 'bg-red-50/50 hover:bg-red-50 dark:bg-red-950/20 dark:hover:bg-red-950/35 transition-colors'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors'
                        }
                      >
                        <td className="p-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          #{entry.id}
                        </td>
                        <td className="p-2.5 font-extrabold text-slate-800 dark:text-slate-100 break-words">
                          <HighlightedMatch text={entry.perkataan} query={cleanValidQuery} />
                        </td>
                        <td className="p-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold border whitespace-nowrap ${badgeClass}`}
                          >
                            {entry.duplicateLabel}
                          </span>
                        </td>
                        <td className="p-2.5 text-[10px] text-slate-500 dark:text-slate-400">
                          <div
                            title={entry.ditambah_oleh}
                            className="font-semibold text-slate-700 dark:text-slate-200 truncate max-w-[130px]"
                          >
                            {entry.ditambah_oleh}
                          </div>
                          <div className="tabular-nums">{formatIsoDateMY(entry.created_at)}</div>
                        </td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteWord(entry)}
                            disabled={deletingValidKey !== null || isValidBulkCleaning}
                            className={`min-h-[36px] px-2.5 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              entry.isDuplicate
                                ? 'bg-red-600 hover:bg-red-700 text-white shadow-xs'
                                : 'bg-slate-100 hover:bg-red-100 text-slate-700 hover:text-red-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-red-950/60 dark:hover:text-red-300'
                            }`}
                          >
                            {isDeleting ? '...' : entry.isDuplicate ? 'Buang' : 'Padam'}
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