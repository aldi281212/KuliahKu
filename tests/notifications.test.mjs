import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  LOCAL_STATUS,
  SOURCES,
  SUBMISSION_STATUS,
} from '../src/connectors/types.js';
import {
  NOTIFICATION_REMINDERS,
  buildDeadlineNotificationSchedule,
  sanitizeNotificationSettings,
} from '../src/utils/deadlineNotifications.js';
import {
  ALLOWED_APP_ORIGIN,
  NOTIFICATION_ALARM_NAME,
  NOTIFICATION_HISTORY_STORAGE_KEY,
  NOTIFICATION_SCHEDULE_STORAGE_KEY,
  REMINDER_OFFSETS_MS,
  TASK_CHANGE_NOTIFICATION_ID_PREFIX,
  addSentReminders,
  buildReminderInstances,
  buildReminderKey,
  formatDeadlineNotification,
  formatNotificationBatch,
  formatTaskChangeNotification,
  formatWibClock,
  getDueReminders,
  groupDueReminders,
  isTaskChangeNotificationEnabled,
  pruneHistory,
  sanitizeNotificationSchedule,
  sanitizeTaskChangeSummary,
} from '../extension/lib/notificationEngine.js';

const root = process.cwd();
let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2030-01-01T00:00:00.000Z');

function makeTask(overrides = {}) {
  return {
    id: 'calendar:kuis-13',
    title: 'Kuis 13',
    courseName: 'Kalkulus 2025A',
    academicTerm: '2026/2027 Ganjil',
    dueAt: new Date(NOW + 5 * DAY).toISOString(),
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
    hidden: false,
    archived: false,
    isAttendance: false,
    source: SOURCES.CALENDAR,
    notes: 'CATATAN PRIBADI RAHASIA',
    checklist: [{ id: 'c1', text: 'CHECKLIST RAHASIA', done: false }],
    url: 'https://frasa.example/calendar/export_execute.php?authtoken=TOKEN_RAHASIA',
    ...overrides,
  };
}

function baseSettings(overrides = {}) {
  return {
    activeTerm: '2026/2027 Ganjil',
    deadlineNotifications: sanitizeNotificationSettings(),
    ...overrides,
  };
}

await test('jadwal notifikasi hanya memuat tugas aktif, tidak tersembunyi, belum terkirim/dinilai, dan deadline masa depan', () => {
  const assignments = [
    makeTask({ id: 'calendar:valid', title: 'Tugas Valid' }),
    makeTask({ id: 'calendar:done', title: 'Sudah Dikerjakan', localStatus: LOCAL_STATUS.DONE }),
    makeTask({ id: 'calendar:other-term', academicTerm: '2025/2026 Genap' }),
    makeTask({ id: 'calendar:hidden', hidden: true }),
    makeTask({ id: 'calendar:archived', archived: true }),
    makeTask({ id: 'calendar:submitted', submissionStatus: SUBMISSION_STATUS.SUBMITTED }),
    makeTask({ id: 'calendar:graded', submissionStatus: SUBMISSION_STATUS.GRADED }),
    makeTask({ id: 'calendar:past', dueAt: new Date(NOW - HOUR).toISOString() }),
    makeTask({ id: 'calendar:invalid-date', dueAt: 'bukan-tanggal' }),
    makeTask({ id: 'calendar:no-date', dueAt: null }),
    makeTask({
      id: 'calendar:attendance',
      title: 'Daftar Hadir',
      isAttendance: true,
      courseName: 'Kalkulus 2025A',
    }),
    makeTask({ id: 'calendar:manual-active', source: SOURCES.MANUAL, title: 'Tugas Manual' }),
  ];

  const schedule = buildDeadlineNotificationSchedule({
    assignments,
    settings: baseSettings(),
    now: new Date(NOW),
  });

  assert.deepEqual(
    schedule.tasks.map((task) => task.id),
    ['calendar:done', 'calendar:manual-active', 'calendar:valid']
  );
  const done = schedule.tasks.find((task) => task.id === 'calendar:done');
  assert.equal(done.doneLocally, true);
  assert.equal(schedule.tasks.find((task) => task.id === 'calendar:valid').doneLocally, false);

  // Event daftar hadir selalu dikecualikan, termasuk dari data lama dengan
  // preferensi hideAttendanceEvents: false atau judul Daftar Hadir Pertemuan 14.
  const withLegacyAttendancePreference = buildDeadlineNotificationSchedule({
    assignments: [
      makeTask({ id: 'calendar:attendance-flag', isAttendance: true }),
      makeTask({
        id: 'calendar:attendance-title',
        title: 'Daftar Hadir Pertemuan 14',
        isAttendance: false,
      }),
    ],
    settings: baseSettings({ hideAttendanceEvents: false }),
    now: new Date(NOW),
  });
  assert.equal(withLegacyAttendancePreference.tasks.length, 0);

  const manualAttendanceTitle = buildDeadlineNotificationSchedule({
    assignments: [
      makeTask({
        id: 'manual:attendance-title',
        source: SOURCES.MANUAL,
        title: 'Daftar Hadir Manual',
      }),
    ],
    settings: baseSettings(),
    now: new Date(NOW),
  });
  assert.equal(manualAttendanceTitle.tasks.length, 1);
  assert.equal(manualAttendanceTitle.tasks[0].id, 'manual:attendance-title');

  // Bila notifikasi dimatikan, jadwal tidak membawa tugas yang perlu diingatkan.
  const disabled = buildDeadlineNotificationSchedule({
    assignments: [makeTask()],
    settings: baseSettings({
      deadlineNotifications: sanitizeNotificationSettings({ enabled: false }),
    }),
    now: new Date(NOW),
  });
  assert.equal(disabled.settings.enabled, false);
  assert.deepEqual(disabled.tasks, []);
});

await test('payload jadwal tidak mengandung calendar URL, token, kode pairing, catatan, atau checklist', () => {
  const schedule = buildDeadlineNotificationSchedule({
    assignments: [
      makeTask({
        id: 'calendar:aman',
        title: 'Kuis 13',
        notes: 'Catatan rahasia',
        checklist: [{ id: '1', text: 'Checklist rahasia', done: true }],
        calendarUrl: 'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=abc',
        pairingCode: 'PAIRING_RAHASIA',
        password: 'PASSWORD_RAHASIA',
      }),
    ],
    settings: baseSettings(),
    now: new Date(NOW),
  });
  const serialized = JSON.stringify(schedule);
  for (const forbidden of [
    'catatan',
    'CATATAN',
    'checklist',
    'CHECKLIST',
    'calendarUrl',
    'authtoken',
    'export_execute.php',
    'pairing',
    'password',
    'TOKEN_RAHASIA',
  ]) {
    assert.equal(serialized.includes(forbidden), false, `payload bocor: ${forbidden}`);
  }
  for (const task of schedule.tasks) {
    assert.deepEqual(Object.keys(task).sort(), [
      'courseName',
      'doneLocally',
      'dueAt',
      'id',
      'title',
    ]);
  }
});

