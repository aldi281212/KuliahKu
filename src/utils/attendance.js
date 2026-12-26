import { SOURCES } from '../connectors/types.js';

export const ATTENDANCE_PATTERN =
  /\b(daftar\s+hadir|kehadiran|absensi|presensi|attendance|roll\s+call)\b/i;

/**
 * Detects whether calendar event text describes an attendance/roll-call event.
 * Used by the .ics parser and legacy data cleanup so attendance events are
 * always discarded from KuliahKu tasks.
 */
export function detectAttendanceEvent({ summary, description, categories } = {}) {
  const combined = `${summary || ''} ${categories || ''} ${description || ''}`;
  return ATTENDANCE_PATTERN.test(combined);
}

/**
 * Returns true only for legacy non-manual calendar records that are clearly
 * attendance events. Manual user tasks are intentionally preserved even when
 * their title resembles attendance wording.
 */
export function isAttendanceLikeTask(task) {
  if (!task || typeof task !== 'object') return false;
  if (task.source === SOURCES.MANUAL) return false;
  if (task.isAttendance === true) return true;
  if (task.source !== SOURCES.CALENDAR) return false;

  const categories = [
    task.courseName,
    ...(Array.isArray(task.categories) ? task.categories : []),
  ]
    .filter(Boolean)
    .join(' ');

  return detectAttendanceEvent({
    summary: task.title || task.rawSummary || task.summary || '',
    description: task.description || '',
    categories,
  });
}
