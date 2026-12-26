export const NOTIFICATION_SCHEDULE_VERSION = 1;
export const NOTIFICATION_SCHEDULE_STORAGE_KEY = 'notificationSchedule';
export const NOTIFICATION_HISTORY_STORAGE_KEY = 'notificationHistory';
export const NOTIFICATION_SCHEDULE_UPDATED_STORAGE_KEY = 'notificationScheduleUpdatedAt';
export const NOTIFICATION_ALARM_NAME = 'kuliahku-deadline-reminders';
export const NOTIFICATION_CHANNEL = 'kuliahku-extension-v1';
export const ALLOWED_APP_ORIGIN = 'http://127.0.0.1:5173';
export const ALLOWED_APP_URL = 'http://127.0.0.1:5173/';
export const NOTIFICATION_ID_PREFIX = 'kuliahku-deadline-';
export const TEST_NOTIFICATION_ID_PREFIX = 'kuliahku-test-';
export const TASK_CHANGE_NOTIFICATION_ID_PREFIX = 'kuliahku-task-change-';
export const NOTIFICATION_TITLE = 'Deadline KuliahKu';
export const TEST_NOTIFICATION_BODY =
  'Notifikasi tes KuliahKu muncul. Pengingat deadline bekerja selama Chrome berjalan; tab KuliahKu boleh ditutup.';

export const MAX_SCHEDULE_TASKS = 300;
export const MAX_CHANGE_DETAILS = 100;
export const MAX_SCHEDULE_PAYLOAD_BYTES = 256 * 1024;
export const HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const HISTORY_MAX_ENTRIES = 500;

export const REMINDER_TYPES = Object.freeze(['d3', 'd1', 'h6']);
export const REMINDER_OFFSETS_MS = Object.freeze({
  d3: 3 * 24 * 60 * 60 * 1000,
  d1: 24 * 60 * 60 * 1000,
  h6: 6 * 60 * 60 * 1000,
});

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const SCHEDULE_KEYS = ['version', 'settings', 'tasks'];
const SETTINGS_KEYS = ['enabled', 'reminders', 'taskChanges'];
const TASK_KEYS = ['id', 'title', 'courseName', 'dueAt', 'doneLocally'];
const SENSITIVE_KEY_HINTS = [
  'calendarurl',
  'calendarlink',
  'authtoken',
  'token',
  'pairing',
  'password',
  'secret',
  'note',
  'checklist',
  'cookie',
  'authorization',
  'url',
];

const wibDateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const wibClockFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const wibDateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const wibLongDateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function keyError(key, allowedKeys) {
  if (allowedKeys.includes(key)) return null;
  const normalized = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
  const sensitive = SENSITIVE_KEY_HINTS.some((hint) => normalized.includes(hint));
  return {
    ok: false,
    code: sensitive ? 'SENSITIVE_FIELD_REJECTED' : 'UNKNOWN_FIELD_REJECTED',
    message: sensitive
      ? 'Payload notifikasi memuat field sensitif yang tidak diizinkan.'
      : 'Payload notifikasi memuat field yang tidak dikenal.',
  };
}

function validateKeySet(object, allowedKeys) {
  for (const key of Object.keys(object)) {
    const error = keyError(key, allowedKeys);
    if (error) return error;
  }
  return { ok: true };
}

function validateText(value, { maxLength, label }) {
  if (typeof value !== 'string') {
    return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: `${label} harus berupa teks.` };
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || CONTROL_CHARS.test(trimmed)) {
    return {
      ok: false,
      code: 'INVALID_NOTIFICATION_PAYLOAD',
      message: `${label} tidak valid atau melebihi batas panjang.`,
    };
  }
  return { ok: true, value: trimmed };
}

export function sanitizeNotificationSettings(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Pengaturan notifikasi tidak valid.' };
  }
  const keyCheck = validateKeySet(raw, SETTINGS_KEYS);
  if (!keyCheck.ok) return keyCheck;
  if (typeof raw.enabled !== 'boolean') {
    return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Sakelar notifikasi tidak valid.' };
  }
  if (!isPlainObject(raw.reminders)) {
    return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Pilihan pengingat tidak valid.' };
  }
  const reminderKeys = validateKeySet(raw.reminders, REMINDER_TYPES);
  if (!reminderKeys.ok) return reminderKeys;
  const reminders = {};
  for (const type of REMINDER_TYPES) {
    if (typeof raw.reminders[type] !== 'boolean') {
      return {
        ok: false,
        code: 'INVALID_NOTIFICATION_PAYLOAD',
        message: 'Pilihan pengingat harus bernilai boolean.',
      };
    }
    reminders[type] = raw.reminders[type];
  }
  if (raw.taskChanges !== undefined && typeof raw.taskChanges !== 'boolean') {
    return {
      ok: false,
      code: 'INVALID_NOTIFICATION_PAYLOAD',
      message: 'Sakelar notifikasi tugas baru tidak valid.',
    };
  }
  return {
    ok: true,
    settings: {
      enabled: raw.enabled,
      reminders,
      taskChanges: raw.taskChanges !== false,
    },
  };
}