await test('pengingat H-3, H-1, dan 6 jam dihitung benar serta pengaturan pilihan dihormati', () => {
  const dueAt = new Date(NOW + 10 * DAY).toISOString();
  const base = {
    version: 1,
    settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
    tasks: [
      {
        id: 'tugas-1',
        title: 'Kuis 13',
        courseName: 'Kalkulus 2025A',
        dueAt,
        doneLocally: false,
      },
    ],
  };
  const sanitized = sanitizeNotificationSchedule(base, { nowMs: NOW });
  assert.equal(sanitized.ok, true);
  const instances = buildReminderInstances(sanitized.schedule, { nowMs: NOW });
  assert.equal(instances.length, 3);
  const dueMs = Date.parse(dueAt);
  for (const instance of instances) {
    assert.equal(
      instance.triggerAtMs,
      dueMs - REMINDER_OFFSETS_MS[instance.reminderType],
      instance.reminderType
    );
  }
  assert.deepEqual(
    instances.map((item) => item.reminderType).sort(),
    ['d1', 'd3', 'h6']
  );
  assert.equal(new Set(instances.map((item) => item.key)).size, 3);

  // Hanya 1 hari dan 6 jam yang aktif.
  const partial = sanitizeNotificationSchedule(
    {
      ...base,
      settings: { enabled: true, reminders: { d3: false, d1: true, h6: true } },
    },
    { nowMs: NOW }
  );
  assert.equal(partial.ok, true);
  assert.deepEqual(
    buildReminderInstances(partial.schedule, { nowMs: NOW })
      .map((item) => item.reminderType)
      .sort(),
    ['d1', 'h6']
  );

  // Tepat pada waktu trigger, pengingat dianggap jatuh tempo.
  const justBefore = getDueReminders(partial.schedule, {}, dueMs - DAY - 1);
  assert.equal(justBefore.due.length, 0);
  const atTrigger = getDueReminders(partial.schedule, {}, dueMs - DAY);
  assert.deepEqual(
    atTrigger.due.map((item) => item.reminderType),
    ['d1']
  );
  const afterSixHours = getDueReminders(partial.schedule, {}, dueMs - 6 * HOUR);
  assert.deepEqual(
    afterSixHours.due.map((item) => item.reminderType).sort(),
    ['d1', 'h6']
  );
  assert.equal(atTrigger.nextTriggerAtMs, dueMs - 6 * HOUR);
});

await test('pengingat yang sama tidak dikirim dua kali dan riwayat lama dibersihkan', () => {
  const dueAt = new Date(NOW + 10 * DAY).toISOString();
  const key = buildReminderKey('tugas-1', 'd1', dueAt);
  const schedule = {
    version: 1,
    settings: { enabled: true, reminders: { d3: false, d1: true, h6: false } },
    tasks: [
      { id: 'tugas-1', title: 'Kuis 13', courseName: 'Kalkulus', dueAt, doneLocally: false },
    ],
  };
  const trigger = Date.parse(dueAt) - DAY;
  const first = getDueReminders(schedule, {}, trigger);
  assert.equal(first.due.length, 1);
  assert.equal(first.due[0].key, key);
  const history = addSentReminders({}, first.due.map((item) => item.key), trigger);
  const second = getDueReminders(schedule, history, trigger);
  assert.equal(second.due.length, 0);
  const later = getDueReminders(schedule, history, trigger + 60 * 1000);
  assert.equal(later.due.length, 0);
  assert.equal(later.nextTriggerAtMs, null);

  const oldHistory = {
    ...history,
    [key]: { sentAt: new Date(trigger).toISOString() },
    ['key-lama']: { sentAt: new Date(trigger - 45 * DAY).toISOString() },
    ['key-banyak']: { sentAt: new Date(trigger).toISOString() },
  };
  const prunedByAge = pruneHistory(oldHistory, trigger + DAY);
  assert.deepEqual(Object.keys(prunedByAge), [key, 'key-banyak']);
  const prunedByCount = pruneHistory(history, trigger, { maxEntries: 1 });
  assert.equal(Object.keys(prunedByCount).length, 1);
});

await test('teks notifikasi membedakan tugas selesai lokal dan memuat judul, mata kuliah, serta WIB', () => {
  const dueAt = new Date('2026-12-27T16:59:00.000Z').toISOString(); // 27 Des 2026 23.59 WIB
  const nowMs = Date.parse('2026-12-26T05:00:00.000Z');
  const normal = formatDeadlineNotification(
    {
      title: 'Kuis 13',
      courseName: 'Kalkulus 2025A',
      dueAtMs: Date.parse(dueAt),
      doneLocally: false,
    },
    nowMs
  );
  assert.equal(normal.title, 'Deadline KuliahKu');
  assert.ok(normal.message.includes('Kuis 13'));
  assert.ok(normal.message.includes('Kalkulus 2025A'));
  assert.ok(normal.message.includes('besok pukul 23.59 WIB'));
  assert.equal(formatWibClock(Date.parse(dueAt)), '23.59');

  const done = formatDeadlineNotification(
    {
      title: 'Kuis 13',
      courseName: 'Kalkulus 2025A',
      dueAtMs: Date.parse(dueAt),
      doneLocally: true,
    },
    nowMs
  );
  assert.ok(done.message.includes('Sudah dikerjakan, tetapi belum ditandai terkirim di Scalsa.'));
  assert.ok(done.message.includes('Kalkulus 2025A'));
  assert.ok(done.message.includes('23.59 WIB'));

  const grouped = formatNotificationBatch(
    [
      {
        display: {
          title: 'Tugas A',
          courseName: 'Matkul A',
          dueAtMs: Date.parse('2026-12-27T16:59:00.000Z'),
          doneLocally: false,
          triggerAtMs: nowMs,
        },
        keys: ['a'],
      },
      {
        display: {
          title: 'Tugas B',
          courseName: 'Matkul B',
          dueAtMs: Date.parse('2026-12-27T16:59:00.000Z'),
          doneLocally: true,
          triggerAtMs: nowMs,
        },
        keys: ['b'],
      },
    ],
    nowMs
  );
  assert.equal(grouped.title, 'Deadline KuliahKu');
  assert.ok(grouped.message.startsWith('2 pengingat deadline:'));
  assert.ok(grouped.message.includes('Tugas A (Matkul A)'));
  assert.ok(grouped.message.includes('belum ditandai terkirim'));
});

