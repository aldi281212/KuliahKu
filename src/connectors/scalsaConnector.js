import { parseIcsText } from './icsParser.js';
import { mergeSyncedAssignments, normalizeAssignment } from './normalizer.js';
import { buildSampleRawAssignments } from './sampleData.js';
import {
  ERROR_CODES,
  SOURCES,
  ScalsaConnectorError,
} from './types.js';
import { isAttendanceLikeTask } from '../utils/attendance.js';
import { resolveSnapshotGenerationId } from '../utils/calendarGeneration.js';

export const CALENDAR_POLL_INTERVAL_OPTIONS = [15, 30, 60];

export async function syncScalsa({
  existingAssignments = [],
  academicTerm = '2026/2027 Ganjil',
  currentCalendarGenerationId = null,
  now = new Date(),
  markMissing = true,
} = {}) {
  const syncedAt = now.toISOString();
  const rawPayload = buildSampleRawAssignments(now);

  const normalizedIncoming = rawPayload.map((raw) =>
    normalizeAssignment(raw, {
      syncedAt,
      academicTerm: raw.academicTerm || academicTerm,
      calendarGenerationId: raw.calendarGenerationId || currentCalendarGenerationId || null,
      isSample: true,
    })
  );

  const { assignments, summary } = mergeSyncedAssignments(
    existingAssignments,
    normalizedIncoming,
    {
      sourcesInScope: [SOURCES.SCALSA],
      syncedAt,
      mode: 'sample',
      markMissing,
    }
  );

  return {
    mode: 'sample',
    connected: false,
    syncedAt,
    message:
      'Sinkronisasi contoh selesai. Koneksi Scalsa asli belum diaktifkan, sehingga data berlabel "Data contoh" dan bukan berasal dari akun Anda.',
    assignments,
    summary,
  };
}

export async function importCalendarFile(
  file,
  {
    existingAssignments = [],
    academicTerm = '2026/2027 Ganjil',
    currentCalendarGenerationId = null,
    markMissing = true,
    now = new Date(),
  } = {}
) {
  if (!file) {
    throw new ScalsaConnectorError(
      ERROR_CODES.EMPTY_FILE,
      'Belum ada file .ics yang dipilih.'
    );
  }

  const fileName = file.name || '';
  if (fileName && !fileName.toLowerCase().endsWith('.ics')) {
    throw new ScalsaConnectorError(
      ERROR_CODES.INVALID_ICS_FILE,
      `File "${fileName}" bukan file kalender .ics. Ekspor ulang kalender Scalsa dengan ekstensi .ics.`
    );
  }

  const rawText = await file.text();
  return importCalendarText(rawText, {
    fileName,
    existingAssignments,
    academicTerm,
    currentCalendarGenerationId,
    markMissing,
    now,
  });
}

export function importCalendarText(
  rawText,
  {
    fileName = 'kalender.ics',
    existingAssignments = [],
    academicTerm = '2026/2027 Ganjil',
    currentCalendarGenerationId = null,
    markMissing = true,
    now = new Date(),
  } = {}
) {
  const syncedAt = now.toISOString();
  const parsed = parseIcsText(rawText);

  const skippedAttendanceCount = Number.isFinite(parsed.skippedAttendanceCount)
    ? parsed.skippedAttendanceCount
    : 0;
  let inFileDuplicatesCount = 0;
  const dedupedByUid = new Map();

  for (const event of parsed.events) {
    if (dedupedByUid.has(event.uid)) {
      inFileDuplicatesCount += 1;
    }
    dedupedByUid.set(event.uid, event);
  }

  const candidateEvents = Array.from(dedupedByUid.values());

  const normalizedIncoming = candidateEvents.map((event) =>
    normalizeAssignment(
      {
        source: SOURCES.CALENDAR,
        externalId: event.uid,
        courseName: event.courseName,
        academicTerm,
        calendarGenerationId: currentCalendarGenerationId || null,
        archived: false,
        isSample: false,
        title: event.title,
        description: event.description,
        openAt: null,
        dueAt: event.dueAt,
        url: event.url,
        isAttendance: false,
      },
      {
        syncedAt,
        academicTerm,
        calendarGenerationId: currentCalendarGenerationId || null,
        isSample: false,
      }
    )
  );

  const { assignments, summary } = mergeSyncedAssignments(
    existingAssignments,
    normalizedIncoming,
    {
      sourcesInScope: [SOURCES.CALENDAR],
      syncedAt,
      skippedAttendanceCount,
      inFileDuplicatesCount,
      isEmptyCalendar: parsed.isEmptyCalendar,
      mode: 'calendar_file',
      markMissing,
    }
  );

  const duplicateNote =
    inFileDuplicatesCount > 0
      ? `, ${inFileDuplicatesCount} UID duplikat dalam file digabung`
      : '';

  const message = parsed.isEmptyCalendar
    ? 'File kalender valid, tetapi belum ada event tugas. Hal ini normal di awal semester: tugas baru muncul setelah Anda terdaftar di mata kuliah dan dosen membuat aktivitas dengan tanggal/deadline.'
    : `Impor "${fileName}" selesai. ${summary.newTasks.length} tugas baru, ${summary.updatedCount} diperbarui, ${summary.unchangedCount} tetap${duplicateNote}.`;

  return {
    mode: 'calendar_file',
    fileName,
    syncedAt,
    message,
    assignments,
    summary,
  };
}

