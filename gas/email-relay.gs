var MAX_SKEW_SECONDS = 300;
var NONCE_TTL_SECONDS = 600;
var ALLOWED_ACTIONS = {
  verify_email: true,
  reset_password: true,
  password_changed: true,
  notification: true
};

function doGet() {
  return jsonOut({ ok: false, error: "method_not_allowed" });
}

function doPost(e) {
  try {
    if (!e || !e.postData || typeof e.postData.contents !== "string") {
      return jsonOut({ ok: false, error: "invalid_request" });
    }

    var props = PropertiesService.getScriptProperties();
    var expectedSecret = String(props.getProperty("GAS_RELAY_SECRET") || "").trim();
    var appName = String(props.getProperty("APP_NAME") || "Memo@AG").trim().slice(0, 80);
    var allowedOrigins = String(props.getProperty("ALLOWED_LINK_ORIGINS") || "").trim();

    if (expectedSecret.length < 32) {
      return jsonOut({ ok: false, error: "relay_not_configured" });
    }

    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonOut({ ok: false, error: "invalid_json" });
    }

    if (!body || typeof body !== "object") {
      return jsonOut({ ok: false, error: "invalid_json" });
    }

    var secret = typeof body.secret === "string" ? body.secret : "";
    var timestamp = body.timestamp;
    var nonce = typeof body.nonce === "string" ? body.nonce.trim() : "";
    var action = typeof body.action === "string" ? body.action.trim() : "";
    var to = typeof body.to === "string" ? body.to.trim().toLowerCase() : "";
    var subject = sanitizeSubject(body.subject);
    var payload = typeof body.payload === "string" ? body.payload : "";
    var signature = typeof body.signature === "string" ? body.signature.trim().toLowerCase() : "";

    if (!constantTimeEqual(secret, expectedSecret)) {
      return jsonOut({ ok: false, error: "unauthorized" });
    }

    if (!isInteger(timestamp)) {
      return jsonOut({ ok: false, error: "invalid_timestamp" });
    }

    var nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - timestamp) > MAX_SKEW_SECONDS) {
      return jsonOut({ ok: false, error: "timestamp_expired" });
    }

    if (!/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
      return jsonOut({ ok: false, error: "invalid_nonce" });
    }

    if (!ALLOWED_ACTIONS[action]) {
      return jsonOut({ ok: false, error: "invalid_action" });
    }

    if (!isValidSingleEmail(to) || !subject || payload.length > 8192) {
      return jsonOut({ ok: false, error: "invalid_email_fields" });
    }

    var canonical = timestamp + "." + nonce + "." + action + "." + to + "." + subject + "." + payload;
    var expectedSig = hmacSha256Hex(expectedSecret, canonical);
    if (!constantTimeEqual(signature, expectedSig)) {
      return jsonOut({ ok: false, error: "invalid_signature" });
    }

    if (!consumeNonceOnce(nonce)) {
      return jsonOut({ ok: false, error: "replay_detected" });
    }

    var data;
    try {
      data = JSON.parse(payload);
    } catch (dataErr) {
      return jsonOut({ ok: false, error: "invalid_payload" });
    }

    if (!data || typeof data !== "object") {
      return jsonOut({ ok: false, error: "invalid_payload" });
    }

    if (MailApp.getRemainingDailyQuota() <= 0) {
      return jsonOut({ ok: false, error: "quota_exceeded" });
    }

    var rendered = buildEmailTemplate(action, appName, data, allowedOrigins);
    if (!rendered.ok) {
      return jsonOut({ ok: false, error: rendered.error });
    }

    MailApp.sendEmail({
      to: to,
      subject: subject,
      body: rendered.plainBody,
      htmlBody: rendered.htmlBody,
      name: appName
    });

    return jsonOut({
      ok: true,
      remainingQuota: MailApp.getRemainingDailyQuota()
    });
  } catch (err) {
    return jsonOut({ ok: false, error: "send_failed" });
  }
}

