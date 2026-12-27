import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Copy, Info, Loader2 } from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { RecipientPicker } from './RecipientPicker.jsx';
import { getEnvReady, isDbConnected } from '../lib/config.js';
import {
  extractPenerimaAsalDisplay,
  extractPenerimaAsalEmail,
  extractPenerimaAsalKey,
  normalizeEmail,
  normalizeRole
} from '../lib/formatters.js';
import {
  isGasConfigured,
  notifyDelegationSelfGas,
  notifyExtraEmailsGas
} from '../lib/gas-client.js';
import { CacheService } from '../lib/idb-cache.js';
import { invokeStaffProxy } from '../lib/user-auth.js';

export function resolveManagerAsalRecipient(
  asalKey,
  matchedMemos = [],
  pegawaiList = []
) {
  const normalizedKey = String(asalKey || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
  const memos = Array.isArray(matchedMemos) ? matchedMemos.filter(Boolean) : [];
  if (memos.length === 0) {
    return null;
  }

  const effectiveKey = normalizedKey || extractPenerimaAsalKey(memos[0]);
  const pegawaiSource = Array.isArray(pegawaiList) ? pegawaiList : [];

  for (let i = 0; i < memos.length; i += 1) {
    const emailAsal = normalizeEmail(extractPenerimaAsalEmail(memos[i]));
    if (!emailAsal || !emailAsal.includes('@')) {
      continue;
    }

    const foundByEmail = pegawaiSource.find(
      (p) => p && p.emel_rasmi && normalizeEmail(p.emel_rasmi) === emailAsal
    );
    if (foundByEmail) {
      return {
        emel: String(foundByEmail.emel_rasmi).trim(),
        nama:
          foundByEmail.nama ||
          extractPenerimaAsalDisplay(memos[i]) ||
          effectiveKey ||
          emailAsal,
        sektor: foundByEmail.sektor || '',
        unit: foundByEmail.unit || '',
        source: 'email'
      };
    }
  }

  if (effectiveKey) {
    const foundByName = pegawaiSource.find(
      (p) =>
        p &&
        p.emel_rasmi &&
        String(p.nama || '')
          .trim()
          .replace(/\s+/g, ' ')
          .toUpperCase() === effectiveKey
    );
    if (foundByName) {
      return {
        emel: String(foundByName.emel_rasmi).trim(),
        nama: foundByName.nama,
        sektor: foundByName.sektor || '',
        unit: foundByName.unit || '',
        source: 'name'
      };
    }
  }

  const fallbackMemo = memos.find((row) =>
    extractPenerimaAsalEmail(row).includes('@')
  );
  if (fallbackMemo) {
    const fallbackEmail = extractPenerimaAsalEmail(fallbackMemo);
    return {
      emel: fallbackEmail,
      nama:
        extractPenerimaAsalDisplay(fallbackMemo) ||
        effectiveKey ||
        fallbackEmail,
      sektor: fallbackMemo.sektor || '',
      unit: fallbackMemo.unit || '',
      source: 'memo'
    };
  }

  return null;
}

export function DelegationModal({
  open,
  onClose,
  isBulk = false,
  targetMemo = null,
  selectedMemos = [],
  activeAsalKey = '',
  pegawaiList = [],
  session = null,
  dbConnected = true,
  onBatchProgress = null,
  onCompleted = null
}) {
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');
  const errorBoxId = `${baseId}-error`;
  const mountedRef = useRef(true);
  const wasOpenRef = useRef(false);
  const submittingRef = useRef(false);
  const latestInitRef = useRef(null);

  const [sektor, setSektor] = useState('');
  const [unit, setUnit] = useState('');
  const [selectedRecipients, setSelectedRecipients] = useState([]);
  const [autoSelectMeta, setAutoSelectMeta] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [batchProgressText, setBatchProgressText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const normalizedRole = normalizeRole(session?.role);
  const isRoleTPPD = normalizedRole === 'TPPD';
  const isSuperAdmin = normalizedRole === 'SUPER ADMIN';
  const isGlobalAdmin = Boolean(session?.isSystemAdmin);
  const hasGlobalScope = Boolean(isRoleTPPD || isGlobalAdmin);

  const allowedSektors = useMemo(() => {
    if (hasGlobalScope) {
      return null;
    }
    return session?.managerSektor ? [session.managerSektor] : [];
  }, [hasGlobalScope, session?.managerSektor]);

  const effectiveSelectedMemos = useMemo(() => {
    if (isBulk) {
      return Array.isArray(selectedMemos) ? selectedMemos.filter(Boolean) : [];
    }
    return targetMemo ? [targetMemo] : [];
  }, [isBulk, selectedMemos, targetMemo]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    latestInitRef.current = {
      isBulk,
      isSuperAdmin,
      activeAsalKey,
      targetMemo,
      effectiveSelectedMemos,
      pegawaiList,
      hasGlobalScope,
      managerSektor: session?.managerSektor
    };
  }, [
    isBulk,
    isSuperAdmin,
    activeAsalKey,
    targetMemo,
    effectiveSelectedMemos,
    pegawaiList,
    hasGlobalScope,
    session?.managerSektor
  ]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return undefined;
    }

    if (wasOpenRef.current || submittingRef.current) {
      return undefined;
    }
    wasOpenRef.current = true;

    const init = latestInitRef.current;
    setErrorMessage('');
    setRecipientError('');
    setBatchProgressText('');

    const safePegawai = Array.isArray(init.pegawaiList) ? init.pegawaiList : [];
    const availableSektors = init.hasGlobalScope
      ? Array.from(
          new Set(safePegawai.map((p) => p?.sektor).filter(Boolean))
        ).sort((a, b) => a.localeCompare(b))
      : init.managerSektor
        ? [init.managerSektor]
        : [];

    const isSuperAdminBulkByAsal = Boolean(
      init.isBulk && init.isSuperAdmin && init.activeAsalKey
    );
    const isSuperAdminSingleAsal = Boolean(
      !init.isBulk && init.isSuperAdmin && init.targetMemo
    );
    const targetAsalKey = isSuperAdminSingleAsal
      ? extractPenerimaAsalKey(init.targetMemo)
      : String(init.activeAsalKey || '').trim().toUpperCase();

    const matchedAsalMemos = init.isBulk
      ? init.effectiveSelectedMemos.filter(
          (row) => extractPenerimaAsalKey(row) === targetAsalKey
        )
      : init.effectiveSelectedMemos;

    const preselectedAsal =
      isSuperAdminBulkByAsal || isSuperAdminSingleAsal
        ? resolveManagerAsalRecipient(targetAsalKey, matchedAsalMemos, safePegawai)
        : null;

    if (preselectedAsal && preselectedAsal.emel) {
      setSelectedRecipients([
        { emel: preselectedAsal.emel, nama: preselectedAsal.nama }
      ]);

      const hasAutoSektor = Boolean(
        preselectedAsal.sektor && availableSektors.includes(preselectedAsal.sektor)
      );
      const nextSektor = hasAutoSektor ? preselectedAsal.sektor : '';
      const hasAutoUnit = Boolean(
        hasAutoSektor &&
          preselectedAsal.unit &&
          safePegawai.some(
            (p) => p?.sektor === nextSektor && p?.unit === preselectedAsal.unit
          )
      );
      const nextUnit = hasAutoUnit ? preselectedAsal.unit : '';

      setSektor(nextSektor);
      setUnit(nextUnit);
      setAutoSelectMeta({
        status: 'matched',
        recipient: preselectedAsal,
        ready: Boolean(hasAutoSektor && hasAutoUnit && preselectedAsal.source !== 'memo')
      });
      return undefined;
    }

    setSelectedRecipients([]);
    if (!init.hasGlobalScope && availableSektors.length === 1) {
      setSektor(availableSektors[0]);
      setUnit('');
    } else {
      setSektor('');
      setUnit('');
    }

    if (isSuperAdminBulkByAsal || isSuperAdminSingleAsal) {
      setAutoSelectMeta({
        status: 'missing',
        label: targetAsalKey
      });
    } else {
      setAutoSelectMeta(null);
    }

    return undefined;
  }, [open]);

  const handleClose = () => {
    if (isSubmitting || submittingRef.current) {
      return;
    }
    setErrorMessage('');
    setRecipientError('');
    setBatchProgressText('');
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleSelectedChange = (nextList) => {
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
    if (isSubmitting || submittingRef.current) {
      return;
    }

    if (!dbConnected || !isDbConnected()) {
      setErrorMessage(
        'Sistem sedang tergendala. Tiada sambungan langsung ke pangkalan data.'
      );
      return;
    }

    if (selectedRecipients.length === 0) {
      const msg = 'Sila pilih sekurang-kurangnya 1 pegawai penerima.';
      setRecipientError(msg);
      setErrorMessage(msg);
      return;
    }

    if (effectiveSelectedMemos.length === 0) {
      setErrorMessage('Ralat sistem: Tiada memo dipilih untuk tindakan delegasi.');
      return;
    }

    const cleanSektor = String(sektor || '').trim();
    const cleanUnit = String(unit || '').trim();
    if (!cleanSektor || !cleanUnit) {
      setErrorMessage('Sila pilih Sektor dan Unit sebelum mengesahkan penugasan.');
      return;
    }

    const baseNames = selectedRecipients.map((item) =>
      String(item.nama || item.emel).trim()
    );
    const baseEmails = selectedRecipients.map((item) =>
      String(item.emel || '').trim()
    );
    const recipientNameMap = new Map(
      selectedRecipients.map((item) => [normalizeEmail(item.emel), item.nama])
    );

    const adminEmail = normalizeEmail(session?.email);
    const safePegawai = Array.isArray(pegawaiList) ? pegawaiList : [];
    const managerProfile = adminEmail
      ? safePegawai.find(
          (p) => p && p.emel_rasmi && normalizeEmail(p.emel_rasmi) === adminEmail
        )
      : null;

    let actualDelegasiNama = 'Pihak Pengurusan';
    if (managerProfile?.nama) {
      actualDelegasiNama = managerProfile.nama;
    } else if (isGlobalAdmin) {
      actualDelegasiNama = 'Pentadbir Sistem (Bagi Pihak Pengurusan)';
    } else if (session?.managerUnit) {
      actualDelegasiNama = session.managerUnit;
    }

    const jobsSnapshot = [...effectiveSelectedMemos];
    const totalJobs = jobsSnapshot.length;
    let successCount = 0;
    let errorCount = 0;
    let notifyErrorCount = 0;
    let notifyUnconfiguredCount = 0;
    let fatalError = '';
    let firstForbiddenError = '';

    submittingRef.current = true;
    setErrorMessage('');
    setRecipientError('');
    setBatchProgressText(`Menyediakan penugasan (${totalJobs} rekod)...`);
    setIsSubmitting(true);

    try {
      await getEnvReady();

      const emelPenerimaCsv = baseEmails
        .map(normalizeEmail)
        .filter(Boolean)
        .join(', ');
      if (!emelPenerimaCsv) {
        throw new Error('Emel pegawai penerima tidak sah.');
      }

      const gasReady = isGasConfigured();

      for (let i = 0; i < totalJobs; i += 1) {
        const memo = jobsSnapshot[i];
        const currentId = memo?.id;
        const numericId = Number(currentId);
        if (!memo || !Number.isSafeInteger(numericId) || numericId <= 0) {
          errorCount += 1;
          continue;
        }

        const progressLabel = `Menetapkan ID #${numericId} (${i + 1}/${totalJobs})...`;
        if (mountedRef.current) {
          setBatchProgressText(progressLabel);
        }
        if (typeof onBatchProgress === 'function') {
          onBatchProgress({
            current: i,
            total: totalJobs,
            text: progressLabel
          });
        }

        try {
          const delegateRes = await invokeStaffProxy(
            'memo_delegate',
            {
              id: numericId,
              sektor: cleanSektor,
              unit: cleanUnit,
              nama_penerima: baseNames.join(', '),
              emel_penerima: emelPenerimaCsv
            },
            { emitUnauthorized: true }
          );

          const activeMemo = delegateRes?.data || memo;
          successCount += 1;

          const selfDelegationEmail = baseEmails
            .map(normalizeEmail)
            .find((addr) => addr && addr === adminEmail);
          const isSelfAssigned = Boolean(selfDelegationEmail);
          const isSelfAssignOnly = baseEmails.length === 1 && isSelfAssigned;

          const notifyEmails = baseEmails.filter(
            (addr) => normalizeEmail(addr) !== adminEmail
          );
          const notifyNames = notifyEmails.map(
            (addr) => recipientNameMap.get(normalizeEmail(addr)) || addr
          );

          let notifyFailedForMemo = false;
          let notifyUnconfiguredForMemo = false;

          if (notifyEmails.length > 0) {
            if (gasReady) {
              try {
                await notifyExtraEmailsGas({
                  sektor: cleanSektor,
                  unit: cleanUnit,
                  newEmailsOnly: notifyEmails,
                  delegasiNama: actualDelegasiNama,
                  picNames: notifyNames,
                  noRujukan: activeMemo.no_rujukan || 'TIADA',
                  tajukProgram: activeMemo.tajuk_program,
                  fileUrl: activeMemo.file_url || 'Tiada Salinan'
                });
              } catch {
                notifyFailedForMemo = true;
              }
            } else {
              notifyUnconfiguredForMemo = true;
            }
          }

          if (isSelfAssigned) {
            if (gasReady) {
              try {
                await notifyDelegationSelfGas({
                  sektor: cleanSektor,
                  unit: cleanUnit,
                  delegasiEmail: selfDelegationEmail,
                  delegasiNama: actualDelegasiNama,
                  picNames: notifyNames,
                  picEmails: notifyEmails,
                  isSelfAssignOnly,
                  noRujukan: activeMemo.no_rujukan || 'TIADA',
                  tajukProgram: activeMemo.tajuk_program,
                  fileUrl: activeMemo.file_url || 'Tiada Salinan'
                });
              } catch {
                notifyFailedForMemo = true;
              }
            } else {
              notifyUnconfiguredForMemo = true;
            }
          }

          if (notifyFailedForMemo) {
            notifyErrorCount += 1;
          }
          if (notifyUnconfiguredForMemo) {
            notifyUnconfiguredCount += 1;
          }
        } catch (updateErr) {
          if (updateErr?.status === 401) {
            fatalError =
              updateErr.message ||
              'Sesi anda tidak sah atau telah tamat. Sila log masuk semula.';
            errorCount += totalJobs - i;
            break;
          }
          if (updateErr?.status === 403 && !firstForbiddenError) {
            firstForbiddenError =
              updateErr.message ||
              'Rekod atau sasaran berada di luar skop delegasi anda.';
          }
          errorCount += 1;
        }
      }

      if (!fatalError && successCount === 0 && firstForbiddenError) {
        fatalError = firstForbiddenError;
      }

      if (successCount > 0) {
        await CacheService.clearStore('memo_rekod').catch(() => {});
      }

      if (typeof onBatchProgress === 'function') {
        onBatchProgress({
          current: totalJobs,
          total: totalJobs,
          text: 'Penugasan Selesai.'
        });
      }

      submittingRef.current = false;
      if (mountedRef.current) {
        setBatchProgressText('');
        setIsSubmitting(false);
      }
      if (typeof onClose === 'function') {
        onClose();
      }

      if (typeof onCompleted === 'function') {
        await onCompleted({
          isBulk,
          totalJobs,
          successCount,
          errorCount,
          notifyErrorCount,
          notifyUnconfiguredCount,
          ...(fatalError ? { fatalError } : {})
        });
      }
    } catch (err) {
      submittingRef.current = false;
      if (mountedRef.current) {
        setBatchProgressText('');
        setIsSubmitting(false);
      }
      if (typeof onClose === 'function') {
        onClose();
      }
      if (typeof onCompleted === 'function') {
        await onCompleted({
          isBulk,
          totalJobs,
          successCount,
          errorCount: errorCount + Math.max(0, totalJobs - successCount - errorCount),
          notifyErrorCount,
          notifyUnconfiguredCount,
          fatalError: err?.message || 'Ralat luar jangka.'
        });
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setBatchProgressText('');
        setIsSubmitting(false);
      }
    }
  };

  return (
    <DialogModal
      id="modalTppdAssign"
      open={open}
      onClose={handleClose}
      title="Tetapkan Unit & Pegawai Bertanggungjawab"
      subtitle="Delegasi rekod surat kepada unit atau pegawai pelaksana berkaitan."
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

        <div className="bg-teal-50 dark:bg-teal-950/40 p-4 rounded-xl border border-teal-200 dark:border-teal-800/80 space-y-2">
          <p className="text-xs font-bold text-teal-800 dark:text-teal-200 uppercase flex items-center gap-1.5">
            <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Maklumat Penugasan Rekod</span>
          </p>

          {isBulk ? (
            <div className="flex items-center gap-2 text-teal-900 dark:text-teal-100 bg-teal-100/80 dark:bg-teal-900/50 p-2.5 rounded-lg border border-teal-200 dark:border-teal-700">
              <Copy className="w-5 h-5 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden="true" />
              <span className="text-sm font-bold tabular-nums">
                Mod Pukal: {effectiveSelectedMemos.length} Surat dipilih untuk penugasan serentak.
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <div>
                <p className="text-[10px] font-bold text-teal-800 dark:text-teal-300 uppercase tracking-wider">
                  Perkara / Tajuk Surat
                </p>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 leading-snug break-words">
                  {targetMemo?.tajuk_program || '-'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-teal-700 dark:text-teal-400 uppercase tracking-wider">
                  No. Rujukan
                </p>
                <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words tabular-nums">
                  {targetMemo?.no_rujukan || 'TIADA RUJUKAN'}
                </p>
              </div>
            </div>
          )}

          {autoSelectMeta?.status === 'matched' && autoSelectMeta.recipient && (
            <div
              role="status"
              className={`flex items-start gap-2 text-xs font-semibold p-2.5 rounded-lg border ${
                autoSelectMeta.ready
                  ? 'text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800'
                  : 'text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {autoSelectMeta.ready
                  ? `Auto-pilih PIC Asal (Super Admin): ${autoSelectMeta.recipient.nama} (${autoSelectMeta.recipient.emel})`
                  : `Auto-pilih PIC Asal (Super Admin): ${autoSelectMeta.recipient.nama} (${autoSelectMeta.recipient.emel}). Sila sahkan pilihan Sektor & Unit sebelum hantar.`}
              </span>
            </div>
          )}

          {autoSelectMeta?.status === 'missing' && autoSelectMeta.label && (
            <div
              role="alert"
              className="text-xs font-semibold text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 p-2.5 rounded-lg border border-amber-200 dark:border-amber-800"
            >
              Emel bagi &ldquo;{autoSelectMeta.label}&rdquo; tidak dijumpai dalam rekod. Sila pilih penerima secara manual.
            </div>
          )}
        </div>

        <RecipientPicker
          pegawaiList={pegawaiList}
          sektor={sektor}
          onSektorChange={(nextSektor) => {
            setSektor(nextSektor);
            if (errorMessage) {
              setErrorMessage('');
            }
          }}
          unit={unit}
          onUnitChange={(nextUnit) => {
            setUnit(nextUnit);
            if (errorMessage) {
              setErrorMessage('');
            }
          }}
          selectedRecipients={selectedRecipients}
          onSelectedChange={handleSelectedChange}
          allowedSektors={allowedSektors}
          isGlobalScope={hasGlobalScope}
          searchLabel={
            hasGlobalScope
              ? 'Carian Pantas Pegawai (Akses Global)'
              : 'Carian Pantas Pegawai (Dalam Sektor)'
          }
          searchHint=""
          searchPlaceholder={
            hasGlobalScope
              ? 'Akses Global: Carian Rentas Sektor...'
              : 'Taip nama pegawai seliaan anda...'
          }
          sektorLabel="Pilih Sektor"
          sektorPlaceholder="-- Sila Pilih Sektor --"
          unitLabel="Pilih Unit"
          unitPlaceholder="-- Sila Pilih Unit --"
          recipientsLabel="Pilih Penerima / PIC"
          showSektorInRow={hasGlobalScope}
          recipientListTitlePrefix={
            hasGlobalScope ? 'Senarai Pegawai' : 'Pegawai Seliaan Anda'
          }
          listHeightClass="h-52"
          required={true}
          disabled={isSubmitting}
          errorMessage={recipientError}
          idPrefix="delegation-recipient"
        />

        {isSubmitting && batchProgressText && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2.5 text-xs font-bold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-xl px-3.5 py-2.5 tabular-nums"
          >
            <Loader2
              className="w-4 h-4 animate-spin motion-reduce:animate-none shrink-0"
              aria-hidden="true"
            />
            <span>{batchProgressText}</span>
          </div>
        )}

        <div className="pt-4 flex flex-col-reverse sm:flex-row justify-end gap-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="min-h-[44px] px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold rounded-xl text-sm border border-slate-200 dark:border-slate-700 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-[44px] px-6 py-2.5 bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-slate-950 font-bold rounded-xl text-sm inline-flex items-center justify-center gap-2 shadow-xs motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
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
              <span>Sahkan Penugasan</span>
            )}
          </button>
        </div>
      </form>
    </DialogModal>
  );
}

export default DelegationModal;