await test('pengaturan default tugas baru aktif, bisa dimatikan, dan tidak mengubah pengingat deadline', () => {
  const defaults = sanitizeNotificationSettings(undefined);
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.taskChanges, true);
  assert.deepEqual(defaults.reminders, { d3: true, d1: true, h6: true });

  const off = sanitizeNotificationSettings({ enabled: true, taskChanges: false });
  assert.equal(off.taskChanges, false);
  assert.equal(off.enabled, true);

  const schedule = buildDeadlineNotificationSchedule({
    assignments: [makeTask({ dueAt: new Date(NOW + 5 * DAY).toISOString() })],
    settings: baseSettings({
      deadlineNotifications: off,
    }),
    now: new Date(NOW),
  });
  assert.equal(schedule.settings.taskChanges, false);
  assert.equal(schedule.settings.enabled, true);
  assert.equal(schedule.tasks.length, 1);
  const instances = buildReminderInstances(schedule, { nowMs: NOW });
  assert.deepEqual(
    instances.map((item) => item.reminderType).sort(),
    ['d1', 'd3', 'h6']
  );

  // Jadwal lama tanpa field taskChanges tetap dianggap aktif.
  const legacy = sanitizeNotificationSchedule(
    {
      version: 1,
      settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
      tasks: [],
    },
    { nowMs: NOW }
  );
  assert.equal(legacy.ok, true);
  assert.equal(legacy.schedule.settings.taskChanges, true);
  assert.deepEqual(isTaskChangeNotificationEnabled(legacy.schedule), {
    enabled: true,
    taskChanges: true,
  });
  assert.deepEqual(
    isTaskChangeNotificationEnabled({
      settings: { enabled: false, reminders: {}, taskChanges: true },
    }),
    { enabled: false, taskChanges: true }
  );
  assert.deepEqual(
    isTaskChangeNotificationEnabled({
      settings: { enabled: true, reminders: {}, taskChanges: false },
    }),
    { enabled: true, taskChanges: false }
  );
});

await test('format notifikasi perubahan tugas: patokan awal diam, satu tugas baru dengan WIB, deadline berubah, dan gabungan ringkas', () => {
  assert.equal(
    formatTaskChangeNotification({
      baseline: true,
      newTasksCount: 0,
      deadlineChangedCount: 0,
      totalChanges: 0,
      newTasks: [],
      deadlineChanges: [],
    }),
    null
  );
  assert.equal(
    formatTaskChangeNotification({
      baseline: false,
      newTasksCount: 0,
      deadlineChangedCount: 0,
      totalChanges: 0,
      newTasks: [],
      deadlineChanges: [],
    }),
    null
  );
  assert.equal(formatTaskChangeNotification('bukan objek'), null);

  const newTask = formatTaskChangeNotification({
    baseline: false,
    newTasksCount: 1,
    deadlineChangedCount: 0,
    totalChanges: 1,
    newTasks: [
      {
        type: 'new',
        title: 'Kuis 14',
        courseName: 'Kalkulus 2025A',
        dueAt: '2027-01-04T16:59:00.000Z',
        notes: 'CATATAN RAHASIA',
        checklist: [{ text: 'CHECKLIST RAHASIA' }],
        calendarUrl: 'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=TOKEN',
      },
    ],
    deadlineChanges: [],
  });
  assert.equal(newTask.title, '1 tugas baru dari Scalsa');
  assert.equal(
    newTask.message,
    'Kuis 14 — Kalkulus 2025A\nDeadline Senin, 4 Januari 2027 pukul 23.59 WIB'
  );
  for (const forbidden of ['RAHASIA', 'authtoken', 'export_execute.php', 'CATATAN', 'CHECKLIST']) {
    assert.equal(JSON.stringify(newTask).includes(forbidden), false, `bocor: ${forbidden}`);
  }

  const changed = formatTaskChangeNotification({
    baseline: false,
    newTasksCount: 0,
    deadlineChangedCount: 1,
    totalChanges: 1,
    newTasks: [],
    deadlineChanges: [
      {
        type: 'deadline_changed',
        title: 'Presentasi Arsitektur Microservices',
        courseName: 'Rekayasa Perangkat Lunak',
        oldDueAt: '2027-01-04T16:59:00.000Z',
        newDueAt: '2027-01-05T16:59:00.000Z',
      },
    ],
  });
  assert.equal(changed.title, '1 deadline berubah dari Scalsa');
  assert.ok(changed.message.includes('Presentasi Arsitektur Microservices'));
  assert.ok(changed.message.includes('Rekayasa Perangkat Lunak'));
  assert.ok(changed.message.includes('Deadline berubah dari Senin, 4 Januari 2027 pukul 23.59 WIB'));
  assert.ok(changed.message.includes('menjadi Selasa, 5 Januari 2027 pukul 23.59 WIB'));

  const batch = formatTaskChangeNotification({
    baseline: false,
    newTasksCount: 2,
    deadlineChangedCount: 1,
    totalChanges: 3,
    newTasks: [
      { type: 'new', title: 'Tugas A', courseName: 'Matkul A', dueAt: '2027-01-04T16:59:00.000Z' },
      { type: 'new', title: 'Tugas B', courseName: 'Matkul B', dueAt: '2027-01-05T16:59:00.000Z' },
    ],
    deadlineChanges: [
      {
        type: 'deadline_changed',
        title: 'Tugas C',
        courseName: 'Matkul C',
        oldDueAt: '2027-01-06T16:59:00.000Z',
        newDueAt: '2027-01-07T16:59:00.000Z',
      },
    ],
  });
  assert.equal(batch.title, '3 perubahan tugas dari Scalsa');
  assert.equal(batch.message, '2 tugas baru dan 1 deadline berubah. Buka KuliahKu untuk melihatnya.');

  const sanitized = sanitizeTaskChangeSummary({
    baseline: false,
    newTasksCount: 99,
    deadlineChangedCount: 99,
    totalChanges: 198,
    newTasks: [
      {
        type: 'new',
        title: 'Kuis 14',
        courseName: 'Kalkulus 2025A',
        dueAt: '2027-01-04T16:59:00.000Z',
        notes: 'RAHASIA',
        token: 'RAHASIA',
      },
      { type: 'deadline_changed', title: 'Salah Tipe', courseName: 'X', dueAt: '2027-01-04T16:59:00.000Z' },
    ],
    deadlineChanges: [
      {
        type: 'deadline_changed',
        title: 'Tugas C',
        courseName: 'Matkul C',
        oldDueAt: '2027-01-06T16:59:00.000Z',
        newDueAt: '2027-01-06T16:59:00.000Z',
      },
    ],
    calendarUrl: 'RAHASIA',
  });
  assert.equal(sanitized.newTasks.length, 1);
  assert.equal(sanitized.deadlineChanges.length, 0);
  assert.equal(sanitized.totalChanges, 198);
  assert.equal(JSON.stringify(sanitized).includes('RAHASIA'), false);
});

