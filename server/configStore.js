import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_CONFIG_DIR = path.join(process.cwd(), '.kuliahku-local');
export const DEFAULT_CONFIG_FILE = path.join(DEFAULT_CONFIG_DIR, 'config.json');

export const ALLOWED_SCALSA_HOST = 'fst.scalsa.uhb.ac.id';
export const ALLOWED_SCALSA_PATH = '/calendar/export_execute.php';

const ALLOWED_POLL_INTERVALS = [15, 30, 60];

const METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal']);

function isExactLoopbackHost(hostname) {
  const host = (hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1';
}

/**
 * Redacts any sensitive URL, query string, credential, or token before logging
 * or returning error messages to the frontend.
 */
export function redactSecrets(input, secretValues = []) {
  let text = typeof input === 'string' ? input : String(input || '');

  for (const secret of secretValues) {
    if (secret && typeof secret === 'string' && secret.length >= 6) {
      text = text.split(secret).join('[REDACTED_URL]');
    }
  }

  // Redact query strings / hashes on any URL that appears inside error text
  text = text.replace(/https?:\/\/[^\s"'<>)]+/gi, (match) => {
    try {
      const parsed = new URL(match);
      if (parsed.username || parsed.password || parsed.search || parsed.hash) {
        return `${parsed.origin}${parsed.pathname}?[REDACTED]`;
      }
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return '[REDACTED_URL]';
    }
  });

  // Redact standalone token-like query assignments
  text = text.replace(
    /\b(authtoken|wstoken|token|password|passwd|sesskey|cookie|api[_-]?key|access[_-]?token|secret|userid)=([^&\s"'<>)]+)/gi,
    '$1=[REDACTED]'
  );

  return text;
}

/**
 * Validates a Scalsa calendar URL sent to the local backend.
 * Production defaults:
 * - protocol strictly `https:` (`allowLoopbackHttp` defaults to `false`)
 * - hostname strictly `fst.scalsa.uhb.ac.id`
 * - pathname strictly `/calendar/export_execute.php`
 * - no username/password, no fragment (`#`)
 * - non-empty `authtoken` query parameter
 */
export function validateCalendarUrl(
  rawUrl,
  {
    allowLoopbackHttp = false,
    allowedHosts = [ALLOWED_SCALSA_HOST],
    allowedPaths = [ALLOWED_SCALSA_PATH],
  } = {}
) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Calendar URL wajib diisi.',
    };
  }

  const trimmed = rawUrl.trim();

  // Reject any fragment (including trailing `#` which URL.hash normalizes to empty)
  if (trimmed.includes('#')) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Calendar URL tidak boleh memuat fragment (#).',
    };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Format calendar URL tidak valid. Pastikan diawali https://',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Calendar URL tidak boleh memuat username/password langsung di dalam URL.',
    };
  }

  const rawHost = parsed.hostname.toLowerCase();
  if (!rawHost || rawHost.endsWith('.')) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Hostname calendar URL tidak valid (tidak boleh diakhiri titik).',
    };
  }

  if (METADATA_HOSTS.has(rawHost)) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Host pada calendar URL tidak diizinkan.',
    };
  }

  const isHttps = parsed.protocol === 'https:';
  const isAllowedLoopbackHttp =
    allowLoopbackHttp === true &&
    parsed.protocol === 'http:' &&
    isExactLoopbackHost(rawHost);

  if (!isHttps && !isAllowedLoopbackHttp) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage:
        'Calendar URL harus menggunakan https:// agar token tetap terlindungi saat dikirim.',
    };
  }

  // Production URLs must use the standard HTTPS port. An explicit port is only
  // tolerated for the loopback HTTP test/mock override.
  if (parsed.port && !isAllowedLoopbackHttp) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Calendar URL tidak boleh memakai port nonstandar.',
    };
  }

  const normalizedAllowedHosts = allowedHosts.map((h) => String(h).toLowerCase());
  if (!normalizedAllowedHosts.includes(rawHost)) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: `Host calendar URL harus persis ${ALLOWED_SCALSA_HOST}.`,
    };
  }

  if (!allowedPaths.includes(parsed.pathname)) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: `Path calendar URL harus persis ${ALLOWED_SCALSA_PATH}.`,
    };
  }

  const authToken = parsed.searchParams.get('authtoken');
  if (!authToken || !authToken.trim()) {
    return {
      ok: false,
      errorCode: 'INVALID_CALENDAR_URL',
      errorMessage: 'Calendar URL harus memuat parameter authtoken yang tidak kosong.',
    };
  }

  return {
    ok: true,
    normalizedUrl: parsed.toString(),
    hostLabel: rawHost,
  };
}

export function sanitizePollInterval(value) {
  const num = Number(value);
  return ALLOWED_POLL_INTERVALS.includes(num) ? num : 30;
}

/**
 * Manages the local gitignored backend config file.
 * The raw calendarUrl is ONLY read/written by the backend and NEVER returned to frontend APIs.
 */
export function createConfigStore(configFilePath = process.env.KULIAHKU_CONFIG_PATH || DEFAULT_CONFIG_FILE) {
  const filePath = path.resolve(configFilePath);
  const dirPath = path.dirname(filePath);

  function readRaw() {
    try {
      if (!fs.existsSync(filePath)) return null;
      const content = fs.readFileSync(filePath, 'utf8');
      if (!content.trim()) return null;
      const parsed = JSON.parse(content);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeRaw(data) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, filePath);
  }

  function clear() {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  /**
   * Returns strictly non-sensitive metadata safe to send to frontend.
   */
  function getPublicStatus() {
    const raw = readRaw();
    if (!raw || !raw.calendarUrl) {
      return {
        connected: false,
        hostLabel: null,
        pollIntervalMinutes: sanitizePollInterval(raw?.pollIntervalMinutes ?? 30),
        lastSyncedAt: raw?.lastSyncedAt || null,
        lastSyncStatus: 'never',
        lastSyncRoute: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        lastSummary: null,
      };
    }

    return {
      connected: true,
      hostLabel: raw.hostLabel || 'server-kalender',
      pollIntervalMinutes: sanitizePollInterval(raw.pollIntervalMinutes),
      lastSyncedAt: raw.lastSyncedAt || null,
      lastSyncStatus: raw.lastSyncStatus || 'never',
      lastSyncRoute: raw.lastSyncRoute === 'browser' || raw.lastSyncRoute === 'direct'
        ? raw.lastSyncRoute
        : null,
      lastErrorCode: raw.lastErrorCode || null,
      lastErrorMessage: raw.lastErrorMessage
        ? redactSecrets(raw.lastErrorMessage, [raw.calendarUrl])
        : null,
      lastSummary: raw.lastSummary || null,
    };
  }

  return {
    filePath,
    readRaw,
    writeRaw,
    clear,
    getPublicStatus,
  };
}