async function callLocalApi(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new ScalsaConnectorError(
      'BACKEND_UNAVAILABLE',
      'Backend lokal KuliahKu tidak aktif. Jalankan "npm.cmd run dev" untuk mengaktifkan sinkronisasi melalui ekstensi Chrome.'
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new ScalsaConnectorError(
      data?.errorCode || `HTTP_${response.status}`,
      data?.errorMessage || `Permintaan ke backend lokal gagal (HTTP ${response.status}).`,
      { status: data?.status || null }
    );
  }

  return data;
}

export async function getCalendarConnectionStatus() {
  return callLocalApi('/api/calendar/status', { method: 'GET' });
}

export async function getExtensionPairingCode() {
  return callLocalApi('/api/calendar/pairing', { method: 'GET' });
}

export async function rotateExtensionPairingCode() {
  return callLocalApi('/api/calendar/pairing/rotate', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function fetchExtensionSnapshot() {
  const payload = await callLocalApi('/api/calendar/snapshot', { method: 'GET' });
  return payload?.snapshot || null;
}

export async function updateCalendarPreferences({ pollIntervalMinutes }) {
  return callLocalApi('/api/calendar/preferences', {
    method: 'PATCH',
    body: JSON.stringify({ pollIntervalMinutes }),
  });
}

export async function disconnectCalendarUrl() {
  return callLocalApi('/api/calendar/config', { method: 'DELETE' });
}

/**
 * Applies the latest normalized extension snapshot through the exact same
 * merge pipeline used by .ics import: UID dedupe, deadline change detection,
 * attendance discard, missing items marking, and preservation of local fields.
 */
export function syncFromExtensionSnapshot(
  snapshot,
  {
    existingAssignments = [],
    academicTerm = '2026/2027 Ganjil',
    currentCalendarGenerationId = null,
    markMissing = true,
  } = {}
) {
  if (!snapshot || !Array.isArray(snapshot.events)) {
    throw new ScalsaConnectorError(
      'INVALID_SNAPSHOT',
      'Snapshot ekstensi belum tersedia di backend lokal.'
    );
  }

  const syncedAt = snapshot.receivedAt || snapshot.syncedAt || new Date().toISOString();
  const calendarGenerationId = resolveSnapshotGenerationId(snapshot);
  let skippedAttendanceCount = Number.isFinite(snapshot.skippedAttendanceCount)
    ? snapshot.skippedAttendanceCount
    : 0;
  let extraDuplicateCount = 0;
  const dedupedByExternalId = new Map();

  for (const rawEvent of snapshot.events) {
    if (!rawEvent || typeof rawEvent !== 'object') continue;
    const candidate = {
      ...rawEvent,
      source: SOURCES.CALENDAR,
      title: rawEvent.title || rawEvent.rawSummary || rawEvent.summary || '',
    };
    if (isAttendanceLikeTask(candidate)) {
      skippedAttendanceCount += 1;
      continue;
    }
    const externalId = String(rawEvent.externalId || rawEvent.id || '').trim();
    const key = externalId || `${rawEvent.title || ''}|${rawEvent.dueAt || ''}`;
    if (dedupedByExternalId.has(key)) {
      extraDuplicateCount += 1;
    }
    dedupedByExternalId.set(key, rawEvent);
  }

  const incoming = Array.from(dedupedByExternalId.values()).map((event) =>
    normalizeAssignment(
      {
        ...event,
        source: SOURCES.CALENDAR,
        academicTerm,
        calendarGenerationId,
        isSample: false,
        isAttendance: false,
      },
      { syncedAt, academicTerm, calendarGenerationId, isSample: false }
    )
  );

  const inFileDuplicatesCount =
    (Number.isFinite(snapshot.inFileDuplicatesCount) ? snapshot.inFileDuplicatesCount : 0) +
    extraDuplicateCount;

  const isEmptyCalendar =
    Boolean(snapshot.isEmptyCalendar) || dedupedByExternalId.size === 0;

  const {
    assignments,
    summary,
    calendarGenerationId: activeGenerationId,
    calendarGenerationTransition,
  } = mergeSyncedAssignments(existingAssignments, incoming, {
    sourcesInScope: [SOURCES.CALENDAR],
    syncedAt,
    skippedAttendanceCount,
    inFileDuplicatesCount,
    isEmptyCalendar,
    mode: 'extension',
    markMissing,
    calendarGenerationId,
    previousCalendarGenerationId: currentCalendarGenerationId || null,
    manageCalendarGeneration: true,
  });

  const duplicateNote =
    inFileDuplicatesCount > 0
      ? `, ${inFileDuplicatesCount} UID duplikat digabung`
      : '';

  const message = isEmptyCalendar
    ? 'Sinkronisasi berhasil: kalender kosong (normal di awal semester).'
    : `Sinkronisasi melalui Ekstensi Chrome selesai. ${summary.newTasks.length} tugas baru, ${summary.updatedCount} diperbarui, ${summary.unchangedCount} tetap${duplicateNote}.`;

  return {
    mode: 'extension',
    syncedAt,
    calendarGenerationId: activeGenerationId || calendarGenerationId,
    calendarGenerationTransition: calendarGenerationTransition || 'none',
    assignments,
    summary,
    message,
  };
}