function createFakeChrome() {
  const storageData = {};
  const alarms = new Map();
  const alarmCalls = { create: [], clear: [] };
  const notifications = [];
  const tabsCalls = { query: [], create: [], update: [] };
  const windowsCalls = { update: [] };
  const chrome = {
    runtime: {
      id: 'ext-notif-test',
      getURL: (file) => `chrome-extension://ext-notif-test/${file}`,
      lastError: null,
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener() {} },
    },
    storage: {
      local: {
        async get(keys) {
          const result = {};
          for (const key of Array.isArray(keys) ? keys : [keys]) {
            if (key in storageData) result[key] = JSON.parse(JSON.stringify(storageData[key]));
          }
          return result;
        },
        async set(values) {
          for (const [key, value] of Object.entries(values)) {
            storageData[key] = JSON.parse(JSON.stringify(value));
          }
        },
        async remove(keys) {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete storageData[key];
        },
      },
      onChanged: { addListener() {} },
    },
    alarms: {
      async create(name, info) {
        alarmCalls.create.push({ name, info });
        alarms.set(name, { name, ...info });
      },
      async clear(name) {
        alarmCalls.clear.push(name);
        return alarms.delete(name);
      },
      async get(name) {
        return alarms.get(name) || null;
      },
    },
    notifications: {
      async create(id, options) {
        notifications.push({ id, options });
        return id;
      },
      async clear() {
        return true;
      },
      async getAll() {
        return Object.fromEntries(notifications.map((item) => [item.id, true]));
      },
    },
    tabs: {
      async query(queryInfo) {
        tabsCalls.query.push(queryInfo);
        return chrome.__tabs || [];
      },
      async create(properties) {
        tabsCalls.create.push(properties);
        return { id: 99, ...properties };
      },
      async update(tabId, properties) {
        tabsCalls.update.push({ tabId, properties });
        return { id: tabId, ...properties };
      },
    },
    windows: {
      async update(windowId, properties) {
        windowsCalls.update.push({ windowId, properties });
        return { id: windowId };
      },
    },
    action: {
      async setBadgeBackgroundColor() {},
      async setBadgeText() {},
    },
  };
  return { chrome, storageData, alarms, alarmCalls, notifications, tabsCalls, windowsCalls };
}

const backgroundNoChrome = await import('../extension/background.js');

await test('service worker: jadwal mengirim sekali, deadline berubah membatalkan jadwal lama, dan mematikan notifikasi membersihkan alarm', async () => {
  const fake = createFakeChrome();
  const previousChrome = globalThis.chrome;
  try {
    globalThis.chrome = fake.chrome;
    const dueAt = new Date(NOW + 3 * DAY + HOUR).toISOString();
    const initialSchedule = {
      version: 1,
      settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
      tasks: [
        { id: 'tugas-1', title: 'Kuis 13', courseName: 'Kalkulus 2025A', dueAt, doneLocally: false },
      ],
    };

    const saved = await backgroundNoChrome.saveNotificationSchedule(initialSchedule, {
      nowMs: NOW,
    });
    assert.equal(saved.ok, true);
    assert.equal(fake.notifications.length, 0);
    const oldTrigger = Date.parse(dueAt) - 3 * DAY;
    assert.equal(fake.alarms.get(NOTIFICATION_ALARM_NAME).when, oldTrigger);

    // Pengingat H-3 jatuh tempo: terkirim satu kali.
    const firstRun = await backgroundNoChrome.processDueNotifications({ nowMs: oldTrigger });
    assert.equal(firstRun.sentCount, 1);
    assert.equal(fake.notifications.length, 1);
    assert.equal(fake.notifications[0].options.title, 'Deadline KuliahKu');
    assert.ok(fake.notifications[0].options.message.includes('Kuis 13'));
    const historyKeys = Object.keys(fake.storageData[NOTIFICATION_HISTORY_STORAGE_KEY]);
    assert.ok(historyKeys.includes(buildReminderKey('tugas-1', 'd3', dueAt)));
    assert.equal(fake.alarms.get(NOTIFICATION_ALARM_NAME).when, Date.parse(dueAt) - DAY);

    // Panggilan ulang pada waktu yang sama tidak mengirim dobel.
    const repeatRun = await backgroundNoChrome.processDueNotifications({ nowMs: oldTrigger });
    assert.equal(repeatRun.sentCount, 0);
    assert.equal(fake.notifications.length, 1);

    // Deadline berubah: jadwal lama diganti dan alarm lama dibatalkan.
    const newDueAt = new Date(NOW + 8 * DAY).toISOString();
    const changedSchedule = {
      ...initialSchedule,
      tasks: [
        { id: 'tugas-1', title: 'Kuis 13', courseName: 'Kalkulus 2025A', dueAt: newDueAt, doneLocally: false },
      ],
    };
    const changed = await backgroundNoChrome.saveNotificationSchedule(changedSchedule, {
      nowMs: NOW + DAY,
    });
    assert.equal(changed.ok, true);
    assert.equal(
      fake.storageData[NOTIFICATION_SCHEDULE_STORAGE_KEY].tasks[0].dueAt,
      newDueAt
    );
    assert.equal(
      fake.alarms.get(NOTIFICATION_ALARM_NAME).when,
      Date.parse(newDueAt) - 3 * DAY
    );
    assert.equal(fake.storageData[NOTIFICATION_SCHEDULE_STORAGE_KEY].tasks[0].dueAt !== dueAt, true);

    // Waktu alarm lama lewat: tidak ada notifikasi untuk deadline lama.
    const oldAlarmRun = await backgroundNoChrome.processDueNotifications({
      nowMs: oldTrigger + 10 * 60 * 1000,
    });
    assert.equal(oldAlarmRun.sentCount, 0);
    assert.equal(fake.notifications.length, 1);

    // Mematikan notifikasi membatalkan alarm dan mengosongkan jadwal tertunda.
    const disabled = await backgroundNoChrome.saveNotificationSchedule(
      {
        ...changedSchedule,
        settings: { enabled: false, reminders: { d3: true, d1: true, h6: true } },
      },
      { nowMs: NOW + DAY }
    );
    assert.equal(disabled.ok, true);
    assert.equal(disabled.scheduledCount, 0);
    assert.equal(fake.alarms.has(NOTIFICATION_ALARM_NAME), false);
    assert.deepEqual(fake.storageData[NOTIFICATION_SCHEDULE_STORAGE_KEY].tasks, []);
    const afterDisable = await backgroundNoChrome.processDueNotifications({
      nowMs: Date.parse(newDueAt) - 6 * HOUR,
    });
    assert.equal(afterDisable.sentCount, 0);
    assert.equal(fake.notifications.length, 1);
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }
});

