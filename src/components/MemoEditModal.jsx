import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Loader2, Save } from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { RecipientPicker } from './RecipientPicker.jsx';
import { useToast } from './ToastProvider.jsx';
import { getEnvReady, getSupabase, isDbConnected } from '../lib/config.js';
import {
  normalizeEmail,
  normalizeTextUpper,
  splitCsvList
} from '../lib/formatters.js';
import { isGasConfigured, notifyExtraEmailsGas } from '../lib/gas-client.js';
import { CacheService } from '../lib/idb-cache.js';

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

export function MemoEditModal({
  open,
  onClose,
  memo = null,
  pegawaiList = [],
  session = null,
  dbConnected = true,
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
  const errorBoxId = `${baseId}-error`;

  const noRujukanRef = useRef(null);
  const mountedRef = useRef(true);
  const pegawaiListRef = useRef(pegawaiList);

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
  const [errorMessage, setErrorMessage] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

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
    setMasaRekod(String(memo.masa_rekod || '').trim());
    setSektor(String(memo.sektor || ''));
    setUnit(String(memo.unit || ''));
    setSelectedRecipients(parseInitialRecipients(memo, pegawaiListRef.current));
    setErrorMessage('');
    setRecipientError('');

    const frameId = window.requestAnimationFrame(() => {
      noRujukanRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [open, memo]);

  const handleClose = () => {
    if (isSubmitting) {
      return;
    }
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
    if (isSubmitting || !memo) {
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
    const cleanMasaRekod = masaRekod.trim();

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

    selectedRecipients.forEach((item) => {
      const rawEmail = String(item.emel || '').trim();
      const key = normalizeEmail(rawEmail);
      if (key && !oldEmailSet.has(key)) {
        newlyAddedEmails.push(rawEmail);
        newlyAddedNames.push(String(item.nama || rawEmail).trim());
      }
    });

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

    setErrorMessage('');
    setRecipientError('');
    setIsSubmitting(true);

    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.from !== 'function') {
        throw new Error('Klien Supabase belum sedia.');
      }

      const { error } = await client
        .from('memo_rekod')
        .update(payload)
        .eq('id', memo.id);

      if (error) {
        throw error;
      }

      await CacheService.clearStore('memo_rekod').catch(() => {});

      let notifyStatus = 'none';
      if (newlyAddedEmails.length > 0) {
        if (isGasConfigured()) {
          try {
            await notifyExtraEmailsGas({
              sektor: cleanSektor,
              unit: cleanUnit,
              newEmailsOnly: newlyAddedEmails,
              delegasiNama: actualDelegasiNama,
              picNames: newlyAddedNames,
              noRujukan: payload.no_rujukan || 'TIADA',
              tajukProgram: payload.tajuk_program,
              fileUrl: memo.file_url || 'Tiada Salinan'
            });
            notifyStatus = 'sent';
          } catch {
            notifyStatus = 'failed';
          }
        } else {
          notifyStatus = 'unconfigured';
        }
      }

      if (!mountedRef.current) {
        return;
      }

      if (notifyStatus === 'sent') {
        showSuccess(
          `Selesai. Maklumat dikemaskini. (Notifikasi e-mel telah dipancarkan kepada ${newlyAddedEmails.length} penerima tambahan sahaja)`
        );
      } else if (notifyStatus === 'failed') {
        showWarning(
          'Maklumat surat dikemaskini, tetapi sistem gagal menghubungi pelayan e-mel untuk penerima tambahan.'
        );
      } else if (notifyStatus === 'unconfigured') {
        showWarning(
          'Maklumat surat dikemaskini, tetapi endpoint e-mel Google Apps Script belum dikonfigurasi.'
        );
      } else {
        showSuccess(
          'Selesai. Maklumat surat dikemaskini. (Tiada notifikasi e-mel tambahan dihantar)'
        );
      }

      if (typeof onSaved === 'function') {
        onSaved({ ...memo, ...payload });
      }
      if (typeof onClose === 'function') {
        onClose();
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setErrorMessage(
        `Ralat Transaksi: Gagal mengemaskini maklumat surat. ${err?.message || 'Ralat tidak diketahui.'}`
      );
    } finally {
      if (mountedRef.current) {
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
          <div className="border-b border-slate-200 dark:border-slate-700 pb-2">
            <h4 className="text-sm font-bold text-teal-800 dark:text-teal-300 uppercase tracking-wider">
              Bahagian A: Maklumat Surat
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2 min-w-0">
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
                value={noRujukan}
                onChange={(event) => {
                  setNoRujukan(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                required
                disabled={isSubmitting}
                aria-invalid={Boolean(errorMessage) || undefined}
                aria-describedby={errorMessage ? errorBoxId : undefined}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={noTambahanId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Nombor-Nombor Yang Lain (EXT)
              </label>
              <input
                id={noTambahanId}
                type="text"
                value={noTambahan}
                onChange={(event) => setNoTambahan(event.target.value)}
                disabled={isSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={dariId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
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
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={tajukId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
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
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={tarikhSuratId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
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
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={tarikhTerimaId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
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
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor={masaRekodId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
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
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
              />
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <div className="border-b border-slate-200 dark:border-slate-700 pb-2">
            <h4 className="text-sm font-bold text-teal-800 dark:text-teal-300 uppercase tracking-wider">
              Bahagian B: Edaran &amp; Penerima (Ubah Hala)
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

        <div className="pt-4 flex flex-col-reverse sm:flex-row justify-end gap-3 border-t border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="min-h-[44px] px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold rounded-xl text-sm border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-[44px] px-6 py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center gap-2 shadow-sm transition-colors duration-150 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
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