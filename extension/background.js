import {
  ExtensionSyncError,
  ERROR_MESSAGES,
  SCALSA_TAB_ROUTE,
  performExtensionSync,
  sanitizeContentTypeCategory,
  sanitizeHttpStatus,
  sanitizePollInterval,
} from './lib/syncEngine.js';
import { fetchCalendarFromScalsaTab } from './lib/scalsaTab.js';
import {
  generateCalendarGenerationId,
  isValidCalendarGenerationId,
} from './lib/calendarGeneration.js';
import {
  ALLOWED_APP_ORIGIN,
  MAX_SCHEDULE_PAYLOAD_BYTES,
  NOTIFICATION_ALARM_NAME,
  NOTIFICATION_CHANNEL,
  NOTIFICATION_HISTORY_STORAGE_KEY,
  NOTIFICATION_ID_PREFIX,
  NOTIFICATION_SCHEDULE_STORAGE_KEY,
  NOTIFICATION_SCHEDULE_UPDATED_STORAGE_KEY,
  NOTIFICATION_TITLE,
  TASK_CHANGE_NOTIFICATION_ID_PREFIX,
  TEST_NOTIFICATION_BODY,
  TEST_NOTIFICATION_ID_PREFIX,
  addSentReminders,
  formatNotificationBatch,
  formatTaskChangeNotification,
  getDueReminders,
  groupDueReminders,
  isAllowedAppUrl,
  isPlainObject,
  isTaskChangeNotificationEnabled,
  pruneHistory,
  sanitizeNotificationSchedule,
} from './lib/notificationEngine.js';

export const ALARM_NAME = 'kuliahku-periodic-sync';
export const ALLOWED_PAGE_ORIGIN = 'http://127.0.0.1:5173';
export const NOTIFICATION_SCHEDULE_BRIDGE_TYPE = 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE';
export const NOTIFICATION_TEST_BRIDGE_TYPE = 'KULIAHKU_BRIDGE_NOTIFICATION_TEST';

let syncInFlight = null;
let notificationQueue = Promise.resolve();

function hasExtensionApis() {
  return typeof chrome !== 'undefined' && Boolean(chrome?.runtime?.id);
}

