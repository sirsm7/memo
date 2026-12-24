import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Copy, Info, Loader2 } from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { RecipientPicker } from './RecipientPicker.jsx';
import { getEnvReady, getSupabase, isDbConnected } from '../lib/config.js';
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

  const [sektor, setSektor] = useState('');
  const [unit, setUnit] = useState('');
  const [selectedRecipients, setSelectedRecipients] = useState([]);
  const [autoSelectMeta, setAutoSelectMeta] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [recipientError, setRecipientError] = useState('');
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
    if (!open) {
      return undefined;
    }

    setErrorMessage('');
    setRecipientError('');

    const safePegawai = Array.isArray(pegawaiList) ? pegawaiList : [];
    const availableSektors = hasGlobalScope
      ? Array.from(
          new Set(safePegawai.map((p) => p?.sektor).filter(Boolean))
        ).sort((a, b) => a.localeCompare(b))
      : session?.managerSektor
        ? [session.managerSektor]
        : [];

    const isSuperAdminBulkByAsal = Boolean(isBulk && isSuperAdmin && activeAsalKey);
    const isSuperAdminSingleAsal = Boolean(!isBulk && isSuperAdmin && targetMemo);
    const targetAsalKey = isSuperAdminSingleAsal
      ? extractPenerimaAsalKey(targetMemo)
      : String(activeAsalKey || '').trim().toUpperCase();

    const matchedAsalMemos = isBulk
      ? effectiveSelectedMemos.filter(
          (row) => extractPenerimaAsalKey(row) === targetAsalKey
        )
      : effectiveSelectedMemos;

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
    if (!hasGlobalScope && availableSektors.length === 1) {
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
  }, [
    open,
    isBulk,
    isSuperAdmin,
    activeAsalKey,
    targetMemo,
    effectiveSelectedMemos,
    pegawaiList,
    hasGlobalScope,
    session?.managerSektor
  ]);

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
    if (isSubmitting) {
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

    const totalJobs = effectiveSelectedMemos.length;
    let successCount = 0;
    let errorCount = 0;

    setErrorMessage('');
    setRecipientError('');
    setIsSubmitting(true);

    if (typeof onClose === 'function') {
      onClose();
    }

    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.from !== 'function') {
        throw new Error('Klien Supabase belum sedia.');
      }

      const gasReady = isGasConfigured();

      for (let i = 0; i < totalJobs; i += 1) {
        const memo = effectiveSelectedMemos[i];
        const currentId = memo?.id;
        if (!memo || currentId === undefined || currentId === null) {
          errorCount += 1;
          continue;
        }

        if (typeof onBatchProgress === 'function') {
          onBatchProgress({
            current: i,
            total: totalJobs,
            text: `Menetapkan ID #${currentId} (${i + 1}/${totalJobs})...`
          });
        }

        try {
          let finalEventId = memo.calendar_event_id;
          if (!finalEventId) {
            finalEventId = 'RESOLVED_NO_CAL';
          } else if (String(finalEventId).startsWith('PENDING_')) {
            finalEventId = String(finalEventId).replace('PENDING_', '');
          }

          const { error: updateError } = await client
            .from('memo_rekod')
            .update({
              sektor: cleanSektor,
              unit: cleanUnit,
              nama_penerima: baseNames.join(', '),
              emel_penerima: baseEmails.join(', '),
              calendar_event_id: finalEventId
            })
            .eq('id', currentId);

          if (updateError) {
            throw updateError;
          }

          const selfDelegationEmail = baseEmails.find(
            (addr) => normalizeEmail(addr) === adminEmail
          );
          const isSelfAssigned = Boolean(selfDelegationEmail);
          const isSelfAssignOnly = baseEmails.length === 1 && isSelfAssigned;

          const notifyEmails = baseEmails.filter(
            (addr) => normalizeEmail(addr) !== adminEmail
          );
          const notifyNames = notifyEmails.map(
            (addr) => recipientNameMap.get(normalizeEmail(addr)) || addr
          );

          if (notifyEmails.length > 0 && gasReady) {
            await notifyExtraEmailsGas({
              sektor: cleanSektor,
              unit: cleanUnit,
              newEmailsOnly: notifyEmails,
              delegasiNama: actualDelegasiNama,
              picNames: notifyNames,
              noRujukan: memo.no_rujukan || 'TIADA',
              tajukProgram: memo.tajuk_program,
              fileUrl: memo.file_url || 'Tiada Salinan'
            });
          }

          if (isSelfAssigned && gasReady) {
            await notifyDelegationSelfGas({
              sektor: cleanSektor,
              unit: cleanUnit,
              delegasiEmail: selfDelegationEmail,
              delegasiNama: actualDelegasiNama,
              picNames: notifyNames,
              picEmails: notifyEmails,
              isSelfAssignOnly,
              noRujukan: memo.no_rujukan || 'TIADA',
              tajukProgram: memo.tajuk_program,
              fileUrl: memo.file_url || 'Tiada Salinan'
            });
          }

          successCount += 1;
        } catch {
          errorCount += 1;
        }
      }

      await CacheService.clearStore('memo_rekod').catch(() => {});

      if (typeof onBatchProgress === 'function') {
        onBatchProgress({
          current: totalJobs,
          total: totalJobs,
          text: 'Penugasan Selesai.'
        });
      }

      if (typeof onCompleted === 'function') {
        await onCompleted({
          isBulk,
          totalJobs,
          successCount,
          errorCount
        });
      }
    } catch (err) {
      if (typeof onCompleted === 'function') {
        await onCompleted({
          isBulk,
          totalJobs,
          successCount,
          errorCount: errorCount + Math.max(0, totalJobs - successCount - errorCount),
          fatalError: err?.message || 'Ralat luar jangka.'
        });
      }
    } finally {
      if (mountedRef.current) {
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

        <div className="bg-indigo-50 dark:bg-indigo-950/40 p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/80 space-y-2">
          <p className="text-xs font-bold text-indigo-800 dark:text-indigo-200 uppercase flex items-center gap-1.5">
            <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Maklumat Penugasan Rekod</span>
          </p>

          {isBulk ? (
            <div className="flex items-center gap-2 text-indigo-900 dark:text-indigo-100 bg-indigo-100/80 dark:bg-indigo-900/50 p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-700">
              <Copy className="w-5 h-5 shrink-0 text-indigo-700 dark:text-indigo-300" aria-hidden="true" />
              <span className="text-sm font-bold tabular-nums">
                Mod Pukal: {effectiveSelectedMemos.length} Surat dipilih untuk penugasan serentak.
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <div>
                <p className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider">
                  Perkara / Tajuk Surat
                </p>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 leading-snug break-words">
                  {targetMemo?.tajuk_program || '-'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider">
                  No. Rujukan
                </p>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 leading-snug break-words">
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
          onSektorChange={setSektor}
          unit={unit}
          onUnitChange={setUnit}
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
            className="min-h-[44px] px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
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