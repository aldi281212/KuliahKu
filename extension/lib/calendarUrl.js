export const ALLOWED_CALENDAR_HOST = 'fst.scalsa.uhb.ac.id';
export const ALLOWED_CALENDAR_PATH = '/calendar/export_execute.php';

function invalid(errorMessage) {
  return {
    ok: false,
    errorCode: 'INVALID_CALENDAR_URL',
    errorMessage,
  };
}

/**
 * Validates the Scalsa calendar URL entirely inside the Chrome extension.
 * Rules are exact and intentionally have no permissive fallbacks:
 * - https only
 * - hostname exactly fst.scalsa.uhb.ac.id (no trailing dot)
 * - pathname exactly /calendar/export_execute.php
 * - no username/password, no non-standard port, no fragment
 * - non-empty authtoken query parameter
 */
export function validateCalendarUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return invalid('Calendar URL wajib diisi.');
  }

  const trimmed = rawUrl.trim();

  if (trimmed.includes('#')) {
    return invalid('Calendar URL tidak boleh memuat fragment (#).');
  }

  if (/\s/.test(trimmed)) {
    return invalid('Calendar URL tidak boleh memuat spasi atau baris baru.');
  }

  const afterScheme = trimmed.replace(/^https:\/\//i, '');
  const authority = afterScheme.split(/[/?#]/, 1)[0] || '';
  if (authority.includes('@')) {
    return invalid('Calendar URL tidak boleh memuat username/password.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return invalid('Format calendar URL tidak valid. Pastikan diawali https://.');
  }

  if (parsed.protocol !== 'https:') {
    return invalid('Calendar URL harus menggunakan https://.');
  }

  if (parsed.username || parsed.password) {
    return invalid('Calendar URL tidak boleh memuat username/password.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname.endsWith('.')) {
    return invalid('Hostname calendar URL tidak valid.');
  }

  if (hostname !== ALLOWED_CALENDAR_HOST) {
    return invalid(`Hostname calendar URL harus persis ${ALLOWED_CALENDAR_HOST}.`);
  }

  if (parsed.port) {
    return invalid('Calendar URL tidak boleh memakai port nonstandar.');
  }

  if (parsed.pathname !== ALLOWED_CALENDAR_PATH) {
    return invalid(`Path calendar URL harus persis ${ALLOWED_CALENDAR_PATH}.`);
  }

  const authToken = parsed.searchParams.get('authtoken');
  if (!authToken || !authToken.trim()) {
    return invalid('Calendar URL harus memuat parameter authtoken yang tidak kosong.');
  }

  return {
    ok: true,
    normalizedUrl: parsed.toString(),
    hostLabel: ALLOWED_CALENDAR_HOST,
  };
}
