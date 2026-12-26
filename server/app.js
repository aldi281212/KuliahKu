import http from 'node:http';
import path from 'node:path';
import { redactSecrets } from './configStore.js';
import { createExtensionStore } from './extensionStore.js';
import {
  ACCEPTED_ICS_CONTENT_TYPES,
  ExtensionSyncValidationError,
  MAX_EXTENSION_BODY_BYTES,
  buildExtensionSnapshot,
  isValidCalendarGenerationId,
} from './extensionSync.js';
import { buildTaskChangeSummary } from './taskChanges.js';

const MAX_JSON_BODY_BYTES = 16 * 1024;
const ALLOWED_HOST_PATTERN = /^(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/i;
const ALLOWED_ORIGIN_PATTERN = /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/i;
const EXTENSION_ORIGIN_PATTERN = /^chrome-extension:\/\/[a-p]{32}$/;
export const PAIRING_HEADER = 'x-kuliahku-pairing';
export const CALENDAR_GENERATION_HEADER = 'x-kuliahku-calendar-generation';
const EXTENSION_SYNC_PATH = '/api/calendar/extension-sync';

function isValidPort(portStr) {
  if (!portStr) return true;
  const port = Number(portStr);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isAllowedHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string') return false;
  const match = ALLOWED_HOST_PATTERN.exec(hostHeader);
  if (!match) return false;
  return isValidPort(match[2]);
}

function isAllowedOrigin(origin) {
  if (typeof origin !== 'string') return false;
  const match = ALLOWED_ORIGIN_PATTERN.exec(origin);
  if (!match) return false;
  return isValidPort(match[2]);
}

function isExtensionOrigin(origin) {
  return typeof origin === 'string' && EXTENSION_ORIGIN_PATTERN.test(origin);
}

function sendJson(res, statusCode, payload, origin = '') {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  if (isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET,POST,PATCH,DELETE,OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Vary'] = 'Origin';
  } else if (isExtensionOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST,OPTIONS';
    headers['Access-Control-Allow-Headers'] =
      'Content-Type, X-KuliahKu-Pairing, X-KuliahKu-Calendar-Generation';
    headers['Vary'] = 'Origin';
  }

  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(payload));
}

function readBodyLimited(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    const declaredHeader = req.headers['content-length'];
    if (declaredHeader !== undefined) {
      const declared = Number(declaredHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        tooLarge = true;
      }
    }

    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) {
        reject(new Error('BODY_TOO_LARGE'));
        return;
      }
      resolve(Buffer.concat(chunks));
    });

    req.on('error', () => reject(new Error('READ_ERROR')));
  });
}

async function readJsonBody(req) {
  const rawBuffer = await readBodyLimited(req, MAX_JSON_BODY_BYTES);
  const raw = rawBuffer.toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new Error('INVALID_JSON');
  }
}

const LOCAL_MUTATION_ENDPOINTS = new Set([
  'PATCH /api/calendar/preferences',
  'DELETE /api/calendar/config',
  'POST /api/calendar/pairing/rotate',
]);

