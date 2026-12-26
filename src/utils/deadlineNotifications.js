import { LOCAL_STATUS, isSubmittedStatus } from '../connectors/types.js';
import { isAttendanceLikeTask } from './attendance.js';
import { isTaskInActiveCalendar } from './calendarGeneration.js';

export const NOTIFICATION_SCHEDULE_VERSION = 1;
export const MAX_NOTIFICATION_SCHEDULE_TASKS = 300;

export const NOTIFICATION_REMINDERS = [
  { key: 'd3', label: '3 hari sebelum', offsetMs: 3 * 24 * 60 * 60 * 1000 },
  { key: 'd1', label: '1 hari sebelum', offsetMs: 24 * 60 * 60 * 1000 },
  { key: 'h6', label: '6 jam sebelum', offsetMs: 6 * 60 * 60 * 1000 },
];

export const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  enabled: true,
  taskChanges: true,
  reminders: Object.freeze({ d3: true, d1: true, h6: true }),
});

export function sanitizeNotificationSettings(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const reminders =
    source.reminders && typeof source.reminders === 'object' && !Array.isArray(source.reminders)
      ? source.reminders
      : {};
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : true,
    taskChanges: typeof source.taskChanges === 'boolean' ? source.taskChanges : true,
    reminders: {
      d3: typeof reminders.d3 === 'boolean' ? reminders.d3 : true,
      d1: typeof reminders.d1 === 'boolean' ? reminders.d1 : true,
      h6: typeof reminders.h6 === 'boolean' ? reminders.h6 : true,
    },
  };
}

export function isTaskEligibleForDeadlineReminder(
  task,
  { activeGenerationId = '', activeTerm = '', nowMs = Date.now() } = {}
) {
  if (!task || typeof task !== 'object') return false;
  if (activeGenerationId) {
    if (!isTaskInActiveCalendar(task, activeGenerationId)) return false;
  } else if (!activeTerm || task.academicTerm !== activeTerm) {
    return false;
  }
  if (task.hidden) return false;
  if (task.archived) return false;
  if (isAttendanceLikeTask(task)) return false;
  if (isSubmittedStatus(task.submissionStatus)) return false;
  const dueMs = Date.parse(task.dueAt);
  return Number.isFinite(dueMs) && dueMs > nowMs;
}

function compactText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength);
}

export function buildDeadlineNotificationSchedule({
  assignments = [],
  settings = {},
  now = new Date(),
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = Number.isFinite(nowDate.getTime()) ? nowDate.getTime() : Date.now();
  const notificationSettings = sanitizeNotificationSettings(settings.deadlineNotifications);
  if (!notificationSettings.enabled) {
    return {
      version: NOTIFICATION_SCHEDULE_VERSION,
      settings: notificationSettings,
      tasks: [],
    };
  }

  const activeGenerationId =
    typeof settings.currentCalendarGenerationId === 'string'
      ? settings.currentCalendarGenerationId
      : '';
  const activeTerm = typeof settings.activeTerm === 'string' ? settings.activeTerm : '';

  const tasks = [];
  for (const task of Array.isArray(assignments) ? assignments : []) {
    if (
      !isTaskEligibleForDeadlineReminder(task, {
        activeGenerationId,
        activeTerm,
        nowMs,
      })
    ) {
      continue;
    }
    const id = compactText(task.id, 160);
    const title = compactText(task.title, 200);
    const courseName = compactText(task.courseName, 120);
    const dueMs = Date.parse(task.dueAt);
    if (!id || !title || !courseName || !Number.isFinite(dueMs)) continue;
    tasks.push({
      id,
      title,
      courseName,
      dueAt: new Date(dueMs).toISOString(),
      doneLocally: task.localStatus === LOCAL_STATUS.DONE,
      _dueMs: dueMs,
    });
  }

  tasks.sort((a, b) => a._dueMs - b._dueMs || a.id.localeCompare(b.id));
  const compactTasks = tasks.slice(0, MAX_NOTIFICATION_SCHEDULE_TASKS).map((task) => ({
    id: task.id,
    title: task.title,
    courseName: task.courseName,
    dueAt: task.dueAt,
    doneLocally: task.doneLocally,
  }));

  return {
    version: NOTIFICATION_SCHEDULE_VERSION,
    settings: notificationSettings,
    tasks: compactTasks,
  };
}
