import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Loader2,
  Send,
  UploadCloud,
  X
} from 'lucide-react';
import { RecipientPicker } from '../components/RecipientPicker.jsx';
import { SpellcheckAssistant } from '../components/SpellcheckAssistant.jsx';
import { useToast } from '../components/ToastProvider.jsx';
import {
  getEnvReady,
  getSupabase,
  isDbConnected
} from '../lib/config.js';
import {
  getTodayIsoMY,
  isAllowedUploadFile,
  normalizeEmail,
  normalizeTextUpper
} from '../lib/formatters.js';
import {
  MAX_UPLOAD_SIZE_MB,
  isGasConfigured,
  notifyMemoGas,
  uploadFileToGas
} from '../lib/gas-client.js';
import { CacheService } from '../lib/idb-cache.js';
import { isSuperAdminUser } from '../lib/auth.js';

function getCurrentTimeHHMM() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function buildInitialFormState() {
  const today = getTodayIsoMY();
  return {
    noRujukan: '',
    noTambahan: '',
    dari: '',
    tajukProgram: '',
    tarikhSurat: today,
    tarikhTerima: today,
    masaRekod: getCurrentTimeHHMM(),
    sektor: '',
    unit: ''
  };
}

export function RegisterPage({
  session = null,
  pegawaiList = [],
  dbConnected = true,
  onBack = null,
  onRegistered = null
}) {
  const { showError, showSuccess, showWarning } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');

  const noRujukanId = `${baseId}-no-rujukan`;
  const noTambahanId = `${baseId}-no-tambahan`;
  const dariId = `${baseId}-dari`;
  const tajukId = `${baseId}-tajuk`;
  const tarikhSuratId = `${baseId}-tarikh-surat`;
  const tarikhTerimaId = `${baseId}-tarikh-terima`;
  const masaRekodId = `${baseId}-masa-rekod`;
  const fileInputId = `${baseId}-file`;
  const errorBoxId = `${baseId}-error`;

  const noRujukanRef = useRef(null);
  const dariRef = useRef(null);
  const tajukRef = useRef(null);
  const fileInputRef = useRef(null);
  const mountedRef = useRef(true);

  const [form, setForm] = useState(buildInitialFormState);
  const [selectedRecipients, setSelectedRecipients] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const [activeSpellField, setActiveSpellField] = useState(null);
  const [tajukCaret, setTajukCaret] = useState(0);
  const [dariCaret, setDariCaret] = useState(0);
  const [ignoredTajukWords, setIgnoredTajukWords] = useState(() => new Set());
  const [ignoredDariWords, setIgnoredDariWords] = useState(() => new Set());

  const [errorMessage, setErrorMessage] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [fileError, setFileError] = useState('');
  const [submitStage, setSubmitStage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isSuperAdmin = isSuperAdminUser(session);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errorMessage) {
      setErrorMessage('');
    }
  };

  const resetForm = () => {
    setForm(buildInitialFormState());
    setSelectedRecipients([]);
    setSelectedFile(null);
    setIgnoredTajukWords(new Set());
    setIgnoredDariWords(new Set());
    setRecipientError('');
    setFileError('');
    setErrorMessage('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const validateAndAttachFile = (file) => {
    if (!file) {
      return;
    }
    if (!isAllowedUploadFile(file)) {
      const msg =
        'Hanya fail PDF, JPG, PNG, atau WEBP dibenarkan untuk muat naik.';
      setFileError(msg);
      showError(msg);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }
    const maxBytes = MAX_UPLOAD_SIZE_MB * 1024 * 1024;
    if (file.size > maxBytes) {
      const msg = `Saiz fail melebihi had ${MAX_UPLOAD_SIZE_MB}MB.`;
      setFileError(msg);
      showError(msg);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }
    setFileError('');
    setSelectedFile(file);
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0] || null;
    if (file) {
      validateAndAttachFile(file);
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragOver(false);
    if (isSubmitting) {
      return;
    }
    const file = event.dataTransfer?.files?.[0] || null;
    if (file) {
      validateAndAttachFile(file);
    }
  };

  const handleRemoveFile = () => {
    setSelectedFile(null);
    setFileError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleApplyTajukReplacement = (updatedText, nextCaret) => {
    setForm((prev) => ({ ...prev, tajukProgram: updatedText }));
    setTajukCaret(nextCaret);
    window.requestAnimationFrame(() => {
      const el = tajukRef.current;
      if (el && typeof el.setSelectionRange === 'function') {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleApplyDariReplacement = (updatedText, nextCaret) => {
    setForm((prev) => ({ ...prev, dari: updatedText }));
    setDariCaret(nextCaret);
    window.requestAnimationFrame(() => {
      const el = dariRef.current;
      if (el && typeof el.setSelectionRange === 'function') {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleIgnoreTajukWord = (word) => {
    setIgnoredTajukWords((prev) => {
      const next = new Set(prev);
      next.add(word);
      return next;
    });
  };

  const handleIgnoreDariWord = (word) => {
    setIgnoredDariWords((prev) => {
      const next = new Set(prev);
      next.add(word);
      return next;
    });
  };

  const recipientSummary = useMemo(() => {
    const names = selectedRecipients
      .map((item) => String(item?.nama || item?.emel || '').trim())
      .filter(Boolean);
    const emails = selectedRecipients
      .map((item) => normalizeEmail(item?.emel))
      .filter(Boolean);
    return {
      namesText: names.join(', '),
      emailsText: emails.join(', '),
      names,
      emails
    };
  }, [selectedRecipients]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (!dbConnected || !isDbConnected()) {
      const msg =
        'Sistem sedang tergendala. Pendaftaran surat tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.';
      setErrorMessage(msg);
      return;
    }

    const cleanNoRujukan = normalizeTextUpper(form.noRujukan);
    const cleanNoTambahan = normalizeTextUpper(form.noTambahan);
    const cleanDari = normalizeTextUpper(form.dari);
    const cleanTajuk = normalizeTextUpper(form.tajukProgram);
    const cleanSektor = String(form.sektor || '').trim();
    const cleanUnit = String(form.unit || '').trim();

    if (!cleanNoRujukan) {
      setErrorMessage('Sila masukkan No. Fail Kementerian Ibu Pejabat.');
      noRujukanRef.current?.focus();
      return;
    }
    if (!cleanDari) {
      setErrorMessage('Sila masukkan maklumat Daripada Siapa.');
      dariRef.current?.focus();
      return;
    }
    if (!cleanTajuk) {
      setErrorMessage('Sila masukkan Perkara / Tajuk Surat.');
      tajukRef.current?.focus();
      return;
    }
    if (!form.tarikhSurat || !form.tarikhTerima || !form.masaRekod) {
      setErrorMessage('Sila lengkapkan Tarikh Surat, Tarikh Terima, dan Masa Rekod.');
      return;
    }
    if (!cleanSektor || !cleanUnit) {
      const msg = 'Sila pilih Sektor Utama dan Unit penerima.';
      setRecipientError(msg);
      setErrorMessage(msg);
      return;
    }
    if (selectedRecipients.length === 0) {
      const msg = 'Sila pilih sekurang-kurangnya seorang pegawai penerima.';
      setRecipientError(msg);
      setErrorMessage(msg);
      return;
    }

    setErrorMessage('');
    setRecipientError('');
    setFileError('');
    setIsSubmitting(true);

    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.from !== 'function') {
        throw new Error('Sambungan pangkalan data belum sedia.');
      }

      let fileUrl = 'Tiada Salinan';
      if (selectedFile) {
        if (!isGasConfigured()) {
          throw new Error(
            'Endpoint Google Apps Script belum dikonfigurasi untuk muat naik dokumen.'
          );
        }
        setSubmitStage('Memuat naik salinan dokumen ke Google Drive...');
        const uploadRes = await uploadFileToGas(selectedFile);
        fileUrl = uploadRes.fileUrl;
      }

      setSubmitStage('Menyimpan rekod memo ke pangkalan data...');
      const insertPayload = {
        sektor: cleanSektor,
        unit: cleanUnit,
        nama_penerima: recipientSummary.namesText,
        emel_penerima: recipientSummary.emailsText,
        no_rujukan: cleanNoRujukan,
        no_tambahan: cleanNoTambahan,
        tarikh_surat: form.tarikhSurat,
        dari: cleanDari,
        tajuk_program: cleanTajuk,
        tarikh_terima: form.tarikhTerima,
        masa_rekod: form.masaRekod,
        file_url: fileUrl,
        calendar_event_id: 'PENDING_SYNC'
      };

      const { data: insertedRows, error: insertError } = await client
        .from('memo_rekod')
        .insert([insertPayload])
        .select('id');

      if (insertError) {
        throw insertError;
      }

      await CacheService.clearStore('memo_rekod').catch(() => {});

      let notifyFailed = false;
      if (isGasConfigured()) {
        setSubmitStage('Menghantar notifikasi RSVP dan jadual kalendar...');
        try {
          await notifyMemoGas({
            sektor: cleanSektor,
            unit: cleanUnit,
            namaArray: recipientSummary.names,
            emailArray: recipientSummary.emails,
            noRujukan: cleanNoRujukan,
            tajukProgram: cleanTajuk,
            tarikhTerima: form.tarikhTerima,
            masaRekod: form.masaRekod,
            fileUrl,
            perakamEmail: session?.email || ''
          });
        } catch {
          notifyFailed = true;
        }
      }

      if (!mountedRef.current) {
        return;
      }

      const createdId = insertedRows?.[0]?.id ?? null;
      resetForm();

      if (notifyFailed) {
        showWarning(
          'Memo berjaya didaftarkan, tetapi penghantaran notifikasi e-mel/kalendar menghadapi gangguan.'
        );
      } else {
        showSuccess('Surat / Memo berjaya didaftarkan dan direkodkan.');
      }

      if (typeof onRegistered === 'function') {
        onRegistered({ id: createdId, ...insertPayload });
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const message = err?.message || 'Gagal mendaftarkan surat. Sila cuba semula.';
      setErrorMessage(message);
      showError(message);
    } finally {
      if (mountedRef.current) {
        setSubmitStage('');
        setIsSubmitting(false);
      }
    }
  };

  return (
    <section className="p-5 sm:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Pendaftaran Rekod
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
            Daftar Surat / Memo Rasmi Baharu
          </h1>
        </div>
        {typeof onBack === 'function' && (
          <button
            type="button"
            onClick={onBack}
            disabled={isSubmitting}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Kembali ke Menu</span>
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-6 max-w-4xl">
        {errorMessage && (
          <div
            id={errorBoxId}
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2.5 text-xs font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl p-3.5 leading-relaxed"
          >
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{errorMessage}</span>
          </div>
        )}

        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xs">
          <h2 className="text-sm font-extrabold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800 pb-2">
            Bahagian A: Butiran Surat
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label
                htmlFor={noRujukanId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                No. Fail Kementerian Ibu Pejabat <span className="text-red-500">*</span>
              </label>
              <input
                ref={noRujukanRef}
                id={noRujukanId}
                type="text"
                required
                disabled={isSubmitting}
                value={form.noRujukan}
                onChange={(e) => updateField('noRujukan', e.target.value)}
                placeholder="CTH: KPM.600-1/2/3"
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={noTambahanId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Nombor Rujukan Tambahan (EXT)
              </label>
              <input
                id={noTambahanId}
                type="text"
                disabled={isSubmitting}
                value={form.noTambahan}
                onChange={(e) => updateField('noTambahan', e.target.value)}
                placeholder="Pilihan"
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={dariId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Daripada Siapa <span className="text-red-500">*</span>
              </label>
              <input
                ref={dariRef}
                id={dariId}
                type="text"
                required
                disabled={isSubmitting}
                value={form.dari}
                onFocus={(e) => {
                  setActiveSpellField('dari');
                  setDariCaret(e.target.selectionStart ?? form.dari.length);
                }}
                onClick={(e) =>
                  setDariCaret(e.target.selectionStart ?? form.dari.length)
                }
                onKeyUp={(e) =>
                  setDariCaret(e.target.selectionStart ?? form.dari.length)
                }
                onBlur={() => setActiveSpellField((prev) => (prev === 'dari' ? null : prev))}
                onChange={(e) => {
                  updateField('dari', e.target.value);
                  setDariCaret(e.target.selectionStart ?? e.target.value.length);
                }}
                placeholder="CTH: BAHAGIAN PENGURUSAN SEKOLAH HARIAN"
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
              <SpellcheckAssistant
                value={form.dari}
                caretPos={dariCaret}
                isFocused={activeSpellField === 'dari'}
                enabled={isSuperAdmin && !isSubmitting}
                dbConnected={dbConnected}
                headerLabel="Semakan Ejaan Pengirim (Super Admin)"
                ignoredWords={ignoredDariWords}
                onIgnoreWord={handleIgnoreDariWord}
                onApplyReplacement={handleApplyDariReplacement}
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={tajukId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Perkara / Tajuk Surat <span className="text-red-500">*</span>
              </label>
              <textarea
                ref={tajukRef}
                id={tajukId}
                rows={3}
                required
                disabled={isSubmitting}
                value={form.tajukProgram}
                onFocus={(e) => {
                  setActiveSpellField('tajuk');
                  setTajukCaret(e.target.selectionStart ?? form.tajukProgram.length);
                }}
                onClick={(e) =>
                  setTajukCaret(e.target.selectionStart ?? form.tajukProgram.length)
                }
                onKeyUp={(e) =>
                  setTajukCaret(e.target.selectionStart ?? form.tajukProgram.length)
                }
                onBlur={() => setActiveSpellField((prev) => (prev === 'tajuk' ? null : prev))}
                onChange={(e) => {
                  updateField('tajukProgram', e.target.value);
                  setTajukCaret(e.target.selectionStart ?? e.target.value.length);
                }}
                placeholder="Masukkan tajuk rasmi surat atau memo..."
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
              <SpellcheckAssistant
                value={form.tajukProgram}
                caretPos={tajukCaret}
                isFocused={activeSpellField === 'tajuk'}
                enabled={!isSubmitting}
                dbConnected={dbConnected}
                ignoredWords={ignoredTajukWords}
                onIgnoreWord={handleIgnoreTajukWord}
                onApplyReplacement={handleApplyTajukReplacement}
              />
            </div>

            <div>
              <label
                htmlFor={tarikhSuratId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Tarikh Surat <span className="text-red-500">*</span>
              </label>
              <input
                id={tarikhSuratId}
                type="date"
                required
                disabled={isSubmitting}
                value={form.tarikhSurat}
                onChange={(e) => updateField('tarikhSurat', e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            <div>
              <label
                htmlFor={tarikhTerimaId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Tarikh Terima <span className="text-red-500">*</span>
              </label>
              <input
                id={tarikhTerimaId}
                type="date"
                required
                disabled={isSubmitting}
                value={form.tarikhTerima}
                onChange={(e) => updateField('tarikhTerima', e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={masaRekodId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Masa Rekod <span className="text-red-500">*</span>
              </label>
              <input
                id={masaRekodId}
                type="time"
                required
                disabled={isSubmitting}
                value={form.masaRekod}
                onChange={(e) => updateField('masaRekod', e.target.value)}
                className="w-full sm:max-w-xs min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xs">
          <h2 className="text-sm font-extrabold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800 pb-2">
            Bahagian B: Agihan Penerima
          </h2>

          <RecipientPicker
            pegawaiList={pegawaiList}
            sektor={form.sektor}
            onSektorChange={(val) => updateField('sektor', val)}
            unit={form.unit}
            onUnitChange={(val) => updateField('unit', val)}
            selectedRecipients={selectedRecipients}
            onSelectedChange={(nextList) => {
              setSelectedRecipients(nextList);
              if (recipientError && nextList.length > 0) {
                setRecipientError('');
              }
            }}
            isGlobalScope={true}
            showEmailPreview={true}
            required={true}
            disabled={isSubmitting}
            errorMessage={recipientError}
            idPrefix="register-recipient"
          />
        </section>

        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xs">
          <h2 className="text-sm font-extrabold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800 pb-2">
            Bahagian C: Salinan Dokumen (Pilihan)
          </h2>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isSubmitting) setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${
              isDragOver
                ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40'
            }`}
          >
            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
              disabled={isSubmitting}
              onChange={handleFileChange}
              className="sr-only"
            />
            <UploadCloud
              className="w-8 h-8 mx-auto text-indigo-600 dark:text-indigo-400 mb-2"
              aria-hidden="true"
            />
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              Seret dan lepas fail di sini, atau{' '}
              <label
                htmlFor={fileInputId}
                className="text-indigo-600 dark:text-indigo-400 underline cursor-pointer"
              >
                pilih fail daripada peranti
              </label>
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              Format: PDF, JPG, PNG, WEBP • Maksimum {MAX_UPLOAD_SIZE_MB}MB
            </p>

            {selectedFile && (
              <div className="mt-4 inline-flex items-center gap-2.5 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2 rounded-xl text-xs font-bold">
                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="max-w-[260px] truncate">{selectedFile.name}</span>
                <span className="tabular-nums text-[11px] opacity-80">
                  ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
                </span>
                <button
                  type="button"
                  onClick={handleRemoveFile}
                  disabled={isSubmitting}
                  aria-label="Buang fail dipilih"
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/60 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {fileError && (
            <p role="alert" className="text-xs font-bold text-red-600 dark:text-red-400">
              {fileError}
            </p>
          )}
        </section>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
          <div className="min-h-[24px] flex items-center text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            {isSubmitting && submitStage && (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <span>{submitStage}</span>
              </span>
            )}
            {!isSubmitting && selectedRecipients.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 tabular-nums">
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>{selectedRecipients.length} penerima sedia untuk diagihkan</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={resetForm}
              disabled={isSubmitting}
              className="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              Kosongkan
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-[44px] px-6 py-2.5 rounded-xl text-sm font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  <span>Memproses...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>Daftar &amp; Hantar Memo</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

export default RegisterPage;