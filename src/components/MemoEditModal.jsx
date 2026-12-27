import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  FileText,
  Loader2,
  Save,
  Trash2,
  UploadCloud
} from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { RecipientPicker } from './RecipientPicker.jsx';
import { useToast } from './ToastProvider.jsx';
import { canEditMemoRecords } from '../lib/auth.js';
import { getEnvReady, isDbConnected } from '../lib/config.js';
import {
  isAllowedUploadFile,
  isDeletableCalendarEventId,
  isSafeHttpUrl,
  normalizeEmail,
  normalizeTextUpper,
  splitCsvList
} from '../lib/formatters.js';
import {
  MAX_UPLOAD_SIZE_BYTES,
  MAX_UPLOAD_SIZE_MB,
  isGasConfigured,
  notifyExtraEmailsGas,
  notifyMemoUpdatedGas,
  uploadFileToGas
} from '../lib/gas-client.js';
import { CacheService } from '../lib/idb-cache.js';
import { invokeStaffProxy } from '../lib/user-auth.js';

const ACCEPTED_FILE_TYPES =
  '.doc,.docx,.pdf,.jpg,.jpeg,.png,.webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/jpeg,image/png,image/webp';

function parseInitialRecipients(memo, pegawaiList = []) {
  if (!memo?.emel_penerima) {
    return [];
  }
  const emails = splitCsvList(memo.emel_penerima);
  const names = splitCsvList(memo.nama_penerima);
  const pegawaiByEmail = new Map();

  (Array.isArray(pegawaiList) ? pegawaiList : []).forEach((pegawai) => {
    const key = normalizeEmail(pegawai?.emel_rasmi);
    if (key && pegawai?.nama && !pegawaiByEmail.has(key)) {
      pegawaiByEmail.set(key, String(pegawai.nama).trim());
    }
  });

  const seen = new Set();
  const result = [];

  emails.forEach((email, idx) => {
    const key = normalizeEmail(email);
    if (!key || seen.has(key)) {
      return;
    }
    seen.add(key);
    result.push({
      emel: email,
      nama: pegawaiByEmail.get(key) || names[idx] || email
    });
  });

  return result;
}

function toDateInputValue(rawValue) {
  if (!rawValue) {
    return '';
  }
  return String(rawValue).split('T')[0].trim();
}

function toTimeInputValue(rawValue) {
  const clean = String(rawValue || '').trim();
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?$/.exec(clean);
  return match ? `${match[1]}:${match[2]}` : clean;
}