export function sanitizeNotificationSchedule(raw, { nowMs = Date.now() } = {}) {
  if (!isPlainObject(raw)) {
    return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Jadwal notifikasi tidak valid.' };
  }
  const topKeys = validateKeySet(raw, SCHEDULE_KEYS);
  if (!topKeys.ok) return topKeys;
  if (raw.version !== NOTIFICATION_SCHEDULE_VERSION) {
    return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Versi jadwal notifikasi tidak didukung.' };
  }
  const settingsResult = sanitizeNotificationSettings(raw.settings);
  if (!settingsResult.ok) return settingsResult;
  if (!Array.isArray(raw.tasks)) {
    return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Daftar tugas notifikasi tidak valid.' };
  }
  if (raw.tasks.length > MAX_SCHEDULE_TASKS) {
    return { ok: false, code: 'NOTIFICATION_PAYLOAD_TOO_LARGE', message: 'Jumlah tugas notifikasi terlalu banyak.' };
  }

  const seenIds = new Set();
  const tasks = [];
  for (const item of raw.tasks) {
    if (!isPlainObject(item)) {
      return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Data tugas notifikasi tidak valid.' };
    }
    const itemKeys = validateKeySet(item, TASK_KEYS);
    if (!itemKeys.ok) return itemKeys;

    const idResult = validateText(item.id, { maxLength: 160, label: 'ID tugas' });
    if (!idResult.ok) return idResult;
    const titleResult = validateText(item.title, { maxLength: 200, label: 'Judul tugas' });
    if (!titleResult.ok) return titleResult;
    const courseResult = validateText(item.courseName, { maxLength: 120, label: 'Mata kuliah' });
    if (!courseResult.ok) return courseResult;
    if (typeof item.dueAt !== 'string' || item.dueAt.length > 64 || CONTROL_CHARS.test(item.dueAt)) {
      return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Deadline tugas tidak valid.' };
    }
    const dueMs = Date.parse(item.dueAt);
    if (!Number.isFinite(dueMs)) {
      return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Deadline tugas tidak valid.' };
    }
    if (typeof item.doneLocally !== 'boolean') {
      return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Status lokal tugas tidak valid.' };
    }
    if (seenIds.has(idResult.value)) {
      return { ok: false, code: 'INVALID_NOTIFICATION_PAYLOAD', message: 'ID tugas notifikasi duplikat.' };
    }
    seenIds.add(idResult.value);

    // Deadline yang sudah lewat tidak boleh dijadwalkan ulang.
    if (dueMs <= nowMs) continue;
    tasks.push({
      id: idResult.value,
      title: titleResult.value,
      courseName: courseResult.value,
      dueAt: new Date(dueMs).toISOString(),
      doneLocally: item.doneLocally,
    });
  }

  return {
    ok: true,
    schedule: {
      version: NOTIFICATION_SCHEDULE_VERSION,
      settings: settingsResult.settings,
      tasks,
    },
  };
}

export function buildReminderKey(taskId, reminderType, dueAtIso) {
  return JSON.stringify([String(taskId), String(reminderType), String(dueAtIso)]);
}

export function buildReminderInstances(schedule, { nowMs = Date.now() } = {}) {
  if (!schedule || !schedule.settings?.enabled) return [];
  const tasks = Array.isArray(schedule.tasks) ? schedule.tasks : [];
  const instances = [];
  for (const task of tasks) {
    const dueMs = Date.parse(task?.dueAt);
    if (!Number.isFinite(dueMs) || dueMs <= nowMs) continue;
    for (const reminderType of REMINDER_TYPES) {
      if (!schedule.settings.reminders?.[reminderType]) continue;
      const triggerAtMs = dueMs - REMINDER_OFFSETS_MS[reminderType];
      instances.push({
        key: buildReminderKey(task.id, reminderType, task.dueAt),
        taskId: task.id,
        reminderType,
        title: task.title,
        courseName: task.courseName,
        dueAt: task.dueAt,
        dueAtMs: dueMs,
        triggerAtMs,
        triggerAt: new Date(triggerAtMs).toISOString(),
        doneLocally: Boolean(task.doneLocally),
      });
    }
  }
  return instances;
}

