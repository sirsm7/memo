export const MANAGER_ROLES = Object.freeze(['TPPD', 'KETUA SEKTOR', 'KETUA UNIT']);
export const ALLOWED_STAFF_ROLES = Object.freeze([
  'PERAKAM',
  'ADMIN',
  'TPPD',
  'KETUA SEKTOR',
  'KETUA UNIT'
]);

export const ALLOWED_UPLOAD_EXTENSIONS = Object.freeze([
  'doc',
  'docx',
  'pdf',
  'jpg',
  'jpeg',
  'png',
  'webp'
]);

export const ALLOWED_UPLOAD_MIME_TYPES = Object.freeze([
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp'
]);

export const CANONICAL_UPLOAD_MIME_BY_EXT = Object.freeze({
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
});

export const CSV_EXPORT_HEADERS = Object.freeze([
  'Bil',
  'Tarikh Penerimaan',
  'No.Fail Kementerian Ibu Pejabat',
  'Nombor-Nombor Yang Lain',
  'Tarikh Surat',
  'Daripada Siapa',
  'Perkara',
  'Dirujukkan Kepada (Penerima)',
  'Sektor Utama',
  'Status Tindakan',
  'Masa Rekod',
  'Pautan Salinan Dokumen'
]);

export function formatDateMY(dateStr) {
  if (!dateStr) return '-';
  const cleanDate = String(dateStr).split('T')[0].trim();
  const parts = cleanDate.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return String(dateStr);
}

export function formatMonthMY(monthStr) {
  if (!monthStr) return '-';
  const parts = String(monthStr).split('-');
  if (parts.length >= 2) {
    return `${parts[1]}/${parts[0]}`;
  }
  return String(monthStr);
}

const MY_TIME_ZONE = 'Asia/Kuala_Lumpur';

function getMYDateTimeParts(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: MY_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now);
    const pick = (type) => parts.find((part) => part.type === type)?.value || '';
    const year = pick('year');
    const month = pick('month');
    const day = pick('day');
    const rawHour = pick('hour');
    const hour = rawHour === '24' ? '00' : rawHour;
    const minute = pick('minute');
    const second = pick('second');
    if (year && month && day && hour && minute && second) {
      return { year, month, day, hour, minute, second };
    }
  } catch {
    return null;
  }
  return null;
}