function consumeNonceOnce(nonce) {
  var lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    var cache = CacheService.getScriptCache();
    var cacheKey = "nonce_" + nonce.toLowerCase();
    if (cache.get(cacheKey)) {
      return false;
    }
    cache.put(cacheKey, "1", NONCE_TTL_SECONDS);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function buildEmailTemplate(action, appName, data, allowedOrigins) {
  var safeApp = escapeHtml(appName);
  var rawName = String(data.fullName || "Pengguna").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  var safeName = escapeHtml(rawName);
  var plainBody = "";
  var htmlBody = "";

  if (action === "verify_email" || action === "reset_password") {
    var actionUrl = validateActionUrl(data.actionUrl, allowedOrigins);
    if (!actionUrl) {
      return { ok: false, error: "invalid_action_url" };
    }
    var safeUrl = escapeHtml(actionUrl);
    var heading = action === "verify_email"
      ? "Sahkan Alamat Emel Anda"
      : "Tetapkan Semula Kata Laluan";
    var intro = action === "verify_email"
      ? "Terima kasih kerana mendaftar. Sila klik pautan di bawah untuk mengaktifkan akaun anda. Pautan ini sah selama 30 minit."
      : "Kami menerima permintaan untuk menetapkan semula kata laluan anda. Pautan sekali guna ini sah selama 20 minit.";
    var btnText = action === "verify_email" ? "Sahkan Akaun" : "Tetapkan Semula Kata Laluan";

    plainBody =
      "Salam " + rawName + ",\n\n" +
      intro + "\n\n" +
      actionUrl + "\n\n" +
      "Jika anda tidak membuat permintaan ini, abaikan emel ini.\n\n" +
      appName;

    htmlBody =
      "<div style=\"font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;\">" +
      "<h2 style=\"margin:0 0 12px;font-size:20px;\">" + escapeHtml(heading) + "</h2>" +
      "<p style=\"margin:0 0 12px;\">Salam " + safeName + ",</p>" +
      "<p style=\"margin:0 0 20px;line-height:1.5;\">" + escapeHtml(intro) + "</p>" +
      "<p style=\"margin:0 0 20px;\"><a href=\"" + safeUrl + "\" style=\"display:inline-block;padding:12px 20px;background:#0f766e;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;\">" + escapeHtml(btnText) + "</a></p>" +
      "<p style=\"margin:0 0 8px;font-size:12px;color:#475569;word-break:break-all;\">" + safeUrl + "</p>" +
      "<p style=\"margin:16px 0 0;font-size:12px;color:#64748b;\">Jika anda tidak membuat permintaan ini, sila abaikan emel ini. - " + safeApp + "</p>" +
      "</div>";

    return { ok: true, plainBody: plainBody, htmlBody: htmlBody };
  }

  if (action === "password_changed") {
    var alertText = "Kata laluan akaun anda baru sahaja dikemaskini dan semua sesi aktif lama telah ditamatkan. Jika bukan anda, sila hubungi pentadbir sistem dengan segera.";
    plainBody = "Salam " + rawName + ",\n\n" + alertText + "\n\n" + appName;
    htmlBody =
      "<div style=\"font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;\">" +
      "<h2 style=\"margin:0 0 12px;font-size:20px;\">Makluman Keselamatan Akaun</h2>" +
      "<p style=\"margin:0 0 12px;\">Salam " + safeName + ",</p>" +
      "<p style=\"margin:0 0 16px;line-height:1.5;\">" + escapeHtml(alertText) + "</p>" +
      "<p style=\"margin:0;font-size:12px;color:#64748b;\">- " + safeApp + "</p>" +
      "</div>";
    return { ok: true, plainBody: plainBody, htmlBody: htmlBody };
  }

  var rawMessage = String(data.message || "").trim().slice(0, 2000);
  if (!rawMessage) {
    return { ok: false, error: "empty_message" };
  }
  var safeMessage = escapeHtml(rawMessage).replace(/\r?\n/g, "<br>");
  var optionalUrl = data.actionUrl ? validateActionUrl(data.actionUrl, allowedOrigins) : "";
  var safeOptionalUrl = optionalUrl ? escapeHtml(optionalUrl) : "";

  plainBody =
    "Salam " + rawName + ",\n\n" +
    rawMessage +
    (optionalUrl ? "\n\n" + optionalUrl : "") +
    "\n\n" + appName;

  htmlBody =
    "<div style=\"font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;\">" +
    "<p style=\"margin:0 0 12px;\">Salam " + safeName + ",</p>" +
    "<p style=\"margin:0 0 16px;line-height:1.5;\">" + safeMessage + "</p>" +
    (safeOptionalUrl ? "<p style=\"margin:0 0 16px;\"><a href=\"" + safeOptionalUrl + "\" style=\"color:#0f766e;font-weight:600;\">Buka Pautan</a></p>" : "") +
    "<p style=\"margin:0;font-size:12px;color:#64748b;\">- " + safeApp + "</p>" +
    "</div>";

  return { ok: true, plainBody: plainBody, htmlBody: htmlBody };
}

function hmacSha256Hex(secret, message) {
  var bytes = Utilities.computeHmacSha256Signature(
    message,
    secret,
    Utilities.Charset.UTF_8
  );
  return bytes.map(function (b) {
    return ("0" + (b & 255).toString(16)).slice(-2);
  }).join("");
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
  var lenA = a.length;
  var lenB = b.length;
  var maxLen = lenA > lenB ? lenA : lenB;
  var diff = lenA ^ lenB;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < lenA ? a.charCodeAt(i) : 0;
    var cb = i < lenB ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function sanitizeSubject(raw) {
  return String(raw || "")
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, " ")
    .trim()
    .slice(0, 150);
}

function isValidSingleEmail(email) {
  if (!email || email.length < 5 || email.length > 254) {
    return false;
  }
  if (/[\r\n,;<>\s]/.test(email)) {
    return false;
  }
  return /^[^@]+@[^@]+\.[^@]+$/.test(email);
}

function validateActionUrl(rawUrl, allowedOriginsCsv) {
  if (typeof rawUrl !== "string") {
    return "";
  }
  var trimmed = rawUrl.trim();
  if (/[\r\n\s"'<>]/.test(trimmed)) {
    return "";
  }
  var match = trimmed.match(/^(https:\/\/[a-zA-Z0-9.-]+(?::\d+)?)(?:\/|#|\?|$)/);
  if (!match) {
    return "";
  }
  var origin = match[1].toLowerCase();
  var allowed = String(allowedOriginsCsv || "")
    .split(",")
    .map(function (item) {
      return item.trim().toLowerCase().replace(/\/+$/, "");
    })
    .filter(function (item) {
      return item.length > 0;
    });
  if (allowed.indexOf(origin) === -1) {
    return "";
  }
  return trimmed;
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isInteger(val) {
  return typeof val === "number" && isFinite(val) && Math.floor(val) === val;
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}