export function getDueReminders(schedule, history, nowMs = Date.now()) {
  const sent = isPlainObject(history) ? history : {};
  const instances = buildReminderInstances(schedule, { nowMs });
  const due = [];
  const upcoming = [];
  for (const instance of instances) {
    if (sent[instance.key]) continue;
    if (instance.triggerAtMs <= nowMs) due.push(instance);
    else upcoming.push(instance);
  }
  due.sort((a, b) => a.dueAtMs - b.dueAtMs || a.key.localeCompare(b.key));
  const nextTriggerAtMs = upcoming.length
    ? Math.min(...upcoming.map((instance) => instance.triggerAtMs))
    : null;
  return { due, upcoming, nextTriggerAtMs };
}

export function groupDueReminders(due) {
  const byTask = new Map();
  for (const item of Array.isArray(due) ? due : []) {
    const existing = byTask.get(item.taskId);
    if (!existing) {
      byTask.set(item.taskId, { taskId: item.taskId, keys: [item.key], display: item });
      continue;
    }
    existing.keys.push(item.key);
    if (item.triggerAtMs > existing.display.triggerAtMs) {
      existing.display = item;
    }
  }
  return [...byTask.values()];
}

function getWibDateKey(ms) {
  return wibDateKeyFormatter.format(new Date(ms));
}

export function formatWibClock(ms) {
  const raw = wibClockFormatter.format(new Date(ms));
  return raw.replace(/[:.]/g, '.');
}

export function formatRelativeWibDay(dueMs, nowMs) {
  const dueKey = getWibDateKey(dueMs);
  const nowKey = getWibDateKey(nowMs);
  if (dueKey === nowKey) return 'hari ini';
  if (dueKey === getWibDateKey(nowMs + 24 * 60 * 60 * 1000)) return 'besok';
  return `pada ${wibDateFormatter.format(new Date(dueMs))}`;
}

export function formatDeadlineNotification(candidate, nowMs = Date.now()) {
  const when = formatRelativeWibDay(candidate.dueAtMs, nowMs);
  const clock = formatWibClock(candidate.dueAtMs);
  const taskLabel = `${candidate.title} (${candidate.courseName})`;
  if (candidate.doneLocally) {
    return {
      title: NOTIFICATION_TITLE,
      message: `Sudah dikerjakan, tetapi belum ditandai terkirim di Scalsa. ${taskLabel} — deadline ${when} pukul ${clock} WIB.`,
    };
  }
  return {
    title: NOTIFICATION_TITLE,
    message: `Deadline ${taskLabel} ${when} pukul ${clock} WIB.`,
  };
}

export function formatNotificationBatch(entries, nowMs = Date.now()) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  if (entries.length === 1) {
    return formatDeadlineNotification(entries[0].display, nowMs);
  }
  const shown = entries.slice(0, 3);
  const lines = shown.map(({ display }) => {
    const when = formatRelativeWibDay(display.dueAtMs, nowMs);
    const clock = formatWibClock(display.dueAtMs);
    const status = display.doneLocally
      ? ' — sudah dikerjakan, belum ditandai terkirim'
      : '';
    return `• ${display.title} (${display.courseName}) — ${when} pukul ${clock} WIB${status}`;
  });
  if (entries.length > shown.length) {
    lines.push(`…dan ${entries.length - shown.length} tugas lain.`);
  }
  return {
    title: NOTIFICATION_TITLE,
    message: `${entries.length} pengingat deadline:\n${lines.join('\n')}`,
  };
}

export function pruneHistory(
  rawHistory,
  nowMs = Date.now(),
  { maxAgeMs = HISTORY_MAX_AGE_MS, maxEntries = HISTORY_MAX_ENTRIES } = {}
) {
  if (!isPlainObject(rawHistory)) return {};
  const kept = [];
  for (const [key, value] of Object.entries(rawHistory)) {
    if (typeof key !== 'string' || key.length === 0 || key.length > 512) continue;
    if (!isPlainObject(value) || typeof value.sentAt !== 'string') continue;
    const sentMs = Date.parse(value.sentAt);
    if (!Number.isFinite(sentMs)) continue;
    if (sentMs > nowMs + 60 * 1000) continue;
    if (nowMs - sentMs > maxAgeMs) continue;
    kept.push({ key, sentAt: new Date(sentMs).toISOString(), sentMs });
  }
  kept.sort((a, b) => b.sentMs - a.sentMs || a.key.localeCompare(b.key));
  const result = {};
  for (const entry of kept.slice(0, maxEntries)) {
    result[entry.key] = { sentAt: entry.sentAt };
  }
  return result;
}

export function addSentReminders(rawHistory, keys, nowMs = Date.now()) {
  const next = isPlainObject(rawHistory) ? { ...rawHistory } : {};
  const sentAt = new Date(nowMs).toISOString();
  for (const key of Array.isArray(keys) ? keys : []) {
    if (typeof key === 'string' && key) {
      next[key] = { sentAt };
    }
  }
  return pruneHistory(next, nowMs);
}

export function formatWibDeadlineLong(value) {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return '';
  return `${wibLongDateFormatter.format(new Date(ms))} pukul ${formatWibClock(ms)} WIB`;
}

function cleanChangeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!cleaned || cleaned.length > maxLength) return cleaned.slice(0, maxLength);
  return cleaned;
}

function canonicalChangeDate(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 64) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function sanitizeCount(value, minimum) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return minimum;
  return Math.max(minimum, Math.min(100000, Math.floor(num)));
}

export function sanitizeTaskChangeSummary(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.baseline === true) {
    return {
      baseline: true,
      newTasksCount: 0,
      deadlineChangedCount: 0,
      totalChanges: 0,
      newTasks: [],
      deadlineChanges: [],
    };
  }

  const newTasks = [];
  for (const item of Array.isArray(raw.newTasks) ? raw.newTasks : []) {
    if (!isPlainObject(item) || newTasks.length >= MAX_CHANGE_DETAILS) continue;
    if (item.type !== undefined && item.type !== 'new') continue;
    const title = cleanChangeText(item.title, 200);
    const courseName = cleanChangeText(item.courseName, 120);
    if (!title || !courseName) continue;
    newTasks.push({
      type: 'new',
      title,
      courseName,
      dueAt: canonicalChangeDate(item.dueAt),
    });
  }

  const deadlineChanges = [];
  for (const item of Array.isArray(raw.deadlineChanges) ? raw.deadlineChanges : []) {
    if (!isPlainObject(item) || deadlineChanges.length >= MAX_CHANGE_DETAILS) continue;
    if (item.type !== undefined && item.type !== 'deadline_changed') continue;
    const title = cleanChangeText(item.title, 200);
    const courseName = cleanChangeText(item.courseName, 120);
    if (!title || !courseName) continue;
    const oldDueAt = canonicalChangeDate(item.oldDueAt);
    const newDueAt = canonicalChangeDate(item.newDueAt);
    if (oldDueAt === newDueAt) continue;
    deadlineChanges.push({
      type: 'deadline_changed',
      title,
      courseName,
      oldDueAt,
      newDueAt,
    });
  }

  const newTasksCount = sanitizeCount(raw.newTasksCount ?? newTasks.length, newTasks.length);
  const deadlineChangedCount = sanitizeCount(
    raw.deadlineChangedCount ?? deadlineChanges.length,
    deadlineChanges.length
  );
  return {
    baseline: false,
    newTasksCount,
    deadlineChangedCount,
    totalChanges: newTasksCount + deadlineChangedCount,
    newTasks,
    deadlineChanges,
  };
}

export function formatTaskChangeNotification(rawChanges) {
  const changes = sanitizeTaskChangeSummary(rawChanges);
  if (!changes || changes.baseline || changes.totalChanges <= 0) return null;

  const { newTasksCount, deadlineChangedCount, totalChanges } = changes;

  if (totalChanges === 1 && newTasksCount === 1) {
    const title = '1 tugas baru dari Scalsa';
    const task = changes.newTasks[0];
    if (!task) return { title, message: 'Buka KuliahKu untuk melihatnya.' };
    const deadlineLine = task.dueAt
      ? `Deadline ${formatWibDeadlineLong(task.dueAt)}`
      : 'Tanpa deadline';
    return {
      title,
      message: `${task.title} — ${task.courseName}\n${deadlineLine}`,
    };
  }

  if (totalChanges === 1 && deadlineChangedCount === 1) {
    const title = '1 deadline berubah dari Scalsa';
    const change = changes.deadlineChanges[0];
    if (!change) return { title, message: 'Buka KuliahKu untuk melihatnya.' };
    const oldText = change.oldDueAt ? formatWibDeadlineLong(change.oldDueAt) : 'tanpa deadline';
    const newText = change.newDueAt ? formatWibDeadlineLong(change.newDueAt) : 'tanpa deadline';
    return {
      title,
      message: `${change.title} — ${change.courseName}\nDeadline berubah dari ${oldText} menjadi ${newText}`,
    };
  }

  const parts = [];
  if (newTasksCount > 0) parts.push(`${newTasksCount} tugas baru`);
  if (deadlineChangedCount > 0) parts.push(`${deadlineChangedCount} deadline berubah`);
  return {
    title: `${totalChanges} perubahan tugas dari Scalsa`,
    message: `${parts.join(' dan ')}. Buka KuliahKu untuk melihatnya.`,
  };
}

export function isTaskChangeNotificationEnabled(rawSchedule) {
  if (!isPlainObject(rawSchedule) || !isPlainObject(rawSchedule.settings)) {
    return { enabled: true, taskChanges: true };
  }
  const { settings } = rawSchedule;
  return {
    enabled: settings.enabled !== false,
    taskChanges: settings.taskChanges !== false,
  };
}

export function isAllowedAppUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === ALLOWED_APP_ORIGIN && parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
