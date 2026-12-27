import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Loader2, Save, UserPlus } from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { useToast } from './ToastProvider.jsx';
import { getEnvReady, isDbConnected } from '../lib/config.js';
import { normalizeEmail, normalizeTextUpper } from '../lib/formatters.js';
import { CacheService } from '../lib/idb-cache.js';
import { invokeStaffProxy, isValidEmailAddress } from '../lib/user-auth.js';

const MANUAL_OPTION = 'MANUAL';

export function PegawaiModal({
  open,
  onClose,
  pegawai = null,
  pegawaiList = [],
  dbConnected = true,
  onSaved = null
}) {
  const { showSuccess } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');
  const namaInputId = `${baseId}-nama`;
  const sektorSelectId = `${baseId}-sektor`;
  const sektorManualId = `${baseId}-sektor-manual`;
  const unitSelectId = `${baseId}-unit`;
  const unitManualId = `${baseId}-unit-manual`;
  const emelInputId = `${baseId}-emel`;
  const errorBoxId = `${baseId}-error`;

  const namaInputRef = useRef(null);
  const sektorManualRef = useRef(null);
  const unitManualRef = useRef(null);
  const mountedRef = useRef(true);

  const [nama, setNama] = useState('');
  const [sektorSelect, setSektorSelect] = useState('');
  const [sektorManual, setSektorManual] = useState('');
  const [unitSelect, setUnitSelect] = useState('');
  const [unitManual, setUnitManual] = useState('');
  const [emelRasmi, setEmelRasmi] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isEditMode = Boolean(
    pegawai && pegawai.id !== undefined && pegawai.id !== null && pegawai.id !== ''
  );

  const sektorOptions = useMemo(() => {
    const setSektor = new Set();
    (Array.isArray(pegawaiList) ? pegawaiList : []).forEach((item) => {
      const val = String(item?.sektor || '').trim();
      if (val) {
        setSektor.add(val);
      }
    });
    const currentSektor = String(pegawai?.sektor || '').trim();
    if (currentSektor) {
      setSektor.add(currentSektor);
    }
    return Array.from(setSektor).sort((a, b) => a.localeCompare(b));
  }, [pegawaiList, pegawai]);

  const unitOptions = useMemo(() => {
    const setUnit = new Set();
    (Array.isArray(pegawaiList) ? pegawaiList : []).forEach((item) => {
      const val = String(item?.unit || '').trim();
      if (val) {
        setUnit.add(val);
      }
    });
    const currentUnit = String(pegawai?.unit || '').trim();
    if (currentUnit) {
      setUnit.add(currentUnit);
    }
    return Array.from(setUnit).sort((a, b) => a.localeCompare(b));
  }, [pegawaiList, pegawai]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    if (pegawai) {
      setNama(String(pegawai.nama || ''));
      setSektorSelect(String(pegawai.sektor || '').trim());
      setSektorManual('');
      setUnitSelect(String(pegawai.unit || '').trim());
      setUnitManual('');
      setEmelRasmi(String(pegawai.emel_rasmi || ''));
    } else {
      setNama('');
      setSektorSelect('');
      setSektorManual('');
      setUnitSelect('');
      setUnitManual('');
      setEmelRasmi('');
    }
    setErrorMessage('');

    const frameId = window.requestAnimationFrame(() => {
      namaInputRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [open, pegawai]);

  const handleClose = () => {
    if (isSubmitting) {
      return;
    }
    setErrorMessage('');
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleSektorChange = (event) => {
    const value = event.target.value;
    setSektorSelect(value);
    if (value !== MANUAL_OPTION) {
      setSektorManual('');
    } else {
      window.requestAnimationFrame(() => {
        sektorManualRef.current?.focus();
      });
    }
    if (errorMessage) {
      setErrorMessage('');
    }
  };

  const handleUnitChange = (event) => {
    const value = event.target.value;
    setUnitSelect(value);
    if (value !== MANUAL_OPTION) {
      setUnitManual('');
    } else {
      window.requestAnimationFrame(() => {
        unitManualRef.current?.focus();
      });
    }
    if (errorMessage) {
      setErrorMessage('');
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (!dbConnected || !isDbConnected()) {
      setErrorMessage(
        'Sistem sedang tergendala. Tiada sambungan langsung ke pangkalan data.'
      );
      return;
    }

    const cleanNama = normalizeTextUpper(nama);
    const rawSektor = sektorSelect === MANUAL_OPTION ? sektorManual : sektorSelect;
    const rawUnit = unitSelect === MANUAL_OPTION ? unitManual : unitSelect;
    const finalSektor = normalizeTextUpper(rawSektor);
    const finalUnit = normalizeTextUpper(rawUnit);
    const cleanEmel = normalizeEmail(emelRasmi);

    if (!cleanNama) {
      setErrorMessage('Sila masukkan nama penuh pegawai.');
      namaInputRef.current?.focus();
      return;
    }

    if (!finalSektor || !finalUnit) {
      setErrorMessage('Sila pilih atau masukkan Sektor dan Unit.');
      if (!finalSektor && sektorSelect === MANUAL_OPTION) {
        sektorManualRef.current?.focus();
      } else if (!finalUnit && unitSelect === MANUAL_OPTION) {
        unitManualRef.current?.focus();
      }
      return;
    }

    if (!isValidEmailAddress(cleanEmel)) {
      setErrorMessage('Sila masukkan alamat emel rasmi yang sah.');
      return;
    }

    const payload = {
      nama: cleanNama,
      sektor: finalSektor,
      unit: finalUnit,
      emel_rasmi: cleanEmel
    };

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      await getEnvReady();

      let savedRow = null;
      if (isEditMode) {
        const updateRes = await invokeStaffProxy(
          'pegawai_update',
          { id: pegawai.id, ...payload },
          { emitUnauthorized: true }
        );
        savedRow = updateRes?.data || { id: pegawai.id, ...payload };
      } else {
        const createRes = await invokeStaffProxy(
          'pegawai_create',
          payload,
          { emitUnauthorized: true }
        );
        savedRow = createRes?.data || { id: null, ...payload };
      }

      await CacheService.clearStore('memo_pegawai').catch(() => {});

      if (!mountedRef.current) {
        return;
      }

      showSuccess(
        isEditMode
          ? 'Data pegawai berjaya dikemaskini.'
          : 'Pegawai baharu berjaya didaftarkan.'
      );

      if (typeof onSaved === 'function') {
        onSaved({ ...savedRow, isEdit: isEditMode });
      }
      if (typeof onClose === 'function') {
        onClose();
      }
    } catch (err) {
      if (!mountedRef.current || err?.status === 401) {
        return;
      }
      setErrorMessage(
        `Gagal menyimpan pegawai: ${err?.message || 'Ralat tidak diketahui.'}`
      );
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <DialogModal
      id="modalPegawai"
      open={open}
      onClose={handleClose}
      title={isEditMode ? 'Kemaskini Data Pegawai' : 'Tambah Pegawai Baharu'}
      subtitle="Urus maklumat nama, sektor, unit, dan emel rasmi pegawai dalam pangkalan data."
      size="lg"
      disableClose={isSubmitting}
      bodyClassName="p-6"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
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

        <div>
          <label
            htmlFor={namaInputId}
            className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1.5 tracking-wider"
          >
            Nama Penuh <span className="text-red-500">*</span>
          </label>
          <input
            ref={namaInputRef}
            id={namaInputId}
            type="text"
            value={nama}
            onChange={(event) => {
              setNama(event.target.value);
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(errorMessage) && !nama.trim() ? true : undefined}
            aria-describedby={errorMessage ? errorBoxId : undefined}
            placeholder="CTH: AHMAD BIN ABU"
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm font-semibold text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
          />
        </div>

        <div className="space-y-2">
          <label
            htmlFor={sektorSelectId}
            className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider"
          >
            Sektor <span className="text-red-500">*</span>
          </label>
          <select
            id={sektorSelectId}
            value={sektorSelect}
            onChange={handleSektorChange}
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(errorMessage) && !sektorSelect ? true : undefined}
            aria-describedby={errorMessage ? errorBoxId : undefined}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-medium text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
          >
            <option value="">-- PILIH SEKTOR --</option>
            {sektorOptions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
            <option value={MANUAL_OPTION}>++ TAMBAH SEKTOR BAHARU ++</option>
          </select>

          {sektorSelect === MANUAL_OPTION && (
            <div>
              <label htmlFor={sektorManualId} className="sr-only">
                Masukkan nama sektor baharu
              </label>
              <input
                ref={sektorManualRef}
                id={sektorManualId}
                type="text"
                value={sektorManual}
                onChange={(event) => {
                  setSektorManual(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                disabled={isSubmitting}
                aria-invalid={
                  Boolean(errorMessage) && !sektorManual.trim() ? true : undefined
                }
                aria-describedby={errorMessage ? errorBoxId : undefined}
                placeholder="MASUKKAN SEKTOR BARU (CTH: 01 SEKTOR PENGURUSAN)"
                className="w-full min-h-[44px] px-3.5 py-2.5 border border-teal-400 dark:border-teal-700 rounded-lg text-sm font-semibold uppercase-input bg-teal-50 dark:bg-teal-950/40 text-slate-900 dark:text-slate-100 placeholder-teal-700/60 dark:placeholder-teal-300/70 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label
            htmlFor={unitSelectId}
            className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider"
          >
            Unit <span className="text-red-500">*</span>
          </label>
          <select
            id={unitSelectId}
            value={unitSelect}
            onChange={handleUnitChange}
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(errorMessage) && !unitSelect ? true : undefined}
            aria-describedby={errorMessage ? errorBoxId : undefined}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-medium text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
          >
            <option value="">-- PILIH UNIT --</option>
            {unitOptions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
            <option value={MANUAL_OPTION}>++ TAMBAH UNIT BAHARU ++</option>
          </select>

          {unitSelect === MANUAL_OPTION && (
            <div>
              <label htmlFor={unitManualId} className="sr-only">
                Masukkan nama unit baharu
              </label>
              <input
                ref={unitManualRef}
                id={unitManualId}
                type="text"
                value={unitManual}
                onChange={(event) => {
                  setUnitManual(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                disabled={isSubmitting}
                aria-invalid={
                  Boolean(errorMessage) && !unitManual.trim() ? true : undefined
                }
                aria-describedby={errorMessage ? errorBoxId : undefined}
                placeholder="MASUKKAN UNIT BARU"
                className="w-full min-h-[44px] px-3.5 py-2.5 border border-teal-400 dark:border-teal-700 rounded-lg text-sm font-semibold uppercase-input bg-teal-50 dark:bg-teal-950/40 text-slate-900 dark:text-slate-100 placeholder-teal-700/60 dark:placeholder-teal-300/70 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>
          )}
        </div>

        <div>
          <label
            htmlFor={emelInputId}
            className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1.5 tracking-wider"
          >
            Emel Rasmi <span className="text-red-500">*</span>
          </label>
          <input
            id={emelInputId}
            type="email"
            value={emelRasmi}
            onChange={(event) => {
              setEmelRasmi(event.target.value);
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            autoComplete="email"
            required
            disabled={isSubmitting}
            aria-invalid={
              Boolean(errorMessage) && !isValidEmailAddress(emelRasmi)
                ? true
                : undefined
            }
            aria-describedby={errorMessage ? errorBoxId : undefined}
            placeholder="cth@moe.gov.my"
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg font-mono text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
          />
        </div>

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
                <span>Menyimpan...</span>
              </>
            ) : (
              <>
                {isEditMode ? (
                  <Save className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Simpan Data</span>
              </>
            )}
          </button>
        </div>
      </form>
    </DialogModal>
  );
}

export default PegawaiModal;