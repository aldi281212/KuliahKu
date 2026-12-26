import { isAttendanceLikeTask } from './attendance.js';

export const CALENDAR_GENERATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const LEGACY_CALENDAR_GENERATION_ID = 'legacy-calendar';

export function isValidCalendarGenerationId(value) {
  return typeof value === 'string' && CALENDAR_GENERATION_ID_PATTERN.test(value);
}

/**
 * Legacy snapshots created before calendarGenerationId existed remain readable.
 * They map to one stable legacy generation so migration runs once and is
 * idempotent on reloads.
 */
export function resolveSnapshotGenerationId(snapshot) {
  const candidate = snapshot?.calendarGenerationId;
  if (isValidCalendarGenerationId(candidate)) return candidate;
  return LEGACY_CALENDAR_GENERATION_ID;
}

/**
 * Active calendar = non-archived, non-attendance tasks belonging to the latest
 * synced calendar generation. Before the first generation exists (fresh sample
 * data or pre-migration local data), non-archived tasks are treated as active.
 */
export function isTaskInActiveCalendar(task, activeGenerationId) {
  if (!task || isAttendanceLikeTask(task)) return false;
  if (task.archived) return false;
  if (!activeGenerationId) return true;
  return task.calendarGenerationId === activeGenerationId;
}

/**
 * Archive view includes archived tasks and tasks explicitly tagged with an
 * older calendar generation.
 */
export function isTaskInCalendarArchive(task, activeGenerationId) {
  if (!task || isAttendanceLikeTask(task)) return false;
  if (task.archived) return true;
  if (
    activeGenerationId &&
    typeof task.calendarGenerationId === 'string' &&
    task.calendarGenerationId.length > 0 &&
    task.calendarGenerationId !== activeGenerationId
  ) {
    return true;
  }
  return false;
}

export function taskMatchesCalendarScope(task, scope, activeGenerationId) {
  if (scope === 'archive') return isTaskInCalendarArchive(task, activeGenerationId);
  return isTaskInActiveCalendar(task, activeGenerationId);
}