export function createServerApp({
  extensionStore,
  localDataDir,
  configStore,
  nowFn = () => new Date(),
  maxExtensionBodyBytes = MAX_EXTENSION_BODY_BYTES,
  silent = false,
  // Kept for backward-compatible constructor callers; browser automation is disabled.
  fetchImpl,
  browserFetchImpl,
  timeoutMs,
  browserTimeoutMs,
  maxBodyBytes,
  allowLoopbackHttp,
  allowedCalendarHosts,
  allowedCalendarPaths,
} = {}) {
  const log = (...args) => {
    if (!silent) console.log('[kuliahku-api]', ...args);
  };

  const resolvedLocalDataDir =
    localDataDir ||
    (configStore?.filePath
      ? path.dirname(configStore.filePath)
      : path.join(process.cwd(), '.kuliahku-local'));

  const store =
    extensionStore ||
    createExtensionStore({
      localDataDir: resolvedLocalDataDir,
      nowFn,
    });

  // Ensure a strong local pairing code exists from startup.
  try {
    store.ensurePairing();
  } catch {
    // Pairing code will be created lazily on next attempt
  }

  let liveSyncStatus = {
    active: false,
    stage: 'idle',
    route: null,
    message: null,
    updatedAt: null,
  };

  const getPublicStatus = () => ({
    ...store.getPublicStatus(),
    syncActivity: liveSyncStatus,
  });

  const updateActivity = (patch) => {
    liveSyncStatus = {
      ...liveSyncStatus,
      ...patch,
      updatedAt: nowFn().toISOString(),
    };
  };

  const handleExtensionSync = async (req, res, originHeader, pathname) => {
    if (!isExtensionOrigin(originHeader)) {
      log('extension_sync_forbidden_origin');
      sendJson(
        res,
        403,
        {
          ok: false,
          errorCode: 'FORBIDDEN_ORIGIN',
          errorMessage: 'Origin harus berasal dari ekstensi Chrome.',
        },
        isExtensionOrigin(originHeader) ? originHeader : ''
      );
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      sendJson(res, 204, {}, originHeader);
      return;
    }

    if (method !== 'POST') {
      sendJson(
        res,
        405,
        {
          ok: false,
          errorCode: 'METHOD_NOT_ALLOWED',
          errorMessage: 'Endpoint ekstensi hanya menerima POST.',
        },
        originHeader
      );
      return;
    }

    const pairingHeader = req.headers[PAIRING_HEADER];
    const pairingCandidate = Array.isArray(pairingHeader) ? pairingHeader[0] : pairingHeader;
    if (typeof pairingCandidate !== 'string' || !pairingCandidate.trim()) {
      log('extension_sync_rejected code=PAIRING_REQUIRED');
      sendJson(
        res,
        401,
        {
          ok: false,
          errorCode: 'PAIRING_REQUIRED',
          errorMessage: 'Header kode pairing KuliahKu wajib dikirim.',
        },
        originHeader
      );
      return;
    }

    if (!store.verifyPairing(pairingCandidate.trim())) {
      log('extension_sync_rejected code=PAIRING_INVALID');
      sendJson(
        res,
        401,
        {
          ok: false,
          errorCode: 'PAIRING_INVALID',
          errorMessage: 'Kode pairing tidak cocok atau sudah dirotasi.',
        },
        originHeader
      );
      return;
    }

    const contentTypeRaw = String(req.headers['content-type'] || '');
    const mediaType = contentTypeRaw.split(';')[0].trim().toLowerCase();
    if (!ACCEPTED_ICS_CONTENT_TYPES.includes(mediaType)) {
      log('extension_sync_rejected code=UNSUPPORTED_MEDIA_TYPE');
      sendJson(
        res,
        415,
        {
          ok: false,
          errorCode: 'UNSUPPORTED_MEDIA_TYPE',
          errorMessage: 'Content-Type harus text/calendar atau text/plain.',
        },
        originHeader
      );
      return;
    }

    const generationHeader = req.headers[CALENDAR_GENERATION_HEADER];
    const generationCandidate = Array.isArray(generationHeader)
      ? generationHeader[0]
      : generationHeader;
    if (!isValidCalendarGenerationId(generationCandidate)) {
      log('extension_sync_rejected code=INVALID_CALENDAR_GENERATION_ID');
      sendJson(
        res,
        400,
        {
          ok: false,
          errorCode: 'INVALID_CALENDAR_GENERATION_ID',
          errorMessage: 'ID generasi kalender tidak valid.',
        },
        originHeader
      );
      return;
    }

    let rawBody;
    try {
      const rawBuffer = await readBodyLimited(req, maxExtensionBodyBytes);
      rawBody = rawBuffer.toString('utf8');
    } catch (err) {
      if (err?.message === 'BODY_TOO_LARGE') {
        log('extension_sync_rejected code=BODY_TOO_LARGE');
        sendJson(
          res,
          413,
          {
            ok: false,
            errorCode: 'BODY_TOO_LARGE',
            errorMessage: 'Ukuran kalender melebihi batas maksimum 2 MiB.',
          },
          originHeader
        );
        return;
      }
      throw err;
    }

    let snapshot;
    try {
      snapshot = buildExtensionSnapshot(rawBody, {
        now: nowFn(),
        calendarGenerationId: generationCandidate,
      });
    } catch (err) {
      if (err instanceof ExtensionSyncValidationError) {
        log(`extension_sync_rejected code=${err.code}`);
        sendJson(
          res,
          err.httpStatus || 400,
          {
            ok: false,
            errorCode: err.code,
            errorMessage: err.message,
          },
          originHeader
        );
        return;
      }
      throw err;
    }

    const previousSnapshot = store.readSnapshot();
    const changes = buildTaskChangeSummary(previousSnapshot, snapshot);
    store.writeSnapshot(snapshot);
    updateActivity({
      active: false,
      stage: 'success',
      route: 'extension',
      message: 'Sinkronisasi berhasil melalui Ekstensi Chrome.',
    });
    log(
      `extension_sync_ok events=${snapshot.totalRawEvents} tasks=${snapshot.events.length} changes=${changes.totalChanges}`
    );

    sendJson(
      res,
      200,
      {
        ok: true,
        status: 'ok',
        eventCount: snapshot.totalRawEvents,
        taskCount: snapshot.events.length,
        syncedAt: snapshot.receivedAt,
        changes,
      },
      originHeader
    );
  };

  return http.createServer(async (req, res) => {
    const hostHeader = req.headers.host;
    const originHeader = req.headers.origin;
    const method = (req.method || 'GET').toUpperCase();
    const requestUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = requestUrl.pathname;

    // 1. Validate Host header on ALL endpoints (including OPTIONS) to block DNS rebinding
    if (!isAllowedHostHeader(hostHeader)) {
      log('blocked_host');
      sendJson(res, 403, {
        ok: false,
        errorCode: 'FORBIDDEN_HOST',
        errorMessage: 'Header Host tidak diizinkan oleh backend lokal KuliahKu.',
      });
      return;
    }

    try {
      // Dedicated extension endpoint accepts only chrome-extension:// Origin + pairing code
      if (pathname === EXTENSION_SYNC_PATH) {
        await handleExtensionSync(req, res, originHeader, pathname);
        return;
      }

      // 2. If Origin header is present, strictly reject any non-local Origin server-side
      if (originHeader !== undefined && !isAllowedOrigin(originHeader)) {
        log('blocked_origin');
        sendJson(res, 403, {
          ok: false,
          errorCode: 'FORBIDDEN_ORIGIN',
          errorMessage: 'Origin tidak diizinkan oleh backend lokal KuliahKu.',
        });
        return;
      }

      if (method === 'OPTIONS') {
        sendJson(res, 204, {}, originHeader || '');
        return;
      }

      // 3. Require valid local Origin for all state-changing local frontend endpoints
      if (LOCAL_MUTATION_ENDPOINTS.has(`${method} ${pathname}`) && !originHeader) {
        log(`blocked_missing_origin route=${method} ${pathname}`);
        sendJson(res, 403, {
          ok: false,
          errorCode: 'ORIGIN_REQUIRED',
          errorMessage: 'Header Origin lokal diperlukan untuk permintaan yang mengubah state.',
        });
        return;
      }

      // GET /api/health
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'kuliahku-local-proxy' }, originHeader || '');
        return;
      }

      // GET /api/calendar/status
      if (method === 'GET' && pathname === '/api/calendar/status') {
        sendJson(res, 200, getPublicStatus(), originHeader || '');
        return;
      }

      // GET /api/calendar/pairing -> local frontend only, returns pairing code for display/copy
      if (method === 'GET' && pathname === '/api/calendar/pairing') {
        const pairing = store.ensurePairing();
        sendJson(
          res,
          200,
          {
            ok: true,
            pairingCode: pairing.code,
            createdAt: pairing.createdAt,
            headerName: 'X-KuliahKu-Pairing',
          },
          originHeader || ''
        );
        return;
      }

      // POST /api/calendar/pairing/rotate -> rotate pairing code
      if (method === 'POST' && pathname === '/api/calendar/pairing/rotate') {
        const pairing = store.rotatePairing();
        log('pairing_rotated');
        sendJson(
          res,
          200,
          {
            ok: true,
            pairingCode: pairing.code,
            createdAt: pairing.createdAt,
            headerName: 'X-KuliahKu-Pairing',
            status: getPublicStatus(),
          },
          originHeader
        );
        return;
      }

      // GET /api/calendar/snapshot -> normalized snapshot for frontend merge pipeline
      if (method === 'GET' && pathname === '/api/calendar/snapshot') {
        const snapshot = store.readSnapshot();
        sendJson(
          res,
          200,
          {
            ok: true,
            snapshot: snapshot
              ? {
                  calendarGenerationId:
                    typeof snapshot.calendarGenerationId === 'string'
                      ? snapshot.calendarGenerationId
                      : null,
                  receivedAt: snapshot.receivedAt,
                  syncedAt: snapshot.syncedAt || snapshot.receivedAt,
                  totalRawEvents: snapshot.totalRawEvents || 0,
                  skippedAttendanceCount: snapshot.skippedAttendanceCount || 0,
                  inFileDuplicatesCount: snapshot.inFileDuplicatesCount || 0,
                  isEmptyCalendar: Boolean(snapshot.isEmptyCalendar),
                  events: snapshot.events || [],
                }
              : null,
          },
          originHeader || ''
        );
        return;
      }

      // PATCH /api/calendar/preferences -> sync interval preference
      if (method === 'PATCH' && pathname === '/api/calendar/preferences') {
        const body = await readJsonBody(req);
        store.writePreferences({
          pollIntervalMinutes:
            body.pollIntervalMinutes !== undefined ? body.pollIntervalMinutes : undefined,
        });
        sendJson(res, 200, { ok: true, status: getPublicStatus() }, originHeader);
        return;
      }

      // DELETE /api/calendar/config -> disconnect: remove legacy config/pairing/snapshot/old browser artifacts
      if (method === 'DELETE' && pathname === '/api/calendar/config') {
        store.disconnect();
        updateActivity({
          active: false,
          stage: 'idle',
          route: null,
          message: null,
        });
        log('disconnected');
        sendJson(res, 200, { ok: true, status: getPublicStatus() }, originHeader);
        return;
      }

      // Legacy direct/backend fetch routes are disabled; Scalsa sync now goes through the extension
      if (
        (method === 'POST' && pathname === '/api/calendar/config') ||
        (method === 'POST' && pathname === '/api/calendar/sync')
      ) {
        sendJson(
          res,
          410,
          {
            ok: false,
            errorCode: 'EXTENSION_REQUIRED',
            errorMessage:
              'Sinkronisasi Scalsa kini melalui ekstensi Chrome lokal. Tempel Calendar URL hanya di opsi ekstensi Chrome.',
            status: getPublicStatus(),
          },
          originHeader || ''
        );
        return;
      }

      sendJson(
        res,
        404,
        { ok: false, errorCode: 'NOT_FOUND', errorMessage: 'Endpoint tidak ditemukan.' },
        originHeader || ''
      );
    } catch (err) {
      if (err?.message === 'INVALID_JSON') {
        sendJson(
          res,
          400,
          { ok: false, errorCode: 'INVALID_JSON', errorMessage: 'Format body JSON tidak valid.' },
          isExtensionOrigin(originHeader) ? originHeader : originHeader || ''
        );
        return;
      }
      if (err?.message === 'BODY_TOO_LARGE') {
        sendJson(
          res,
          413,
          { ok: false, errorCode: 'BODY_TOO_LARGE', errorMessage: 'Ukuran permintaan terlalu besar.' },
          isExtensionOrigin(originHeader) ? originHeader : originHeader || ''
        );
        return;
      }
      if (err?.message === 'READ_ERROR') {
        sendJson(
          res,
          400,
          { ok: false, errorCode: 'READ_ERROR', errorMessage: 'Gagal membaca body permintaan.' },
          isExtensionOrigin(originHeader) ? originHeader : originHeader || ''
        );
        return;
      }
      log('internal_error', redactSecrets(err?.message || 'unknown'));
      sendJson(
        res,
        500,
        {
          ok: false,
          errorCode: 'INTERNAL_ERROR',
          errorMessage: 'Terjadi kesalahan internal pada backend lokal.',
        },
        isExtensionOrigin(originHeader) ? originHeader : originHeader || ''
      );
    }
  });
}
