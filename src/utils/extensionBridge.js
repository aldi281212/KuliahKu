export const EXTENSION_BRIDGE_ALLOWED_ORIGIN = 'http://127.0.0.1:5173';
export const EXTENSION_REQUEST_TYPE = 'KULIAHKU_EXTENSION_SYNC_REQUEST';
export const EXTENSION_RESPONSE_TYPE = 'KULIAHKU_EXTENSION_SYNC_RESPONSE';
export const EXTENSION_NOTIFICATION_SCHEDULE_REQUEST_TYPE =
  'KULIAHKU_EXTENSION_NOTIFICATION_SCHEDULE_REQUEST';
export const EXTENSION_NOTIFICATION_TEST_REQUEST_TYPE =
  'KULIAHKU_EXTENSION_NOTIFICATION_TEST_REQUEST';
export const EXTENSION_NOTIFICATION_RESPONSE_TYPE = 'KULIAHKU_EXTENSION_NOTIFICATION_RESPONSE';
export const EXTENSION_BRIDGE_CHANNEL = 'kuliahku-extension-v1';

export const EXTENSION_UNRESPONSIVE_MESSAGE =
  'Ekstensi Chrome KuliahKu tidak terpasang atau tidak menjawab. Pasang/muat ulang folder extension di chrome://extensions (Developer mode), buka opsi ekstensi untuk mengisi Calendar URL dan kode pairing, lalu coba lagi.';
export const NOTIFICATION_EXTENSION_UNRESPONSIVE_MESSAGE =
  'Ekstensi Chrome KuliahKu tidak terpasang atau tidak menjawab. Muat ulang ekstensi di chrome://extensions lalu refresh tab KuliahKu.';

export function sanitizeBridgeResult(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const ok = source.ok === true;
  const code =
    typeof source.code === 'string' && source.code
      ? source.code.slice(0, 64)
      : ok
        ? 'OK'
        : 'EXTENSION_UNAVAILABLE';
  const fallbackMessage = ok
    ? 'Sinkronisasi berhasil.'
    : EXTENSION_UNRESPONSIVE_MESSAGE;
  const message =
    typeof source.message === 'string' && source.message
      ? source.message.slice(0, 400)
      : fallbackMessage;

  return {
    ok,
    status: typeof source.status === 'string' ? source.status.slice(0, 24) : ok ? 'ok' : 'error',
    code,
    message,
    syncedAt: typeof source.syncedAt === 'string' ? source.syncedAt.slice(0, 64) : null,
    eventCount: Number.isFinite(source.eventCount) ? Math.max(0, Math.floor(source.eventCount)) : 0,
    taskCount: Number.isFinite(source.taskCount) ? Math.max(0, Math.floor(source.taskCount)) : 0,
  };
}

