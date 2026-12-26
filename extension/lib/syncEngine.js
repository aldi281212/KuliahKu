import { validateIcalendarText } from './icsValidation.js';
import { sanitizeTaskChangeSummary } from './notificationEngine.js';
import { isValidCalendarGenerationId } from './calendarGeneration.js';

export const MAX_ICS_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const SCALSA_FETCH_TIMEOUT_MS = 15000;
export const BACKEND_TIMEOUT_MS = 10000;
export const PAIRING_HEADER = 'X-KuliahKu-Pairing';
export const CALENDAR_GENERATION_HEADER = 'X-KuliahKu-Calendar-Generation';
export const BACKEND_SYNC_URL = 'http://127.0.0.1:3001/api/calendar/extension-sync';
export const ALLOWED_INTERVALS = [15, 30, 60];
export const DEFAULT_POLL_INTERVAL_MINUTES = 30;

export const SCALSA_TAB_FETCH_MESSAGE_TYPE = 'KULIAHKU_FETCH_CALENDAR_FROM_SCALSA_TAB';
export const SCALSA_ORIGIN = 'https://fst.scalsa.uhb.ac.id';
export const SCALSA_HOST = 'fst.scalsa.uhb.ac.id';
export const SCALSA_TAB_MATCH_PATTERN = 'https://fst.scalsa.uhb.ac.id/*';
export const SCALSA_DASHBOARD_URL = 'https://fst.scalsa.uhb.ac.id/my/';
export const SCALSA_EXPORT_PATH = '/calendar/export_execute.php';
export const SCALSA_TAB_ROUTE = 'scalsa-tab';
export const CONTENT_TYPE_CATEGORIES = ['calendar', 'html', 'text', 'other', 'unknown'];

export const ERROR_MESSAGES = {
  NOT_CONFIGURED:
    'Calendar URL dan kode pairing belum diatur di opsi ekstensi Chrome. Buka halaman Pengaturan ekstensi lalu simpan keduanya.',
  INVALID_CALENDAR_URL:
    'Calendar URL tersimpan tidak valid. Buka opsi ekstensi Chrome dan tempel ulang Calendar URL resmi Scalsa.',
  VERIFICATION_REQUIRED:
    'Scalsa meminta verifikasi atau menolak akses. Tampilkan tab Scalsa di Chrome, selesaikan verifikasi bila muncul, lalu tekan Sinkronkan sekarang lagi.',
  REDIRECT_NOT_ALLOWED:
    'Server kalender mengalihkan permintaan (redirect). Tampilkan tab Scalsa di Chrome, selesaikan verifikasi bila muncul, lalu tekan Sinkronkan sekarang lagi.',
  FETCH_TIMEOUT:
    'Pengambilan kalender dari Scalsa melewati batas waktu. Periksa koneksi internet lalu tekan Sinkronkan sekarang.',
  NETWORK_ERROR:
    'Tidak dapat terhubung ke Scalsa. Periksa koneksi internet lalu tekan Sinkronkan sekarang.',
  RESPONSE_TOO_LARGE:
    'Ukuran kalender dari Scalsa melebihi batas maksimum 2 MiB.',
  HTTP_ERROR:
    'Server Scalsa mengembalikan respons yang tidak dapat dipakai. Tampilkan tab Scalsa di Chrome lalu tekan Sinkronkan sekarang.',
  INVALID_ICS:
    'Respons Scalsa bukan file iCalendar yang valid. Tampilkan tab Scalsa di Chrome, selesaikan verifikasi bila muncul, lalu tekan Sinkronkan sekarang.',
  EMPTY_RESPONSE:
    'Respons kalender dari Scalsa kosong. Tampilkan tab Scalsa di Chrome lalu tekan Sinkronkan sekarang.',
  WRONG_ORIGIN:
    'Content script kalender hanya boleh berjalan dari origin Scalsa yang benar. Muat ulang tab Scalsa lalu tekan Sinkronkan sekarang.',
  STORAGE_ERROR:
    'Ekstensi tidak dapat membaca Calendar URL tersimpan dari chrome.storage.local. Muat ulang ekstensi lalu coba lagi.',
  SCALSA_TAB_UNAVAILABLE:
    'Tab Scalsa tidak dapat menjalankan content script kalender. Muat ulang ekstensi di chrome://extensions lalu refresh tab Scalsa.',
  SCALSA_TAB_TIMEOUT:
    'Tab Scalsa tidak selesai dimuat dalam batas waktu. Periksa koneksi internet lalu tekan Sinkronkan sekarang.',
  UNKNOWN_ERROR: 'Sinkronisasi gagal. Coba lagi beberapa saat lagi.',
  BACKEND_OFFLINE:
    'Backend lokal KuliahKu tidak aktif. Jalankan npm.cmd run dev lalu tekan Sinkronkan sekarang.',
  PAIRING_INVALID:
    'Kode pairing ditolak atau sudah dirotasi. Salin ulang kode pairing dari halaman Koneksi Scalsa ke opsi ekstensi Chrome.',
  BACKEND_REJECTED:
    'Backend lokal KuliahKu menolak data kalender. Periksa kembali Calendar URL dan kode pairing di opsi ekstensi.',
  BACKEND_ERROR:
    'Backend lokal KuliahKu mengalami kendala saat menerima kalender. Coba lagi beberapa saat lagi.',
  INVALID_GENERATION_ID:
    'ID generasi kalender lokal tidak valid. Buka pengaturan ekstensi lalu simpan ulang Calendar URL.',
};