export function MemoEditModal({
  open,
  onClose,
  memo = null,
  pegawaiList = [],
  session = null,
  dbConnected = true,
  allowFileReplace = false,
  onSaved = null
}) {
  const { showSuccess, showWarning } = useToast();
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
  const fileErrorId = `${baseId}-file-error`;
  const errorBoxId = `${baseId}-error`;

  const noRujukanRef = useRef(null);
  const fileInputRef = useRef(null);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const pegawaiListRef = useRef(pegawaiList);
  const uploadedReplacementRef = useRef({ file: null, fileUrl: '' });

  const [noRujukan, setNoRujukan] = useState('');
  const [noTambahan, setNoTambahan] = useState('');
  const [dari, setDari] = useState('');
  const [tajukProgram, setTajukProgram] = useState('');
  const [tarikhSurat, setTarikhSurat] = useState('');
  const [tarikhTerima, setTarikhTerima] = useState('');
  const [masaRekod, setMasaRekod] = useState('');
  const [sektor, setSektor] = useState('');
  const [unit, setUnit] = useState('');
  const [selectedRecipients, setSelectedRecipients] = useState([]);
  const [replacementFile, setReplacementFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [submitStage, setSubmitStage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canReplaceFile = Boolean(allowFileReplace && canEditMemoRecords(session));
  const currentFileUrl = String(memo?.file_url || '').trim();
  const hasCurrentFile = isSafeHttpUrl(currentFileUrl);
  const gasConfigured = isGasConfigured();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    pegawaiListRef.current = pegawaiList;
  }, [pegawaiList]);

  useEffect(() => {
    if (!open || !memo) {
      return undefined;
    }

    setNoRujukan(String(memo.no_rujukan || ''));
    setNoTambahan(String(memo.no_tambahan || ''));
    setDari(String(memo.dari || ''));
    setTajukProgram(String(memo.tajuk_program || ''));
    setTarikhSurat(toDateInputValue(memo.tarikh_surat));
    setTarikhTerima(toDateInputValue(memo.tarikh_terima));
    setMasaRekod(toTimeInputValue(memo.masa_rekod));
    setSektor(String(memo.sektor || ''));
    setUnit(String(memo.unit || ''));
    setSelectedRecipients(parseInitialRecipients(memo, pegawaiListRef.current));
    uploadedReplacementRef.current = { file: null, fileUrl: '' };
    setReplacementFile(null);
    setFileError('');
    setIsDragOver(false);
    setSubmitStage('');
    setErrorMessage('');
    setRecipientError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    const frameId = window.requestAnimationFrame(() => {
      noRujukanRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [open, memo]);

  const clearFileInputElement = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const resetReplacementFileState = () => {
    uploadedReplacementRef.current = { file: null, fileUrl: '' };
    setReplacementFile(null);
    setFileError('');
    setIsDragOver(false);
    clearFileInputElement();
  };

  const handleSelectReplacementFile = (file) => {
    if (!file || !canReplaceFile || isSubmitting || submittingRef.current) {
      return;
    }

    clearFileInputElement();

    if (file.size <= 0) {
      uploadedReplacementRef.current = { file: null, fileUrl: '' };
      setReplacementFile(null);
      setFileError('Fail yang dipilih kosong dan tidak boleh dimuat naik.');
      return;
    }

    if (!isAllowedUploadFile(file)) {
      uploadedReplacementRef.current = { file: null, fileUrl: '' };
      setReplacementFile(null);
      setFileError(
        'Hanya fail DOC, DOCX, PDF, JPG, PNG, atau WEBP dibenarkan untuk muat naik.'
      );
      return;
    }

    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      uploadedReplacementRef.current = { file: null, fileUrl: '' };
      setReplacementFile(null);
      setFileError(`Saiz fail melebihi had ${MAX_UPLOAD_SIZE_MB}MB.`);
      return;
    }

    uploadedReplacementRef.current = { file: null, fileUrl: '' };
    setReplacementFile(file);
    setFileError('');
    if (errorMessage) {
      setErrorMessage('');
    }
  };

  const handleFileInputChange = (event) => {
    const file = event.target.files?.[0] || null;
    if (file) {
      handleSelectReplacementFile(file);
    }
  };

  const handleFileDrop = (event) => {
    event.preventDefault();
    setIsDragOver(false);
    if (!canReplaceFile || isSubmitting || submittingRef.current) {
      return;
    }
    const file = event.dataTransfer?.files?.[0] || null;
    if (file) {
      handleSelectReplacementFile(file);
    }
  };

  const handleClose = () => {
    if (isSubmitting || submittingRef.current) {
      return;
    }
    resetReplacementFileState();
    setSubmitStage('');
    setErrorMessage('');
    setRecipientError('');
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleSelectedRecipientsChange = (nextList) => {
    setSelectedRecipients(nextList);
    if (recipientError && nextList.length > 0) {
      setRecipientError('');
    }
    if (errorMessage) {
      setErrorMessage('');
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting || submittingRef.current || !memo) {
      return;
    }

    if (!dbConnected || !isDbConnected()) {
      setErrorMessage(
        'Sistem sedang tergendala. Tiada sambungan langsung ke pangkalan data.'
      );
      return;
    }

    const cleanNoRujukan = normalizeTextUpper(noRujukan);
    const cleanNoTambahan = normalizeTextUpper(noTambahan);
    const cleanDari = normalizeTextUpper(dari);
    const cleanTajuk = normalizeTextUpper(tajukProgram);
    const cleanTarikhSurat = tarikhSurat.trim();
    const cleanTarikhTerima = tarikhTerima.trim();
    const cleanMasaRekod = toTimeInputValue(masaRekod);

    if (!cleanNoRujukan) {
      setErrorMessage('Sila masukkan No. Fail Kementerian Ibu Pejabat.');
      noRujukanRef.current?.focus();
      return;
    }

    if (!cleanDari) {
      setErrorMessage('Sila masukkan maklumat Daripada Siapa.');
      return;
    }

    if (!cleanTajuk) {
      setErrorMessage('Sila masukkan Perkara / Tajuk Surat.');
      return;
    }

    if (!cleanTarikhSurat || !cleanTarikhTerima || !cleanMasaRekod) {
      setErrorMessage('Sila lengkapkan Tarikh Surat, Tarikh Terima, dan Masa Rekod.');
      return;
    }

    const cleanSektor = String(sektor || '').trim();
    const cleanUnit = String(unit || '').trim();
    if (!cleanSektor || !cleanUnit) {
      const msg = 'Sila pilih Sektor dan Unit sebelum menyimpan kemaskini.';
      setRecipientError(msg);
      setErrorMessage(msg);
      return;
    }

    if (selectedRecipients.length === 0) {
      const msg = 'Sila pilih sekurang-kurangnya 1 pegawai penerima dari senarai unit.';
      setRecipientError(msg);
      setErrorMessage(msg);
      return;
    }

    const names = selectedRecipients.map((item) => String(item.nama || item.emel).trim());
    const emails = selectedRecipients.map((item) => String(item.emel || '').trim());

    const oldEmailSet = new Set(splitCsvList(memo.emel_penerima).map(normalizeEmail));
    const newlyAddedEmails = [];
    const newlyAddedNames = [];
    const existingKeptEmails = [];
    const existingKeptNames = [];

    selectedRecipients.forEach((item) => {
      const rawEmail = String(item.emel || '').trim();
      const rawName = String(item.nama || rawEmail).trim();
      const key = normalizeEmail(rawEmail);
      if (!key) {
        return;
      }
      if (!oldEmailSet.has(key)) {
        newlyAddedEmails.push(rawEmail);
        newlyAddedNames.push(rawName);
      } else {
        existingKeptEmails.push(rawEmail);
        existingKeptNames.push(rawName);
      }
    });

    const shouldUploadReplacement = Boolean(canReplaceFile && replacementFile);
    const rawCalId = String(memo.calendar_event_id || '').trim();
    const cleanCalId = rawCalId.startsWith('PENDING_')
      ? rawCalId.slice('PENDING_'.length).trim()
      : rawCalId;
    const hasCalendarIdForUpdate = isDeletableCalendarEventId(cleanCalId);

    const adminEmail = normalizeEmail(session?.email);
    const safePegawaiList = Array.isArray(pegawaiList) ? pegawaiList : [];
    const managerProfile = adminEmail
      ? safePegawaiList.find((p) => p && normalizeEmail(p.emel_rasmi) === adminEmail)
      : null;
    const actualDelegasiNama =
      managerProfile?.nama ||
      session?.managerUnit ||
      session?.role ||
      'Pentadbir Sistem';

    const payload = {
      no_rujukan: cleanNoRujukan,
      no_tambahan: cleanNoTambahan,
      dari: cleanDari,
      tajuk_program: cleanTajuk,
      tarikh_surat: cleanTarikhSurat,
      tarikh_terima: cleanTarikhTerima,
      masa_rekod: cleanMasaRekod,
      sektor: cleanSektor,
      unit: cleanUnit,
      nama_penerima: names.join(', '),
      emel_penerima: emails.join(', ')
    };

    submittingRef.current = true;
    setErrorMessage('');
    setRecipientError('');
    setFileError('');
    setSubmitStage('Mengesahkan sambungan pelayan...');
    setIsSubmitting(true);

    try {
      await getEnvReady();

      const isGasReadyNow = isGasConfigured();
      let savedRow = null;
      let finalFileUrl = String(memo.file_url || '').trim();
      let fileWasReplaced = false;

      if (shouldUploadReplacement) {
        if (replacementFile.size <= 0) {
          const msg = 'Fail yang dipilih kosong dan tidak boleh dimuat naik.';
          setFileError(msg);
          throw new Error(msg);
        }
        if (!isAllowedUploadFile(replacementFile)) {
          const msg =
            'Hanya fail DOC, DOCX, PDF, JPG, PNG, atau WEBP dibenarkan untuk muat naik.';
          setFileError(msg);
          throw new Error(msg);
        }
        if (replacementFile.size > MAX_UPLOAD_SIZE_BYTES) {
          const msg = `Saiz fail melebihi had ${MAX_UPLOAD_SIZE_MB}MB.`;
          setFileError(msg);
          throw new Error(msg);
        }

        if (
          uploadedReplacementRef.current.file === replacementFile &&
          uploadedReplacementRef.current.fileUrl &&
          isSafeHttpUrl(uploadedReplacementRef.current.fileUrl)
        ) {
          finalFileUrl = uploadedReplacementRef.current.fileUrl;
        } else {
          if (!isGasReadyNow) {
            const msg =
              'Endpoint Google Apps Script belum dikonfigurasi untuk muat naik dokumen.';
            setFileError(msg);
            throw new Error(msg);
          }

          setSubmitStage('Memuat naik salinan dokumen baharu ke Google Drive...');
          const uploadRes = await uploadFileToGas(replacementFile);
          const nextFileUrl = String(uploadRes?.fileUrl || '').trim();
          if (!nextFileUrl || !isSafeHttpUrl(nextFileUrl)) {
            const msg =
              'Pautan fail baharu daripada Google Drive tidak sah. Sila cuba semula.';
            setFileError(msg);
            throw new Error(msg);
          }
          uploadedReplacementRef.current = {
            file: replacementFile,
            fileUrl: nextFileUrl
          };
          finalFileUrl = nextFileUrl;
        }

        payload.file_url = finalFileUrl;
        fileWasReplaced = true;
      }

      setSubmitStage('Menyimpan kemaskini rekod ke pangkalan data...');
      const updateRes = await invokeStaffProxy(
        'memo_update',
        { id: memo.id, ...payload },
        { emitUnauthorized: true }
      );
      savedRow = updateRes?.data || { ...memo, ...payload };

      uploadedReplacementRef.current = { file: null, fileUrl: '' };
      await CacheService.clearStore('memo_rekod').catch(() => {});

      let updateNotifyStatus = 'none';
      let extraNotifyStatus = 'none';
      let calendarWarn = false;

      if (fileWasReplaced && (existingKeptEmails.length > 0 || hasCalendarIdForUpdate)) {
        if (isGasReadyNow) {
          setSubmitStage('Menghantar makluman KEMASKINI & menyegerak kalendar...');
          try {
            const updateRes = await notifyMemoUpdatedGas({
              sektor: cleanSektor,
              unit: cleanUnit,
              namaArray: existingKeptNames,
              emailArray: existingKeptEmails,
              noRujukan: payload.no_rujukan || 'TIADA',
              tajukProgram: payload.tajuk_program,
              fileUrl: finalFileUrl,
              calendarEventId: rawCalId,
              updatedBy: actualDelegasiNama,
              isFileReplaced: true
            });
            updateNotifyStatus =
              existingKeptEmails.length > 0 ? 'sent' : 'calendar_only';
            if (hasCalendarIdForUpdate && updateRes?.calendarStatus === 'error') {
              calendarWarn = true;
            }
          } catch {
            updateNotifyStatus = 'failed';
          }
        } else {
          updateNotifyStatus = 'unconfigured';
        }
      }

      if (newlyAddedEmails.length > 0) {
        if (isGasReadyNow) {
          setSubmitStage('Menghantar notifikasi kepada penerima tambahan...');
          try {
            await notifyExtraEmailsGas({
              sektor: cleanSektor,
              unit: cleanUnit,
              newEmailsOnly: newlyAddedEmails,
              delegasiNama: actualDelegasiNama,
              picNames: newlyAddedNames,
              noRujukan: payload.no_rujukan || 'TIADA',
              tajukProgram: payload.tajuk_program,
              fileUrl: fileWasReplaced ? finalFileUrl : (memo.file_url || 'Tiada Salinan')
            });
            extraNotifyStatus = 'sent';
          } catch {
            extraNotifyStatus = 'failed';
          }
        } else {
          extraNotifyStatus = 'unconfigured';
        }
      }

      if (!mountedRef.current) {
        return;
      }

      const warningParts = [];
      if (updateNotifyStatus === 'failed') {
        warningParts.push('emel KEMASKINI atau penyegerakan kalendar gagal');
      } else if (updateNotifyStatus === 'unconfigured') {
        warningParts.push('endpoint GAS belum dikonfigurasi untuk emel KEMASKINI');
      } else if (calendarWarn) {
        warningParts.push('deskripsi Google Calendar gagal dikemaskini');
      }

      if (extraNotifyStatus === 'failed') {
        warningParts.push('emel penerima tambahan gagal');
      } else if (extraNotifyStatus === 'unconfigured') {
        warningParts.push('endpoint GAS belum dikonfigurasi untuk penerima tambahan');
      }

      if (warningParts.length > 0) {
        showWarning(
          `Rekod${fileWasReplaced ? ' dan fail baharu' : ''} berjaya disimpan, tetapi ${warningParts.join(' dan ')}.`
        );
      } else if (fileWasReplaced && updateNotifyStatus === 'sent' && extraNotifyStatus === 'sent') {
        showSuccess(
          `Selesai. Fail baharu disimpan. Emel [KEMASKINI] dihantar kepada ${existingKeptEmails.length} penerima sedia ada dan tugasan baharu kepada ${newlyAddedEmails.length} penerima tambahan.`
        );
      } else if (fileWasReplaced && updateNotifyStatus === 'sent') {
        showSuccess(
          `Selesai. Fail baharu disimpan dan emel [KEMASKINI] dihantar kepada ${existingKeptEmails.length} penerima semasa.`
        );
      } else if (fileWasReplaced && extraNotifyStatus === 'sent') {
        showSuccess(
          `Selesai. Fail baharu disimpan dan notifikasi tugasan baharu dihantar kepada ${newlyAddedEmails.length} penerima tambahan.`
        );
      } else if (fileWasReplaced) {
        showSuccess('Selesai. Fail baharu dan maklumat surat berjaya dikemaskini.');
      } else if (extraNotifyStatus === 'sent') {
        showSuccess(
          `Selesai. Maklumat dikemaskini. (Notifikasi e-mel telah dipancarkan kepada ${newlyAddedEmails.length} penerima tambahan sahaja)`
        );
      } else {
        showSuccess(
          'Selesai. Maklumat surat dikemaskini. (Tiada notifikasi e-mel tambahan dihantar)'
        );
      }

      resetReplacementFileState();
      if (typeof onSaved === 'function') {
        onSaved(savedRow || { ...memo, ...payload });
      }
      if (typeof onClose === 'function') {
        onClose();
      }
    } catch (err) {
      if (!mountedRef.current || err?.status === 401) {
        return;
      }
      setErrorMessage(
        `Ralat Transaksi: Gagal mengemaskini maklumat surat. ${err?.message || 'Ralat tidak diketahui.'}`
      );
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setSubmitStage('');
        setIsSubmitting(false);
      }
    }
  };

  return (
    <DialogModal
      id="modalMemo"
      open={open}
      onClose={handleClose}
      title="Kemaskini & Ubah Hala Maklumat Surat"
      subtitle={memo?.id !== undefined ? `Rekod Memo #${memo.id}` : ''}
      size="2xl"
      disableClose={isSubmitting}
      bodyClassName="p-5 sm:p-6"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {errorMessage && (
          <div
            id={errorBoxId}
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2.5 text-xs font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl p-3 leading-relaxed"
          >
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{errorMessage}</span>
          </div>
        )}

        <section className="space-y-4">
          <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
            <h4 className="text-sm font-bold text-teal-700 dark:text-teal-400 uppercase tracking-wider">
              Bahagian A: Maklumat Surat
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={noRujukanId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                No. Fail Kementerian Ibu Pejabat <span className="text-red-500">*</span>
              </label>
              <input
                ref={noRujukanRef}
                id={noRujukanId}
                type="text"
                value={noRujukan}
                onChange={(event) => {
                  setNoRujukan(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                required
                disabled={isSubmitting}
                aria-invalid={Boolean(errorMessage) && !noRujukan.trim() ? true : undefined}
                aria-describedby={errorMessage ? errorBoxId : undefined}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={noTambahanId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Nombor-Nombor Yang Lain (EXT)
              </label>
              <input
                id={noTambahanId}
                type="text"
                value={noTambahan}
                onChange={(event) => setNoTambahan(event.target.value)}
                disabled={isSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={dariId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Daripada Siapa <span className="text-red-500">*</span>
              </label>
              <input
                id={dariId}
                type="text"
                value={dari}
                onChange={(event) => {
                  setDari(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                required
                disabled={isSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={tajukId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Perkara / Tajuk Surat <span className="text-red-500">*</span>
              </label>
              <input
                id={tajukId}
                type="text"
                value={tajukProgram}
                onChange={(event) => {
                  setTajukProgram(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                required
                disabled={isSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={tarikhSuratId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Tarikh Surat <span className="text-red-500">*</span>
              </label>
              <input
                id={tarikhSuratId}
                type="date"
                value={tarikhSurat}
                onChange={(event) => {
                  setTarikhSurat(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                required
                disabled={isSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={tarikhTerimaId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Tarikh Terima <span className="text-red-500">*</span>
              </label>
              <input
                id={tarikhTerimaId}
                type="date"
                value={tarikhTerima}
                onChange={(event) => {
                  setTarikhTerima(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                required
                disabled={isSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={masaRekodId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Masa Rekod <span className="text-red-500">*</span>
              </label>
              <input
                id={masaRekodId}
                type="time"
                value={masaRekod}
                onChange={(event) => {
                  setMasaRekod(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                required
                disabled={isSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>
          </div>
        </section>

        <section className="space-y-3">
          <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
            <h4 className="text-sm font-bold text-teal-700 dark:text-teal-400 uppercase tracking-wider">
              Bahagian B: Salinan Dokumen
            </h4>
          </div>

          {hasCurrentFile ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 border border-teal-200/80 dark:border-teal-800/80 flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Salinan Semasa
                  </p>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Dokumen sedia ada dipautkan dalam rekod ini
                  </p>
                </div>
              </div>
              <a
                href={currentFileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:hover:bg-teal-900/70 dark:text-teal-300 border border-teal-200 dark:border-teal-800 inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] shrink-0"
              >
                <span>Lihat Fail Semasa</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-3 text-xs font-medium text-slate-500 dark:text-slate-400 italic">
              Tiada salinan dokumen disertakan bagi rekod ini.
            </div>
          )}

          {canReplaceFile && (
            <div className="space-y-2.5">
              {!gasConfigured && (
                <p
                  role="status"
                  className="text-xs font-semibold text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl px-3.5 py-2.5"
                >
                  Endpoint Google Apps Script belum dikonfigurasi. Muat naik fail baharu tidak dapat diproses buat masa ini.
                </p>
              )}

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isSubmitting) {
                    setIsDragOver(true);
                  }
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={handleFileDrop}
                className={`border-2 border-dashed rounded-xl p-4 text-center motion-safe:transition-colors motion-safe:duration-150 ${
                  isDragOver
                    ? 'border-teal-600 bg-teal-50/70 dark:border-teal-400 dark:bg-teal-950/40'
                    : replacementFile
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                }`}
              >
                <input
                  ref={fileInputRef}
                  id={fileInputId}
                  type="file"
                  accept={ACCEPTED_FILE_TYPES}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(fileError) || undefined}
                  aria-describedby={fileError ? fileErrorId : undefined}
                  onChange={handleFileInputChange}
                  className="sr-only"
                />

                {replacementFile ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                          Fail Pengganti Dipilih
                        </p>
                        <p className="text-xs font-bold text-slate-900 dark:text-slate-100 break-all">
                          {replacementFile.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {(replacementFile.size / (1024 * 1024)).toFixed(2)} MB • Akan dimuat naik semasa klik Simpan &amp; Kemaskini
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <label
                        htmlFor={fileInputId}
                        className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 inline-flex items-center cursor-pointer motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] ${
                          isSubmitting ? 'opacity-50 pointer-events-none' : ''
                        }`}
                      >
                        Tukar
                      </label>
                      <button
                        type="button"
                        onClick={resetReplacementFileState}
                        disabled={isSubmitting}
                        className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:text-red-300 border border-red-200 dark:border-red-800 inline-flex items-center gap-1.5 cursor-pointer motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Batal</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <UploadCloud
                      className="w-7 h-7 mx-auto text-teal-700 dark:text-teal-400"
                      aria-hidden="true"
                    />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Ganti salinan dokumen: seret &amp; lepas fail di sini, atau{' '}
                      <label
                        htmlFor={fileInputId}
                        className={`inline-flex min-h-[44px] items-center text-teal-700 hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-300 underline cursor-pointer motion-safe:transition-colors motion-safe:duration-150 ${
                          isSubmitting ? 'opacity-50 pointer-events-none' : ''
                        }`}
                      >
                        pilih fail daripada peranti
                      </label>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Format: DOC, DOCX, PDF, JPG, PNG, WEBP • Maksimum {MAX_UPLOAD_SIZE_MB}MB
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Muat naik berlaku semasa klik Simpan &amp; Kemaskini. Fail lama di Drive dikekalkan sebagai audit trail, dan e-mel [KEMASKINI] dihantar tanpa acara kalendar baharu.
                    </p>
                  </div>
                )}
              </div>

              {fileError && (
                <p
                  id={fileErrorId}
                  role="alert"
                  className="text-xs font-bold text-red-600 dark:text-red-400"
                >
                  {fileError}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="space-y-4">
          <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
            <h4 className="text-sm font-bold text-teal-700 dark:text-teal-400 uppercase tracking-wider">
              Bahagian C: Edaran &amp; Penerima (Ubah Hala)
            </h4>
          </div>

          <RecipientPicker
            pegawaiList={pegawaiList}
            sektor={sektor}
            onSektorChange={(nextSektor) => {
              setSektor(nextSektor);
              if (recipientError) {
                setRecipientError('');
              }
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            unit={unit}
            onUnitChange={(nextUnit) => {
              setUnit(nextUnit);
              if (recipientError) {
                setRecipientError('');
              }
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            selectedRecipients={selectedRecipients}
            onSelectedChange={handleSelectedRecipientsChange}
            isGlobalScope={true}
            searchLabel="Carian Pantas Pegawai"
            searchHint=""
            searchPlaceholder="Taip nama pegawai..."
            sektorLabel="Sektor"
            sektorPlaceholder="-- Pilih Sektor --"
            unitLabel="Unit"
            unitPlaceholder="-- Pilih Unit --"
            recipientsLabel="Pilih Penerima / PIC"
            listHeightClass="h-44"
            errorMessage={recipientError}
            required={true}
            disabled={isSubmitting}
            idPrefix="memo-edit-recipient"
          />
        </section>

        {isSubmitting && submitStage && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2.5 text-xs font-bold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-xl px-3.5 py-2.5"
          >
            <Loader2
              className="w-4 h-4 animate-spin motion-reduce:animate-none shrink-0"
              aria-hidden="true"
            />
            <span>{submitStage}</span>
          </div>
        )}

        <div className="pt-4 flex flex-col-reverse sm:flex-row justify-end gap-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="min-h-[44px] px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold rounded-xl text-sm border border-slate-200 dark:border-slate-700 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-[44px] px-6 py-2.5 bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-slate-950 font-bold rounded-xl text-sm inline-flex items-center justify-center gap-2 shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <>
                <Loader2
                  className="w-4 h-4 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Memproses...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>Simpan &amp; Kemaskini</span>
              </>
            )}
          </button>
        </div>
      </form>
    </DialogModal>
  );
}

export default MemoEditModal;