const MAX_SKEW_SECONDS = 300;
const NONCE_TTL_SECONDS = 600;
const MAX_UPLOAD_SIZE_MB = 10;
const MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024;
const MAX_UPLOAD_PAYLOAD_CHARS = 14500000;
const MAX_ACTION_PAYLOAD_CHARS = 65536;
const MAX_RAW_REQUEST_CHARS = 15500000;
const MAX_EMAIL_RECIPIENTS = 50;
const MAX_EMAIL_SUBJECT_CHARS = 200;
const MAX_EMAIL_SUBJECT_UTF8_BYTES = 200;
const MAX_EVENT_ID_CHARS = 256;
const DEFAULT_WEB_APP_URL = 'https://memo.tech4ag.my';

const ALLOWED_ACTIONS = {
  upload: true,
  notify: true,
  notifyManager: true,
  deleteEvent: true,
  notifyExtraEmailsOnly: true,
  notifyDelegationSelfConfirmation: true,
  notifyMemoUpdated: true
};

const EXT_TO_CANONICAL_MIME = {
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
};

const ALLOWED_UPLOAD_MIME_TYPES = {
  'application/msword': true,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': true,
  'application/pdf': true,
  'image/jpeg': true,
  'image/png': true,
  'image/webp': true
};

const ALLOWED_DOC_HOSTS = {
  'drive.google.com': true,
  'docs.google.com': true
};

function doGet() {
  return jsonOut({
    status: 'error',
    error: 'method_not_allowed',
    message: 'Kaedah tidak dibenarkan.'
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || typeof e.postData.contents !== 'string') {
      return errorOut('invalid_request', 'Payload permintaan tidak sah.');
    }

    const rawContents = e.postData.contents;
    if (!rawContents || rawContents.length > MAX_RAW_REQUEST_CHARS) {
      return errorOut('invalid_request', 'Saiz permintaan melebihi had dibenarkan.');
    }

    const props = PropertiesService.getScriptProperties();
    const expectedSecret = String(props.getProperty('GAS_RELAY_SECRET') || '').trim();
    if (expectedSecret.length < 32) {
      return errorOut('relay_not_configured', 'Konfigurasi keselamatan skrip tidak lengkap.');
    }

    let envelope;
    try {
      envelope = JSON.parse(rawContents);
    } catch (parseErr) {
      return errorOut('invalid_json', 'Struktur permintaan bukan JSON sah.');
    }

    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      return errorOut('invalid_json', 'Struktur permintaan tidak sah.');
    }

    const secret = typeof envelope.secret === 'string' ? envelope.secret : '';
    const timestamp = envelope.timestamp;
    const nonce = typeof envelope.nonce === 'string' ? envelope.nonce.trim() : '';
    const action = typeof envelope.action === 'string' ? envelope.action.trim() : '';
    const payload = typeof envelope.payload === 'string' ? envelope.payload : '';
    const signature = typeof envelope.signature === 'string'
      ? envelope.signature.trim().toLowerCase()
      : '';

    if (!constantTimeEqual(secret, expectedSecret)) {
      return errorOut('unauthorized', 'Akses ditolak.');
    }

    if (!isInteger(timestamp)) {
      return errorOut('invalid_timestamp', 'Cap masa tidak sah.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - timestamp) > MAX_SKEW_SECONDS) {
      return errorOut('timestamp_expired', 'Permintaan telah luput tempoh.');
    }

    if (!/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
      return errorOut('invalid_nonce', 'Token unik permintaan tidak sah.');
    }

    if (!Object.prototype.hasOwnProperty.call(ALLOWED_ACTIONS, action)) {
      return errorOut('invalid_action', 'Tindakan tidak dibenarkan.');
    }

    const maxPayloadChars = action === 'upload'
      ? MAX_UPLOAD_PAYLOAD_CHARS
      : MAX_ACTION_PAYLOAD_CHARS;
    if (!payload || payload.length > maxPayloadChars) {
      return errorOut('invalid_payload', 'Payload tindakan tidak sah.');
    }

    const canonical = timestamp + '.' + nonce + '.' + action + '.' + payload;
    const expectedSig = hmacSha256Hex(expectedSecret, canonical);
    if (!constantTimeEqual(signature, expectedSig)) {
      return errorOut('invalid_signature', 'Tandatangan permintaan tidak sah.');
    }

    if (!consumeNonceOnce(nonce)) {
      return errorOut('replay_detected', 'Permintaan pendua dikesan.');
    }

    let data;
    try {
      data = JSON.parse(payload);
    } catch (dataErr) {
      return errorOut('invalid_payload', 'Kandungan payload bukan JSON sah.');
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return errorOut('invalid_payload', 'Kandungan payload tidak sah.');
    }

    const cfg = getOperationalConfig(props);
    let responseData;

    switch (action) {
      case 'upload':
        responseData = handleUpload(data, cfg);
        break;
      case 'notify':
        responseData = handleNotify(data, cfg);
        break;
      case 'notifyManager':
        responseData = handleNotifyManager(data, cfg);
        break;
      case 'deleteEvent':
        responseData = handleDeleteEvent(data.eventId, cfg);
        break;
      case 'notifyExtraEmailsOnly':
        responseData = handleNotifyExtraEmailsOnly(data, cfg);
        break;
      case 'notifyDelegationSelfConfirmation':
        responseData = handleNotifyDelegationSelfConfirmation(data, cfg);
        break;
      case 'notifyMemoUpdated':
        responseData = handleNotifyMemoUpdated(data, cfg);
        break;
      default:
        return errorOut('invalid_action', 'Tindakan tidak dibenarkan.');
    }

    return jsonOut(responseData);
  } catch (err) {
    return errorOut('server_error', 'Ralat pelayan semasa memproses permintaan.');
  }
}

function getOperationalConfig(props) {
  const driveParentFolderId = String(props.getProperty('DRIVE_PARENT_FOLDER_ID') || '').trim();
  const calendarId = String(props.getProperty('CALENDAR_ID') || '').trim();
  const rawWebAppUrl = String(props.getProperty('WEB_APP_URL') || DEFAULT_WEB_APP_URL)
    .trim()
    .replace(/\/+$/, '');
  const rawAllowedOrigins = String(props.getProperty('ALLOWED_LINK_ORIGINS') || '').trim();
  const fallbackOrigin = extractHttpsOrigin(rawWebAppUrl) || DEFAULT_WEB_APP_URL;
  const allowedOriginsCsv = rawAllowedOrigins || fallbackOrigin;
  const safeWebAppUrl = validateOriginUrl(rawWebAppUrl, allowedOriginsCsv) || fallbackOrigin;
  const rawAdminEmail = String(props.getProperty('ADMIN_NOTIFICATION_EMAIL') || '')
    .trim()
    .toLowerCase();
  const adminNotificationEmail = isValidSingleEmail(rawAdminEmail) ? rawAdminEmail : '';

  return {
    DRIVE_PARENT_FOLDER_ID: driveParentFolderId,
    CALENDAR_ID: calendarId,
    WEB_APP_URL: safeWebAppUrl,
    ALLOWED_LINK_ORIGINS: allowedOriginsCsv,
    ADMIN_NOTIFICATION_EMAIL: adminNotificationEmail
  };
}