export function requestExtensionSync({ pollIntervalMinutes, timeoutMs = 30000 } = {}) {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve({
        ok: false,
        status: 'error',
        code: 'EXTENSION_UNAVAILABLE',
        message: EXTENSION_UNRESPONSIVE_MESSAGE,
        syncedAt: null,
        eventCount: 0,
        taskCount: 0,
      });
      return;
    }

    const requestId = `kk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

    const finish = (result) => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      resolve(sanitizeBridgeResult(result));
    };

    const onMessage = (event) => {
      if (event.source !== window) return;
      if (event.origin !== EXTENSION_BRIDGE_ALLOWED_ORIGIN) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type !== EXTENSION_RESPONSE_TYPE) return;
      if (data.channel !== EXTENSION_BRIDGE_CHANNEL) return;
      if (data.requestId !== requestId) return;
      finish(data.result);
    };

    const timer = window.setTimeout(() => {
      finish({
        ok: false,
        status: 'error',
        code: 'EXTENSION_UNRESPONSIVE',
        message: EXTENSION_UNRESPONSIVE_MESSAGE,
        syncedAt: null,
        eventCount: 0,
        taskCount: 0,
      });
    }, Math.max(1000, timeoutMs));

    window.addEventListener('message', onMessage);

    const request = {
      type: EXTENSION_REQUEST_TYPE,
      channel: EXTENSION_BRIDGE_CHANNEL,
      requestId,
    };
    if ([15, 30, 60].includes(Number(pollIntervalMinutes))) {
      request.pollIntervalMinutes = Number(pollIntervalMinutes);
    }

    try {
      window.postMessage(request, EXTENSION_BRIDGE_ALLOWED_ORIGIN);
    } catch {
      finish({
        ok: false,
        status: 'error',
        code: 'EXTENSION_UNAVAILABLE',
        message: EXTENSION_UNRESPONSIVE_MESSAGE,
        syncedAt: null,
        eventCount: 0,
        taskCount: 0,
      });
    }
  });
}

export function sanitizeNotificationBridgeResult(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const ok = source.ok === true;
  const code =
    typeof source.code === 'string' && source.code
      ? source.code.slice(0, 64)
      : ok
        ? 'OK'
        : 'EXTENSION_UNAVAILABLE';
  const message =
    typeof source.message === 'string' && source.message
      ? source.message.slice(0, 400)
      : ok
        ? 'Permintaan notifikasi diterima.'
        : NOTIFICATION_EXTENSION_UNRESPONSIVE_MESSAGE;

  return {
    ok,
    code,
    message,
    scheduledCount: Number.isFinite(source.scheduledCount)
      ? Math.max(0, Math.min(100000, Math.floor(source.scheduledCount)))
      : 0,
    nextReminderAt:
      typeof source.nextReminderAt === 'string' ? source.nextReminderAt.slice(0, 64) : null,
  };
}

function requestExtensionNotification({
  requestType,
  extra = {},
  timeoutMs = 8000,
  timeoutMessage = NOTIFICATION_EXTENSION_UNRESPONSIVE_MESSAGE,
} = {}) {
  const fallback = () => ({
    ok: false,
    code: 'EXTENSION_UNRESPONSIVE',
    message: timeoutMessage,
    scheduledCount: 0,
    nextReminderAt: null,
  });

  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(fallback());
      return;
    }

    const requestId = `kk-notif-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      resolve(sanitizeNotificationBridgeResult(result));
    };

    const onMessage = (event) => {
      if (event.source !== window) return;
      if (event.origin !== EXTENSION_BRIDGE_ALLOWED_ORIGIN) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type !== EXTENSION_NOTIFICATION_RESPONSE_TYPE) return;
      if (data.channel !== EXTENSION_BRIDGE_CHANNEL) return;
      if (data.requestId !== requestId) return;
      finish(data.result);
    };

    const timer = window.setTimeout(() => {
      finish(fallback());
    }, Math.max(1000, timeoutMs));

    window.addEventListener('message', onMessage);

    try {
      window.postMessage(
        {
          type: requestType,
          channel: EXTENSION_BRIDGE_CHANNEL,
          requestId,
          ...extra,
        },
        EXTENSION_BRIDGE_ALLOWED_ORIGIN
      );
    } catch {
      finish(fallback());
    }
  });
}

export function requestNotificationScheduleUpdate(schedule, { timeoutMs = 8000 } = {}) {
  return requestExtensionNotification({
    requestType: EXTENSION_NOTIFICATION_SCHEDULE_REQUEST_TYPE,
    extra: { schedule },
    timeoutMs,
    timeoutMessage: NOTIFICATION_EXTENSION_UNRESPONSIVE_MESSAGE,
  });
}

export function requestNotificationTest({ timeoutMs = 8000 } = {}) {
  return requestExtensionNotification({
    requestType: EXTENSION_NOTIFICATION_TEST_REQUEST_TYPE,
    timeoutMs,
    timeoutMessage: NOTIFICATION_EXTENSION_UNRESPONSIVE_MESSAGE,
  });
}