await test('service worker: tugas terkirim/dinilai/disembunyikan/diarsipkan tidak dijadwalkan dan pengingat terlewat digabung satu notifikasi', async () => {
  const fake = createFakeChrome();
  const previousChrome = globalThis.chrome;
  try {
    globalThis.chrome = fake.chrome;
    const tasks = [];
    for (let index = 0; index < 5; index += 1) {
      tasks.push({
        id: `tugas-${index}`,
        title: `Tugas ${index}`,
        courseName: 'Matematika',
        dueAt: new Date(NOW + 4 * DAY + 5 * HOUR + index * HOUR).toISOString(),
        doneLocally: index === 0,
      });
    }
    const schedule = {
      version: 1,
      settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
      tasks,
    };
    // Disimpan saat semua trigger masih di masa depan (Chrome lalu ditutup).
    const saved = await backgroundNoChrome.saveNotificationSchedule(schedule, {
      nowMs: NOW,
    });
    assert.equal(saved.ok, true);
    assert.equal(fake.notifications.length, 0);

    // Chrome dibuka lagi setelah beberapa pengingat terlewat, deadline masih di masa depan.
    const reopenedAt = NOW + 4 * DAY + 4 * HOUR;
    const catchUp = await backgroundNoChrome.processDueNotifications({ nowMs: reopenedAt });
    assert.equal(catchUp.sentCount > 0, true);
    assert.equal(fake.notifications.length, 1, 'pengingat terlewat harus digabung');
    const message = fake.notifications[0].options.message;
    assert.ok(message.includes('pengingat deadline:'));
    assert.ok(message.includes('tugas lain'));
    assert.ok(message.length <= 1200);

    const history = fake.storageData[NOTIFICATION_HISTORY_STORAGE_KEY];
    const dueAtFirstTask = tasks[0].dueAt;
    for (const type of ['d3', 'd1', 'h6']) {
      assert.ok(history[buildReminderKey('tugas-0', type, dueAtFirstTask)]);
    }

    // Pemeriksaan berikutnya tidak mengirim ulang pengingat yang sudah tercatat.
    const again = await backgroundNoChrome.processDueNotifications({ nowMs: reopenedAt + 1 });
    assert.equal(again.sentCount, 0);
    assert.equal(fake.notifications.length, 1);

    // Tugas yang tidak lagi eligible tidak ada di jadwal baru (kosong -> alarm dibersihkan).
    const cleared = await backgroundNoChrome.saveNotificationSchedule(
      {
        version: 1,
        settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
        tasks: [],
      },
      { nowMs: reopenedAt }
    );
    assert.equal(cleared.ok, true);
    assert.equal(fake.alarms.has(NOTIFICATION_ALARM_NAME), false);
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }

  // Empat keadaan tugas tidak eligible bagi frontend.
  const settings = baseSettings();
  const statusVariants = [
    makeTask({ id: 'x-submitted', submissionStatus: SUBMISSION_STATUS.SUBMITTED }),
    makeTask({ id: 'x-graded', submissionStatus: SUBMISSION_STATUS.GRADED }),
    makeTask({ id: 'x-hidden', hidden: true }),
    makeTask({ id: 'x-archived', archived: true }),
  ];
  const built = buildDeadlineNotificationSchedule({
    assignments: statusVariants,
    settings,
    now: new Date(NOW),
  });
  assert.deepEqual(built.tasks, []);
});

await test('service worker menolak payload sensitif/tidak valid dan menampilkan notifikasi tes', async () => {
  const fake = createFakeChrome();
  const previousChrome = globalThis.chrome;
  try {
    globalThis.chrome = fake.chrome;
    const sensitive = await backgroundNoChrome.saveNotificationSchedule({
      version: 1,
      settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
      tasks: [
        {
          id: 't1',
          title: 'Kuis',
          courseName: 'Kalkulus',
          dueAt: new Date(NOW + 5 * DAY).toISOString(),
          doneLocally: false,
          notes: 'catatan rahasia',
        },
      ],
    });
    assert.equal(sensitive.ok, false);
    assert.equal(sensitive.code, 'SENSITIVE_FIELD_REJECTED');
    assert.equal(fake.alarms.has(NOTIFICATION_ALARM_NAME), false);

    const badField = await backgroundNoChrome.saveNotificationSchedule(
      {
        version: 1,
        settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
        tasks: [
          {
            id: 't1',
            title: 'Kuis',
            courseName: 'Kalkulus',
            dueAt: new Date(NOW + 5 * DAY).toISOString(),
            doneLocally: false,
            foo: 'bar',
          },
        ],
      },
      { nowMs: NOW }
    );
    assert.equal(badField.ok, false);
    assert.equal(badField.code, 'UNKNOWN_FIELD_REJECTED');

    const tooMany = await backgroundNoChrome.saveNotificationSchedule(
      {
        version: 1,
        settings: { enabled: true, reminders: { d3: true, d1: true, h6: true } },
        tasks: Array.from({ length: 301 }, (_, index) => ({
          id: `t-${index}`,
          title: 'Kuis',
          courseName: 'Kalkulus',
          dueAt: new Date(NOW + 5 * DAY).toISOString(),
          doneLocally: false,
        })),
      },
      { nowMs: NOW }
    );
    assert.equal(tooMany.ok, false);
    assert.equal(tooMany.code, 'NOTIFICATION_PAYLOAD_TOO_LARGE');

    const tested = await backgroundNoChrome.showTestNotification();
    assert.equal(tested.ok, true);
    assert.equal(fake.notifications.length, 1);
    assert.equal(fake.notifications[0].options.title, 'Deadline KuliahKu');
    assert.ok(fake.notifications[0].options.message.includes('Notifikasi tes'));

    // Klik notifikasi membuka atau memfokuskan halaman KuliahKu lokal.
    fake.chrome.__tabs = [
      { id: 7, windowId: 2, url: 'http://127.0.0.1:5173/' },
    ];
    const focused = await backgroundNoChrome.openKuliahKuApp();
    assert.equal(focused, true);
    assert.deepEqual(fake.tabsCalls.update[0], { tabId: 7, properties: { active: true } });
    assert.deepEqual(fake.windowsCalls.update[0], {
      windowId: 2,
      properties: { focused: true },
    });

    fake.chrome.__tabs = [];
    const opened = await backgroundNoChrome.openKuliahKuApp();
    assert.equal(opened, true);
    assert.deepEqual(fake.tabsCalls.create[0], { url: ALLOWED_APP_ORIGIN });
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }
});