function consumeNonceOnce(nonce) {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const cache = CacheService.getScriptCache();
    const cacheKey = 'memo_nonce_' + nonce.toLowerCase();
    if (cache.get(cacheKey)) {
      return false;
    }
    cache.put(cacheKey, '1', NONCE_TTL_SECONDS);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function hmacSha256Hex(secret, message) {
  const bytes = Utilities.computeHmacSha256Signature(
    message,
    secret,
    Utilities.Charset.UTF_8
  );
  return bytes.map(function (b) {
    return ('0' + (b & 255).toString(16)).slice(-2);
  }).join('');
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = lenA > lenB ? lenA : lenB;
  let diff = lenA ^ lenB;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < lenA ? a.charCodeAt(i) : 0;
    const cb = i < lenB ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function isInteger(val) {
  return typeof val === 'number' && isFinite(val) && Math.floor(val) === val;
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function errorOut(code, message) {
  return jsonOut({
    status: 'error',
    error: code,
    message: message
  });
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizePlainText(value, maxLen) {
  const cleaned = String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, ' ')
    .trim();
  return typeof maxLen === 'number' && maxLen > 0 ? cleaned.slice(0, maxLen) : cleaned;
}

function extractHttpsOrigin(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return '';
  }
  const trimmed = rawUrl.trim();
  if (/[\r\n\s"'<>]/.test(trimmed)) {
    return '';
  }
  const match = trimmed.match(/^(https:\/\/[a-zA-Z0-9.-]+(?::\d+)?)(?:\/|#|\?|$)/);
  return match ? match[1].toLowerCase() : '';
}

function parseAllowedOrigins(allowedOriginsCsv) {
  return String(allowedOriginsCsv || '')
    .split(',')
    .map(function (item) {
      return item.trim().toLowerCase().replace(/\/+$/, '');
    })
    .filter(function (item) {
      return /^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/.test(item);
    });
}

function validateOriginUrl(rawUrl, allowedOriginsCsv) {
  if (typeof rawUrl !== 'string') {
    return '';
  }
  const trimmed = rawUrl.trim();
  const origin = extractHttpsOrigin(trimmed);
  if (!origin) {
    return '';
  }
  const allowed = parseAllowedOrigins(allowedOriginsCsv);
  if (allowed.indexOf(origin) === -1) {
    return '';
  }
  return trimmed;
}

function validateDocumentUrl(rawUrl, allowedOriginsCsv) {
  if (typeof rawUrl !== 'string') {
    return '';
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\s"'<>]/.test(trimmed)) {
    return '';
  }
  const hostMatch = trimmed.match(/^https:\/\/([a-zA-Z0-9.-]+)(?::\d+)?(?:\/|#|\?|$)/);
  if (!hostMatch) {
    return '';
  }
  const host = hostMatch[1].toLowerCase();
  if (Object.prototype.hasOwnProperty.call(ALLOWED_DOC_HOSTS, host)) {
    return trimmed;
  }
  return validateOriginUrl(trimmed, allowedOriginsCsv);
}

function sanitizeSafeAnchorHref(rawUrl, allowedOriginsCsv, isDocument) {
  const valid = isDocument
    ? validateDocumentUrl(rawUrl, allowedOriginsCsv)
    : validateOriginUrl(rawUrl, allowedOriginsCsv);
  return valid ? escapeHtml(valid) : '';
}

function isValidSingleEmail(email) {
  if (typeof email !== 'string') {
    return false;
  }
  if (email.length < 5 || email.length > 254) {
    return false;
  }
  if (/[\r\n,;<>\s]/.test(email)) {
    return false;
  }
  return /^[^@]+@[^@]+\.[^@]+$/.test(email);
}

function sanitizeEmailAndNamePairs(rawEmails, rawNames) {
  const emailsIn = Array.isArray(rawEmails) ? rawEmails : [];
  const namesIn = Array.isArray(rawNames) ? rawNames : [];
  const emails = [];
  const names = [];
  const seen = {};

  for (let i = 0; i < emailsIn.length && emails.length < MAX_EMAIL_RECIPIENTS; i += 1) {
    const addr = String(emailsIn[i] || '').trim().toLowerCase();
    if (!isValidSingleEmail(addr) || seen[addr]) {
      continue;
    }
    seen[addr] = true;
    emails.push(addr);
    const label = sanitizePlainText(namesIn[i] || addr, 160) || addr;
    names.push(label);
  }

  return { emails: emails, names: names };
}

function buildOptionalBccList(candidates, excludeEmails) {
  const excluded = {};
  for (let i = 0; i < excludeEmails.length; i += 1) {
    excluded[excludeEmails[i]] = true;
  }
  const out = [];
  const seen = {};
  for (let i = 0; i < candidates.length; i += 1) {
    const addr = String(candidates[i] || '').trim().toLowerCase();
    if (!isValidSingleEmail(addr) || excluded[addr] || seen[addr]) {
      continue;
    }
    seen[addr] = true;
    out.push(addr);
  }
  return out;
}

function getEffectiveUserEmailSafe() {
  try {
    const email = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
    return isValidSingleEmail(email) ? email : '';
  } catch (err) {
    return '';
  }
}

function getUtf8CharByteLength(ch) {
  const cp = ch.codePointAt(0);
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

function countUtf8Bytes(text) {
  let total = 0;
  const chars = Array.from(String(text || ''));
  for (let i = 0; i < chars.length; i += 1) {
    total += getUtf8CharByteLength(chars[i]);
  }
  return total;
}

function sanitizeEmailSubject(rawSubject, prefix) {
  const cleanPrefix = String(prefix || '')
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const fullPrefix = cleanPrefix ? cleanPrefix + ' ' : '';

  const cleanBody = String(rawSubject || '')
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim() || 'TIADA TAJUK';

  const combined = fullPrefix + cleanBody;
  const combinedChars = Array.from(combined);
  if (
    combined.length <= MAX_EMAIL_SUBJECT_CHARS &&
    countUtf8Bytes(combined) <= MAX_EMAIL_SUBJECT_UTF8_BYTES
  ) {
    return combined;
  }

  const ellipsis = '...';
  const maxChars = MAX_EMAIL_SUBJECT_CHARS - ellipsis.length;
  const maxBytes = MAX_EMAIL_SUBJECT_UTF8_BYTES - ellipsis.length;
  const targetChars = maxChars - fullPrefix.length;
  const targetBytes = maxBytes - countUtf8Bytes(fullPrefix);

  if (targetChars <= 0 || targetBytes <= 0) {
    let fallback = '';
    let usedFallbackChars = 0;
    let usedFallbackBytes = 0;
    for (let i = 0; i < combinedChars.length; i += 1) {
      const ch = combinedChars[i];
      const chLen = ch.length;
      const chBytes = getUtf8CharByteLength(ch);
      if (usedFallbackChars + chLen > maxChars || usedFallbackBytes + chBytes > maxBytes) {
        break;
      }
      fallback += ch;
      usedFallbackChars += chLen;
      usedFallbackBytes += chBytes;
    }
    return fallback.trim() + ellipsis;
  }

  const bodyChars = Array.from(cleanBody);
  let truncated = '';
  let usedChars = 0;
  let usedBytes = 0;

  for (let i = 0; i < bodyChars.length; i += 1) {
    const ch = bodyChars[i];
    const chLen = ch.length;
    const chBytes = getUtf8CharByteLength(ch);
    if (usedChars + chLen > targetChars || usedBytes + chBytes > targetBytes) {
      break;
    }
    truncated += ch;
    usedChars += chLen;
    usedBytes += chBytes;
  }

  let trimmedBody = truncated.replace(/\s+$/g, '');
  const lastSpace = trimmedBody.lastIndexOf(' ');
  if (lastSpace > Math.floor(trimmedBody.length * 0.6)) {
    trimmedBody = trimmedBody.slice(0, lastSpace).trim();
  }

  return fullPrefix + trimmedBody + ellipsis;
}

function parseMalaysiaDateTime(rawDate, rawTime) {
  const cleanDate = String(rawDate || '').split('T')[0].trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return null;
  }
  const timeFallback = String(rawTime || '').trim() || '08:00';
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(timeFallback)) {
    return null;
  }
  const startDate = new Date(cleanDate + 'T' + timeFallback + ':00+08:00');
  if (isNaN(startDate.getTime())) {
    return null;
  }
  if (Utilities.formatDate(startDate, 'Asia/Kuala_Lumpur', 'yyyy-MM-dd') !== cleanDate) {
    return null;
  }
  return {
    startDate: startDate,
    endDate: new Date(startDate.getTime() + 60 * 60 * 1000)
  };
}

function sanitizeUploadFileName(rawName) {
  const baseSegment = String(rawName || '')
    .split(/[/\\]/)
    .pop()
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  const dotIdx = baseSegment.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === baseSegment.length - 1) {
    return null;
  }
  const ext = baseSegment.slice(dotIdx + 1).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(EXT_TO_CANONICAL_MIME, ext)) {
    return null;
  }
  const rawBase = baseSegment
    .slice(0, dotIdx)
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 100) || 'dokumen';

  return {
    ext: ext,
    canonicalMime: EXT_TO_CANONICAL_MIME[ext],
    safeName: rawBase + '.' + ext
  };
}

function byteAt(bytes, index) {
  return bytes[index] & 255;
}

function hasValidFileSignature(bytes, ext) {
  if (!bytes || bytes.length < 4) {
    return false;
  }
  if (ext === 'pdf') {
    return byteAt(bytes, 0) === 0x25 &&
      byteAt(bytes, 1) === 0x50 &&
      byteAt(bytes, 2) === 0x44 &&
      byteAt(bytes, 3) === 0x46;
  }
  if (ext === 'png') {
    return bytes.length >= 8 &&
      byteAt(bytes, 0) === 0x89 &&
      byteAt(bytes, 1) === 0x50 &&
      byteAt(bytes, 2) === 0x4e &&
      byteAt(bytes, 3) === 0x47 &&
      byteAt(bytes, 4) === 0x0d &&
      byteAt(bytes, 5) === 0x0a &&
      byteAt(bytes, 6) === 0x1a &&
      byteAt(bytes, 7) === 0x0a;
  }
  if (ext === 'jpg' || ext === 'jpeg') {
    return byteAt(bytes, 0) === 0xff &&
      byteAt(bytes, 1) === 0xd8 &&
      byteAt(bytes, 2) === 0xff;
  }
  if (ext === 'webp') {
    return bytes.length >= 12 &&
      byteAt(bytes, 0) === 0x52 &&
      byteAt(bytes, 1) === 0x49 &&
      byteAt(bytes, 2) === 0x46 &&
      byteAt(bytes, 3) === 0x46 &&
      byteAt(bytes, 8) === 0x57 &&
      byteAt(bytes, 9) === 0x45 &&
      byteAt(bytes, 10) === 0x42 &&
      byteAt(bytes, 11) === 0x50;
  }
  if (ext === 'docx') {
    return byteAt(bytes, 0) === 0x50 &&
      byteAt(bytes, 1) === 0x4b &&
      byteAt(bytes, 2) === 0x03 &&
      byteAt(bytes, 3) === 0x04;
  }
  if (ext === 'doc') {
    const isOle = byteAt(bytes, 0) === 0xd0 &&
      byteAt(bytes, 1) === 0xcf &&
      byteAt(bytes, 2) === 0x11 &&
      byteAt(bytes, 3) === 0xe0;
    const isZip = byteAt(bytes, 0) === 0x50 &&
      byteAt(bytes, 1) === 0x4b &&
      byteAt(bytes, 2) === 0x03 &&
      byteAt(bytes, 3) === 0x04;
    const isRtf = bytes.length >= 5 &&
      byteAt(bytes, 0) === 0x7b &&
      byteAt(bytes, 1) === 0x5c &&
      byteAt(bytes, 2) === 0x72 &&
      byteAt(bytes, 3) === 0x74 &&
      byteAt(bytes, 4) === 0x66;
    const isXml = bytes.length >= 5 &&
      byteAt(bytes, 0) === 0x3c &&
      byteAt(bytes, 1) === 0x3f &&
      byteAt(bytes, 2) === 0x78 &&
      byteAt(bytes, 3) === 0x6d &&
      byteAt(bytes, 4) === 0x6c;
    return isOle || isZip || isRtf || isXml;
  }
  return false;
}

function deleteCalendarEventObjectSafe(event) {
  try {
    if (event && typeof event.deleteEvent === 'function') {
      event.deleteEvent();
    }
  } catch (err) {
    return;
  }
}

function handleUpload(formData, cfg) {
  if (!cfg.DRIVE_PARENT_FOLDER_ID) {
    return { status: 'error', error: 'service_not_configured', message: 'Storan dokumen belum dikonfigurasi.' };
  }

  const fileMeta = sanitizeUploadFileName(formData.fileName);
  if (!fileMeta) {
    return { status: 'error', error: 'invalid_file_type', message: 'Format fail tidak dibenarkan.' };
  }

  const suppliedMime = String(formData.fileMimeType || '').trim().toLowerCase();
  if (suppliedMime && suppliedMime !== 'application/octet-stream') {
    if (
      !Object.prototype.hasOwnProperty.call(ALLOWED_UPLOAD_MIME_TYPES, suppliedMime) ||
      suppliedMime !== fileMeta.canonicalMime
    ) {
      return { status: 'error', error: 'invalid_mime_type', message: 'Jenis MIME fail tidak sepadan.' };
    }
  }

  const cleanBase64 = String(formData.fileBase64 || '').replace(/\s+/g, '');
  if (!cleanBase64 || cleanBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
    return { status: 'error', error: 'invalid_file_data', message: 'Data fail tidak sah.' };
  }

  const paddingLen = cleanBase64.endsWith('==') ? 2 : (cleanBase64.endsWith('=') ? 1 : 0);
  const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4) - paddingLen;
  if (estimatedBytes <= 0 || estimatedBytes > MAX_UPLOAD_SIZE_BYTES) {
    return { status: 'error', error: 'file_size_invalid', message: 'Saiz fail mesti di antara 1 bait hingga ' + MAX_UPLOAD_SIZE_MB + 'MB.' };
  }

  let rawBytes;
  try {
    rawBytes = Utilities.base64Decode(cleanBase64);
  } catch (decodeErr) {
    return { status: 'error', error: 'invalid_file_data', message: 'Gagal menyahkod fail.' };
  }

  if (!rawBytes || rawBytes.length <= 0 || rawBytes.length > MAX_UPLOAD_SIZE_BYTES) {
    return { status: 'error', error: 'file_size_invalid', message: 'Saiz fail melebihi had ' + MAX_UPLOAD_SIZE_MB + 'MB.' };
  }

  if (!hasValidFileSignature(rawBytes, fileMeta.ext)) {
    return { status: 'error', error: 'invalid_file_signature', message: 'Kandungan fail tidak sepadan dengan formatnya.' };
  }

  try {
    const blob = Utilities.newBlob(rawBytes, fileMeta.canonicalMime, fileMeta.safeName);
    const parentFolder = DriveApp.getFolderById(cfg.DRIVE_PARENT_FOLDER_ID);
    const ts = Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'yyyyMMdd_HHmmss');
    blob.setName(ts + '_' + fileMeta.safeName);
    const file = parentFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return {
      status: 'success',
      fileUrl: file.getUrl(),
      fileId: file.getId(),
      fileName: file.getName()
    };
  } catch (uploadErr) {
    return { status: 'error', error: 'upload_failed', message: 'Muat naik dokumen gagal.' };
  }
}

function handleNotify(data, cfg) {
  if (!cfg.CALENDAR_ID) {
    return { status: 'error', error: 'service_not_configured', message: 'Kalendar belum dikonfigurasi.' };
  }

  const sektor = sanitizePlainText(data.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR';
  const unit = sanitizePlainText(data.unit || '', 120);
  const rujukan = sanitizePlainText(data.noRujukan || 'TIADA RUJUKAN', 160) || 'TIADA RUJUKAN';
  const tajuk = sanitizePlainText(data.tajukProgram || 'TIADA TAJUK', 500) || 'TIADA TAJUK';
  const pairs = sanitizeEmailAndNamePairs(data.emailArray, data.namaArray);
  const emailArray = pairs.emails;
  const namaArray = pairs.names;
  const dt = parseMalaysiaDateTime(data.tarikhTerima, data.masaRekod);
  if (!dt) {
    return { status: 'error', error: 'invalid_datetime', message: 'Tarikh atau masa tindakan tidak sah.' };
  }

  const validDocUrl = validateDocumentUrl(data.fileUrl, cfg.ALLOWED_LINK_ORIGINS);
  const descDocUrl = validDocUrl || 'Tiada Salinan';

  let remainingQuota = 0;
  if (emailArray.length > 0) {
    remainingQuota = MailApp.getRemainingDailyQuota();
    if (remainingQuota <= 0 || remainingQuota < emailArray.length) {
      return { status: 'error', error: 'quota_exceeded', message: 'Kuota e-mel harian telah habis.' };
    }
  }

  let event = null;
  try {
    const cal = CalendarApp.getCalendarById(cfg.CALENDAR_ID);
    if (!cal) {
      return { status: 'error', error: 'calendar_error', message: 'Kalendar tidak ditemui.' };
    }

    const colorId = getColorForSektor(sektor);
    const desc = 'Sektor/Unit: ' + sektor + (unit ? ' (' + unit + ')' : '') +
      '\nNo. Fail Induk: ' + rujukan +
      '\nSurat: ' + descDocUrl +
      '\nStatus: Menunggu Tindakan Anda' +
      '\nSistem: ' + cfg.WEB_APP_URL;

    event = cal.createEvent(tajuk, dt.startDate, dt.endDate, {
      description: desc,
      guests: emailArray.join(','),
      sendInvites: emailArray.length > 0
    });
    event.setColor(colorId);

    if (emailArray.length > 0) {
      const subject = sanitizeEmailSubject(tajuk);
      const picNames = namaArray.length > 0 ? namaArray.join(', ') : 'Pegawai Penerima';
      const safeTajuk = escapeHtml(tajuk);
      const safePicNames = escapeHtml(picNames);
      const safeRujukan = escapeHtml(rujukan);
      const safeSektorUnit = escapeHtml(sektor + (unit ? ' (' + unit + ')' : ''));
      const safeDocHref = sanitizeSafeAnchorHref(validDocUrl, cfg.ALLOWED_LINK_ORIGINS, true);
      const safeWebAppHref = sanitizeSafeAnchorHref(cfg.WEB_APP_URL, cfg.ALLOWED_LINK_ORIGINS, false);
      const fileRowHtml = safeDocHref
        ? '<a href="' + safeDocHref + '" style="color: #059669; text-decoration: none; font-weight: bold;">Lihat / Muat Turun Dokumen</a>'
        : '<span style="color: #64748b;">Tiada Salinan</span>';

      const htmlBody =
        '<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">' +
        '<div style="background-color: #059669; padding: 20px; text-align: center;">' +
        '<h2 style="color: white; margin: 0;">MEMO &amp; SURAT BAHARU</h2>' +
        '<p style="color: #d1fae5; margin: 5px 0 0 0; font-size: 14px;">Tindakan dan Perhatian Anda Diperlukan</p>' +
        '</div>' +
        '<div style="padding: 30px; background-color: #ffffff;">' +
        '<p style="color: #334155; font-size: 16px; margin-top: 0;">Assalamualaikum dan Salam Sejahtera,</p>' +
        '<p style="color: #475569; line-height: 1.6;">Harap maklum, anda telah ditugaskan sebagai <b>Pegawai Penerima (PIC)</b> untuk dokumen rasmi berikut. Sila ambil tindakan segera.</p>' +
        '<div style="background-color: #ecfdf5; border-left: 4px solid #10b981; padding: 15px; margin: 20px 0;">' +
        '<p style="margin: 0 0 10px 0;"><strong>Perkara:</strong> ' + safeTajuk + '</p>' +
        '<p style="margin: 0 0 10px 0;"><strong>Ditugaskan kepada:</strong> ' + safePicNames + '</p>' +
        '<p style="margin: 0 0 10px 0;"><strong>No. Rujukan:</strong> ' + safeRujukan + '</p>' +
        '<p style="margin: 0 0 10px 0;"><strong>Sektor/Unit:</strong> ' + safeSektorUnit + '</p>' +
        '<p style="margin: 0;"><strong>Salinan Asal:</strong> ' + fileRowHtml + '</p>' +
        '</div>' +
        '<p style="color: #475569; font-size: 13px; line-height: 1.6;"><em>Sistem juga telah menjana jemputan RSVP terus ke kalendar rasmi anda. Sila sahkan penerimaan di kalendar atau layari pautan sistem di bawah.</em></p>' +
        '<div style="text-align: center; margin: 30px 0;">' +
        '<a href="' + safeWebAppHref + '" style="background-color: #059669; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Akses Sistem Pangkalan Data</a>' +
        '</div></div></div>';

      const bccCandidates = buildOptionalBccList([getEffectiveUserEmailSafe()], emailArray);
      const mailOptions = {
        to: emailArray.join(','),
        subject: subject,
        htmlBody: htmlBody,
        name: 'Sistem Memo@AG'
      };
      if (bccCandidates.length > 0 && remainingQuota >= emailArray.length + bccCandidates.length) {
        mailOptions.bcc = bccCandidates.join(',');
      }
      MailApp.sendEmail(mailOptions);
    }

    return {
      status: 'success',
      calendarEventId: event.getId(),
      message: 'Kalendar dan Emel RSVP dihantar.'
    };
  } catch (notifyErr) {
    deleteCalendarEventObjectSafe(event);
    return { status: 'error', error: 'send_failed', message: 'Gagal menghantar notifikasi RSVP dan kalendar.' };
  }
}

function handleNotifyManager(data, cfg) {
  if (!cfg.CALENDAR_ID) {
    return { status: 'error', error: 'service_not_configured', message: 'Kalendar belum dikonfigurasi.' };
  }

  const sektor = sanitizePlainText(data.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR';
  const unit = sanitizePlainText(data.unit || '', 120);
  const rujukan = sanitizePlainText(data.noRujukan || 'TIADA RUJUKAN', 160) || 'TIADA RUJUKAN';
  const tajuk = sanitizePlainText(data.tajukProgram || 'TIADA TAJUK', 500) || 'TIADA TAJUK';
  const pairs = sanitizeEmailAndNamePairs(data.emailArray, data.namaArray);
  const emailArray = pairs.emails;
  const dt = parseMalaysiaDateTime(data.tarikhTerima, data.masaRekod);
  if (!dt) {
    return { status: 'error', error: 'invalid_datetime', message: 'Tarikh atau masa tindakan tidak sah.' };
  }

  const validDocUrl = validateDocumentUrl(data.fileUrl, cfg.ALLOWED_LINK_ORIGINS);
  const descDocUrl = validDocUrl || 'Tiada Salinan';
  const magicLink = cfg.WEB_APP_URL + '?action=delegasi&ref=' + encodeURIComponent(rujukan);

  let remainingQuota = 0;
  if (emailArray.length > 0) {
    remainingQuota = MailApp.getRemainingDailyQuota();
    if (remainingQuota <= 0 || remainingQuota < emailArray.length) {
      return { status: 'error', error: 'quota_exceeded', message: 'Kuota e-mel harian telah habis.' };
    }
  }

  let event = null;
  let calendarEventId = '';
  try {
    const cal = CalendarApp.getCalendarById(cfg.CALENDAR_ID);
    if (!cal) {
      return { status: 'error', error: 'calendar_error', message: 'Kalendar tidak ditemui.' };
    }

    const colorId = getColorForSektor(sektor);
    const desc = 'Sektor/Unit: ' + sektor + (unit ? ' (' + unit + ')' : '') +
      '\nNo. Fail Induk: ' + rujukan +
      '\nSurat: ' + descDocUrl +
      '\nStatus: Sila Delegasi PIC Segera' +
      '\nPautan Tindakan: ' + magicLink;

    event = cal.createEvent(tajuk, dt.startDate, dt.endDate, {
      description: desc,
      guests: emailArray.join(','),
      sendInvites: emailArray.length > 0
    });
    event.setColor(colorId);

    if (emailArray.length > 0) {
      const subject = sanitizeEmailSubject(tajuk);
      const safeTajuk = escapeHtml(tajuk);
      const safeRujukan = escapeHtml(rujukan);
      const safeUnitSektor = escapeHtml(unit || sektor);
      const safeDocHref = sanitizeSafeAnchorHref(validDocUrl, cfg.ALLOWED_LINK_ORIGINS, true);
      const safeMagicHref = sanitizeSafeAnchorHref(magicLink, cfg.ALLOWED_LINK_ORIGINS, false);
      const fileRowHtml = safeDocHref
        ? '<a href="' + safeDocHref + '" style="color: #4f46e5; text-decoration: none; font-weight: bold;">Lihat Dokumen</a>'
        : '<span style="color: #64748b;">Tiada Salinan</span>';

      const htmlBody =
        '<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">' +
        '<div style="background-color: #4f46e5; padding: 20px; text-align: center;">' +
        '<h2 style="color: white; margin: 0;">MEMO &amp; SURAT BAHARU</h2>' +
        '<p style="color: #e0e7ff; margin: 5px 0 0 0; font-size: 14px;">Memerlukan Pengesahan &amp; Penugasan Anda</p>' +
        '</div>' +
        '<div style="padding: 30px; background-color: #ffffff;">' +
        '<p style="color: #334155; font-size: 16px; margin-top: 0;">Assalamualaikum dan Salam Sejahtera,</p>' +
        '<p style="color: #475569; line-height: 1.6;">Terdapat satu (1) dokumen baharu yang didaftarkan di dalam sistem dan telah dihalakan ke sektor/unit anda. Sila tetapkan Pegawai Bertanggungjawab (PIC) dengan kadar segera.</p>' +
        '<div style="background-color: #f8fafc; border-left: 4px solid #6366f1; padding: 15px; margin: 20px 0;">' +
        '<p style="margin: 0 0 10px 0;"><strong>Tajuk:</strong> ' + safeTajuk + '</p>' +
        '<p style="margin: 0 0 10px 0;"><strong>Rujukan:</strong> ' + safeRujukan + '</p>' +
        '<p style="margin: 0 0 10px 0;"><strong>Unit Sasaran:</strong> ' + safeUnitSektor + '</p>' +
        '<p style="margin: 0;"><strong>Salinan Asal:</strong> ' + fileRowHtml + '</p>' +
        '</div>' +
        '<div style="text-align: center; margin: 30px 0;">' +
        '<a href="' + safeMagicHref + '" style="background-color: #4f46e5; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Log Masuk &amp; Tugaskan PIC</a>' +
        '</div></div></div>';

      const bccCandidates = buildOptionalBccList(
        [getEffectiveUserEmailSafe(), cfg.ADMIN_NOTIFICATION_EMAIL],
        emailArray
      );
      const mailOptions = {
        to: emailArray.join(','),
        subject: subject,
        htmlBody: htmlBody,
        name: 'Sistem Memo@AG'
      };
      if (bccCandidates.length > 0 && remainingQuota >= emailArray.length + bccCandidates.length) {
        mailOptions.bcc = bccCandidates.join(',');
      }
      MailApp.sendEmail(mailOptions);
    }

    calendarEventId = event.getId();
  } catch (notifyErr) {
    deleteCalendarEventObjectSafe(event);
    return { status: 'error', error: 'send_failed', message: 'Gagal menghantar notifikasi pengurusan.' };
  }

  let adminAlertSent = true;
  if (cfg.ADMIN_NOTIFICATION_EMAIL) {
    try {
      if (MailApp.getRemainingDailyQuota() <= 0) {
        adminAlertSent = false;
      } else {
        sendAdminDelegationAlert({
          emailArray: emailArray,
          sektor: sektor,
          unit: unit,
          rujukan: rujukan,
          tajuk: tajuk,
          fileUrl: validDocUrl,
          magicLink: magicLink,
          calendarEventId: calendarEventId
        }, cfg);
      }
    } catch (alertErr) {
      adminAlertSent = false;
    }
  }

  return {
    status: 'success',
    calendarEventId: calendarEventId,
    message: adminAlertSent
      ? 'Kalendar dan Emel Pengurusan berjaya dihantar.'
      : 'Kalendar dan Emel Pengurusan berjaya dihantar, tetapi pemakluman admin gagal.'
  };
}

function sendAdminDelegationAlert(data, cfg) {
  if (!cfg.ADMIN_NOTIFICATION_EMAIL) {
    return;
  }

  const emailArray = Array.isArray(data.emailArray) ? data.emailArray : [];
  const delegationList = emailArray.length > 0
    ? emailArray.join(', ')
    : 'Tiada emel delegasi direkodkan';
  const subject = sanitizeEmailSubject(data.tajuk);
  const safeTajuk = escapeHtml(data.tajuk);
  const safeRujukan = escapeHtml(data.rujukan);
  const safeSektorUnit = escapeHtml(data.sektor + (data.unit ? ' (' + data.unit + ')' : ''));
  const safeDelegationList = escapeHtml(delegationList);
  const safeCalendarEventId = escapeHtml(data.calendarEventId);
  const safeDocHref = sanitizeSafeAnchorHref(data.fileUrl, cfg.ALLOWED_LINK_ORIGINS, true);
  const safeMagicHref = sanitizeSafeAnchorHref(data.magicLink, cfg.ALLOWED_LINK_ORIGINS, false);
  const fileRowHtml = safeDocHref
    ? '<a href="' + safeDocHref + '" style="color: #0f172a; text-decoration: none; font-weight: bold;">Lihat Dokumen</a>'
    : '<span style="color: #64748b;">Tiada Salinan</span>';

  const htmlBody =
    '<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">' +
    '<div style="background-color: #0f172a; padding: 20px; text-align: center;">' +
    '<h2 style="color: white; margin: 0;">PEMAKLUMAN ADMIN</h2>' +
    '<p style="color: #cbd5e1; margin: 5px 0 0 0; font-size: 14px;">Memo Memerlukan Perhatian Delegasi</p>' +
    '</div>' +
    '<div style="padding: 30px; background-color: #ffffff;">' +
    '<p style="color: #334155; font-size: 16px; margin-top: 0;">Assalamualaikum dan Salam Sejahtera Admin,</p>' +
    '<p style="color: #475569; line-height: 1.6;">Sistem telah merekodkan satu dokumen yang memerlukan tindakan delegasi sebelum PIC akhir ditetapkan. Sila buat pemantauan dan pemakluman kepada delegasi terlibat jika diperlukan.</p>' +
    '<div style="background-color: #f8fafc; border-left: 4px solid #0f172a; padding: 15px; margin: 20px 0;">' +
    '<p style="margin: 0 0 10px 0;"><strong>Tajuk:</strong> ' + safeTajuk + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Rujukan:</strong> ' + safeRujukan + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Sektor/Unit:</strong> ' + safeSektorUnit + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Delegasi Terlibat:</strong> ' + safeDelegationList + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>ID Acara Kalendar:</strong> ' + safeCalendarEventId + '</p>' +
    '<p style="margin: 0;"><strong>Salinan Asal:</strong> ' + fileRowHtml + '</p>' +
    '</div>' +
    '<div style="text-align: center; margin: 30px 0;">' +
    '<a href="' + safeMagicHref + '" style="background-color: #0f172a; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Semak Tugasan Delegasi</a>' +
    '</div></div></div>';

  MailApp.sendEmail({
    to: cfg.ADMIN_NOTIFICATION_EMAIL,
    subject: subject,
    htmlBody: htmlBody,
    name: 'Sistem Memo@AG'
  });
}

function handleNotifyExtraEmailsOnly(data, cfg) {
  const pairs = sanitizeEmailAndNamePairs(data.newEmailsOnly, data.picNames);
  const newEmailsArray = pairs.emails;
  if (newEmailsArray.length === 0) {
    return { status: 'success', message: 'Tiada emel tambahan baharu. Tiada notifikasi dihantar.' };
  }

  const remainingQuota = MailApp.getRemainingDailyQuota();
  if (remainingQuota <= 0 || remainingQuota < newEmailsArray.length) {
    return { status: 'error', error: 'quota_exceeded', message: 'Kuota e-mel harian telah habis.' };
  }

  const sektor = sanitizePlainText(data.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR';
  const unit = sanitizePlainText(data.unit || '', 120);
  const rujukan = sanitizePlainText(data.noRujukan || 'TIADA RUJUKAN', 160) || 'TIADA RUJUKAN';
  const tajuk = sanitizePlainText(data.tajukProgram || 'TIADA TAJUK', 500) || 'TIADA TAJUK';
  const delegasiName = sanitizePlainText(data.delegasiNama || 'Pengurusan Sektor / Unit', 160) || 'Pengurusan Sektor / Unit';
  const validDocUrl = validateDocumentUrl(data.fileUrl, cfg.ALLOWED_LINK_ORIGINS);

  const subject = sanitizeEmailSubject(tajuk);
  const picNamesStr = pairs.names.join(', ');
  const safeTajuk = escapeHtml(tajuk);
  const safeDelegasiName = escapeHtml(delegasiName);
  const safePicNamesStr = escapeHtml(picNamesStr);
  const safeRujukan = escapeHtml(rujukan);
  const safeSektorUnit = escapeHtml(sektor + (unit ? ' (' + unit + ')' : ''));
  const safeDocHref = sanitizeSafeAnchorHref(validDocUrl, cfg.ALLOWED_LINK_ORIGINS, true);
  const safeWebAppHref = sanitizeSafeAnchorHref(cfg.WEB_APP_URL, cfg.ALLOWED_LINK_ORIGINS, false);
  const fileRowHtml = safeDocHref
    ? '<a href="' + safeDocHref + '" style="color: #d97706; text-decoration: none; font-weight: bold;">Lihat / Muat Turun Dokumen</a>'
    : '<span style="color: #64748b;">Tiada Salinan</span>';

  const htmlBody =
    '<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">' +
    '<div style="background-color: #f59e0b; padding: 20px; text-align: center;">' +
    '<h2 style="color: white; margin: 0;">TUGASAN DOKUMEN BAHARU</h2>' +
    '<p style="color: #fef3c7; margin: 5px 0 0 0; font-size: 14px;">Penugasan Daripada Pihak Pengurusan</p>' +
    '</div>' +
    '<div style="padding: 30px; background-color: #ffffff;">' +
    '<p style="color: #334155; font-size: 16px; margin-top: 0;">Assalamualaikum dan Salam Sejahtera,</p>' +
    '<p style="color: #475569; line-height: 1.6;">Harap maklum, terdapat dokumen rasmi di mana anda telah <b>ditugaskan sebagai Pegawai Penerima (PIC)</b> untuk mengambil tindakan selanjutnya.</p>' +
    '<div style="background-color: #fffbeb; border-left: 4px solid #f59e0b; padding: 15px; margin: 20px 0;">' +
    '<p style="margin: 0 0 10px 0;"><strong>Perkara:</strong> ' + safeTajuk + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Ditugaskan oleh:</strong> ' + safeDelegasiName + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Ditugaskan kepada:</strong> ' + safePicNamesStr + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>No. Rujukan:</strong> ' + safeRujukan + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Sektor/Unit:</strong> ' + safeSektorUnit + '</p>' +
    '<p style="margin: 0;"><strong>Salinan Asal:</strong> ' + fileRowHtml + '</p>' +
    '</div>' +
    '<div style="text-align: center; margin: 30px 0;">' +
    '<a href="' + safeWebAppHref + '" style="background-color: #475569; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Akses Sistem Pangkalan Data</a>' +
    '</div></div></div>';

  try {
    const bccCandidates = buildOptionalBccList([getEffectiveUserEmailSafe()], newEmailsArray);
    const mailOptions = {
      to: newEmailsArray.join(','),
      subject: subject,
      htmlBody: htmlBody,
      name: 'Sistem Memo@AG'
    };
    if (bccCandidates.length > 0 && remainingQuota >= newEmailsArray.length + bccCandidates.length) {
      mailOptions.bcc = bccCandidates.join(',');
    }
    MailApp.sendEmail(mailOptions);
    return {
      status: 'success',
      message: 'Pemakluman Kemaskini berjaya dihantar kepada penerima baharu sahaja.'
    };
  } catch (err) {
    return { status: 'error', error: 'send_failed', message: 'Gagal menghantar emel pemakluman tambahan.' };
  }
}

function handleNotifyDelegationSelfConfirmation(data, cfg) {
  const delegasiEmail = String(data.delegasiEmail || '').trim().toLowerCase();
  if (!isValidSingleEmail(delegasiEmail)) {
    return { status: 'error', error: 'invalid_email', message: 'Emel delegasi tidak sah.' };
  }

  const remainingQuota = MailApp.getRemainingDailyQuota();
  if (remainingQuota <= 0) {
    return { status: 'error', error: 'quota_exceeded', message: 'Kuota e-mel harian telah habis.' };
  }

  const delegasiNama = sanitizePlainText(data.delegasiNama || 'Delegasi', 160) || 'Delegasi';
  const sektor = sanitizePlainText(data.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR';
  const unit = sanitizePlainText(data.unit || '', 120);
  const rujukan = sanitizePlainText(data.noRujukan || 'TIADA RUJUKAN', 160) || 'TIADA RUJUKAN';
  const tajuk = sanitizePlainText(data.tajukProgram || 'TIADA TAJUK', 500) || 'TIADA TAJUK';
  const validDocUrl = validateDocumentUrl(data.fileUrl, cfg.ALLOWED_LINK_ORIGINS);
  const pairs = sanitizeEmailAndNamePairs(data.picEmails, data.picNames);
  const isSelfAssignOnly = data.isSelfAssignOnly === true;

  const picList = pairs.emails.length > 0
    ? pairs.emails.map(function (email, index) {
        return '<li style="margin-bottom: 6px;"><strong>' + escapeHtml(pairs.names[index]) +
          '</strong> <span style="color: #64748b;">(' + escapeHtml(email) + ')</span></li>';
      }).join('')
    : '<li style="margin-bottom: 6px;">Tiada PIC tambahan dipilih. Anda direkodkan sebagai PIC tindakan.</li>';

  const statusText = isSelfAssignOnly
    ? 'Anda telah memilih diri sendiri sebagai PIC tindakan bagi dokumen ini. Rekod delegasi telah ditutup dan tindakan telah direkodkan dalam sistem.'
    : 'Anda telah memilih diri sendiri bersama PIC tambahan. Rekod delegasi telah ditutup, dan PIC tambahan yang berkaitan telah dimaklumkan melalui emel.';

  const subject = sanitizeEmailSubject(tajuk);
  const safeDelegasiNama = escapeHtml(delegasiNama);
  const safeTajuk = escapeHtml(tajuk);
  const safeRujukan = escapeHtml(rujukan);
  const safeSektorUnit = escapeHtml(sektor + (unit ? ' (' + unit + ')' : ''));
  const safeDocHref = sanitizeSafeAnchorHref(validDocUrl, cfg.ALLOWED_LINK_ORIGINS, true);
  const safeWebAppHref = sanitizeSafeAnchorHref(cfg.WEB_APP_URL, cfg.ALLOWED_LINK_ORIGINS, false);
  const fileRowHtml = safeDocHref
    ? '<a href="' + safeDocHref + '" style="color: #0f766e; text-decoration: none; font-weight: bold;">Lihat / Muat Turun Dokumen</a>'
    : '<span style="color: #64748b;">Tiada Salinan</span>';

  const htmlBody =
    '<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">' +
    '<div style="background-color: #0f766e; padding: 20px; text-align: center;">' +
    '<h2 style="color: white; margin: 0;">PENGESAHAN TINDAKAN DELEGASI</h2>' +
    '<p style="color: #ccfbf1; margin: 5px 0 0 0; font-size: 14px;">Tindakan Anda Telah Direkodkan</p>' +
    '</div>' +
    '<div style="padding: 30px; background-color: #ffffff;">' +
    '<p style="color: #334155; font-size: 16px; margin-top: 0;">Assalamualaikum dan Salam Sejahtera ' + safeDelegasiNama + ',</p>' +
    '<p style="color: #475569; line-height: 1.6;">' + statusText + '</p>' +
    '<div style="background-color: #f0fdfa; border-left: 4px solid #0f766e; padding: 15px; margin: 20px 0;">' +
    '<p style="margin: 0 0 10px 0;"><strong>Perkara:</strong> ' + safeTajuk + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>No. Rujukan:</strong> ' + safeRujukan + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Sektor/Unit:</strong> ' + safeSektorUnit + '</p>' +
    '<p style="margin: 0;"><strong>Salinan Asal:</strong> ' + fileRowHtml + '</p>' +
    '</div>' +
    '<div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 15px; margin: 20px 0; border-radius: 6px;">' +
    '<p style="margin: 0 0 10px 0; color: #334155;"><strong>Ringkasan PIC:</strong></p>' +
    '<ul style="margin: 0; padding-left: 20px; color: #475569; line-height: 1.6;">' + picList + '</ul>' +
    '</div>' +
    '<p style="color: #64748b; font-size: 13px; line-height: 1.6;"><em>Emel ini dihantar sebagai pengesahan ringkas bahawa tindakan delegasi kendiri telah berjaya direkodkan. Tiada tindakan lanjut diperlukan melalui emel ini.</em></p>' +
    '<div style="text-align: center; margin: 30px 0;">' +
    '<a href="' + safeWebAppHref + '" style="background-color: #0f766e; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Akses Sistem Pangkalan Data</a>' +
    '</div></div></div>';

  try {
    const bccCandidates = buildOptionalBccList([getEffectiveUserEmailSafe()], [delegasiEmail]);
    const mailOptions = {
      to: delegasiEmail,
      subject: subject,
      htmlBody: htmlBody,
      name: 'Sistem Memo@AG'
    };
    if (bccCandidates.length > 0 && remainingQuota >= 1 + bccCandidates.length) {
      mailOptions.bcc = bccCandidates.join(',');
    }
    MailApp.sendEmail(mailOptions);
    return {
      status: 'success',
      message: 'Pengesahan tindakan delegasi kendiri berjaya dihantar.'
    };
  } catch (err) {
    return { status: 'error', error: 'send_failed', message: 'Gagal menghantar pengesahan delegasi kendiri.' };
  }
}

function handleDeleteEvent(rawEventId, cfg) {
  if (!cfg.CALENDAR_ID) {
    return { status: 'error', error: 'service_not_configured', message: 'Kalendar belum dikonfigurasi.' };
  }
  const eventId = String(rawEventId || '').trim();
  if (!eventId || eventId.length > MAX_EVENT_ID_CHARS || /[\r\n\s\u0000-\u001F\u007F]/.test(eventId)) {
    return { status: 'error', error: 'invalid_event_id', message: 'ID Acara tidak sah.' };
  }

  try {
    const cal = CalendarApp.getCalendarById(cfg.CALENDAR_ID);
    if (!cal) {
      return { status: 'error', error: 'calendar_error', message: 'Kalendar tidak ditemui.' };
    }
    const event = cal.getEventById(eventId);
    if (event) {
      event.deleteEvent();
      return { status: 'success', message: 'Acara kalendar berjaya dipadam.' };
    }
    return { status: 'not_found', message: 'Acara tidak dijumpai di kalendar.' };
  } catch (err) {
    return { status: 'error', error: 'calendar_error', message: 'Gagal memadam acara kalendar.' };
  }
}

function getColorForSektor(sektor) {
  let hash = 0;
  if (!sektor) {
    return CalendarApp.EventColor.BLUE;
  }
  for (let i = 0; i < sektor.length; i += 1) {
    const char = sektor.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  const colors = [
    CalendarApp.EventColor.BLUE,
    CalendarApp.EventColor.GREEN,
    CalendarApp.EventColor.RED,
    CalendarApp.EventColor.YELLOW,
    CalendarApp.EventColor.ORANGE,
    CalendarApp.EventColor.PALE_BLUE,
    CalendarApp.EventColor.PALE_GREEN,
    CalendarApp.EventColor.PALE_RED
  ];
  return colors[Math.abs(hash) % colors.length];
}

function updateCalendarEventDescriptionSafe(calendarId, rawEventId, meta, webAppUrl) {
  const cleanRawId = String(rawEventId || '').trim();
  if (
    !calendarId ||
    !cleanRawId ||
    cleanRawId.length > MAX_EVENT_ID_CHARS ||
    /[\r\n\s\u0000-\u001F\u007F]/.test(cleanRawId) ||
    cleanRawId === 'SYNC' ||
    cleanRawId === 'PENDING_SYNC' ||
    cleanRawId.startsWith('RESOLVED')
  ) {
    return { status: 'skipped', updated: false };
  }

  const eventId = cleanRawId.startsWith('PENDING_')
    ? cleanRawId.slice('PENDING_'.length).trim()
    : cleanRawId;

  if (!eventId || eventId === 'SYNC' || eventId.startsWith('RESOLVED')) {
    return { status: 'skipped', updated: false };
  }

  try {
    const cal = CalendarApp.getCalendarById(calendarId);
    if (!cal) {
      return { status: 'error', updated: false };
    }
    const event = cal.getEventById(eventId);
    if (!event) {
      return { status: 'not_found', updated: false };
    }

    const sektorUnitText = meta.sektor + (meta.unit ? ' (' + meta.unit + ')' : '');
    const fileLabel = meta.fileUrl || 'Tiada Salinan';
    const existingDesc = String(event.getDescription() || '').trim();
    let nextDesc = '';

    if (existingDesc) {
      nextDesc = existingDesc;
      if (/^Sektor\/Unit:.*$/m.test(nextDesc)) {
        nextDesc = nextDesc.replace(/^Sektor\/Unit:.*$/m, function () {
          return 'Sektor/Unit: ' + sektorUnitText;
        });
      }
      if (/^No\. Fail Induk:.*$/m.test(nextDesc)) {
        nextDesc = nextDesc.replace(/^No\. Fail Induk:.*$/m, function () {
          return 'No. Fail Induk: ' + meta.rujukan;
        });
      }
      if (/^Surat:.*$/m.test(nextDesc)) {
        nextDesc = nextDesc.replace(/^Surat:.*$/m, function () {
          return 'Surat: ' + fileLabel;
        });
      } else {
        nextDesc += '\nSurat: ' + fileLabel;
      }
      if (/^Kemaskini Terakhir:.*$/m.test(nextDesc)) {
        nextDesc = nextDesc.replace(/^Kemaskini Terakhir:.*$/m, function () {
          return 'Kemaskini Terakhir: ' + meta.updatedTs;
        });
      } else {
        nextDesc += '\nKemaskini Terakhir: ' + meta.updatedTs;
      }
    } else {
      const statusLine = cleanRawId.startsWith('PENDING_')
        ? 'Sila Delegasi PIC Segera'
        : 'Menunggu Tindakan Anda';
      nextDesc = 'Sektor/Unit: ' + sektorUnitText +
        '\nNo. Fail Induk: ' + meta.rujukan +
        '\nSurat: ' + fileLabel +
        '\nStatus: ' + statusLine +
        '\nKemaskini Terakhir: ' + meta.updatedTs +
        '\nSistem: ' + webAppUrl;
    }

    event.setDescription(nextDesc);
    return { status: 'updated', updated: true };
  } catch (err) {
    return { status: 'error', updated: false };
  }
}

function handleNotifyMemoUpdated(data, cfg) {
  const sektor = sanitizePlainText(data.sektor || 'TIADA SEKTOR', 120) || 'TIADA SEKTOR';
  const unit = sanitizePlainText(data.unit || '', 120);
  const rujukan = sanitizePlainText(data.noRujukan || 'TIADA RUJUKAN', 160) || 'TIADA RUJUKAN';
  const rawTajuk = sanitizePlainText(data.tajukProgram || 'TIADA TAJUK', 500);
  const cleanTajuk = rawTajuk.replace(/^\[KEMASKINI\]\s*/i, '').trim() || 'TIADA TAJUK';
  const validDocUrl = validateDocumentUrl(data.fileUrl, cfg.ALLOWED_LINK_ORIGINS);
  const fileUrlForRecord = validDocUrl || 'Tiada Salinan';
  const isFileReplaced = data.isFileReplaced === true;
  const updatedBy = sanitizePlainText(data.updatedBy || 'Pentadbir Sistem', 160) || 'Pentadbir Sistem';
  const updatedTs = Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'dd/MM/yyyy HH:mm');
  const pairs = sanitizeEmailAndNamePairs(data.emailArray, data.namaArray);
  const cleanEmails = pairs.emails;
  const cleanNames = pairs.names;

  const calResult = updateCalendarEventDescriptionSafe(
    cfg.CALENDAR_ID,
    data.calendarEventId,
    {
      sektor: sektor,
      unit: unit,
      rujukan: rujukan,
      fileUrl: fileUrlForRecord,
      updatedTs: updatedTs
    },
    cfg.WEB_APP_URL
  );

  if (cleanEmails.length === 0) {
    return {
      status: 'success',
      emailSent: false,
      recipientCount: 0,
      calendarUpdated: calResult.updated,
      calendarStatus: calResult.status,
      message: calResult.updated
        ? 'Deskripsi kalendar dikemaskini. Tiada emel penerima dibekalkan.'
        : 'Tiada emel penerima dibekalkan. Tiada notifikasi dihantar.'
    };
  }

  const remainingQuota = MailApp.getRemainingDailyQuota();
  if (remainingQuota <= 0 || remainingQuota < cleanEmails.length) {
    return {
      status: 'error',
      error: 'quota_exceeded',
      calendarUpdated: calResult.updated,
      calendarStatus: calResult.status,
      message: 'Kuota e-mel harian telah habis.'
    };
  }

  const subject = sanitizeEmailSubject(cleanTajuk, '[KEMASKINI]');
  const picNamesStr = cleanNames.length > 0 ? cleanNames.join(', ') : 'Pegawai Penerima';
  const sektorUnitText = sektor + (unit ? ' (' + unit + ')' : '');
  const safeTajuk = escapeHtml(cleanTajuk);
  const safePicNames = escapeHtml(picNamesStr);
  const safeRujukan = escapeHtml(rujukan);
  const safeSektorUnit = escapeHtml(sektorUnitText);
  const safeUpdatedBy = escapeHtml(updatedBy);
  const safeUpdatedTs = escapeHtml(updatedTs);
  const safeWebAppHref = sanitizeSafeAnchorHref(cfg.WEB_APP_URL, cfg.ALLOWED_LINK_ORIGINS, false);
  const safeDocHref = sanitizeSafeAnchorHref(validDocUrl, cfg.ALLOWED_LINK_ORIGINS, true);

  const fileRowHtml = safeDocHref
    ? '<a href="' + safeDocHref + '" style="color: #0284c7; text-decoration: none; font-weight: bold;">' +
      (isFileReplaced ? 'Lihat / Muat Turun Dokumen Baharu' : 'Lihat / Muat Turun Dokumen') +
      '</a>'
    : '<span style="color: #64748b;">Tiada Salinan</span>';

  const introText = isFileReplaced
    ? 'Harap maklum, <b>salinan dokumen baharu</b> telah dimuat naik bagi memo rasmi berikut. Sila rujuk pautan terkini di bawah.'
    : 'Harap maklum, maklumat bagi memo rasmi berikut telah <b>dikemaskini</b> dalam sistem. Sila semak butiran terkini di bawah.';

  const subtitleText = isFileReplaced
    ? 'Salinan Dokumen Baharu Telah Dimuat Naik'
    : 'Butiran Dokumen Rasmi Telah Dikemaskini';

  const fileLabelText = isFileReplaced ? 'Salinan Baharu:' : 'Salinan Dokumen:';

  const htmlBody =
    '<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">' +
    '<div style="background-color: #0284c7; padding: 20px; text-align: center;">' +
    '<h2 style="color: white; margin: 0;">KEMASKINI MEMO &amp; SURAT</h2>' +
    '<p style="color: #e0f2fe; margin: 5px 0 0 0; font-size: 14px;">' + subtitleText + '</p>' +
    '</div>' +
    '<div style="padding: 30px; background-color: #ffffff;">' +
    '<p style="color: #334155; font-size: 16px; margin-top: 0;">Assalamualaikum dan Salam Sejahtera,</p>' +
    '<p style="color: #475569; line-height: 1.6;">' + introText + '</p>' +
    '<div style="background-color: #f0f9ff; border-left: 4px solid #0284c7; padding: 15px; margin: 20px 0;">' +
    '<p style="margin: 0 0 10px 0;"><strong>Perkara:</strong> ' + safeTajuk + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Dikemaskini oleh:</strong> ' + safeUpdatedBy + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Masa Kemaskini:</strong> ' + safeUpdatedTs + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Penerima / PIC:</strong> ' + safePicNames + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>No. Rujukan:</strong> ' + safeRujukan + '</p>' +
    '<p style="margin: 0 0 10px 0;"><strong>Sektor/Unit:</strong> ' + safeSektorUnit + '</p>' +
    '<p style="margin: 0;"><strong>' + fileLabelText + '</strong> ' + fileRowHtml + '</p>' +
    '</div>' +
    '<p style="color: #64748b; font-size: 13px; line-height: 1.6;"><em>Makluman ini dihantar untuk rekod sedia ada. Tiada acara Google Calendar baharu dicipta.</em></p>' +
    '<div style="text-align: center; margin: 30px 0;">' +
    '<a href="' + safeWebAppHref + '" style="background-color: #0284c7; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Akses Sistem Pangkalan Data</a>' +
    '</div></div></div>';

  try {
    const bccCandidates = buildOptionalBccList([getEffectiveUserEmailSafe()], cleanEmails);
    const mailOptions = {
      to: cleanEmails.join(','),
      subject: subject,
      htmlBody: htmlBody,
      name: 'Sistem Memo@AG'
    };
    if (bccCandidates.length > 0 && remainingQuota >= cleanEmails.length + bccCandidates.length) {
      mailOptions.bcc = bccCandidates.join(',');
    }
    MailApp.sendEmail(mailOptions);
    return {
      status: 'success',
      emailSent: true,
      recipientCount: cleanEmails.length,
      calendarUpdated: calResult.updated,
      calendarStatus: calResult.status,
      message: calResult.updated
        ? 'Notifikasi kemaskini dan deskripsi kalendar berjaya dikemaskini.'
        : 'Notifikasi kemaskini berjaya dihantar.'
    };
  } catch (err) {
    return {
      status: 'error',
      error: 'send_failed',
      calendarUpdated: calResult.updated,
      calendarStatus: calResult.status,
      message: 'Gagal menghantar notifikasi kemaskini.'
    };
  }
}