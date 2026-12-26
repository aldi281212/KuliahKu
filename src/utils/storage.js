import { normalizeAssignment } from '../connectors/normalizer';
import {
  DEFAULT_ACTIVE_TERM,
  SAMPLE_ARCHIVED_TERM,
  buildSampleRawAssignments,
} from '../connectors/sampleData';
import { isAttendanceLikeTask } from './attendance.js';
import { sanitizeNotificationSettings } from './deadlineNotifications.js';

export const STORAGE_KEY = 'kuliahku_state_v1';

/**
 * Drops legacy calendar attendance events while leaving manual tasks and all
 * other task data untouched.
 */
export function sanitizeLoadedAssignments(assignments) {
  if (!Array.isArray(assignments)) return [];
  return assignments.filter((task) => !isAttendanceLikeTask(task));
}

function sanitizeGenerationId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9._:-]{1,128}$/.test(trimmed) ? trimmed : null;
}

/**
 * Only non-sensitive local application preferences and task records
 * are stored in localStorage. NEVER store passwords, tokens, cookies,
 * or private calendar URLs here.
 */
export function sanitizeSettingsForStorage(settings = {}) {
  return {
    activeTerm: settings.activeTerm || DEFAULT_ACTIVE_TERM,
    knownTerms: Array.isArray(settings.knownTerms) && settings.knownTerms.length > 0
      ? settings.knownTerms
      : [DEFAULT_ACTIVE_TERM, SAMPLE_ARCHIVED_TERM],
    currentCalendarGenerationId: sanitizeGenerationId(settings.currentCalendarGenerationId),
    calendarGenerationStartedAt:
      typeof settings.calendarGenerationStartedAt === 'string'
        ? settings.calendarGenerationStartedAt
        : null,
    calendarPollIntervalMinutes: [15, 30, 60].includes(settings.calendarPollIntervalMinutes)
      ? settings.calendarPollIntervalMinutes
      : 30,
    lastSyncedAt: settings.lastSyncedAt || null,
    lastSyncMode: settings.lastSyncMode || 'sample',
    lastImportAt: settings.lastImportAt || null,
    lastImportFileName: settings.lastImportFileName || null,
    sampleDismissed: Boolean(settings.sampleDismissed),
    lastSyncSummary: settings.lastSyncSummary || null,
    deadlineNotifications: sanitizeNotificationSettings(settings.deadlineNotifications),
  };
}

export function createInitialState(now = new Date()) {
  const syncedAt = now.toISOString();
  const sampleRaw = buildSampleRawAssignments(now);
  const assignments = sampleRaw.map((raw) =>
    normalizeAssignment(raw, {
      syncedAt,
      academicTerm: raw.academicTerm || DEFAULT_ACTIVE_TERM,
      isSample: true,
    })
  );

  return {
    version: 1,
    assignments,
    settings: sanitizeSettingsForStorage({
      activeTerm: DEFAULT_ACTIVE_TERM,
      knownTerms: [DEFAULT_ACTIVE_TERM, SAMPLE_ARCHIVED_TERM],
      currentCalendarGenerationId: null,
      calendarGenerationStartedAt: null,
      calendarPollIntervalMinutes: 30,
      lastSyncedAt: syncedAt,
      lastSyncMode: 'sample',
      lastImportAt: null,
      lastImportFileName: null,
      sampleDismissed: false,
      lastSyncSummary: null,
    }),
  };
}

export function loadState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createInitialState();
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.assignments)) {
      return createInitialState();
    }
    return {
      version: 1,
      assignments: sanitizeLoadedAssignments(parsed.assignments),
      settings: sanitizeSettingsForStorage(parsed.settings),
    };
  } catch {
    return createInitialState();
  }
}

export function saveState(state) {
  try {
    const safePayload = {
      version: 1,
      assignments: sanitizeLoadedAssignments(state.assignments),
      settings: sanitizeSettingsForStorage(state.settings),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safePayload));
    return true;
  } catch {
    return false;
  }
}
