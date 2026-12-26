import { isAttendanceLikeTask } from '../src/utils/attendance.js';

export const MAX_CHANGE_DETAILS = 100;

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function canonicalDueAt(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function eventIdentity(event) {
  if (!event || typeof event !== 'object') return null;
  const externalId = typeof event.externalId === 'string' ? event.externalId.trim() : '';
  if (externalId) return `uid:${externalId}`;
  const uid = typeof event.uid === 'string' ? event.uid.trim() : '';
  if (uid) return `uid:${uid}`;
  const id = typeof event.id === 'string' ? event.id.trim() : '';
  if (id) return `id:${id}`;
  return null;
}

function emptySummary(baseline) {
  return {
    baseline,
    newTasksCount: 0,
    deadlineChangedCount: 0,
    totalChanges: 0,
    newTasks: [],
    deadlineChanges: [],
  };
}

/**
 * Compares the previous stored calendar snapshot with the freshly built one.
 * Only non-attendance calendar tasks are compared, identified by stable
 * calendar UID/externalId. The first sync (no previous snapshot) is a baseline
 * and never reports existing tasks as new. Output contains only safe fields:
 * change type, title, course name, and old/new deadline.
 */
export function buildTaskChangeSummary(previousSnapshot, nextSnapshot) {
  const hasPrevious = Boolean(previousSnapshot) && Array.isArray(previousSnapshot.events);
  if (!hasPrevious) return emptySummary(true);

  const previousByKey = new Map();
  for (const event of previousSnapshot.events) {
    if (!event || typeof event !== 'object') continue;
    if (isAttendanceLikeTask(event)) continue;
    const key = eventIdentity(event);
    if (!key) continue;
    previousByKey.set(key, event);
  }

  const nextEvents = Array.isArray(nextSnapshot?.events) ? nextSnapshot.events : [];
  const newTasks = [];
  const deadlineChanges = [];
  let newTasksCount = 0;
  let deadlineChangedCount = 0;

  for (const event of nextEvents) {
    if (!event || typeof event !== 'object') continue;
    if (isAttendanceLikeTask(event)) continue;
    const key = eventIdentity(event);
    if (!key) continue;

    const title = cleanText(event.title, 200) || 'Tugas tanpa judul';
    const courseName = cleanText(event.courseName, 120) || 'Mata Kuliah Lainnya';
    const previous = previousByKey.get(key);

    if (!previous) {
      newTasksCount += 1;
      if (newTasks.length < MAX_CHANGE_DETAILS) {
        newTasks.push({
          type: 'new',
          title,
          courseName,
          dueAt: canonicalDueAt(event.dueAt),
        });
      }
      continue;
    }

    const oldDueAt = canonicalDueAt(previous.dueAt);
    const newDueAt = canonicalDueAt(event.dueAt);
    if (oldDueAt !== newDueAt) {
      deadlineChangedCount += 1;
      if (deadlineChanges.length < MAX_CHANGE_DETAILS) {
        deadlineChanges.push({
          type: 'deadline_changed',
          title,
          courseName,
          oldDueAt,
          newDueAt,
        });
      }
    }
  }

  return {
    baseline: false,
    newTasksCount,
    deadlineChangedCount,
    totalChanges: newTasksCount + deadlineChangedCount,
    newTasks,
    deadlineChanges,
  };
}