function enqueueNotificationWork(work) {
  const run = notificationQueue.then(work, work);
  notificationQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function setBadgeForStatus(status) {
  try {
    if (status?.state === 'error') {
      await chrome.action.setBadgeBackgroundColor({ color: '#B45309' });
      await chrome.action.setBadgeText({ text: '!' });
    } else if (status?.state === 'ok') {
      await chrome.action.setBadgeText({ text: '' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch {
    // Badge is best-effort only
  }
}

function buildSafeDiagnostics(source = {}) {
  const diagnostics = {};
  if (source?.route === SCALSA_TAB_ROUTE) diagnostics.route = SCALSA_TAB_ROUTE;
  const httpStatus = sanitizeHttpStatus(source?.httpStatus);
  if (httpStatus !== null) diagnostics.httpStatus = httpStatus;
  const contentTypeCategory = sanitizeContentTypeCategory(source?.contentTypeCategory);
  if (contentTypeCategory !== null) diagnostics.contentTypeCategory = contentTypeCategory;
  return diagnostics;
}

export function toPublicSyncResult(status = {}) {
  const result = {
    ok: status.state === 'ok',
    status: status.state || 'never',
    code: status.code || 'NEVER_SYNCED',
    message: status.message || '',
    syncedAt: status.lastSyncAt || null,
    lastAttemptAt: status.lastAttemptAt || null,
    eventCount: Number.isFinite(status.eventCount) ? status.eventCount : 0,
    taskCount: Number.isFinite(status.taskCount) ? status.taskCount : 0,
  };
  const diagnostics = buildSafeDiagnostics(status);
  if (diagnostics.route) result.route = diagnostics.route;
  if (diagnostics.httpStatus !== undefined) result.httpStatus = diagnostics.httpStatus;
  if (diagnostics.contentTypeCategory) {
    result.contentTypeCategory = diagnostics.contentTypeCategory;
  }
  return result;
}

async function writePublicStatus(status) {
  await chrome.storage.local.set({ lastSyncStatus: status });
  await setBadgeForStatus(status);
}

async function readStoredStatus() {
  const stored = await chrome.storage.local.get(['lastSyncStatus']);
  const value = stored.lastSyncStatus;
  return value && typeof value === 'object' ? value : null;
}

export async function runSyncNow(trigger = 'manual') {
  if (syncInFlight) return syncInFlight;
  syncInFlight = runSyncInternal(trigger).finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

async function runSyncInternal(trigger) {
  const config = await chrome.storage.local.get([
    'calendarUrl',
    'pairingCode',
    'calendarGenerationId',
  ]);
  const previous = (await readStoredStatus()) || {};
  const lastSyncAt = typeof previous.lastSyncAt === 'string' ? previous.lastSyncAt : null;
  const lastAttemptAt = new Date().toISOString();
  const safeCount = (value) => (Number.isFinite(value) ? value : 0);

  if (
    typeof config.calendarUrl !== 'string' ||
    !config.calendarUrl.trim() ||
    typeof config.pairingCode !== 'string' ||
    !config.pairingCode.trim()
  ) {
    const status = {
      state: 'unconfigured',
      code: 'NOT_CONFIGURED',
      message: ERROR_MESSAGES.NOT_CONFIGURED,
      lastSyncAt,
      lastAttemptAt,
      eventCount: safeCount(previous.eventCount),
      taskCount: safeCount(previous.taskCount),
    };
    await writePublicStatus(status);
    return toPublicSyncResult(status);
  }

  let calendarGenerationId = config.calendarGenerationId;
  if (!isValidCalendarGenerationId(calendarGenerationId)) {
    calendarGenerationId = generateCalendarGenerationId();
    await chrome.storage.local.set({ calendarGenerationId });
  }

  try {
    const result = await performExtensionSync({
      pairingCode: config.pairingCode,
      calendarGenerationId,
      fetchCalendarFromTab: () => fetchCalendarFromScalsaTab(),
    });
    const status = {
      state: 'ok',
      code: 'OK',
      message: 'Sinkronisasi berhasil.',
      lastSyncAt: result.syncedAt,
      lastAttemptAt,
      eventCount: safeCount(result.eventCount),
      taskCount: safeCount(result.taskCount),
      ...buildSafeDiagnostics({
        route: SCALSA_TAB_ROUTE,
        httpStatus: 200,
        contentTypeCategory: 'calendar',
      }),
    };
    await writePublicStatus(status);
    if (result.changes) {
      try {
        await showTaskChangeNotification(result.changes);
      } catch {
        // Notifikasi perubahan tugas bersifat best-effort dan tidak menggagalkan sinkronisasi.
      }
    }
    return toPublicSyncResult(status);
  } catch (err) {
    const syncError = err instanceof ExtensionSyncError ? err : null;
    const status = {
      state: 'error',
      code: syncError?.code || 'UNKNOWN_ERROR',
      message: syncError?.message || ERROR_MESSAGES.UNKNOWN_ERROR,
      lastSyncAt,
      lastAttemptAt,
      eventCount: safeCount(previous.eventCount),
      taskCount: safeCount(previous.taskCount),
      ...buildSafeDiagnostics({
        route: syncError?.route || SCALSA_TAB_ROUTE,
        httpStatus: syncError?.httpStatus,
        contentTypeCategory: syncError?.contentTypeCategory,
      }),
    };
    await writePublicStatus(status);
    return toPublicSyncResult(status);
  }
}

export async function ensureAlarm() {
  if (!hasExtensionApis()) return null;
  const stored = await chrome.storage.local.get(['pollIntervalMinutes']);
  const minutes = sanitizePollInterval(stored.pollIntervalMinutes);
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing || existing.periodInMinutes !== minutes) {
    await chrome.alarms.create(ALARM_NAME, {
      delayInMinutes: minutes,
      periodInMinutes: minutes,
    });
  }
  return minutes;
}

function getNotificationIconUrl() {
  try {
    if (typeof chrome.runtime?.getURL === 'function') {
      return chrome.runtime.getURL('icon-128.png');
    }
  } catch {
    // Fall back to the extension-relative path.
  }
  return 'icon-128.png';
}

async function replaceNotificationAlarm(whenMs) {
  try {
    if (typeof chrome?.alarms?.clear === 'function') {
      await chrome.alarms.clear(NOTIFICATION_ALARM_NAME);
    }
    if (whenMs === null || !Number.isFinite(whenMs)) return;
    if (typeof chrome?.alarms?.create !== 'function') return;
    await chrome.alarms.create(NOTIFICATION_ALARM_NAME, {
      when: Math.max(Math.floor(whenMs), Date.now() + 1000),
    });
  } catch {
    // Alarm scheduling is best-effort; the next schedule update retries.
  }
}

async function clearVisibleNotifications() {
  try {
    if (!chrome?.notifications?.getAll || !chrome?.notifications?.clear) return;
    const all = await chrome.notifications.getAll();
    for (const id of Object.keys(all || {})) {
      if (
        id.startsWith(NOTIFICATION_ID_PREFIX) ||
        id.startsWith(TEST_NOTIFICATION_ID_PREFIX) ||
        id.startsWith(TASK_CHANGE_NOTIFICATION_ID_PREFIX)
      ) {
        await chrome.notifications.clear(id);
      }
    }
  } catch {
    // Clearing visible notifications is best-effort.
  }
}

async function showTaskChangeNotificationInternal(changes, { nowMs = Date.now() } = {}) {
  const content = formatTaskChangeNotification(changes);
  if (!content) {
    return { ok: true, shown: false, code: 'NO_CHANGES', message: '' };
  }
  const stored = await chrome.storage.local.get([NOTIFICATION_SCHEDULE_STORAGE_KEY]);
  const switches = isTaskChangeNotificationEnabled(stored?.[NOTIFICATION_SCHEDULE_STORAGE_KEY]);
  if (!switches.enabled) {
    return { ok: true, shown: false, code: 'NOTIFICATIONS_DISABLED', message: '' };
  }
  if (!switches.taskChanges) {
    return { ok: true, shown: false, code: 'TASK_CHANGES_DISABLED', message: '' };
  }
  if (!chrome?.notifications?.create) {
    return { ok: false, shown: false, code: 'NOTIFICATIONS_UNAVAILABLE', message: '' };
  }
  const notificationId = `${TASK_CHANGE_NOTIFICATION_ID_PREFIX}${nowMs}`;
  await chrome.notifications.create(notificationId, {
    type: 'basic',
    iconUrl: getNotificationIconUrl(),
    title: content.title,
    message: content.message,
    priority: 2,
  });
  return {
    ok: true,
    shown: true,
    code: 'OK',
    notificationId,
    title: content.title,
    message: content.message,
  };
}

export function showTaskChangeNotification(changes, options = {}) {
  return enqueueNotificationWork(() => showTaskChangeNotificationInternal(changes, options));
}

function utf8ByteLength(text) {
  try {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(text).length;
    }
  } catch {
    // Fall through to conservative character count.
  }
  return text.length * 3;
}

const SENSITIVE_BRIDGE_KEY_HINTS = [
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

function validateBridgeMessageFields(message, allowedKeys) {
  for (const key of Object.keys(message)) {
    if (allowedKeys.includes(key)) continue;
    const normalized = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
    const sensitive = SENSITIVE_BRIDGE_KEY_HINTS.some((hint) => normalized.includes(hint));
    return {
      ok: false,
      code: sensitive ? 'SENSITIVE_FIELD_REJECTED' : 'UNKNOWN_FIELD_REJECTED',
      message: sensitive
        ? 'Pesan notifikasi memuat field sensitif yang tidak diizinkan.'
        : 'Pesan notifikasi memuat field yang tidak dikenal.',
    };
  }
  return { ok: true };
}

function toPublicNotificationResult(result = {}) {
  return {
    ok: result.ok === true,
    code: typeof result.code === 'string' && result.code ? result.code : 'UNKNOWN_ERROR',
    message:
      typeof result.message === 'string' && result.message
        ? result.message
        : 'Permintaan notifikasi gagal diproses.',
    scheduledCount: Number.isFinite(result.scheduledCount)
      ? Math.max(0, Math.floor(result.scheduledCount))
      : 0,
    nextReminderAt: typeof result.nextReminderAt === 'string' ? result.nextReminderAt : null,
  };
}

async function processDueInternal({ nowMs = Date.now(), trigger = 'alarm' } = {}) {
  const stored = await chrome.storage.local.get([
    NOTIFICATION_SCHEDULE_STORAGE_KEY,
    NOTIFICATION_HISTORY_STORAGE_KEY,
  ]);
  const rawSchedule = stored[NOTIFICATION_SCHEDULE_STORAGE_KEY];
  const existingHistory = stored[NOTIFICATION_HISTORY_STORAGE_KEY];
  let history = pruneHistory(existingHistory, nowMs);
  if (!isPlainObject(existingHistory) || JSON.stringify(existingHistory) !== JSON.stringify(history)) {
    await chrome.storage.local.set({ [NOTIFICATION_HISTORY_STORAGE_KEY]: history });
  }

  if (!rawSchedule) {
    await replaceNotificationAlarm(null);
    return {
      ok: true,
      code: 'NO_SCHEDULE',
      message: 'Belum ada jadwal notifikasi.',
      scheduledCount: 0,
      nextReminderAt: null,
      sentCount: 0,
    };
  }

  const checked = sanitizeNotificationSchedule(rawSchedule, { nowMs });
  if (!checked.ok) {
    await replaceNotificationAlarm(null);
    return {
      ok: false,
      code: checked.code,
      message: checked.message,
      scheduledCount: 0,
      nextReminderAt: null,
      sentCount: 0,
    };
  }
  const schedule = checked.schedule;
  const dueInfo = getDueReminders(schedule, history, nowMs);
  let sentCount = 0;
  let sendFailed = false;

  if (schedule.settings.enabled && dueInfo.due.length > 0) {
    const entries = groupDueReminders(dueInfo.due);
    const content = formatNotificationBatch(entries, nowMs);
    if (content) {
      try {
        const notificationId = `${NOTIFICATION_ID_PREFIX}${nowMs}`;
        await chrome.notifications.create(notificationId, {
          type: 'basic',
          iconUrl: getNotificationIconUrl(),
          title: NOTIFICATION_TITLE,
          message: content.message,
          priority: 2,
        });
        const keys = entries.flatMap((entry) => entry.keys);
        history = addSentReminders(history, keys, nowMs);
        await chrome.storage.local.set({ [NOTIFICATION_HISTORY_STORAGE_KEY]: history });
        sentCount = keys.length;
      } catch {
        // Biarkan pengingat belum tercatat agar dicoba lagi pada alarm percobaan ulang.
        sendFailed = true;
      }
    }
  }

  const after = getDueReminders(schedule, history, nowMs);
  let nextTriggerAtMs = schedule.settings.enabled ? after.nextTriggerAtMs : null;
  if (sendFailed) {
    const retryAtMs = nowMs + 5 * 60 * 1000;
    nextTriggerAtMs =
      nextTriggerAtMs === null ? retryAtMs : Math.min(nextTriggerAtMs, retryAtMs);
  }
  await replaceNotificationAlarm(nextTriggerAtMs);
  return {
    ok: true,
    code: 'OK',
    message: 'Pemeriksaan pengingat selesai.',
    scheduledCount: after.upcoming.length + (sendFailed ? dueInfo.due.length : 0),
    nextReminderAt: nextTriggerAtMs === null ? null : new Date(nextTriggerAtMs).toISOString(),
    sentCount,
    trigger,
  };
}

export function processDueNotifications(options = {}) {
  return enqueueNotificationWork(() => processDueInternal(options));
}

async function saveNotificationScheduleInternal(rawSchedule, { nowMs = Date.now() } = {}) {
  const checked = sanitizeNotificationSchedule(rawSchedule, { nowMs });
  if (!checked.ok) {
    return {
      ok: false,
      code: checked.code,
      message: checked.message,
      scheduledCount: 0,
      nextReminderAt: null,
    };
  }
  const schedule = checked.schedule;
  const stored = await chrome.storage.local.get([NOTIFICATION_HISTORY_STORAGE_KEY]);
  const history = pruneHistory(stored[NOTIFICATION_HISTORY_STORAGE_KEY], nowMs);
  const scheduleToStore = schedule.settings.enabled
    ? schedule
    : { ...schedule, tasks: [] };

  await chrome.storage.local.set({
    [NOTIFICATION_SCHEDULE_STORAGE_KEY]: scheduleToStore,
    [NOTIFICATION_HISTORY_STORAGE_KEY]: history,
    [NOTIFICATION_SCHEDULE_UPDATED_STORAGE_KEY]: new Date(nowMs).toISOString(),
  });

  if (!scheduleToStore.settings.enabled) {
    await replaceNotificationAlarm(null);
    await clearVisibleNotifications();
    return {
      ok: true,
      code: 'OK',
      message: 'Notifikasi deadline dimatikan. Pengingat terjadwal dibatalkan.',
      scheduledCount: 0,
      nextReminderAt: null,
    };
  }

  const processed = await processDueInternal({ nowMs, trigger: 'schedule' });
  return {
    ok: processed.ok,
    code: processed.code,
    message: processed.ok
      ? 'Jadwal notifikasi tersimpan.'
      : processed.message,
    scheduledCount: processed.scheduledCount,
    nextReminderAt: processed.nextReminderAt,
  };
}

export function saveNotificationSchedule(rawSchedule, options = {}) {
  return enqueueNotificationWork(() => saveNotificationScheduleInternal(rawSchedule, options));
}

export function showTestNotification() {
  return enqueueNotificationWork(async () => {
    try {
      if (!chrome?.notifications?.create) {
        return {
          ok: false,
          code: 'NOTIFICATIONS_UNAVAILABLE',
          message: 'API notifikasi Chrome tidak tersedia pada ekstensi ini. Muat ulang ekstensi.',
          scheduledCount: 0,
          nextReminderAt: null,
        };
      }
      const notificationId = `${TEST_NOTIFICATION_ID_PREFIX}${Date.now()}`;
      await chrome.notifications.create(notificationId, {
        type: 'basic',
        iconUrl: getNotificationIconUrl(),
        title: NOTIFICATION_TITLE,
        message: TEST_NOTIFICATION_BODY,
        priority: 2,
      });
      return {
        ok: true,
        code: 'OK',
        message: 'Notifikasi tes dikirim. Periksa pusat notifikasi Windows/Chrome.',
        scheduledCount: 0,
        nextReminderAt: null,
      };
    } catch {
      return {
        ok: false,
        code: 'NOTIFICATIONS_UNAVAILABLE',
        message: 'Notifikasi Chrome gagal ditampilkan. Periksa izin notifikasi Chrome/Windows.',
        scheduledCount: 0,
        nextReminderAt: null,
      };
    }
  });
}

export async function openKuliahKuApp() {
  try {
    if (typeof chrome?.tabs?.query === 'function') {
      let tabs = [];
      try {
        tabs = await chrome.tabs.query({ url: `${ALLOWED_APP_ORIGIN}/*` });
      } catch {
        tabs = [];
      }
      const match = (Array.isArray(tabs) ? tabs : []).find(
        (tab) => typeof tab?.id === 'number' && isAllowedAppUrl(tab?.url || tab?.pendingUrl || '')
      );
      if (match) {
        if (typeof chrome.tabs.update === 'function') {
          await chrome.tabs.update(match.id, { active: true });
        }
        if (typeof chrome.windows?.update === 'function' && Number.isInteger(match.windowId)) {
          await chrome.windows.update(match.windowId, { focused: true });
        }
        return true;
      }
    }
    if (typeof chrome?.tabs?.create === 'function') {
      await chrome.tabs.create({ url: ALLOWED_APP_ORIGIN });
      return true;
    }
  } catch {
    // Opening/focusing the local page can fail when Chrome blocks tab access.
  }
  return false;
}

function isAllowedNotificationSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const senderUrl = sender?.tab?.url || sender?.url || '';
  return isAllowedAppUrl(senderUrl);
}

async function bootstrap() {
  try {
    await ensureAlarm();
    await processDueNotifications({ trigger: 'bootstrap' });
    const config = await chrome.storage.local.get(['calendarUrl', 'pairingCode']);
    if (config.calendarUrl && config.pairingCode) {
      await runSyncNow('startup');
    }
  } catch {
    // Service worker startup must never crash
  }
}

if (hasExtensionApis()) {
  chrome.runtime.onInstalled.addListener(() => {
    bootstrap();
  });

  chrome.runtime.onStartup.addListener(() => {
    bootstrap();
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === ALARM_NAME) {
      runSyncNow('alarm').catch(() => {});
    } else if (alarm?.name === NOTIFICATION_ALARM_NAME) {
      processDueNotifications({ trigger: 'alarm' }).catch(() => {});
    }
  });

  if (typeof chrome.notifications?.onClicked?.addListener === 'function') {
    chrome.notifications.onClicked.addListener((notificationId) => {
      if (
        typeof notificationId !== 'string' ||
        (!notificationId.startsWith(NOTIFICATION_ID_PREFIX) &&
          !notificationId.startsWith(TEST_NOTIFICATION_ID_PREFIX) &&
          !notificationId.startsWith(TASK_CHANGE_NOTIFICATION_ID_PREFIX))
      ) {
        return;
      }
      openKuliahKuApp().catch(() => {});
      try {
        Promise.resolve(chrome.notifications.clear(notificationId)).catch(() => {});
      } catch {
        // Ignore clear errors after click.
      }
    });
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.pollIntervalMinutes) {
      ensureAlarm().catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return undefined;

    if (message.type === 'KULIAHKU_BRIDGE_SYNC') {
      if (sender?.id !== chrome.runtime.id) {
        return false;
      }
      const senderUrl = sender?.tab?.url || sender?.url || '';
      if (typeof senderUrl !== 'string' || !senderUrl.startsWith(`${ALLOWED_PAGE_ORIGIN}/`)) {
        sendResponse({
          ok: false,
          status: 'error',
          code: 'FORBIDDEN_SENDER',
          message: 'Permintaan bridge hanya diterima dari halaman KuliahKu lokal.',
          syncedAt: null,
          eventCount: 0,
          taskCount: 0,
        });
        return false;
      }

      const requestedInterval = Number(message.pollIntervalMinutes);
      const work = (async () => {
        if ([15, 30, 60].includes(requestedInterval)) {
          const stored = await chrome.storage.local.get(['pollIntervalMinutes']);
          if (stored.pollIntervalMinutes !== requestedInterval) {
            await chrome.storage.local.set({ pollIntervalMinutes: requestedInterval });
          }
          await ensureAlarm();
        }
        return runSyncNow('bridge');
      })();

      work
        .then((result) => sendResponse(result))
        .catch(() =>
          sendResponse({
            ok: false,
            status: 'error',
            code: 'UNKNOWN_ERROR',
            message: 'Sinkronisasi gagal. Coba lagi beberapa saat lagi.',
            syncedAt: null,
            eventCount: 0,
            taskCount: 0,
          })
        );
      return true;
    }

    if (message.type === NOTIFICATION_SCHEDULE_BRIDGE_TYPE) {
      if (!isAllowedNotificationSender(sender)) {
        sendResponse(
          toPublicNotificationResult({
            ok: false,
            code: 'FORBIDDEN_SENDER',
            message: 'Permintaan notifikasi hanya diterima dari halaman KuliahKu lokal.',
          })
        );
        return false;
      }
      if (message.channel !== NOTIFICATION_CHANNEL) {
        sendResponse(
          toPublicNotificationResult({
            ok: false,
            code: 'INVALID_CHANNEL',
            message: 'Channel notifikasi tidak dikenal.',
          })
        );
        return false;
      }
      const fieldCheck = validateBridgeMessageFields(message, [
        'type',
        'channel',
        'requestId',
        'schedule',
      ]);
      if (!fieldCheck.ok) {
        sendResponse(toPublicNotificationResult(fieldCheck));
        return false;
      }
      let serialized = '';
      try {
        serialized = JSON.stringify(message.schedule);
      } catch {
        serialized = '';
      }
      if (typeof serialized !== 'string' || utf8ByteLength(serialized) > MAX_SCHEDULE_PAYLOAD_BYTES) {
        sendResponse(
          toPublicNotificationResult({
            ok: false,
            code: 'NOTIFICATION_PAYLOAD_TOO_LARGE',
            message: 'Ukuran jadwal notifikasi melebihi batas.',
          })
        );
        return false;
      }
      saveNotificationSchedule(message.schedule)
        .then((result) => sendResponse(toPublicNotificationResult(result)))
        .catch(() =>
          sendResponse(
            toPublicNotificationResult({
              ok: false,
              code: 'UNKNOWN_ERROR',
              message: 'Jadwal notifikasi gagal disimpan. Coba lagi.',
            })
          )
        );
      return true;
    }

    if (message.type === NOTIFICATION_TEST_BRIDGE_TYPE) {
      if (!isAllowedNotificationSender(sender)) {
        sendResponse(
          toPublicNotificationResult({
            ok: false,
            code: 'FORBIDDEN_SENDER',
            message: 'Permintaan notifikasi hanya diterima dari halaman KuliahKu lokal.',
          })
        );
        return false;
      }
      if (message.channel !== NOTIFICATION_CHANNEL) {
        sendResponse(
          toPublicNotificationResult({
            ok: false,
            code: 'INVALID_CHANNEL',
            message: 'Channel notifikasi tidak dikenal.',
          })
        );
        return false;
      }
      const testFieldCheck = validateBridgeMessageFields(message, [
        'type',
        'channel',
        'requestId',
      ]);
      if (!testFieldCheck.ok) {
        sendResponse(toPublicNotificationResult(testFieldCheck));
        return false;
      }
      showTestNotification()
        .then((result) => sendResponse(toPublicNotificationResult(result)))
        .catch(() =>
          sendResponse(
            toPublicNotificationResult({
              ok: false,
              code: 'UNKNOWN_ERROR',
              message: 'Notifikasi tes gagal dikirim.',
            })
          )
        );
      return true;
    }

    if (message.type === 'KULIAHKU_SYNC_NOW') {
      if (sender?.id !== chrome.runtime.id || sender.tab) return false;
      runSyncNow('popup')
        .then((result) => sendResponse(result))
        .catch(() =>
          sendResponse({
            ok: false,
            status: 'error',
            code: 'UNKNOWN_ERROR',
            message: 'Sinkronisasi gagal. Coba lagi beberapa saat lagi.',
            syncedAt: null,
            eventCount: 0,
            taskCount: 0,
          })
        );
      return true;
    }

    if (message.type === 'KULIAHKU_SETTINGS_UPDATED') {
      if (sender?.id !== chrome.runtime.id || sender.tab) return false;
      const work = (async () => {
        await ensureAlarm();
        if (message.cleared === true) {
          await chrome.storage.local.remove(['lastSyncStatus']);
          await setBadgeForStatus({ state: 'unconfigured' });
          await enqueueNotificationWork(async () => {
            await chrome.storage.local.remove([
              NOTIFICATION_SCHEDULE_STORAGE_KEY,
              NOTIFICATION_HISTORY_STORAGE_KEY,
              NOTIFICATION_SCHEDULE_UPDATED_STORAGE_KEY,
            ]);
            await replaceNotificationAlarm(null);
            await clearVisibleNotifications();
          });
        }
        return { ok: true };
      })();
      work
        .then((result) => sendResponse(result))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    return undefined;
  });

  ensureAlarm().catch(() => {});
}
