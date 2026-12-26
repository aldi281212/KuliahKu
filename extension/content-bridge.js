(() => {
  'use strict';

  const ALLOWED_ORIGIN = 'http://127.0.0.1:5173';
  const REQUEST_TYPE = 'KULIAHKU_EXTENSION_SYNC_REQUEST';
  const RESPONSE_TYPE = 'KULIAHKU_EXTENSION_SYNC_RESPONSE';
  const CHANNEL = 'kuliahku-extension-v1';
  const SW_MESSAGE_TYPE = 'KULIAHKU_BRIDGE_SYNC';
  const ALLOWED_STATUSES = ['ok', 'error', 'never', 'syncing', 'unconfigured'];

  const NOTIFICATION_SCHEDULE_REQUEST_TYPE = 'KULIAHKU_EXTENSION_NOTIFICATION_SCHEDULE_REQUEST';
  const NOTIFICATION_TEST_REQUEST_TYPE = 'KULIAHKU_EXTENSION_NOTIFICATION_TEST_REQUEST';
  const NOTIFICATION_RESPONSE_TYPE = 'KULIAHKU_EXTENSION_NOTIFICATION_RESPONSE';
  const SW_NOTIFICATION_SCHEDULE_TYPE = 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE';
  const SW_NOTIFICATION_TEST_TYPE = 'KULIAHKU_BRIDGE_NOTIFICATION_TEST';
  const MAX_SCHEDULE_BYTES = 256 * 1024;
  const MAX_TASKS = 300;
  const REMINDER_TYPES = ['d3', 'd1', 'h6'];
  const SCHEDULE_KEYS = ['version', 'settings', 'tasks'];
  const SETTINGS_KEYS = ['enabled', 'reminders', 'taskChanges'];
  const TASK_KEYS = ['id', 'title', 'courseName', 'dueAt', 'doneLocally'];
  const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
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

  function isAllowedSyncMessage(event) {
    if (!event || event.origin !== ALLOWED_ORIGIN) return false;
    if (event.source !== window) return false;
    const data = event.data;
    if (!data || typeof data !== 'object') return false;
    if (data.type !== REQUEST_TYPE) return false;
    if (data.channel !== CHANNEL) return false;
    return true;
  }

  function toCompactResult(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const ok = source.ok === true;
    const status = ALLOWED_STATUSES.includes(source.status)
      ? source.status
      : ok
        ? 'ok'
        : 'error';
    const code =
      typeof source.code === 'string' && source.code
        ? source.code.slice(0, 64)
        : ok
          ? 'OK'
          : 'EXTENSION_UNAVAILABLE';
    const fallbackMessage = ok
      ? 'Sinkronisasi berhasil.'
      : 'Ekstensi Chrome KuliahKu tidak dapat dihubungi. Muat ulang ekstensi lalu coba lagi.';
    const message =
      typeof source.message === 'string' && source.message
        ? source.message.slice(0, 400)
        : fallbackMessage;

    return {
      ok,
      status,
      code,
      message,
      syncedAt: typeof source.syncedAt === 'string' ? source.syncedAt.slice(0, 64) : null,
      eventCount: Number.isFinite(source.eventCount) ? Math.max(0, Math.floor(source.eventCount)) : 0,
      taskCount: Number.isFinite(source.taskCount) ? Math.max(0, Math.floor(source.taskCount)) : 0,
    };
  }

  function respond(requestId, rawResult) {
    const compact = toCompactResult(rawResult);
    window.postMessage(
      {
        type: RESPONSE_TYPE,
        channel: CHANNEL,
        requestId,
        result: compact,
      },
      ALLOWED_ORIGIN
    );
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function fail(code, message) {
    return { ok: false, code, message };
  }

  function checkKeys(object, allowedKeys) {
    for (const key of Object.keys(object)) {
      if (allowedKeys.includes(key)) continue;
      const normalized = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (SENSITIVE_KEY_HINTS.some((hint) => normalized.includes(hint))) {
        return fail(
          'SENSITIVE_FIELD_REJECTED',
          'Payload notifikasi memuat field sensitif yang tidak diizinkan.'
        );
      }
      return fail('UNKNOWN_FIELD_REJECTED', 'Payload notifikasi memuat field yang tidak dikenal.');
    }
    return { ok: true };
  }

  function validText(value, maxLength) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > maxLength || CONTROL_CHARS.test(trimmed)) return null;
    return trimmed;
  }

  function utf8ByteLength(text) {
    try {
      if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(text).length;
      }
    } catch {
      // Fall through to conservative character count.
    }
    return text.length;
  }

  function sanitizeSchedule(raw) {
    if (!isPlainObject(raw)) return fail('INVALID_NOTIFICATION_PAYLOAD', 'Jadwal notifikasi tidak valid.');
    const topKeys = checkKeys(raw, SCHEDULE_KEYS);
    if (!topKeys.ok) return topKeys;
    if (raw.version !== 1) {
      return fail('INVALID_NOTIFICATION_PAYLOAD', 'Versi jadwal notifikasi tidak didukung.');
    }
    if (!isPlainObject(raw.settings)) {
      return fail('INVALID_NOTIFICATION_PAYLOAD', 'Pengaturan notifikasi tidak valid.');
    }
    const settingsKeys = checkKeys(raw.settings, SETTINGS_KEYS);
    if (!settingsKeys.ok) return settingsKeys;
    if (typeof raw.settings.enabled !== 'boolean') {
      return fail('INVALID_NOTIFICATION_PAYLOAD', 'Sakelar notifikasi tidak valid.');
    }
    if (!isPlainObject(raw.settings.reminders)) {
      return fail('INVALID_NOTIFICATION_PAYLOAD', 'Pilihan pengingat tidak valid.');
    }
    const reminderKeys = checkKeys(raw.settings.reminders, REMINDER_TYPES);
    if (!reminderKeys.ok) return reminderKeys;
    const reminders = {};
    for (const type of REMINDER_TYPES) {
      if (typeof raw.settings.reminders[type] !== 'boolean') {
        return fail('INVALID_NOTIFICATION_PAYLOAD', 'Pilihan pengingat harus bernilai boolean.');
      }
      reminders[type] = raw.settings.reminders[type];
    }
    if (
      raw.settings.taskChanges !== undefined &&
      typeof raw.settings.taskChanges !== 'boolean'
    ) {
      return fail('INVALID_NOTIFICATION_PAYLOAD', 'Sakelar notifikasi tugas baru tidak valid.');
    }
    if (!Array.isArray(raw.tasks)) {
      return fail('INVALID_NOTIFICATION_PAYLOAD', 'Daftar tugas notifikasi tidak valid.');
    }
    if (raw.tasks.length > MAX_TASKS) {
      return fail('NOTIFICATION_PAYLOAD_TOO_LARGE', 'Jumlah tugas notifikasi terlalu banyak.');
    }

    const seenIds = new Set();
    const tasks = [];
    for (const item of raw.tasks) {
      if (!isPlainObject(item)) {
        return fail('INVALID_NOTIFICATION_PAYLOAD', 'Data tugas notifikasi tidak valid.');
      }
      const itemKeys = checkKeys(item, TASK_KEYS);
      if (!itemKeys.ok) return itemKeys;
      const id = validText(item.id, 160);
      const title = validText(item.title, 200);
      const courseName = validText(item.courseName, 120);
      if (!id || !title || !courseName) {
        return fail('INVALID_NOTIFICATION_PAYLOAD', 'Teks tugas notifikasi tidak valid.');
      }
      if (typeof item.dueAt !== 'string' || item.dueAt.length > 64 || CONTROL_CHARS.test(item.dueAt)) {
        return fail('INVALID_NOTIFICATION_PAYLOAD', 'Deadline tugas tidak valid.');
      }
      const dueMs = Date.parse(item.dueAt);
      if (!Number.isFinite(dueMs)) {
        return fail('INVALID_NOTIFICATION_PAYLOAD', 'Deadline tugas tidak valid.');
      }
      if (typeof item.doneLocally !== 'boolean') {
        return fail('INVALID_NOTIFICATION_PAYLOAD', 'Status lokal tugas tidak valid.');
      }
      if (seenIds.has(id)) {
        return fail('INVALID_NOTIFICATION_PAYLOAD', 'ID tugas notifikasi duplikat.');
      }
      seenIds.add(id);
      tasks.push({
        id,
        title,
        courseName,
        dueAt: new Date(dueMs).toISOString(),
        doneLocally: item.doneLocally,
      });
    }

    return {
      ok: true,
      schedule: {
        version: 1,
        settings: {
          enabled: raw.settings.enabled,
          reminders,
          taskChanges: raw.settings.taskChanges !== false,
        },
        tasks,
      },
    };
  }

  function toCompactNotificationResult(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const ok = source.ok === true;
    const code =
      typeof source.code === 'string' && source.code
        ? source.code.slice(0, 64)
        : ok
          ? 'OK'
          : 'EXTENSION_UNAVAILABLE';
    const fallbackMessage = ok
      ? 'Permintaan notifikasi diterima.'
      : 'Ekstensi Chrome KuliahKu tidak dapat dihubungi. Muat ulang ekstensi lalu coba lagi.';
    const message =
      typeof source.message === 'string' && source.message
        ? source.message.slice(0, 400)
        : fallbackMessage;
    const scheduledCount = Number.isFinite(source.scheduledCount)
      ? Math.max(0, Math.min(100000, Math.floor(source.scheduledCount)))
      : 0;
    const nextReminderAt =
      typeof source.nextReminderAt === 'string' ? source.nextReminderAt.slice(0, 64) : null;
    return { ok, code, message, scheduledCount, nextReminderAt };
  }

  function respondNotification(requestId, rawResult) {
    window.postMessage(
      {
        type: NOTIFICATION_RESPONSE_TYPE,
        channel: CHANNEL,
        requestId,
        result: toCompactNotificationResult(rawResult),
      },
      ALLOWED_ORIGIN
    );
  }

  function isAllowedNotificationEvent(event) {
    if (!event || event.origin !== ALLOWED_ORIGIN) return false;
    if (event.source !== window) return false;
    const data = event.data;
    if (!isPlainObject(data)) return false;
    if (data.channel !== CHANNEL) return false;
    if (
      data.type !== NOTIFICATION_SCHEDULE_REQUEST_TYPE &&
      data.type !== NOTIFICATION_TEST_REQUEST_TYPE
    ) {
      return false;
    }
    return true;
  }

  function isValidRequestId(value) {
    return (
      typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 128 &&
      !CONTROL_CHARS.test(value)
    );
  }

  function sendToWorker(message, requestId, onResult) {
    try {
      if (
        typeof chrome === 'undefined' ||
        !chrome.runtime ||
        typeof chrome.runtime.sendMessage !== 'function'
      ) {
        onResult(null);
        return;
      }
      chrome.runtime.sendMessage(message, (response) => {
        const lastError = chrome.runtime.lastError;
        if (lastError || !response) {
          onResult(null);
          return;
        }
        onResult(response);
      });
    } catch {
      onResult(null);
    }
  }

  function handleNotificationMessage(event) {
    if (!isAllowedNotificationEvent(event)) return;
    const data = event.data;
    if (!isValidRequestId(data.requestId)) return;
    const requestId = data.requestId;

    if (data.type === NOTIFICATION_TEST_REQUEST_TYPE) {
      const topKeys = checkKeys(data, ['type', 'channel', 'requestId']);
      if (!topKeys.ok) {
        respondNotification(requestId, topKeys);
        return;
      }
      sendToWorker(
        { type: SW_NOTIFICATION_TEST_TYPE, channel: CHANNEL, requestId },
        requestId,
        (response) => respondNotification(requestId, response)
      );
      return;
    }

    const topKeys = checkKeys(data, ['type', 'channel', 'requestId', 'schedule']);
    if (!topKeys.ok) {
      respondNotification(requestId, topKeys);
      return;
    }
    let serialized = '';
    try {
      serialized = JSON.stringify(data.schedule);
    } catch {
      respondNotification(
        requestId,
        fail('INVALID_NOTIFICATION_PAYLOAD', 'Jadwal notifikasi tidak dapat dibaca.')
      );
      return;
    }
    if (typeof serialized !== 'string' || utf8ByteLength(serialized) > MAX_SCHEDULE_BYTES) {
      respondNotification(
        requestId,
        fail('NOTIFICATION_PAYLOAD_TOO_LARGE', 'Ukuran jadwal notifikasi melebihi batas.')
      );
      return;
    }
    const sanitized = sanitizeSchedule(data.schedule);
    if (!sanitized.ok) {
      respondNotification(requestId, sanitized);
      return;
    }
    sendToWorker(
      {
        type: SW_NOTIFICATION_SCHEDULE_TYPE,
        channel: CHANNEL,
        requestId,
        schedule: sanitized.schedule,
      },
      requestId,
      (response) => respondNotification(requestId, response)
    );
  }

  window.addEventListener('message', (event) => {
    if (isAllowedSyncMessage(event)) {
      const data = event.data;
      const requestId = typeof data.requestId === 'string' ? data.requestId.slice(0, 128) : '';
      const message = {
        type: SW_MESSAGE_TYPE,
        channel: CHANNEL,
        requestId,
      };

      const requestedInterval = Number(data.pollIntervalMinutes);
      if ([15, 30, 60].includes(requestedInterval)) {
        message.pollIntervalMinutes = requestedInterval;
      }

      try {
        if (
          typeof chrome === 'undefined' ||
          !chrome.runtime ||
          typeof chrome.runtime.sendMessage !== 'function'
        ) {
          respond(requestId, null);
          return;
        }

        chrome.runtime.sendMessage(message, (response) => {
          const lastError = chrome.runtime.lastError;
          if (lastError || !response) {
            respond(requestId, null);
            return;
          }
          respond(requestId, response);
        });
      } catch {
        respond(requestId, null);
      }
      return;
    }

    handleNotificationMessage(event);
  });
})();
