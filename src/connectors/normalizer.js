import {
  LOCAL_STATUS,
  PRIORITY,
  SOURCES,
  SUBMISSION_CONFIRMATION,
  SUBMISSION_STATUS,
} from './types.js';
import { isAttendanceLikeTask } from '../utils/attendance.js';

function normalizeSubmissionConfirmation(value) {
  return value === SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED ||
    value === SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED ||
    value === SUBMISSION_CONFIRMATION.UNKNOWN
    ? value
    : SUBMISSION_CONFIRMATION.UNKNOWN;
}

function slugifyCourseId(courseName) {
  return (
    'crs-' +
    (courseName || 'umum')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  );
}

/**
 * Generates a stable local assignment ID.
 */
export function buildAssignmentId(source, externalId) {
  if (source === SOURCES.MANUAL) {
    return externalId || `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
  const safeExternal = String(externalId || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 96);
  return `${source}:${safeExternal}`;
}

/**
 * Single normalization pipeline shared by:
 * - sample Scalsa sync
 * - extension calendar snapshot merge
 * - local `.ics` calendar import
 */
export function normalizeAssignment(raw, options = {}) {
  const nowIso = options.syncedAt || new Date().toISOString();
  const source = raw.source || SOURCES.SCALSA;
  const externalId = String(raw.externalId || raw.uid || raw.id || '');
  const courseName = (raw.courseName || 'Mata Kuliah Lainnya').trim();
  const dueAt = raw.dueAt || null;

  // Calendar exports do not contain real submission status.
  // Default strictly to NOT_SUBMITTED instead of inferring `late` from deadline date.
  let submissionStatus = raw.submissionStatus || SUBMISSION_STATUS.NOT_SUBMITTED;
  if (
    !raw.submissionStatus &&
    source !== SOURCES.CALENDAR &&
    dueAt &&
    new Date(dueAt).getTime() < new Date(nowIso).getTime()
  ) {
    submissionStatus = SUBMISSION_STATUS.LATE;
  }

  return {
    id: raw.id || buildAssignmentId(source, externalId),
    source,
    externalId,
    courseId: raw.courseId || slugifyCourseId(courseName),
    courseName,
    academicTerm: raw.academicTerm || options.academicTerm || '2026/2027 Ganjil',
    calendarGenerationId:
      raw.calendarGenerationId || options.calendarGenerationId || null,
    archived: Boolean(raw.archived),
    archivedAt: raw.archivedAt || null,
    missingInLastSync: false,
    isSample: Boolean(raw.isSample ?? options.isSample ?? false),
    title: (raw.title || 'Tugas tanpa judul').trim(),
    description: (raw.description || '').trim(),
    openAt: raw.openAt || null,
    dueAt,
    url: raw.url || null,
    submissionStatus,
    submissionConfirmation: normalizeSubmissionConfirmation(raw.submissionConfirmation),
    grade: raw.grade ?? null,
    feedback: raw.feedback ?? null,
    localStatus: raw.localStatus || LOCAL_STATUS.NOT_STARTED,
    priority: raw.priority || PRIORITY.MEDIUM,
    notes: raw.notes || '',
    checklist: Array.isArray(raw.checklist)
      ? raw.checklist.map((item, idx) => ({
          id: item.id || `sub-${idx}-${Date.now()}`,
          text: String(item.text || '').trim(),
          done: Boolean(item.done),
        }))
      : [],
    hidden: Boolean(raw.hidden),
    isAttendance: Boolean(raw.isAttendance),
    updatedAt: raw.updatedAt || nowIso,
    lastSyncedAt: source === SOURCES.MANUAL ? raw.lastSyncedAt || null : nowIso,
  };
}

/**
 * Merges incoming normalized assignments from a source into existing local state.
 * Rules:
 * - Match by `source` + `externalId` (for calendar, UID is stored in `externalId`).
 * - NEVER overwrite local fields (`localStatus`, `priority`, `notes`, `checklist`, `hidden`, custom `academicTerm`).
 * - NEVER delete existing items that are missing from incoming payload; mark `missingInLastSync: true`.
 * - Tracks detailed diff summary for semester transition & sync transparency.
 */
export function mergeSyncedAssignments(existingAssignments, incomingNormalized, options = {}) {
  const {
    sourcesInScope = [SOURCES.SCALSA],
    syncedAt = new Date().toISOString(),
    skippedAttendanceCount = 0,
    inFileDuplicatesCount = 0,
    isEmptyCalendar = false,
    mode = 'sample',
    markMissing = true,
    calendarGenerationId = null,
    previousCalendarGenerationId = null,
    manageCalendarGeneration = false,
  } = options;

  // Old calendar attendance events are never kept as tasks. Manual tasks are
  // preserved even if their title resembles attendance wording.
  const sanitizedExisting = existingAssignments.filter(
    (item) => !isAttendanceLikeTask(item)
  );

  const existingCourses = new Set(
    sanitizedExisting
      .filter((a) => !a.hidden && a.courseName)
      .map((a) => a.courseName.trim().toLowerCase())
  );

  const keyFor = (item) =>
    item.source === SOURCES.CALENDAR
      ? `calendar:${item.externalId}`
      : `${item.source}:${item.externalId}`;

  const byKey = new Map();
  for (const item of sanitizedExisting) {
    byKey.set(keyFor(item), item);
  }

  const targetGenerationId =
    manageCalendarGeneration &&
    typeof calendarGenerationId === 'string' &&
    calendarGenerationId
      ? calendarGenerationId
      : null;
  const previousGenerationId =
    typeof previousCalendarGenerationId === 'string' &&
    previousCalendarGenerationId
      ? previousCalendarGenerationId
      : null;

  const incomingKeys = new Set(incomingNormalized.map(keyFor));
  let generationTransition = 'none';
  if (manageCalendarGeneration && targetGenerationId) {
    if (!previousGenerationId) {
      generationTransition = 'first_migration';
    } else if (previousGenerationId === targetGenerationId) {
      generationTransition = 'same_generation';
    } else {
      const sharesUid = sanitizedExisting.some(
        (item) =>
          item.source === SOURCES.CALENDAR &&
          item.calendarGenerationId === previousGenerationId &&
          incomingKeys.has(keyFor(item))
      );
      generationTransition =
        incomingNormalized.length > 0 && sharesUid ? 'continuation' : 'new_semester';
    }
  }

  const seenKeys = new Set();
  const newCourseSet = new Set();
  const newTasks = [];
  const deadlineChanged = [];
  let updatedCount = 0;
  let unchangedCount = 0;

  const mergedById = new Map();
  for (const item of sanitizedExisting) {
    mergedById.set(item.id, item);
  }

  for (const incoming of incomingNormalized) {
    const key = keyFor(incoming);
    seenKeys.add(key);

    const existing = byKey.get(key);

    if (!existing) {
      if (!existingCourses.has(incoming.courseName.trim().toLowerCase())) {
        newCourseSet.add(incoming.courseName);
      }
      const created =
        manageCalendarGeneration && targetGenerationId
          ? {
              ...incoming,
              calendarGenerationId: targetGenerationId,
              archived: false,
              archivedAt: null,
            }
          : incoming;
      newTasks.push({
        id: created.id,
        title: created.title,
        courseName: created.courseName,
      });
      mergedById.set(created.id, created);
      continue;
    }

    // Check deadline change
    const oldDue = existing.dueAt || null;
    const newDue = incoming.dueAt || null;
    const dueChanged = oldDue !== newDue;
    if (dueChanged) {
      deadlineChanged.push({
        id: existing.id,
        title: incoming.title,
        courseName: existing.courseName,
        oldDueAt: oldDue,
        newDueAt: newDue,
      });
    }

    const existingGenerationId = existing.calendarGenerationId || null;
    let nextArchived = existing.archived;
    let nextGenerationId = existingGenerationId;
    if (manageCalendarGeneration && targetGenerationId) {
      // A task that reappears in a newer calendar generation is reactivated
      // with its preserved local status. Manually archived tasks in the same
      // generation stay archived.
      nextArchived = existing.archived && existingGenerationId === targetGenerationId;
      nextGenerationId = targetGenerationId;
    } else if (!nextGenerationId && incoming.calendarGenerationId) {
      nextGenerationId = incoming.calendarGenerationId;
    }

    const contentChanged =
      dueChanged ||
      existing.title !== incoming.title ||
      existing.description !== incoming.description ||
      existing.courseName !== incoming.courseName ||
      existing.url !== incoming.url ||
      existing.openAt !== incoming.openAt ||
      existing.archived !== nextArchived ||
      existingGenerationId !== nextGenerationId ||
      (incoming.source === SOURCES.SCALSA &&
        (existing.submissionStatus !== incoming.submissionStatus ||
          existing.grade !== incoming.grade ||
          existing.feedback !== incoming.feedback)) ||
      existing.missingInLastSync;

    // Preserve ALL user-owned local fields!
    const merged = {
      ...existing,
      courseId: incoming.courseId,
      courseName: incoming.courseName,
      title: incoming.title,
      description: incoming.description,
      openAt: incoming.openAt,
      dueAt: incoming.dueAt,
      url: incoming.url ?? existing.url,
      submissionStatus:
        incoming.source === SOURCES.CALENDAR
          ? // Calendar files do not carry submission status: always preserve the user's local selection
            existing.submissionStatus
          : incoming.submissionStatus,
      submissionConfirmation: existing.submissionConfirmation,
      grade: incoming.grade !== null ? incoming.grade : existing.grade,
      feedback: incoming.feedback !== null ? incoming.feedback : existing.feedback,
      missingInLastSync: false,
      isSample: existing.isSample && incoming.isSample,
      // Explicitly preserved local state:
      academicTerm: existing.academicTerm,
      calendarGenerationId: nextGenerationId,
      archived: nextArchived,
      archivedAt: nextArchived ? existing.archivedAt || null : null,
      localStatus: existing.localStatus,
      priority: existing.priority,
      notes: existing.notes,
      checklist: existing.checklist,
      hidden: existing.hidden,
      lastSyncedAt: syncedAt,
      updatedAt: contentChanged ? syncedAt : existing.updatedAt,
    };

    mergedById.set(existing.id, merged);

    if (contentChanged) {
      updatedCount += 1;
    } else {
      unchangedCount += 1;
    }
  }

  // Mark items from scoped sources that were NOT seen in the latest sync.
  // Never delete them! On generation changes, old-generation tasks are
  // archived while preserving all local data.
  const missingItems = [];
  if (markMissing) {
    for (const item of sanitizedExisting) {
      const key = keyFor(item);
      if (seenKeys.has(key)) continue;
      const currentMerged = mergedById.get(item.id) || item;

      if (manageCalendarGeneration && targetGenerationId) {
        const isActiveManual = item.source === SOURCES.MANUAL && !item.archived;
        if (generationTransition === 'same_generation') {
          if (!sourcesInScope.includes(item.source)) continue;
          if (item.archived) continue;
          mergedById.set(item.id, {
            ...currentMerged,
            missingInLastSync: true,
            lastSyncedAt: syncedAt,
          });
          missingItems.push({
            id: item.id,
            title: item.title,
            courseName: item.courseName,
          });
          continue;
        }

        if (generationTransition === 'first_migration' || generationTransition === 'continuation') {
          if (isActiveManual) {
            mergedById.set(item.id, {
              ...currentMerged,
              calendarGenerationId: targetGenerationId,
            });
            continue;
          }
          if (item.source === SOURCES.CALENDAR && !item.archived) {
            mergedById.set(item.id, {
              ...currentMerged,
              archived: true,
              archivedAt: syncedAt,
              missingInLastSync: true,
              lastSyncedAt: syncedAt,
            });
            missingItems.push({
              id: item.id,
              title: item.title,
              courseName: item.courseName,
            });
          }
          continue;
        }

        if (generationTransition === 'new_semester') {
          if (isActiveManual) {
            mergedById.set(item.id, {
              ...currentMerged,
              archived: true,
              archivedAt: syncedAt,
              lastSyncedAt: syncedAt,
            });
            continue;
          }
          if (item.source === SOURCES.CALENDAR && !item.archived) {
            mergedById.set(item.id, {
              ...currentMerged,
              archived: true,
              archivedAt: syncedAt,
              missingInLastSync: true,
              lastSyncedAt: syncedAt,
            });
            missingItems.push({
              id: item.id,
              title: item.title,
              courseName: item.courseName,
            });
          }
          continue;
        }
      }

      if (!sourcesInScope.includes(item.source)) continue;
      if (item.archived) continue;
      mergedById.set(item.id, {
        ...currentMerged,
        missingInLastSync: true,
        lastSyncedAt: syncedAt,
      });
      missingItems.push({
        id: item.id,
        title: item.title,
        courseName: item.courseName,
      });
    }
  }

  const nextAssignments = Array.from(mergedById.values());

  return {
    assignments: nextAssignments,
    calendarGenerationId: targetGenerationId,
    calendarGenerationTransition: generationTransition,
    summary: {
      mode,
      syncedAt,
      newCourses: Array.from(newCourseSet),
      newTasks,
      deadlineChanged,
      missingItems,
      updatedCount,
      unchangedCount,
      skippedAttendanceCount,
      inFileDuplicatesCount,
      totalIncoming: incomingNormalized.length,
      isEmptyCalendar,
    },
  };
}