await test('service worker: notifikasi tugas baru digabung satu per sinkron dan berhenti saat sakelar tugas atau sakelar utama dimatikan', async () => {
  const fake = createFakeChrome();
  const previousChrome = globalThis.chrome;
  try {
    globalThis.chrome = fake.chrome;
    const singleChange = {
      baseline: false,
      newTasksCount: 1,
      deadlineChangedCount: 0,
      totalChanges: 1,
      newTasks: [
        {
          type: 'new',
          title: 'Kuis 14',
          courseName: 'Kalkulus 2025A',
          dueAt: '2027-01-04T16:59:00.000Z',
        },
      ],
      deadlineChanges: [],
    };
    const batchChange = {
      baseline: false,
      newTasksCount: 2,
      deadlineChangedCount: 1,
      totalChanges: 3,
      newTasks: [
        { type: 'new', title: 'Tugas A', courseName: 'Matkul A', dueAt: '2027-01-04T16:59:00.000Z' },
        { type: 'new', title: 'Tugas B', courseName: 'Matkul B', dueAt: '2027-01-05T16:59:00.000Z' },
      ],
      deadlineChanges: [
        {
          type: 'deadline_changed',
          title: 'Tugas C',
          courseName: 'Matkul C',
          oldDueAt: '2027-01-06T16:59:00.000Z',
          newDueAt: '2027-01-07T16:59:00.000Z',
        },
      ],
    };

    const first = await backgroundNoChrome.showTaskChangeNotification(singleChange, { nowMs: NOW });
    assert.equal(first.ok, true);
    assert.equal(first.shown, true);
    assert.equal(fake.notifications.length, 1);
    assert.ok(fake.notifications[0].id.startsWith(TASK_CHANGE_NOTIFICATION_ID_PREFIX));
    assert.equal(fake.notifications[0].options.title, '1 tugas baru dari Scalsa');
    assert.equal(
      fake.notifications[0].options.message,
      'Kuis 14 — Kalkulus 2025A\nDeadline Senin, 4 Januari 2027 pukul 23.59 WIB'
    );

    // Banyak perubahan pada satu sinkron tetap satu notifikasi ringkas.
    const batch = await backgroundNoChrome.showTaskChangeNotification(batchChange, {
      nowMs: NOW + 1000,
    });
    assert.equal(batch.shown, true);
    assert.equal(fake.notifications.length, 2);
    assert.equal(fake.notifications[1].options.title, '3 perubahan tugas dari Scalsa');
    assert.equal(
      fake.notifications[1].options.message,
      '2 tugas baru dan 1 deadline berubah. Buka KuliahKu untuk melihatnya.'
    );

    // Patokan awal dan sinkron tanpa perubahan tidak menampilkan notifikasi.
    const baseline = await backgroundNoChrome.showTaskChangeNotification(
      { baseline: true, totalChanges: 0, newTasksCount: 0, deadlineChangedCount: 0 },
      { nowMs: NOW + 2000 }
    );
    assert.equal(baseline.shown, false);
    const empty = await backgroundNoChrome.showTaskChangeNotification(
      { baseline: false, totalChanges: 0, newTasksCount: 0, deadlineChangedCount: 0 },
      { nowMs: NOW + 3000 }
    );
    assert.equal(empty.shown, false);
    assert.equal(fake.notifications.length, 2);

    // Sakelar "Tugas baru dan deadline berubah" mati.
    const savedOff = await backgroundNoChrome.saveNotificationSchedule(
      {
        version: 1,
        settings: {
          enabled: true,
          taskChanges: false,
          reminders: { d3: true, d1: true, h6: true },
        },
        tasks: [],
      },
      { nowMs: NOW }
    );
    assert.equal(savedOff.ok, true);
    const suppressed = await backgroundNoChrome.showTaskChangeNotification(singleChange, {
      nowMs: NOW + 4000,
    });
    assert.equal(suppressed.shown, false);
    assert.equal(suppressed.code, 'TASK_CHANGES_DISABLED');
    assert.equal(fake.notifications.length, 2);

    // Sakelar utama notifikasi mati: semua notifikasi KuliahKu berhenti.
    const savedMainOff = await backgroundNoChrome.saveNotificationSchedule(
      {
        version: 1,
        settings: {
          enabled: false,
          taskChanges: true,
          reminders: { d3: true, d1: true, h6: true },
        },
        tasks: [],
      },
      { nowMs: NOW }
    );
    assert.equal(savedMainOff.ok, true);
    const mainOff = await backgroundNoChrome.showTaskChangeNotification(singleChange, {
      nowMs: NOW + 5000,
    });
    assert.equal(mainOff.shown, false);
    assert.equal(mainOff.code, 'NOTIFICATIONS_DISABLED');
    assert.equal(fake.notifications.length, 2);
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }
});

function loadContentBridge() {
  const bridgeCode = fs.readFileSync(path.join(root, 'extension', 'content-bridge.js'), 'utf8');
  const listeners = [];
  const sentToWorker = [];
  const posted = [];
  let workerResponse = { ok: true, code: 'OK', message: 'Jadwal notifikasi tersimpan.', scheduledCount: 2, nextReminderAt: '2027-01-01T00:00:00.000Z' };
  const fakeWindow = {
    addEventListener(type, handler) {
      if (type === 'message') listeners.push(handler);
    },
    postMessage(payload, targetOrigin) {
      posted.push({ payload, targetOrigin });
    },
  };
  const fakeChrome = {
    runtime: {
      lastError: null,
      sendMessage(message, callback) {
        sentToWorker.push(message);
        callback(workerResponse);
      },
    },
  };
  const context = { window: fakeWindow, chrome: fakeChrome, console, Date, Number, Set, TextEncoder };
  vm.runInNewContext(bridgeCode, context, { filename: 'content-bridge.js' });
  return {
    listener: listeners[0],
    sentToWorker,
    posted,
    send(data, origin = 'http://127.0.0.1:5173', source = fakeWindow) {
      listeners[0]({ data, origin, source });
    },
    setWorkerResponse(value) {
      workerResponse = value;
    },
  };
}

function validSchedulePayload() {
  return {
    version: 1,
    settings: { enabled: true, reminders: { d3: true, d1: true, h6: false } },
    tasks: [
      {
        id: 'calendar:kuis-13',
        title: 'Kuis 13',
        courseName: 'Kalkulus 2025A',
        dueAt: new Date(NOW + 5 * DAY).toISOString(),
        doneLocally: true,
      },
    ],
  };
}

