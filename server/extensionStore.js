import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizePollInterval } from './configStore.js';
import { isAttendanceLikeTask } from '../src/utils/attendance.js';

export const PAIRING_FILE_NAME = 'pairing.json';
export const SNAPSHOT_FILE_NAME = 'extension-snapshot.json';
export const PREFERENCES_FILE_NAME = 'preferences.json';
export const LEGACY_CONFIG_FILE_NAME = 'config.json';
export const LEGACY_BROWSER_PROFILE_DIR = 'browser-profile';
export const LEGACY_DOWNLOADS_DIR = 'downloads';

function safeReadJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto
    .randomBytes(4)
    .toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
}

function safeRemovePath(targetPath) {
  try {
    if (!fs.existsSync(targetPath)) return;
    fs.rmSync(targetPath, { recursive: true, force: true });
  } catch {
    // Best effort cleanup only
  }
}

function hashForCompare(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

export function createExtensionStore({
  localDataDir = path.join(process.cwd(), '.kuliahku-local'),
  nowFn = () => new Date(),
} = {}) {
  const resolvedDir = path.resolve(localDataDir);

  const pairingFile = path.join(resolvedDir, PAIRING_FILE_NAME);
  const snapshotFile = path.join(resolvedDir, SNAPSHOT_FILE_NAME);
  const preferencesFile = path.join(resolvedDir, PREFERENCES_FILE_NAME);
  const legacyConfigFile = path.join(resolvedDir, LEGACY_CONFIG_FILE_NAME);
  const legacyBrowserProfileDir = path.join(resolvedDir, LEGACY_BROWSER_PROFILE_DIR);
  const legacyDownloadsDir = path.join(resolvedDir, LEGACY_DOWNLOADS_DIR);

  function readPairing() {
    const parsed = safeReadJson(pairingFile);
    if (!parsed || typeof parsed.code !== 'string' || parsed.code.length < 32) return null;
    return {
      code: parsed.code,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
    };
  }

  function writePairing(pairing) {
    atomicWriteJson(pairingFile, pairing);
    return pairing;
  }

  function ensurePairing() {
    const existing = readPairing();
    if (existing) return existing;
    return rotatePairing();
  }

  function rotatePairing() {
    const pairing = {
      code: crypto.randomBytes(32).toString('base64url'),
      createdAt: nowFn().toISOString(),
    };
    return writePairing(pairing);
  }

  function verifyPairing(candidate) {
    if (typeof candidate !== 'string' || !candidate) return false;
    const pairing = readPairing();
    if (!pairing?.code) return false;
    const providedHash = hashForCompare(candidate);
    const expectedHash = hashForCompare(pairing.code);
    return crypto.timingSafeEqual(providedHash, expectedHash);
  }

  function writeSnapshot(snapshot) {
    atomicWriteJson(snapshotFile, snapshot);
    return snapshot;
  }

  function readSnapshot() {
    const parsed = safeReadJson(snapshotFile);
    if (!parsed || !Array.isArray(parsed.events)) return null;

    // Clean legacy snapshots that still stored attendance/roll-call events.
    const events = parsed.events.filter((event) => !isAttendanceLikeTask(event));
    const removedAttendanceCount = parsed.events.length - events.length;
    const existingSkippedCount = Number.isFinite(parsed.skippedAttendanceCount)
      ? parsed.skippedAttendanceCount
      : 0;

    return {
      ...parsed,
      events,
      totalRawEvents: events.length,
      skippedAttendanceCount: existingSkippedCount + removedAttendanceCount,
      isEmptyCalendar: events.length === 0 ? true : Boolean(parsed.isEmptyCalendar),
    };
  }

  function readPreferences() {
    const parsed = safeReadJson(preferencesFile) || {};
    return {
      pollIntervalMinutes: sanitizePollInterval(parsed.pollIntervalMinutes),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  }

  function writePreferences(patch = {}) {
    const current = readPreferences();
    const next = {
      pollIntervalMinutes:
        patch.pollIntervalMinutes !== undefined
          ? sanitizePollInterval(patch.pollIntervalMinutes)
          : current.pollIntervalMinutes,
      updatedAt: nowFn().toISOString(),
    };
    atomicWriteJson(preferencesFile, next);
    return next;
  }

  function disconnect() {
    for (const filePath of [legacyConfigFile, pairingFile, snapshotFile]) {
      safeRemovePath(filePath);
    }
    for (const dirPath of [legacyBrowserProfileDir, legacyDownloadsDir]) {
      safeRemovePath(dirPath);
    }
  }

  function getPublicStatus() {
    const snapshot = readSnapshot();
    const preferences = readPreferences();
    const pairing = readPairing();
    const lastSyncedAt = snapshot?.receivedAt || null;
    const events = Array.isArray(snapshot?.events) ? snapshot.events : [];

    return {
      connected: Boolean(snapshot),
      extensionEverConnected: Boolean(snapshot),
      extensionLastSyncedAt: lastSyncedAt,
      calendarGenerationId:
        typeof snapshot?.calendarGenerationId === 'string'
          ? snapshot.calendarGenerationId
          : null,
      pairingAvailable: Boolean(pairing),
      hostLabel: null,
      pollIntervalMinutes: preferences.pollIntervalMinutes,
      lastSyncedAt,
      lastSyncStatus: snapshot ? 'ok' : 'never',
      lastSyncRoute: snapshot ? 'extension' : null,
      lastSyncRouteLabel: snapshot ? 'Ekstensi Chrome' : null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastSummary: snapshot
        ? {
            totalIncoming: events.length,
            totalRawEvents: Number.isFinite(snapshot.totalRawEvents)
              ? snapshot.totalRawEvents
              : events.length,
            inFileDuplicatesCount: Number.isFinite(snapshot.inFileDuplicatesCount)
              ? snapshot.inFileDuplicatesCount
              : 0,
            skippedAttendanceCount: Number.isFinite(snapshot.skippedAttendanceCount)
              ? snapshot.skippedAttendanceCount
              : 0,
            isEmptyCalendar: Boolean(snapshot.isEmptyCalendar),
          }
        : null,
    };
  }

  return {
    localDataDir: resolvedDir,
    pairingFile,
    snapshotFile,
    preferencesFile,
    legacyConfigFile,
    legacyBrowserProfileDir,
    legacyDownloadsDir,
    ensurePairing,
    rotatePairing,
    readPairing,
    verifyPairing,
    writeSnapshot,
    readSnapshot,
    readPreferences,
    writePreferences,
    disconnect,
    getPublicStatus,
  };
}
