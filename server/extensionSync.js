import { parseIcsText } from '../src/connectors/icsParser.js';
import { normalizeAssignment } from '../src/connectors/normalizer.js';
import { SOURCES } from '../src/connectors/types.js';

export const MAX_EXTENSION_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
export const ACCEPTED_ICS_CONTENT_TYPES = ['text/calendar', 'text/plain', 'application/ics'];
export const CALENDAR_GENERATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidCalendarGenerationId(value) {
  return typeof value === 'string' && CALENDAR_GENERATION_ID_PATTERN.test(value);
}

export class ExtensionSyncValidationError extends Error {
  constructor(code = 'INVALID_ICS_FILE', httpStatus = 400) {
    const safeMessage =
      code === 'EMPTY_CALENDAR_BODY'
        ? 'Isi kalender kosong.'
        : code === 'INVALID_CALENDAR_GENERATION_ID'
          ? 'ID generasi kalender tidak valid.'
          : 'Isi permintaan bukan file iCalendar yang valid.';
    super(safeMessage);
    this.name = 'ExtensionSyncValidationError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function validateCalendarGenerationId(value) {
  if (!isValidCalendarGenerationId(value)) {
    throw new ExtensionSyncValidationError('INVALID_CALENDAR_GENERATION_ID', 400);
  }
  return value;
}

/**
 * Validates raw iCalendar text and builds the normalized snapshot stored in
 * .kuliahku-local/extension-snapshot.json. Uses the exact same parser and
 * normalizer pipeline as manual .ics import. No calendar URL/token is stored.
 */
export function buildExtensionSnapshot(
  rawIcs,
  { now = new Date(), calendarGenerationId } = {}
) {
  if (typeof rawIcs !== 'string' || !rawIcs.trim()) {
    throw new ExtensionSyncValidationError('EMPTY_CALENDAR_BODY', 400);
  }
  if (calendarGenerationId !== undefined && calendarGenerationId !== null) {
    validateCalendarGenerationId(calendarGenerationId);
  }

  let parsed;
  try {
    parsed = parseIcsText(rawIcs);
  } catch {
    throw new ExtensionSyncValidationError('INVALID_ICS_FILE', 400);
  }

  const receivedAt = now.toISOString();
  const dedupedByUid = new Map();
  let inFileDuplicatesCount = 0;

  for (const event of parsed.events) {
    if (dedupedByUid.has(event.uid)) {
      inFileDuplicatesCount += 1;
    }
    dedupedByUid.set(event.uid, event);
  }

  const events = Array.from(dedupedByUid.values()).map((event) =>
    normalizeAssignment(
      {
        source: SOURCES.CALENDAR,
        externalId: event.uid,
        courseName: event.courseName,
        archived: false,
        isSample: false,
        title: event.title,
        description: event.description,
        openAt: null,
        dueAt: event.dueAt,
        url: event.url,
        isAttendance: false,
      },
      { syncedAt: receivedAt, isSample: false }
    )
  );

  return {
    version: 1,
    ...(typeof calendarGenerationId === 'string' ? { calendarGenerationId } : {}),
    receivedAt,
    syncedAt: receivedAt,
    totalRawEvents: parsed.events.length,
    skippedAttendanceCount: Number.isFinite(parsed.skippedAttendanceCount)
      ? parsed.skippedAttendanceCount
      : 0,
    inFileDuplicatesCount,
    isEmptyCalendar: parsed.isEmptyCalendar,
    events,
  };
}
