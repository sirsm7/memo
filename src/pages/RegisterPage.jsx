import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  Send,
  Trash2,
  UploadCloud
} from 'lucide-react';
import { useDialog } from '../components/DialogModal.jsx';
import { RecipientPicker } from '../components/RecipientPicker.jsx';
import { SpellcheckAssistant } from '../components/SpellcheckAssistant.jsx';
import { useToast } from '../components/ToastProvider.jsx';
import { isSuperAdminUser } from '../lib/auth.js';
import {
  getEnvReady,
  isDbConnected,
  verifyDatabaseConnection
} from '../lib/config.js';
import {
  MANAGER_ROLES,
  getCurrentTimeHM,
  getTodayIsoMY,
  isAllowedUploadFile,
  isManagerRole,
  isSafeHttpUrl,
  normalizeEmail,
  normalizeRole,
  normalizeTextUpper
} from '../lib/formatters.js';
import {
  MAX_UPLOAD_SIZE_BYTES,
  MAX_UPLOAD_SIZE_MB,
  isGasConfigured,
  notifyManagerGas,
  notifyMemoGas,
  uploadFileToGas
} from '../lib/gas-client.js';
import { CacheService } from '../lib/idb-cache.js';
import {
  analyzeSpellText,
  ensureSpellcheckReady
} from '../lib/spellcheck/service.js';
import {
  callStaffProxy,
  invokeStaffProxy
} from '../lib/user-auth.js';

const ACCEPTED_FILE_TYPES =
  '.doc,.docx,.pdf,.jpg,.jpeg,.png,.webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/jpeg,image/png,image/webp';

function buildInitialFormState() {
  const today = getTodayIsoMY();
  return {
    noRujukan: '',
    noTambahan: '',
    tarikhSurat: today,
    tarikhTerima: today,
    dari: '',
    tajukProgram: '',
    masaRekod: '',
    sektor: '',
    unit: ''
  };
}

function formatSpellIssueDetails(issues) {
  return issues.map((item) => {
    const topSuggestions =
      Array.isArray(item.suggestions) && item.suggestions.length > 0
        ? ` (Cadangan: ${item.suggestions
            .slice(0, 2)
            .map((sug) => sug.word)
            .join(' / ')})`
        : '';
    return `${item.word}${topSuggestions}`;
  });
}

async function resolveManagerList(pegawaiList) {
  let adminList = [];

  const proxyRes = await callStaffProxy(
    'get_manager_roles',
    {},
    { emitUnauthorized: true }
  );

  if (proxyRes.status === 401 || proxyRes.status === 403) {
    throw new Error(
      proxyRes.message || 'Sesi anda tidak sah atau telah tamat. Sila log masuk semula.'
    );
  }

  if (proxyRes.ok && Array.isArray(proxyRes.data) && proxyRes.data.length > 0) {
    adminList = proxyRes.data;
  }

  if (adminList.length === 0) {
    try {
      const cachedAdmins = await CacheService.getAll('memo_admin', 'id', true);
      if (Array.isArray(cachedAdmins) && cachedAdmins.length > 0) {
        adminList = cachedAdmins;
      }
    } catch {
      adminList = [];
    }
  }

  if (adminList.length === 0) {
    const safePegawai = Array.isArray(pegawaiList) ? pegawaiList : [];
    adminList = safePegawai
      .filter((p) => p && p.emel_rasmi && isManagerRole(p.unit))
      .map((p) => {
        const unitUpper = normalizeRole(p.unit);
        return {
          email: p.emel_rasmi,
          role: unitUpper.startsWith('KETUA UNIT') ? 'KETUA UNIT' : unitUpper
        };
      });
  }

  return adminList;
}

function prepareRecipientsForRouting(baseNames, baseEmails, adminList, pegawaiList) {
  const names = [];
  const emails = [];
  const seenEmails = new Set();

  for (let i = 0; i < baseEmails.length; i += 1) {
    const rawEmail = String(baseEmails[i] || '').trim();
    const normEmail = normalizeEmail(rawEmail);
    if (!normEmail || seenEmails.has(normEmail)) {
      continue;
    }
    seenEmails.add(normEmail);
    emails.push(normEmail);
    names.push(String(baseNames[i] || rawEmail).trim());
  }

  const safeAdmins = Array.isArray(adminList) ? adminList : [];
  const managerEmails = safeAdmins
    .filter((a) => MANAGER_ROLES.includes(normalizeRole(a?.role)))
    .map((a) => normalizeEmail(a?.email))
    .filter(Boolean);
  const tppdEmails = safeAdmins
    .filter((a) => normalizeRole(a?.role) === 'TPPD')
    .map((a) => normalizeEmail(a?.email))
    .filter(Boolean);

  const isAnyTPPDSelected = emails.some((email) => tppdEmails.includes(email));
  const isPureManagement =
    emails.length > 0 && emails.every((email) => managerEmails.includes(email));

  if (isPureManagement && isAnyTPPDSelected) {
    const safePegawai = Array.isArray(pegawaiList) ? pegawaiList : [];
    tppdEmails.forEach((tppdEmail) => {
      if (!seenEmails.has(tppdEmail)) {
        seenEmails.add(tppdEmail);
        emails.push(tppdEmail);
        const pegInfo = safePegawai.find(
          (p) => p && normalizeEmail(p.emel_rasmi) === tppdEmail
        );
        names.push(pegInfo?.nama || 'PENGURUSAN TPPD (KOLABORATIF)');
      }
    });
  }

  return {
    names,
    emails,
    isManagerDeferred: isPureManagement
  };
}