export function sanitizeHttpStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
}

export function sanitizeContentTypeCategory(value) {
  return CONTENT_TYPE_CATEGORIES.includes(value) ? value : null;
}

export class ExtensionSyncError extends Error {
  constructor(code, message, details = {}) {
    const safeCode = typeof code === 'string' && code ? code : 'UNKNOWN_ERROR';
    super(message || ERROR_MESSAGES[safeCode] || ERROR_MESSAGES.UNKNOWN_ERROR);
    this.name = 'ExtensionSyncError';
    this.code = safeCode;
    this.route = details?.route === SCALSA_TAB_ROUTE ? SCALSA_TAB_ROUTE : null;
    this.httpStatus = sanitizeHttpStatus(details?.httpStatus);
    this.contentTypeCategory = sanitizeContentTypeCategory(details?.contentTypeCategory);
  }
}

export function sanitizePollInterval(value) {
  const num = Number(value);
  return ALLOWED_INTERVALS.includes(num) ? num : DEFAULT_POLL_INTERVAL_MINUTES;
}

/**
 * Sends validated iCalendar text to the local KuliahKu backend using the
 * pairing code header. Response is reduced to strictly non-sensitive fields.
 */
export async function sendCalendarToBackend(
  rawIcs,
  pairingCode,
  {
    calendarGenerationId,
    fetchImpl = fetch,
    timeoutMs = BACKEND_TIMEOUT_MS,
    backendUrl = BACKEND_SYNC_URL,
  } = {}
) {
  if (typeof pairingCode !== 'string' || !pairingCode.trim()) {
    throw new ExtensionSyncError('NOT_CONFIGURED');
  }
  if (!isValidCalendarGenerationId(calendarGenerationId)) {
    throw new ExtensionSyncError('INVALID_GENERATION_ID');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response;
    try {
      response = await fetchImpl(backendUrl, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          'Content-Type': 'text/calendar; charset=utf-8',
          [PAIRING_HEADER]: pairingCode.trim(),
          [CALENDAR_GENERATION_HEADER]: calendarGenerationId,
          Accept: 'application/json',
        },
        body: rawIcs,
      });
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new ExtensionSyncError('BACKEND_OFFLINE');
      }
      throw new ExtensionSyncError('BACKEND_OFFLINE');
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      if (
        response.status === 401 ||
        response.status === 403 ||
        data?.errorCode === 'PAIRING_REQUIRED' ||
        data?.errorCode === 'PAIRING_INVALID'
      ) {
        throw new ExtensionSyncError('PAIRING_INVALID');
      }
      if (response.status === 413 || data?.errorCode === 'BODY_TOO_LARGE') {
        throw new ExtensionSyncError('RESPONSE_TOO_LARGE');
      }
      if (response.status === 400 || response.status === 415 || response.status === 422) {
        throw new ExtensionSyncError('BACKEND_REJECTED');
      }
      throw new ExtensionSyncError('BACKEND_ERROR');
    }

    if (!data || data.ok !== true || typeof data.syncedAt !== 'string') {
      throw new ExtensionSyncError('BACKEND_ERROR');
    }

    const result = {
      ok: true,
      status: 'ok',
      code: 'OK',
      message: 'Sinkronisasi berhasil.',
      syncedAt: data.syncedAt,
      eventCount: Number.isFinite(data.eventCount) ? data.eventCount : 0,
      taskCount: Number.isFinite(data.taskCount) ? data.taskCount : 0,
    };
    const changes = sanitizeTaskChangeSummary(data.changes);
    if (changes) result.changes = changes;
    return result;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Complete extension sync pipeline: the iCalendar text must come from the
 * Scalsa tab content script. The service worker never fetches Scalsa itself
 * and never falls back to a service-worker fetch after a tab failure.
 */
export async function performExtensionSync({
  pairingCode,
  calendarGenerationId,
  fetchCalendarFromTab,
  fetchImpl = fetch,
  backendTimeoutMs = BACKEND_TIMEOUT_MS,
  backendUrl = BACKEND_SYNC_URL,
} = {}) {
  if (typeof pairingCode !== 'string' || !pairingCode.trim()) {
    throw new ExtensionSyncError('NOT_CONFIGURED');
  }
  if (!isValidCalendarGenerationId(calendarGenerationId)) {
    throw new ExtensionSyncError('INVALID_GENERATION_ID');
  }
  if (typeof fetchCalendarFromTab !== 'function') {
    throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, {
      route: SCALSA_TAB_ROUTE,
    });
  }

  const icsText = await fetchCalendarFromTab();
  if (typeof icsText !== 'string') {
    throw new ExtensionSyncError('INVALID_ICS', undefined, { route: SCALSA_TAB_ROUTE });
  }

  const icsCheck = validateIcalendarText(icsText);
  if (!icsCheck.ok) {
    throw new ExtensionSyncError(
      icsCheck.code === 'EMPTY_RESPONSE' ? 'EMPTY_RESPONSE' : 'INVALID_ICS',
      undefined,
      { route: SCALSA_TAB_ROUTE }
    );
  }

  return sendCalendarToBackend(icsText, pairingCode, {
    calendarGenerationId,
    fetchImpl,
    timeoutMs: backendTimeoutMs,
    backendUrl,
  });
}