export function formatIsoDateMY(isoStr) {
  if (!isoStr) return '-';
  const parsed = new Date(isoStr);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleDateString('ms-MY', {
    timeZone: MY_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

export function getTodayIsoLocal(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayIsoMY(now = new Date()) {
  const my = getMYDateTimeParts(now);
  if (my) {
    return `${my.year}-${my.month}-${my.day}`;
  }
  return getTodayIsoLocal(now);
}

export function getCurrentTimeHM(now = new Date()) {
  const my = getMYDateTimeParts(now);
  if (my) {
    return `${my.hour}:${my.minute}`;
  }
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function getDateStamp(now = new Date()) {
  const my = getMYDateTimeParts(now);
  if (my) {
    return `${my.year}${my.month}${my.day}`;
  }
  return (
    String(now.getFullYear()) +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0')
  );
}

export function getTimestampStamp(now = new Date()) {
  const my = getMYDateTimeParts(now);
  if (my) {
    return `${my.year}${my.month}${my.day}_${my.hour}${my.minute}${my.second}`;
  }
  return (
    getDateStamp(now) +
    '_' +
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0')
  );
}

export function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function normalizeRole(value) {
  return String(value || '').trim().toUpperCase();
}

export function normalizeTextUpper(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toUpperCase();
}

export function stripSektorCode(sektor) {
  return String(sektor || '').replace(/^\d{2}\s/, '');
}

export function splitCsvList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function isManagerRole(unitName) {
  if (!unitName) return false;
  const upper = String(unitName).trim().toUpperCase();
  return upper === 'TPPD' || upper === 'KETUA SEKTOR' || upper.startsWith('KETUA UNIT');
}

export function isPendingManagerMemo(memo) {
  if (!memo || !isManagerRole(memo.unit)) return false;
  const calId = String(memo.calendar_event_id || '');
  return !calId || calId.startsWith('PENDING_');
}

export function isDeletableCalendarEventId(eventId) {
  const calId = String(eventId || '').trim();
  return Boolean(
    calId &&
      calId !== 'SYNC' &&
      !calId.startsWith('PENDING_') &&
      !calId.startsWith('RESOLVED')
  );
}

export function extractPenerimaAsalDisplay(row) {
  if (!row || !row.nama_penerima) return '';
  return String(row.nama_penerima).split(',')[0].trim().replace(/\s+/g, ' ');
}

export function extractPenerimaAsalKey(row) {
  const display = extractPenerimaAsalDisplay(row);
  return display ? display.toUpperCase() : '';
}

export function extractPenerimaAsalEmail(row) {
  if (!row || !row.emel_penerima) return '';
  return String(row.emel_penerima).split(',')[0].trim();
}

export function isSafeHttpUrl(url) {
  const clean = String(url || '').trim();
  if (!clean || /[\u0000-\u001f\u007f]/.test(clean)) return false;
  try {
    const parsed = new URL(clean);
    if (parsed.username || parsed.password) {
      return false;
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getSafeHref(url) {
  const clean = String(url || '').trim();
  return isSafeHttpUrl(clean) ? clean : null;
}

export function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function debounce(fn, delay = 250) {
  let timer = null;
  const debounced = (...args) => {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
    timer = window.setTimeout(() => {
      timer = null;
      fn(...args);
    }, delay);
  };
  debounced.cancel = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };
  return debounced;
}

export function sortRecords(data, orderCol = 'id', ascending = true) {
  const items = Array.isArray(data) ? data : [];
  return [...items].sort((a, b) => {
    let valA = a ? a[orderCol] : null;
    let valB = b ? b[orderCol] : null;

    if (valA === null || valA === undefined) valA = '';
    if (valB === null || valB === undefined) valB = '';

    if (typeof valA === 'number' && typeof valB === 'number') {
      return ascending ? valA - valB : valB - valA;
    }

    const strA = String(valA).toLowerCase();
    const strB = String(valB).toLowerCase();

    if (strA < strB) return ascending ? -1 : 1;
    if (strA > strB) return ascending ? 1 : -1;
    return 0;
  });
}

export function groupPegawaiList(list) {
  const grouped = {};
  const items = Array.isArray(list) ? list : [];
  for (let i = 0; i < items.length; i += 1) {
    const p = items[i];
    if (!p || !p.sektor || !p.unit) continue;
    if (!grouped[p.sektor]) grouped[p.sektor] = {};
    if (!grouped[p.sektor][p.unit]) grouped[p.sektor][p.unit] = [];
    grouped[p.sektor][p.unit].push({ nama: p.nama, emel: p.emel_rasmi });
  }
  return grouped;
}

function extractUploadExtension(fileName) {
  const cleanName = String(fileName || '').trim();
  const lastDot = cleanName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === cleanName.length - 1) {
    return '';
  }
  return cleanName.slice(lastDot + 1).toLowerCase();
}

function getCanonicalMimeForExt(ext) {
  return Object.prototype.hasOwnProperty.call(CANONICAL_UPLOAD_MIME_BY_EXT, ext)
    ? CANONICAL_UPLOAD_MIME_BY_EXT[ext]
    : '';
}

export function resolveFileMimeType(file) {
  const rawType = String(file?.type || '').trim().toLowerCase();
  if (rawType && rawType !== 'application/octet-stream') {
    return rawType;
  }
  const ext = extractUploadExtension(file?.name);
  return getCanonicalMimeForExt(ext) || 'application/octet-stream';
}

export function isAllowedUploadFile(file) {
  if (!file) return false;
  const ext = extractUploadExtension(file.name);
  const mime = String(file.type || '').trim().toLowerCase();
  const expectedMime = ext ? getCanonicalMimeForExt(ext) : '';
  const hasAllowedMime = Boolean(mime && ALLOWED_UPLOAD_MIME_TYPES.includes(mime));

  if (mime && mime !== 'application/octet-stream' && !hasAllowedMime) {
    return false;
  }
  if (ext) {
    if (!expectedMime) {
      return false;
    }
    if (mime && mime !== 'application/octet-stream' && mime !== expectedMime) {
      return false;
    }
    return true;
  }
  return hasAllowedMime;
}

export function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      resolve({ dataUrl, base64 });
    };
    reader.onerror = () => {
      reject(reader.error || new Error('Gagal membaca fail tempatan.'));
    };
    reader.readAsDataURL(file);
  });
}

function escapeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const isFormulaRisk =
    raw.trim() !== '-' && (/^[ \t\r\n\f\v]*[=+@-]/.test(raw) || /^[\t\r\n]/.test(raw));
  const neutralized = isFormulaRisk ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  if (/[",\r\n]/.test(escaped)) {
    return `"${escaped}"`;
  }
  return escaped;
}

function triggerBlobDownload(blob, fileName) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.setAttribute('href', objectUrl);
  anchor.setAttribute('download', fileName);
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

export function downloadJsonFile(payload, fileName) {
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });
  triggerBlobDownload(blob, fileName);
  return fileName;
}

export function exportRecordsToCsv(records, options = {}) {
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) {
    throw new Error('Tiada rekod sedia ada untuk dieksport.');
  }

  const headerLine = CSV_EXPORT_HEADERS.map(escapeCsvCell).join(',');
  const dataLines = list.map((row, index) => {
    const statusTxt = isPendingManagerMemo(row)
      ? 'Menunggu Tindakan Pengurusan'
      : 'Selesai Diagihkan';
    const fileLink = getSafeHref(row?.file_url) || 'Tiada Fail Disertakan';

    return [
      index + 1,
      formatDateMY(row?.tarikh_terima),
      row?.no_rujukan || '-',
      row?.no_tambahan || '-',
      formatDateMY(row?.tarikh_surat),
      row?.dari || '-',
      row?.tajuk_program || '-',
      row?.nama_penerima || '-',
      row?.sektor || '-',
      statusTxt,
      row?.masa_rekod || '-',
      fileLink
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const fileName = options.fileName || `Eksport_MemoAG_${getDateStamp()}.csv`;
  triggerBlobDownload(blob, fileName);

  return { fileName, count: list.length };
}