export function RegisterPage({
  session = null,
  pegawaiList = [],
  dbConnected = true,
  onBack = null,
  onRegistered = null
}) {
  const { showConfirm } = useDialog();
  const { showError, showSuccess, showWarning } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');

  const noRujukanId = `${baseId}-no-rujukan`;
  const noTambahanId = `${baseId}-no-tambahan`;
  const tarikhSuratId = `${baseId}-tarikh-surat`;
  const tarikhTerimaId = `${baseId}-tarikh-terima`;
  const dariId = `${baseId}-dari`;
  const tajukId = `${baseId}-tajuk`;
  const masaRekodId = `${baseId}-masa-rekod`;
  const fileInputId = `${baseId}-file`;
  const errorBoxId = `${baseId}-error`;
  const fileErrorId = `${baseId}-file-error`;

  const noRujukanRef = useRef(null);
  const dariRef = useRef(null);
  const tajukRef = useRef(null);
  const fileInputRef = useRef(null);
  const uploadedFileMetaRef = useRef({ file: null, fileUrl: '' });
  const uploadSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  const [form, setForm] = useState(buildInitialFormState);
  const [selectedRecipients, setSelectedRecipients] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadedFileUrl, setUploadedFileUrl] = useState('');
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [uploadStage, setUploadStage] = useState('');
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
  const isUploadReady = Boolean(
    uploadedFileUrl &&
      uploadedFileUrl !== 'Tiada Salinan' &&
      isSafeHttpUrl(uploadedFileUrl)
  );
  const isStepLocked = !isUploadReady || isUploadingFile;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadSeqRef.current += 1;
    };
  }, []);

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errorMessage) {
      setErrorMessage('');
    }
  };

  const resetFileState = () => {
    uploadSeqRef.current += 1;
    uploadedFileMetaRef.current = { file: null, fileUrl: '' };
    setSelectedFile(null);
    setUploadedFileUrl('');
    setIsUploadingFile(false);
    setUploadStage('');
    setFileError('');
    setForm((prev) => ({ ...prev, masaRekod: '' }));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const resetForm = () => {
    uploadSeqRef.current += 1;
    uploadedFileMetaRef.current = { file: null, fileUrl: '' };
    setForm(buildInitialFormState());
    setSelectedRecipients([]);
    setSelectedFile(null);
    setUploadedFileUrl('');
    setIsUploadingFile(false);
    setUploadStage('');
    setActiveSpellField(null);
    setTajukCaret(0);
    setDariCaret(0);
    setIgnoredTajukWords(new Set());
    setIgnoredDariWords(new Set());
    setRecipientError('');
    setFileError('');
    setErrorMessage('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const clearFileInputElement = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleEarlyUpload = async (file) => {
    if (!file || isSubmitting || submittingRef.current) {
      return;
    }

    if (file.size <= 0) {
      const msg = 'Fail yang dipilih kosong dan tidak boleh dimuat naik.';
      setFileError(msg);
      showError(msg);
      clearFileInputElement();
      return;
    }

    if (!isAllowedUploadFile(file)) {
      const msg =
        'Hanya fail DOC, DOCX, PDF, JPG, PNG, atau WEBP dibenarkan untuk muat naik.';
      setFileError(msg);
      showError(msg);
      clearFileInputElement();
      return;
    }

    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      const msg = `Saiz fail melebihi had ${MAX_UPLOAD_SIZE_MB}MB.`;
      setFileError(msg);
      showError(msg);
      clearFileInputElement();
      return;
    }

    if (!dbConnected || !isDbConnected()) {
      const msg =
        'Sambungan langsung ke pangkalan data terputus. Muat naik dokumen tidak dibenarkan.';
      setFileError(msg);
      showError(msg);
      clearFileInputElement();
      return;
    }

    setFileError('');
    setErrorMessage('');

    if (
      uploadedFileMetaRef.current.file === file &&
      uploadedFileMetaRef.current.fileUrl &&
      isSafeHttpUrl(uploadedFileMetaRef.current.fileUrl)
    ) {
      const cachedUrl = uploadedFileMetaRef.current.fileUrl;
      setSelectedFile(file);
      setUploadedFileUrl(cachedUrl);
      setForm((prev) => ({
        ...prev,
        masaRekod: prev.masaRekod || getCurrentTimeHM()
      }));
      clearFileInputElement();
      return;
    }

    uploadSeqRef.current += 1;
    const currentSeq = uploadSeqRef.current;

    uploadedFileMetaRef.current = { file: null, fileUrl: '' };
    setSelectedFile(file);
    setUploadedFileUrl('');
    setForm((prev) => ({ ...prev, masaRekod: '' }));
    setIsUploadingFile(true);
    setUploadStage('Mengesahkan sambungan pangkalan data...');
    clearFileInputElement();

    try {
      await getEnvReady();

      const isDbAlive = await verifyDatabaseConnection({
        timeoutMs: 15000,
        retries: 2,
        silent: true
      });
      if (!isDbAlive) {
        throw new Error(
          'Sambungan langsung ke pangkalan data terputus. Muat naik dokumen dibatalkan.'
        );
      }

      if (!mountedRef.current || uploadSeqRef.current !== currentSeq) {
        return;
      }

      if (!isGasConfigured()) {
        throw new Error(
          'Endpoint Google Apps Script belum dikonfigurasi untuk muat naik dokumen.'
        );
      }

      setUploadStage('Memuat naik salinan dokumen ke Google Drive...');
      const uploadRes = await uploadFileToGas(file);

      if (!mountedRef.current || uploadSeqRef.current !== currentSeq) {
        return;
      }

      const nextFileUrl = String(uploadRes?.fileUrl || '').trim();
      if (!nextFileUrl || !isSafeHttpUrl(nextFileUrl)) {
        throw new Error(
          'Pautan fail daripada Google Drive tidak sah. Sila cuba muat naik semula.'
        );
      }

      uploadedFileMetaRef.current = { file, fileUrl: nextFileUrl };
      setUploadedFileUrl(nextFileUrl);
      setForm((prev) => ({ ...prev, masaRekod: getCurrentTimeHM() }));
      showSuccess('Salinan dokumen berjaya dimuat naik. Langkah 2 dan 3 kini dibuka.');
    } catch (err) {
      if (!mountedRef.current || uploadSeqRef.current !== currentSeq) {
        return;
      }
      const msg =
        err?.message || 'Gagal memuat naik salinan dokumen ke Google Drive.';
      uploadedFileMetaRef.current = { file: null, fileUrl: '' };
      setSelectedFile(null);
      setUploadedFileUrl('');
      setForm((prev) => ({ ...prev, masaRekod: '' }));
      setFileError(msg);
      showError(msg);
    } finally {
      if (mountedRef.current && uploadSeqRef.current === currentSeq) {
        setUploadStage('');
        setIsUploadingFile(false);
      }
    }
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0] || null;
    if (file) {
      handleEarlyUpload(file);
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragOver(false);
    if (isSubmitting || submittingRef.current) {
      return;
    }
    const file = event.dataTransfer?.files?.[0] || null;
    if (file) {
      handleEarlyUpload(file);
    }
  };

  const handleRemoveFile = () => {
    if (isSubmitting || submittingRef.current) {
      return;
    }
    resetFileState();
  };

  const handleApplyTajukReplacement = (updatedText, nextCaret) => {
    setForm((prev) => ({ ...prev, tajukProgram: updatedText }));
    setTajukCaret(nextCaret);
    if (errorMessage) {
      setErrorMessage('');
    }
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
    if (errorMessage) {
      setErrorMessage('');
    }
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
    const names = [];
    const emails = [];
    selectedRecipients.forEach((item) => {
      const email = normalizeEmail(item?.emel);
      if (!email) {
        return;
      }
      emails.push(email);
      names.push(String(item?.nama || email).trim());
    });
    return { names, emails };
  }, [selectedRecipients]);

  const step1Done = isUploadReady;
  const step2Done = Boolean(
    step1Done &&
      String(form.sektor || '').trim() &&
      String(form.unit || '').trim() &&
      recipientSummary.emails.length > 0
  );
  const step3Done = Boolean(
    step2Done &&
      String(form.noRujukan || '').trim() &&
      form.tarikhSurat &&
      form.tarikhTerima &&
      String(form.dari || '').trim() &&
      String(form.tajukProgram || '').trim() &&
      String(form.masaRekod || '').trim()
  );
  const activeStep = !step1Done ? 1 : !step2Done ? 2 : 3;

  const registrationSteps = [
    {
      num: '01',
      label: 'Dokumen',
      desc: isUploadingFile
        ? 'Memuat naik...'
        : step1Done
          ? 'Fail sedia'
          : 'Wajib muat naik',
      done: step1Done,
      active: activeStep === 1,
      locked: false
    },
    {
      num: '02',
      label: 'Penerima',
      desc: step2Done
        ? `${recipientSummary.emails.length} dipilih`
        : isStepLocked
          ? 'Terkunci'
          : 'Pilih sektor & PIC',
      done: step2Done,
      active: activeStep === 2,
      locked: isStepLocked
    },
    {
      num: '03',
      label: 'Butiran',
      desc: step3Done
        ? 'Sedia dihantar'
        : isStepLocked
          ? 'Terkunci'
          : 'Lengkapkan surat',
      done: step3Done,
      active: activeStep === 3,
      locked: isStepLocked
    }
  ];

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting || submittingRef.current || isUploadingFile) {
      return;
    }

    if (!dbConnected || !isDbConnected()) {
      setErrorMessage(
        'Sistem sedang tergendala. Pendaftaran surat tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.'
      );
      return;
    }

    const activeFileUrl = String(
      uploadedFileUrl || uploadedFileMetaRef.current.fileUrl || ''
    ).trim();

    if (
      !activeFileUrl ||
      activeFileUrl === 'Tiada Salinan' ||
      !isSafeHttpUrl(activeFileUrl)
    ) {
      const msg =
        'Sila muat naik salinan dokumen yang sah pada Langkah 1 terlebih dahulu.';
      setFileError(msg);
      setErrorMessage(msg);
      fileInputRef.current?.focus();
      return;
    }

    const cleanSektor = String(form.sektor || '').trim();
    const cleanUnit = String(form.unit || '').trim();
    const cleanNoRujukan = normalizeTextUpper(form.noRujukan);
    const cleanNoTambahan = normalizeTextUpper(form.noTambahan);
    const cleanDari = normalizeTextUpper(form.dari);
    const cleanTajuk = normalizeTextUpper(form.tajukProgram);
    const cleanMasaRekod = String(form.masaRekod || '').trim();

    if (!cleanSektor || !cleanUnit) {
      const msg = 'Sila pilih Sektor Utama dan Unit penerima.';
      setRecipientError(msg);
      setErrorMessage(msg);
      return;
    }

    if (recipientSummary.emails.length === 0) {
      const msg = 'Sila pilih sekurang-kurangnya seorang pegawai penerima.';
      setRecipientError(msg);
      setErrorMessage(msg);
      return;
    }

    if (!cleanNoRujukan) {
      setErrorMessage('Sila masukkan No. Fail Kementerian Ibu Pejabat.');
      noRujukanRef.current?.focus();
      return;
    }

    if (!form.tarikhSurat || !form.tarikhTerima) {
      setErrorMessage('Sila lengkapkan Tarikh Surat dan Tarikh Penerimaan.');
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

    if (!cleanMasaRekod) {
      setErrorMessage(
        'Masa Mula Tindakan belum dijana. Sila muat naik semula salinan dokumen.'
      );
      return;
    }

    submittingRef.current = true;
    setErrorMessage('');
    setRecipientError('');
    setFileError('');

    try {
      await ensureSpellcheckReady().catch(() => {});
      if (!mountedRef.current) {
        return;
      }

      const unresolvedTajukIssues = analyzeSpellText(cleanTajuk, {
        preserveOriginalCase: false
      }).filter((item) => !ignoredTajukWords.has(item.word));

      if (unresolvedTajukIssues.length > 0) {
        const proceedTajuk = await showConfirm({
          tone: 'warning',
          confirmVariant: 'primary',
          title: 'Semakan Ejaan Tajuk Surat',
          message: `Sistem mengesan ${unresolvedTajukIssues.length} perkataan disyaki salah eja pada Perkara / Tajuk Surat. Teruskan penghantaran tanpa membetulkan ejaan tersebut?`,
          details: formatSpellIssueDetails(unresolvedTajukIssues),
          confirmText: 'Teruskan Hantar',
          cancelText: 'Semak & Betulkan'
        });

        if (!proceedTajuk) {
          tajukRef.current?.focus();
          return;
        }
      }

      if (isSuperAdmin) {
        const unresolvedDariIssues = analyzeSpellText(cleanDari, {
          preserveOriginalCase: false
        }).filter((item) => !ignoredDariWords.has(item.word));

        if (unresolvedDariIssues.length > 0) {
          const proceedDari = await showConfirm({
            tone: 'warning',
            confirmVariant: 'primary',
            title: 'Semakan Ejaan Daripada Siapa',
            message: `Sistem mengesan ${unresolvedDariIssues.length} perkataan disyaki salah eja pada ruang Daripada Siapa. Teruskan penghantaran tanpa membetulkan ejaan tersebut?`,
            details: formatSpellIssueDetails(unresolvedDariIssues),
            confirmText: 'Teruskan Hantar',
            cancelText: 'Semak & Betulkan'
          });

          if (!proceedDari) {
            dariRef.current?.focus();
            return;
          }
        }
      }

      setIsSubmitting(true);
      setSubmitStage('Mengesahkan sambungan pangkalan data...');
      await getEnvReady();

      const isDbAlive = await verifyDatabaseConnection({
        timeoutMs: 15000,
        retries: 2,
        silent: true
      });
      if (!isDbAlive) {
        throw new Error(
          'Sambungan langsung ke pangkalan data terputus. Rekod tidak dapat disimpan.'
        );
      }

      setSubmitStage('Menyemak hierarki penerima...');
      const adminList = await resolveManagerList(pegawaiList);
      const routing = prepareRecipientsForRouting(
        recipientSummary.names,
        recipientSummary.emails,
        adminList,
        pegawaiList
      );

      setSubmitStage('Menyimpan rekod memo ke pangkalan data...');
      const insertPayload = {
        sektor: cleanSektor,
        unit: cleanUnit,
        nama_penerima: routing.names.join(', '),
        emel_penerima: routing.emails.join(', '),
        no_rujukan: cleanNoRujukan,
        no_tambahan: cleanNoTambahan,
        tarikh_surat: form.tarikhSurat,
        dari: cleanDari,
        tajuk_program: cleanTajuk,
        tarikh_terima: form.tarikhTerima,
        masa_rekod: cleanMasaRekod,
        file_url: activeFileUrl
      };

      let createRes;
      try {
        createRes = await invokeStaffProxy('memo_create', insertPayload, {
          emitUnauthorized: true
        });
      } catch (insertError) {
        if (
          insertError?.status === 0 ||
          insertError?.code === 'network_error' ||
          insertError?.code === 'timeout'
        ) {
          await verifyDatabaseConnection({ silent: true });
        }
        throw insertError;
      }

      const createdRow = createRes?.data || null;
      const createdId = createdRow?.id ?? null;
      await CacheService.clearStore('memo_rekod').catch(() => {});

      let savedEventId = null;
      let notifyStatus = 'unconfigured';
      let calendarUpdateFailed = false;

      if (isGasConfigured()) {
        setSubmitStage(
          routing.isManagerDeferred
            ? 'Menghantar notifikasi pengurusan untuk delegasi...'
            : 'Menghantar notifikasi RSVP dan jadual kalendar...'
        );
        try {
          const gasPayload = {
            sektor: cleanSektor,
            unit: cleanUnit,
            namaArray: routing.names,
            emailArray: routing.emails,
            noRujukan: cleanNoRujukan,
            tajukProgram: cleanTajuk,
            tarikhTerima: form.tarikhTerima,
            masaRekod: cleanMasaRekod,
            fileUrl: activeFileUrl
          };
          const notifyRes = routing.isManagerDeferred
            ? await notifyManagerGas(gasPayload)
            : await notifyMemoGas(gasPayload);
          notifyStatus = 'sent';

          if (
            notifyRes?.status === 'success' &&
            notifyRes.calendarEventId &&
            createdId !== null
          ) {
            savedEventId = routing.isManagerDeferred
              ? `PENDING_${notifyRes.calendarEventId}`
              : String(notifyRes.calendarEventId);
            try {
              await invokeStaffProxy(
                'memo_update_calendar',
                {
                  id: createdId,
                  calendar_event_id: savedEventId
                },
                { emitUnauthorized: true }
              );
              await CacheService.clearStore('memo_rekod').catch(() => {});
            } catch {
              calendarUpdateFailed = true;
              savedEventId = null;
            }
          }
        } catch {
          notifyStatus = 'failed';
        }
      }

      if (!mountedRef.current) {
        return;
      }

      resetForm();

      if (notifyStatus === 'unconfigured') {
        showWarning(
          'Memo berjaya disimpan, tetapi endpoint Google Apps Script belum dikonfigurasi untuk notifikasi dan kalendar.'
        );
      } else if (notifyStatus === 'failed') {
        showWarning(
          'Memo berjaya disimpan, tetapi penghantaran notifikasi e-mel dan kalendar menghadapi gangguan.'
        );
      } else if (calendarUpdateFailed) {
        showWarning(
          'Memo dan notifikasi telah dihantar, tetapi ID acara kalendar gagal dikemaskini dalam pangkalan data.'
        );
      } else if (routing.isManagerDeferred) {
        showSuccess(
          'Penerimaan pengurusan dikesan. Rekod disimpan dan notifikasi telah dihantar kepada barisan pengurusan untuk delegasi.'
        );
      } else {
        showSuccess(
          'Rekod dan agihan berjaya. Surat disimpan serta jemputan RSVP dan kalendar telah dihantar kepada penerima.'
        );
      }

      if (typeof onRegistered === 'function') {
        onRegistered(
          createdRow
            ? {
                ...createdRow,
                calendar_event_id:
                  savedEventId ?? createdRow.calendar_event_id ?? null
              }
            : {
                id: createdId,
                ...insertPayload,
                calendar_event_id: savedEventId
              }
        );
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const message =
        err?.message || 'Gagal mendaftarkan surat. Sila cuba semula.';
      setErrorMessage(message);
      showError(message);
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setSubmitStage('');
        setIsSubmitting(false);
      }
    }
  };

  return (
    <section className="p-5 sm:p-8 pb-32 sm:pb-8 space-y-6 fade-in-panel">
      <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Pendaftaran Rekod
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight">
            Daftar Surat / Memo Rasmi Baharu
          </h1>
        </div>
        {typeof onBack === 'function' && (
          <button
            type="button"
            onClick={onBack}
            disabled={isSubmitting}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-2 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Kembali ke Menu</span>
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-6 max-w-4xl mx-auto">
        <ol
          aria-label="Kemajuan pendaftaran surat"
          className="grid grid-cols-3 gap-2 sm:gap-3"
        >
          {registrationSteps.map((step) => (
            <li
              key={step.num}
              aria-current={step.active ? 'step' : undefined}
              className={`min-w-0 rounded-xl border p-2.5 sm:p-3 flex items-center gap-2 sm:gap-3 motion-safe:transition-colors motion-safe:duration-150 ${
                step.done
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/80'
                  : step.active
                    ? 'bg-teal-50/70 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-75'
              }`}
            >
              <span
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 font-mono text-xs font-extrabold tabular-nums ${
                  step.done
                    ? 'bg-emerald-600 text-white'
                    : step.active
                      ? 'bg-teal-700 text-white dark:bg-teal-400 dark:text-slate-950'
                      : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                }`}
              >
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                ) : step.locked ? (
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  step.num
                )}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
                  {step.label}
                </p>
                <p className="hidden sm:block text-[11px] font-medium text-slate-600 dark:text-slate-400 truncate tabular-nums">
                  {step.desc}
                </p>
              </div>
            </li>
          ))}
        </ol>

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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
            <h2 className="text-xs sm:text-sm font-extrabold text-teal-700 dark:text-teal-400 uppercase tracking-wider">
              Langkah 1: Muat Naik Salinan Dokumen <span className="text-red-500">*</span>
            </h2>
            {isUploadReady && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sedia</span>
              </span>
            )}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isSubmitting) setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-xl p-5 sm:p-6 text-center transition-colors duration-150 ${
              isDragOver
                ? 'border-teal-600 bg-teal-50/70 dark:border-teal-400 dark:bg-teal-950/40'
                : isUploadReady
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40'
            }`}
          >
            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept={ACCEPTED_FILE_TYPES}
              disabled={isSubmitting || isUploadingFile}
              aria-invalid={Boolean(fileError) || undefined}
              aria-describedby={fileError ? fileErrorId : undefined}
              onChange={handleFileChange}
              className="sr-only"
            />

            {isUploadingFile ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center gap-3 py-2"
              >
                <Loader2
                  className="w-8 h-8 text-teal-700 dark:text-teal-400 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-teal-800 dark:text-teal-200">
                    {uploadStage || 'Memuat naik dokumen ke Google Drive...'}
                  </p>
                  {selectedFile && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums break-all">
                      {selectedFile.name} ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleRemoveFile}
                  className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer"
                >
                  Batal Muat Naik
                </button>
              </div>
            ) : isUploadReady ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-left bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider">
                      Fail Sedia:
                    </p>
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100 break-all">
                      {selectedFile?.name || 'Salinan Dokumen Drive'}
                    </p>
                    {selectedFile && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB • Seret fail baharu untuk tukar
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={uploadedFileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:hover:bg-teal-900/70 dark:text-teal-300 border border-teal-200 dark:border-teal-800 transition-colors duration-150 inline-flex items-center gap-1.5"
                  >
                    <span>Lihat Fail Drive</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={handleRemoveFile}
                    disabled={isSubmitting}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:text-red-300 border border-red-200 dark:border-red-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Padam / Tukar</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <UploadCloud
                  className="w-8 h-8 mx-auto text-teal-700 dark:text-teal-400 mb-2"
                  aria-hidden="true"
                />
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Seret dan lepas fail di sini, atau{' '}
                  <label
                    htmlFor={fileInputId}
                    className="inline-flex min-h-[44px] items-center text-teal-700 hover:text-teal-800 dark:text-teal-300 dark:hover:text-teal-200 underline transition-colors duration-150 cursor-pointer"
                  >
                    pilih fail daripada peranti
                  </label>
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  Format: DOC, DOCX, PDF, JPG, PNG, WEBP • Maksimum {MAX_UPLOAD_SIZE_MB}MB
                </p>
                <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mt-2">
                  Fail akan dimuat naik secara automatik ke Google Drive untuk membuka Langkah 2 &amp; 3.
                </p>
              </>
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
        </section>

        <fieldset
          disabled={isStepLocked || isSubmitting}
          className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xs motion-safe:transition-opacity ${
            isStepLocked ? 'opacity-60' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
            <h2 className="text-xs sm:text-sm font-extrabold text-teal-700 dark:text-teal-400 uppercase tracking-wider">
              Langkah 2: Maklumat Pendaftaran
            </h2>
            {isStepLocked && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                <Lock className="w-3 h-3" aria-hidden="true" />
                <span>Terkunci</span>
              </span>
            )}
          </div>

          {isStepLocked && (
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5">
              Sila lengkapkan muat naik salinan dokumen di Langkah 1 untuk membuka bahagian ini.
            </p>
          )}

          <RecipientPicker
            pegawaiList={pegawaiList}
            sektor={form.sektor}
            onSektorChange={(val) => {
              updateField('sektor', val);
              if (recipientError) {
                setRecipientError('');
              }
            }}
            unit={form.unit}
            onUnitChange={(val) => {
              updateField('unit', val);
              if (recipientError) {
                setRecipientError('');
              }
            }}
            selectedRecipients={selectedRecipients}
            onSelectedChange={(nextList) => {
              setSelectedRecipients(nextList);
              if (recipientError && nextList.length > 0) {
                setRecipientError('');
              }
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            isGlobalScope={true}
            showEmailPreview={true}
            required={true}
            disabled={isStepLocked || isSubmitting}
            errorMessage={recipientError}
            idPrefix="register-recipient"
          />
        </fieldset>

        <fieldset
          disabled={isStepLocked || isSubmitting}
          className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xs motion-safe:transition-opacity ${
            isStepLocked ? 'opacity-60' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
            <h2 className="text-xs sm:text-sm font-extrabold text-teal-700 dark:text-teal-400 uppercase tracking-wider">
              Langkah 3: Butiran Surat &amp; Rekod Masa
            </h2>
            {isStepLocked && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                <Lock className="w-3 h-3" aria-hidden="true" />
                <span>Terkunci</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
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
                required
                value={form.noRujukan}
                aria-invalid={
                  Boolean(errorMessage) && !form.noRujukan.trim() ? true : undefined
                }
                aria-describedby={errorMessage ? errorBoxId : undefined}
                onChange={(e) => updateField('noRujukan', e.target.value)}
                placeholder="CTH: KPM.600-1/2/3"
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input font-mono text-sm font-bold text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 motion-safe:transition-colors motion-safe:duration-150 disabled:opacity-60"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={noTambahanId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Nombor-Nombor Yang Lain (EXT)
              </label>
              <input
                id={noTambahanId}
                type="text"
                value={form.noTambahan}
                onChange={(e) => updateField('noTambahan', e.target.value)}
                placeholder="Pilihan"
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input font-mono text-sm text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 motion-safe:transition-colors motion-safe:duration-150 disabled:opacity-60"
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
                value={form.tarikhSurat}
                onChange={(e) => updateField('tarikhSurat', e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 transition-colors duration-150 disabled:opacity-60"
              />
            </div>

            <div>
              <label
                htmlFor={tarikhTerimaId}
                className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Tarikh Penerimaan <span className="text-red-500">*</span>
              </label>
              <input
                id={tarikhTerimaId}
                type="date"
                required
                value={form.tarikhTerima}
                onChange={(e) => updateField('tarikhTerima', e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 transition-colors duration-150 disabled:opacity-60"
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
                value={form.dari}
                aria-invalid={
                  Boolean(errorMessage) && !form.dari.trim() ? true : undefined
                }
                aria-describedby={errorMessage ? errorBoxId : undefined}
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
                onBlur={() =>
                  setActiveSpellField((prev) => (prev === 'dari' ? null : prev))
                }
                onChange={(e) => {
                  updateField('dari', e.target.value);
                  setDariCaret(e.target.selectionStart ?? e.target.value.length);
                }}
                placeholder="CTH: BAHAGIAN PENGURUSAN SEKOLAH HARIAN"
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 transition-colors duration-150 disabled:opacity-60"
              />
              <SpellcheckAssistant
                value={form.dari}
                caretPos={dariCaret}
                isFocused={activeSpellField === 'dari'}
                enabled={isSuperAdmin && !isStepLocked && !isSubmitting}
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
                value={form.tajukProgram}
                aria-invalid={
                  Boolean(errorMessage) && !form.tajukProgram.trim()
                    ? true
                    : undefined
                }
                aria-describedby={errorMessage ? errorBoxId : undefined}
                onFocus={(e) => {
                  setActiveSpellField('tajuk');
                  setTajukCaret(
                    e.target.selectionStart ?? form.tajukProgram.length
                  );
                }}
                onClick={(e) =>
                  setTajukCaret(
                    e.target.selectionStart ?? form.tajukProgram.length
                  )
                }
                onKeyUp={(e) =>
                  setTajukCaret(
                    e.target.selectionStart ?? form.tajukProgram.length
                  )
                }
                onBlur={() =>
                  setActiveSpellField((prev) => (prev === 'tajuk' ? null : prev))
                }
                onChange={(e) => {
                  updateField('tajukProgram', e.target.value);
                  setTajukCaret(
                    e.target.selectionStart ?? e.target.value.length
                  );
                }}
                placeholder="Masukkan tajuk rasmi surat atau memo..."
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg uppercase-input text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 transition-colors duration-150 disabled:opacity-60"
              />
              <SpellcheckAssistant
                value={form.tajukProgram}
                caretPos={tajukCaret}
                isFocused={activeSpellField === 'tajuk'}
                enabled={!isStepLocked && !isSubmitting}
                dbConnected={dbConnected}
                ignoredWords={ignoredTajukWords}
                onIgnoreWord={handleIgnoreTajukWord}
                onApplyReplacement={handleApplyTajukReplacement}
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={masaRekodId}
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Masa Mula Tindakan (Auto) <span className="text-red-500">*</span>
              </label>
              <input
                id={masaRekodId}
                type="time"
                required
                readOnly
                aria-readonly="true"
                value={form.masaRekod}
                className="w-full sm:max-w-xs min-h-[44px] px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg font-mono text-sm font-bold tabular-nums text-slate-800 dark:text-slate-200 cursor-not-allowed focus:outline-none"
              />
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1.5">
                * Jemputan kalendar akan dijana secara automatik
              </p>
            </div>
          </div>
        </fieldset>

        <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-t border-slate-200 dark:border-slate-800 px-4 pt-3 safe-bottom-bar shadow-sm sm:static sm:inset-auto sm:z-auto sm:bg-transparent sm:dark:bg-transparent sm:backdrop-blur-none sm:border-t sm:border-slate-200 sm:dark:border-slate-800 sm:px-0 sm:pt-4 sm:pb-0 sm:shadow-none">
          <div className="max-w-4xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
            <div
              className={`min-h-[20px] sm:min-h-[24px] items-center text-xs font-semibold text-teal-700 dark:text-teal-400 ${
                (isSubmitting && submitStage) ||
                (!isSubmitting && isUploadReady && selectedRecipients.length > 0)
                  ? 'flex'
                  : 'hidden sm:flex'
              }`}
            >
              {isSubmitting && submitStage && (
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Loader2
                    className="w-4 h-4 animate-spin motion-reduce:animate-none shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{submitStage}</span>
                </span>
              )}
              {!isSubmitting && isUploadReady && selectedRecipients.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 tabular-nums">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{selectedRecipients.length} penerima sedia untuk diagihkan</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={resetForm}
                disabled={isSubmitting}
                className="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50"
              >
                Kosongkan
              </button>
              <button
                type="submit"
                disabled={isStepLocked || isSubmitting}
                className="flex-1 sm:flex-none min-h-[44px] px-5 sm:px-6 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-slate-950 shadow-xs inline-flex items-center justify-center gap-2 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="w-4 h-4 animate-spin motion-reduce:animate-none shrink-0"
                      aria-hidden="true"
                    />
                    <span>Memproses...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Simpan &amp; Hantar Rekod</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}

export default RegisterPage;