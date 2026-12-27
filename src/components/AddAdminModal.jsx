import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Info, Loader2, UserPlus } from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { useToast } from './ToastProvider.jsx';
import {
  getEnvReady,
  getSupabase,
  isDbConnected,
  verifySuperAdminServer
} from '../lib/config.js';
import {
  ALLOWED_STAFF_ROLES,
  MANAGER_ROLES,
  normalizeEmail,
  normalizeRole
} from '../lib/formatters.js';
import { CacheService } from '../lib/idb-cache.js';
import {
  isValidEmailAddress,
  isValidPasswordBytes
} from '../lib/user-auth.js';

function getUtf8ByteCount(value) {
  if (typeof value !== 'string' || !value) {
    return 0;
  }
  return new TextEncoder().encode(value).length;
}

const ROLE_OPTIONS = Object.freeze([
  { value: 'PERAKAM', label: 'PERAKAM (Akses Daftar Surat Sahaja)' },
  { value: 'ADMIN', label: 'ADMIN (Akses Penuh Pangkalan Data)' },
  { value: 'TPPD', label: 'TPPD (Timbalan Pegawai Pendidikan Daerah - Delegasi)' },
  { value: 'KETUA SEKTOR', label: 'KETUA SEKTOR (Delegasi Sektor)' },
  { value: 'KETUA UNIT', label: 'KETUA UNIT (Delegasi Unit)' }
]);