await test('content bridge notifikasi hanya menerima origin, channel, tipe, dan payload jadwal yang valid', () => {
  const bridge = loadContentBridge();
  const schedule = validSchedulePayload();
  const validRequest = {
    type: 'KULIAHKU_EXTENSION_NOTIFICATION_SCHEDULE_REQUEST',
    channel: 'kuliahku-extension-v1',
    requestId: 'notif-1',
    schedule,
  };

  // Origin, channel, tipe, sumber, dan requestId salah tidak diteruskan.
  bridge.send(validRequest, 'http://127.0.0.1:5174');
  bridge.send(validRequest, 'https://evil.example');
  bridge.send(validRequest, 'http://127.0.0.1:5173', {});
  bridge.send({ ...validRequest, channel: 'channel-lain' });
  bridge.send({ ...validRequest, type: 'KULIAHKU_EXTENSION_TIPE_LAIN' });
  bridge.send({ ...validRequest, requestId: '' });
  bridge.send({ ...validRequest, requestId: 'x'.repeat(200) });
  assert.equal(bridge.sentToWorker.length, 0);
  assert.equal(bridge.posted.length, 0);

  // Payload sensitif/field tak dikenal/tipe salah/terlalu besar ditolak.
  const badPayloads = [
    {
      expectedCode: 'SENSITIVE_FIELD_REJECTED',
      schedule: {
        ...schedule,
        tasks: [{ ...schedule.tasks[0], calendarUrl: 'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=x' }],
      },
    },
    {
      expectedCode: 'SENSITIVE_FIELD_REJECTED',
      schedule: { ...schedule, token: 'rahasia' },
    },
    {
      expectedCode: 'SENSITIVE_FIELD_REJECTED',
      schedule: {
        ...schedule,
        tasks: [{ ...schedule.tasks[0], notes: 'catatan pribadi' }],
      },
    },
    {
      expectedCode: 'UNKNOWN_FIELD_REJECTED',
      schedule: { ...schedule, foo: 'bar' },
    },
    {
      expectedCode: 'INVALID_NOTIFICATION_PAYLOAD',
      schedule: { ...schedule, version: 2 },
    },
    {
      expectedCode: 'INVALID_NOTIFICATION_PAYLOAD',
      schedule: {
        ...schedule,
        settings: { enabled: 'ya', reminders: { d3: true, d1: true, h6: true } },
      },
    },
    {
      expectedCode: 'INVALID_NOTIFICATION_PAYLOAD',
      schedule: {
        ...schedule,
        settings: { ...schedule.settings, taskChanges: 'ya' },
      },
    },
    {
      expectedCode: 'INVALID_NOTIFICATION_PAYLOAD',
      schedule: {
        ...schedule,
        tasks: [{ ...schedule.tasks[0], dueAt: 'bukan tanggal' }],
      },
    },
    {
      expectedCode: 'INVALID_NOTIFICATION_PAYLOAD',
      schedule: {
        ...schedule,
        tasks: [{ ...schedule.tasks[0], doneLocally: 'true' }],
      },
    },
    {
      expectedCode: 'NOTIFICATION_PAYLOAD_TOO_LARGE',
      schedule: { ...schedule, padded: 'x'.repeat(300 * 1024) },
    },
  ];
  for (const { schedule: badSchedule, expectedCode } of badPayloads) {
    bridge.posted.length = 0;
    bridge.send({ ...validRequest, requestId: `bad-${expectedCode}`, schedule: badSchedule });
    assert.equal(bridge.sentToWorker.length, 0, expectedCode);
    assert.equal(bridge.posted.length, 1, expectedCode);
    assert.equal(bridge.posted[0].payload.type, 'KULIAHKU_EXTENSION_NOTIFICATION_RESPONSE');
    assert.equal(bridge.posted[0].payload.result.ok, false);
    assert.equal(bridge.posted[0].payload.result.code, expectedCode);
  }

  // Request tes tidak boleh membawa payload tambahan.
  bridge.posted.length = 0;
  bridge.send({
    type: 'KULIAHKU_EXTENSION_NOTIFICATION_TEST_REQUEST',
    channel: 'kuliahku-extension-v1',
    requestId: 'test-extra',
    schedule,
  });
  assert.equal(bridge.sentToWorker.length, 0);
  assert.equal(bridge.posted[0].payload.result.ok, false);

  // Payload valid diteruskan dalam bentuk bersih dan hasil worker dipadatkan.
  bridge.posted.length = 0;
  bridge.setWorkerResponse({
    ok: true,
    code: 'OK',
    message: 'Jadwal notifikasi tersimpan.',
    scheduledCount: 2,
    nextReminderAt: '2027-01-01T00:00:00.000Z',
    token: 'BOCOR',
    calendarUrl: 'BOCOR_URL',
  });
  bridge.send(validRequest);
  assert.equal(bridge.sentToWorker.length, 1);
  assert.equal(bridge.sentToWorker[0].type, 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE');
  assert.equal(bridge.sentToWorker[0].channel, 'kuliahku-extension-v1');
  assert.deepEqual(Object.keys(bridge.sentToWorker[0].schedule.tasks[0]).sort(), [
    'courseName',
    'doneLocally',
    'dueAt',
    'id',
    'title',
  ]);
  assert.equal(JSON.stringify(bridge.sentToWorker[0]).includes('BOCOR'), false);
  assert.equal(bridge.sentToWorker[0].schedule.settings.taskChanges, true);
  assert.equal(bridge.posted[0].targetOrigin, 'http://127.0.0.1:5173');
  assert.deepEqual(Object.keys(bridge.posted[0].payload.result).sort(), [
    'code',
    'message',
    'nextReminderAt',
    'ok',
    'scheduledCount',
  ]);
  assert.equal(JSON.stringify(bridge.posted[0]).includes('BOCOR'), false);

  // Sakelar tugas baru yang dimatikan ikut diteruskan ke service worker.
  bridge.sentToWorker.length = 0;
  bridge.posted.length = 0;
  bridge.send({
    ...validRequest,
    requestId: 'task-changes-off',
    schedule: {
      ...schedule,
      settings: { ...schedule.settings, taskChanges: false },
    },
  });
  assert.equal(bridge.sentToWorker.length, 1);
  assert.equal(bridge.sentToWorker[0].schedule.settings.taskChanges, false);

  // Request tes valid diteruskan.
  bridge.sentToWorker.length = 0;
  bridge.posted.length = 0;
  bridge.send({
    type: 'KULIAHKU_EXTENSION_NOTIFICATION_TEST_REQUEST',
    channel: 'kuliahku-extension-v1',
    requestId: 'test-1',
  });
  assert.equal(bridge.sentToWorker.length, 1);
  assert.equal(bridge.sentToWorker[0].type, 'KULIAHKU_BRIDGE_NOTIFICATION_TEST');

  // Alur sinkronisasi lama tetap berjalan di bridge yang sama.
  bridge.sentToWorker.length = 0;
  bridge.send({
    type: 'KULIAHKU_EXTENSION_SYNC_REQUEST',
    channel: 'kuliahku-extension-v1',
    requestId: 'sync-1',
    pollIntervalMinutes: 30,
  });
  assert.equal(bridge.sentToWorker.length, 1);
  assert.equal(bridge.sentToWorker[0].type, 'KULIAHKU_BRIDGE_SYNC');
});

function createWorkerChrome() {
  const base = createFakeChrome();
  const messageListeners = [];
  const clickListeners = [];
  base.chrome.runtime.onMessage = {
    addListener(listener) {
      messageListeners.push(listener);
    },
  };
  base.chrome.alarms.onAlarm = { addListener() {} };
  base.chrome.notifications.onClicked = {
    addListener(listener) {
      clickListeners.push(listener);
    },
  };
  return { ...base, messageListeners, clickListeners };
}

function dispatchWorkerMessage(listener, message, sender = { id: 'ext-notif-test', tab: { url: 'http://127.0.0.1:5173/' } }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const returned = listener(message, sender, finish);
    if (returned !== true && !settled) finish({ __notHandled: true, returned });
  });
}

