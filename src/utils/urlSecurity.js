const SENSITIVE_PARAM_PATTERN =
  /^(authtoken|wstoken|token|password|passwd|pass|sesskey|cookie|api[_-]?key|access[_-]?token|secret)$/i;

const SENSITIVE_PATH_PATTERN = /export_execute\.php/i;

function hasSensitiveParams(searchParams) {
  for (const key of searchParams.keys()) {
    if (SENSITIVE_PARAM_PATTERN.test(key)) {
      return true;
    }
  }
  return false;
}

function hashHasSensitiveContent(hash) {
  if (!hash) return false;
  const cleaned = hash.replace(/^#/, '');
  if (!cleaned) return false;
  try {
    const asParams = new URLSearchParams(cleaned);
    if (hasSensitiveParams(asParams)) return true;
  } catch {
    // Ignore parse error, check regex below
  }
  return /(authtoken|wstoken|token|password|passwd|sesskey|api[_-]?key|access[_-]?token|secret)\s*=/i.test(
    cleaned
  );
}

/**
 * Checks whether a URL string contains calendar export endpoints, credentials,
 * or sensitive query/hash parameters.
 */
export function hasSensitiveUrlContent(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return true;
    if (SENSITIVE_PATH_PATTERN.test(parsed.pathname)) return true;
    if (hasSensitiveParams(parsed.searchParams)) return true;
    if (hashHasSensitiveContent(parsed.hash)) return true;
    return false;
  } catch {
    // Fallback heuristic for partial/unparseable URL strings while typing
    return (
      SENSITIVE_PATH_PATTERN.test(trimmed) ||
      /[?&#](authtoken|wstoken|token|password|passwd|sesskey|api[_-]?key|access[_-]?token|secret)=/i.test(
        trimmed
      )
    );
  }
}

/**
 * Sanitizes the Scalsa base URL before storing it anywhere (including localStorage).
 * - Rejects URLs pointing to `export_execute.php` or containing sensitive params.
 * - Strips URL username/password, query string, and hash from otherwise valid URLs.
 */
export function sanitizeBaseUrl(rawInput) {
  if (typeof rawInput !== 'string') {
    return { value: '', warning: null, rejected: false };
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { value: '', warning: null, rejected: false };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    if (hasSensitiveUrlContent(trimmed)) {
      return {
        value: '',
        rejected: true,
        warning:
          'URL ditolak karena mengandung pola sensitif (export_execute.php atau parameter token/password). Jangan masukkan calendar URL pribadi di kolom ini.',
      };
    }
    return {
      value: '',
      rejected: true,
      warning:
        'Format alamat dasar Scalsa belum valid. Gunakan format https://... tanpa query atau token.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      value: '',
      rejected: true,
      warning: 'Alamat dasar Scalsa harus diawali https:// atau http://.',
    };
  }

  if (
    SENSITIVE_PATH_PATTERN.test(parsed.pathname) ||
    hasSensitiveParams(parsed.searchParams) ||
    hashHasSensitiveContent(parsed.hash)
  ) {
    return {
      value: '',
      rejected: true,
      warning:
        'URL ditolak dan tidak disimpan karena mengarah ke export_execute.php atau mengandung parameter sensitif (token/password). Gunakan impor file .ics atau tunggu alur backend/proxy lokal.',
    };
  }

  const strippedSomething = Boolean(
    parsed.username || parsed.password || parsed.search || parsed.hash
  );
  const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  const cleanValue = `${parsed.origin}${cleanPath}`;

  return {
    value: cleanValue,
    rejected: false,
    warning: strippedSomething
      ? 'Kredensial URL, query string, dan hash otomatis dibuang demi keamanan. Hanya alamat dasar yang disimpan.'
      : null,
  };
}

/**
 * Validates and sanitizes an external task URL extracted from `.ics` or manual entry.
 * Returns null if the URL is invalid, non-http(s), points to `export_execute.php`,
 * or carries credentials / sensitive token parameters.
 */
export function sanitizeExternalUrl(rawCandidate) {
  if (!rawCandidate || typeof rawCandidate !== 'string') return null;
  const trimmed = rawCandidate.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (
      parsed.username ||
      parsed.password ||
      SENSITIVE_PATH_PATTERN.test(parsed.pathname) ||
      hasSensitiveParams(parsed.searchParams) ||
      hashHasSensitiveContent(parsed.hash)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}