export function AddAdminModal({
  open,
  onClose,
  pegawaiList = [],
  dbConnected = true,
  onSaved = null
}) {
  const { showSuccess } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');
  const emailInputId = `${baseId}-email`;
  const passwordInputId = `${baseId}-password`;
  const passwordHintId = `${baseId}-password-hint`;
  const roleSelectId = `${baseId}-role`;
  const errorBoxId = `${baseId}-error`;

  const emailInputRef = useRef(null);
  const passwordInputRef = useRef(null);
  const roleSelectRef = useRef(null);
  const mountedRef = useRef(true);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const normalizedSelectedRole = normalizeRole(role);
  const isManagerRoleSelected = MANAGER_ROLES.includes(normalizedSelectedRole);
  const passwordByteCount = getUtf8ByteCount(password);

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

    setEmail('');
    setPassword('');
    setRole('');
    setShowPassword(false);
    setErrorMessage('');

    const frameId = window.requestAnimationFrame(() => {
      emailInputRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [open]);

  const handleClose = () => {
    if (isSubmitting) {
      return;
    }
    setPassword('');
    setShowPassword(false);
    setErrorMessage('');
    if (typeof onClose === 'function') {
      onClose();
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

    const cleanEmail = normalizeEmail(email);
    const rawPass = typeof password === 'string' ? password : '';
    const cleanRole = normalizeRole(role);

    if (!isValidEmailAddress(cleanEmail)) {
      setErrorMessage('Sila masukkan alamat emel yang sah.');
      emailInputRef.current?.focus();
      return;
    }

    if (!rawPass) {
      setErrorMessage('Sila lengkapkan semua medan mandatori.');
      passwordInputRef.current?.focus();
      return;
    }

    if (!isValidPasswordBytes(rawPass)) {
      setErrorMessage('Kata laluan mesti di antara 8 hingga 72 bait UTF-8.');
      passwordInputRef.current?.focus();
      return;
    }

    if (!cleanRole) {
      setErrorMessage('Sila lengkapkan semua medan mandatori.');
      roleSelectRef.current?.focus();
      return;
    }

    if (!ALLOWED_STAFF_ROLES.includes(cleanRole)) {
      setErrorMessage('Peranan sistem yang dipilih tidak sah.');
      roleSelectRef.current?.focus();
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.rpc !== 'function') {
        throw new Error('Supabase tidak tersedia.');
      }

      const isVerified = await verifySuperAdminServer({ requireAuthSession: true });
      if (!isVerified) {
        throw new Error(
          'Akses ditolak: Sesi pentadbir tidak disahkan di pelayan. Sila log masuk menggunakan akaun SUPER ADMIN berdaftar.'
        );
      }

      if (MANAGER_ROLES.includes(cleanRole)) {
        const safePegawaiList = Array.isArray(pegawaiList) ? pegawaiList : [];
        let matchedPegawai = safePegawaiList.find(
          (p) => p && p.emel_rasmi && normalizeEmail(p.emel_rasmi) === cleanEmail
        );

        if (!matchedPegawai) {
          const { data: pegawaiRows, error: pegawaiErr } = await client
            .from('memo_pegawai')
            .select('id, sektor, unit, emel_rasmi')
            .ilike('emel_rasmi', cleanEmail)
            .limit(10);

          if (pegawaiErr) {
            throw new Error(`Gagal menyemak profil pegawai: ${pegawaiErr.message}`);
          }
          matchedPegawai = (Array.isArray(pegawaiRows) ? pegawaiRows : []).find(
            (row) => row && normalizeEmail(row.emel_rasmi) === cleanEmail
          );
        }

        if (!matchedPegawai) {
          throw new Error(
            `Emel ${cleanEmail} tiada dalam pangkalan data pegawai (Urus Pegawai). Sila daftarkan profil pegawai terlebih dahulu sebelum menetapkan peranan ${cleanRole}.`
          );
        }
      }

      const { error: insertError } = await client.rpc('admin_create_user', {
        p_email: cleanEmail,
        p_password: rawPass,
        p_role: cleanRole
      });

      if (insertError) {
        const errCode = String(insertError.code || '');
        const errMsg = String(insertError.message || '').toLowerCase();
        if (
          errCode === '23505' ||
          errMsg.includes('memo_admin_email_key') ||
          errMsg.includes('duplicate')
        ) {
          throw new Error(`Alamat emel ${cleanEmail} telah pun didaftarkan dalam sistem.`);
        }
        if (errCode === '42501') {
          throw new Error('Akses ditolak oleh polisi keselamatan pangkalan data (RLS).');
        }
        throw insertError;
      }

      await CacheService.clearStore('memo_admin').catch(() => {});

      if (!mountedRef.current) {
        return;
      }

      setEmail('');
      setPassword('');
      setRole('');
      setShowPassword(false);
      showSuccess(`Akses pengguna baharu berjawatan ${cleanRole} berjaya didaftarkan.`);

      if (typeof onSaved === 'function') {
        onSaved({ email: cleanEmail, role: cleanRole });
      }
      if (typeof onClose === 'function') {
        onClose();
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setErrorMessage(
        `Gagal menambah akses sistem: ${err?.message || 'Ralat tidak diketahui.'}`
      );
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <DialogModal
      id="modalTambahAdmin"
      open={open}
      onClose={handleClose}
      title="Tambah Akses Sistem"
      subtitle="Daftar akaun staf baharu dan tetapkan peranan operasi Memo@AG."
      size="md"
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
            htmlFor={emailInputId}
            className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
          >
            Alamat Emel <span className="text-red-500">*</span>
          </label>
          <input
            ref={emailInputRef}
            id={emailInputId}
            type="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            autoComplete="email"
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(errorMessage) || undefined}
            aria-describedby={errorMessage ? errorBoxId : undefined}
            placeholder="contoh@moe.gov.my"
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor={passwordInputId}
              className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider"
            >
              Kata Laluan <span className="text-red-500">*</span>
            </label>
            <span
              className={`font-mono text-[11px] font-semibold tabular-nums ${
                passwordByteCount >= 8 && passwordByteCount <= 72
                  ? 'text-teal-700 dark:text-teal-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {passwordByteCount}/72 bait
            </span>
          </div>
          <div className="relative">
            <input
              ref={passwordInputRef}
              id={passwordInputId}
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (errorMessage) {
                  setErrorMessage('');
                }
              }}
              autoComplete="new-password"
              required
              disabled={isSubmitting}
              aria-invalid={Boolean(errorMessage) || undefined}
              aria-describedby={errorMessage ? `${passwordHintId} ${errorBoxId}` : passwordHintId}
              placeholder="Minimum 8 hingga 72 bait UTF-8"
              className="w-full min-h-[44px] pl-3.5 pr-12 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={isSubmitting}
              aria-label={showPassword ? 'Sembunyikan kata laluan' : 'Tunjuk kata laluan'}
              aria-pressed={showPassword}
              className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:text-teal-700 dark:text-slate-400 dark:hover:text-teal-400 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Eye className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
          <p
            id={passwordHintId}
            className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug"
          >
            Kata laluan tidak akan dipangkas dan mesti di antara 8 hingga 72 bait UTF-8.
          </p>
        </div>

        <div>
          <label
            htmlFor={roleSelectId}
            className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
          >
            Peranan Sistem <span className="text-red-500">*</span>
          </label>
          <select
            ref={roleSelectRef}
            id={roleSelectId}
            value={role}
            onChange={(event) => {
              setRole(event.target.value);
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(errorMessage) || undefined}
            aria-describedby={errorMessage ? errorBoxId : undefined}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-medium text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
          >
            <option value="">-- PILIH PERANAN --</option>
            {ROLE_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        {isManagerRoleSelected && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2.5 text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-xl p-3 leading-relaxed"
          >
            <Info
              className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              Emel bagi peranan {normalizedSelectedRole} mestilah telah didaftarkan dalam pangkalan data Urus Pegawai terlebih dahulu.
            </span>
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
                <span>Menyimpan...</span>
              </>
            ) : (
              <>
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                <span>Daftar Pengguna</span>
              </>
            )}
          </button>
        </div>
      </form>
    </DialogModal>
  );
}

export default AddAdminModal;