await test('service worker menolak origin/channel/payload salah lewat listener pesan dan menerima pesan valid', async () => {
  const fake = createWorkerChrome();
  const previousChrome = globalThis.chrome;
  globalThis.chrome = fake.chrome;
  try {
    await import(`../extension/background.js?listener-test=${Date.now()}`);
    assert.equal(fake.messageListeners.length, 1);
    const listener = fake.messageListeners[0];
    const validSchedule = validSchedulePayload();

    const wrongSender = await dispatchWorkerMessage(
      listener,
      { type: 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE', channel: 'kuliahku-extension-v1', requestId: 'r1', schedule: validSchedule },
      { id: 'ext-notif-test', tab: { url: 'http://127.0.0.1:5174/' } }
    );
    assert.equal(wrongSender.ok, false);
    assert.equal(wrongSender.code, 'FORBIDDEN_SENDER');

    const wrongChannel = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE',
      channel: 'channel-lain',
      requestId: 'r2',
      schedule: validSchedule,
    });
    assert.equal(wrongChannel.ok, false);
    assert.equal(wrongChannel.code, 'INVALID_CHANNEL');

    const wrongPayload = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE',
      channel: 'kuliahku-extension-v1',
      requestId: 'r3',
      schedule: {
        ...validSchedule,
        tasks: [{ ...validSchedule.tasks[0], checklist: [{ text: 'rahasia' }] }],
      },
    });
    assert.equal(wrongPayload.ok, false);
    assert.equal(wrongPayload.code, 'SENSITIVE_FIELD_REJECTED');

    const sensitiveMessage = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE',
      channel: 'kuliahku-extension-v1',
      requestId: 'r3b',
      schedule: validSchedule,
      token: 'rahasia',
    });
    assert.equal(sensitiveMessage.ok, false);
    assert.equal(sensitiveMessage.code, 'SENSITIVE_FIELD_REJECTED');

    const unknownMessage = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE',
      channel: 'kuliahku-extension-v1',
      requestId: 'r3c',
      schedule: validSchedule,
      extra: 'tidak dikenal',
    });
    assert.equal(unknownMessage.ok, false);
    assert.equal(unknownMessage.code, 'UNKNOWN_FIELD_REJECTED');

    const testWithPayload = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_NOTIFICATION_TEST',
      channel: 'kuliahku-extension-v1',
      requestId: 'r3d',
      schedule: validSchedule,
    });
    assert.equal(testWithPayload.ok, false);
    assert.equal(testWithPayload.code, 'UNKNOWN_FIELD_REJECTED');

    const wrongType = await dispatchWorkerMessage(listener, {
      type: 'PESAN_TIDAK_DIKENAL',
      channel: 'kuliahku-extension-v1',
      requestId: 'r4',
    });
    assert.equal(wrongType.__notHandled, true);

    const valid = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_NOTIFICATION_SCHEDULE',
      channel: 'kuliahku-extension-v1',
      requestId: 'r5',
      schedule: validSchedule,
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.scheduledCount > 0, true);

    const testNotification = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_NOTIFICATION_TEST',
      channel: 'kuliahku-extension-v1',
      requestId: 'r6',
    });
    assert.equal(testNotification.ok, true);
    assert.equal(fake.notifications.some((n) => n.options.message.includes('Notifikasi tes')), true);

    // Sinkronisasi lama tetap terdaftar dan menerima tipe pesannya.
    const syncMessage = await dispatchWorkerMessage(listener, {
      type: 'KULIAHKU_BRIDGE_SYNC',
      channel: 'kuliahku-extension-v1',
      requestId: 'r7',
    });
    assert.equal(syncMessage.ok, false);
    assert.equal(syncMessage.code, 'NOT_CONFIGURED');
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }
});

await test('klik notifikasi tugas baru maupun deadline membuka Dashboard KuliahKu', async () => {
  const fake = createWorkerChrome();
  const previousChrome = globalThis.chrome;
  globalThis.chrome = fake.chrome;
  try {
    await import(`../extension/background.js?click-test=${Date.now()}`);
    assert.equal(fake.clickListeners.length, 1);
    const onClicked = fake.clickListeners[0];

    // Klik notifikasi tugas baru/deadline berubah membuka Dashboard.
    fake.chrome.__tabs = [];
    onClicked(`${TASK_CHANGE_NOTIFICATION_ID_PREFIX}12345`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(fake.tabsCalls.create[0], { url: ALLOWED_APP_ORIGIN });

    // Notifikasi pengingat deadline yang sudah ada juga membuka Dashboard.
    onClicked('kuliahku-deadline-12345');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(fake.tabsCalls.create.length, 2);

    // ID asing diabaikan dan tidak membuka tab apa pun.
    onClicked('notifikasi-asing');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(fake.tabsCalls.create.length, 2);
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }
});

await test('manifest 0.1.4 hanya menambah izin notifications dan tidak menambah izin/laporan sensitif', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, '0.1.4');
  assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'notifications', 'storage']);
  for (const forbidden of [
    'tabs',
    'cookies',
    'history',
    'debugger',
    'webRequest',
    'downloads',
    'nativeMessaging',
  ]) {
    assert.equal(manifest.permissions.includes(forbidden), false, forbidden);
  }
  assert.equal(Boolean(manifest.web_accessible_resources), false);
  assert.equal(JSON.stringify(manifest).includes('<all_urls>'), false);
  assert.equal(fs.existsSync(path.join(root, 'extension', 'icon-128.png')), true);
});

console.log(`\nALL ${passed} NOTIFICATION TEST SUITES PASSED`);
