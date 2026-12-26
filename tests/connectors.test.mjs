import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server.browser';
import { TaskDetailDrawer } from '../src/components/TaskDetailDrawer.jsx';
import { SyncSummaryBanner } from '../src/components/SyncSummaryBanner.jsx';
import { DashboardView } from '../src/components/DashboardView.jsx';
import { ScalsaConnectionView } from '../src/components/ScalsaConnectionView.jsx';
import { buildDeadlineNotificationSchedule } from '../src/utils/deadlineNotifications.js';
import {
  importCalendarText,
  syncFromExtensionSnapshot,
  syncScalsa,
} from '../src/connectors/scalsaConnector.js';
import * as scalsaConnectorModule from '../src/connectors/scalsaConnector.js';
import { buildExtensionSnapshot } from '../server/extensionSync.js';
import { parseIcsText } from '../src/connectors/icsParser.js';
import {
  ERROR_CODES,
  LOCAL_STATUS,
  PRIORITY,
  SOURCES,
  SUBMISSION_CONFIRMATION,
  SUBMISSION_STATUS,
} from '../src/connectors/types.js';
import { isAttendanceLikeTask } from '../src/utils/attendance.js';
import { formatWIBDateTime } from '../src/utils/date.js';
import {
  STORAGE_KEY,
  loadState,
  saveState,
  sanitizeLoadedAssignments,
  sanitizeSettingsForStorage,
} from '../src/utils/storage.js';
import { sanitizeBaseUrl, sanitizeExternalUrl } from '../src/utils/urlSecurity.js';
import {
  applySubtaskChecklistChange,
  confirmTaskNotSubmitted,
  confirmTaskSubmitted,
  getTaskSummaryStatus,
  needsSubmissionConfirmation,
  toggleTaskDone,
  toggleTaskSubmitted,
} from '../src/utils/taskStatus.js';
import {
  TASK_SIMPLE_TABS,
  computeDashboardStats,
  getDashboardAttentionCard,
  taskMatchesFilters,
} from '../src/utils/taskViews.js';

const root = process.cwd();
const sampleIcs = fs.readFileSync(
  path.join(root, 'examples', 'contoh-kalender-scalsa.ics'),
  'utf8'
);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function makeCalendarTask(overrides = {}) {
  return {
    id: 'calendar:kuis-13',
    source: SOURCES.CALENDAR,
    externalId: 'kuis-13@example.invalid',
    courseName: 'Kalkulus 2025A',
    academicTerm: '2026/2027 Ganjil',
    title: 'Kuis 13',
    description: 'Deskripsi tersembunyi',
    dueAt: new Date(Date.now() + 5 * DAY_MS).toISOString(),
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    submissionConfirmation: SUBMISSION_CONFIRMATION.UNKNOWN,
    localStatus: LOCAL_STATUS.NOT_STARTED,
    priority: PRIORITY.MEDIUM,
    notes: '',
    checklist: [],
    hidden: false,
    archived: false,
    isSample: false,
    ...overrides,
  };
}

function renderTaskDetail(task) {
  const noop = () => {};
  return renderToStaticMarkup(
    createElement(TaskDetailDrawer, {
      task,
      knownTerms: ['2026/2027 Ganjil'],
      onClose: noop,
      onUpdateTask: noop,
      onEditManual: noop,
      onRequestDeleteManual: noop,
    })
  );
}

function getButtonMarkup(html, label) {
  const match = html.match(new RegExp(`<button[^>]*>${label}<\\/button>`));
  assert.ok(match, `Tombol "${label}" harus dirender`);
  return match[0];
}

function renderSyncSummary(summary, onDismiss = () => {}) {
  return renderToStaticMarkup(
    createElement(SyncSummaryBanner, { summary, onDismiss })
  );
}

function makeSyncSummary(overrides = {}) {
  return {
    mode: 'extension',
    syncedAt: '2026-12-26T05:35:00.000Z',
    newCourses: [],
    newTasks: [],
    deadlineChanged: [],
    missingItems: [],
    updatedCount: 0,
    unchangedCount: 0,
    skippedAttendanceCount: 0,
    inFileDuplicatesCount: 0,
    totalIncoming: 0,
    isEmptyCalendar: false,
    ...overrides,
  };
}

function makeConnectionProps(overrides = {}) {
  const noop = () => {};
  return {
    settings: {
      activeTerm: '2026/2027 Ganjil',
      knownTerms: ['2026/2027 Ganjil'],
      calendarPollIntervalMinutes: 30,
      deadlineNotifications: {
        enabled: true,
        reminders: { d3: true, d1: true, h6: true },
      },
    },
    calendarStatus: {
      connected: false,
      extensionEverConnected: false,
      extensionLastSyncedAt: null,
      lastSyncedAt: null,
    },
    backendOnline: true,
    sampleCount: 0,
    manualCount: 0,
    calendarCount: 0,
    onUpdateSettings: noop,
    onRenameActiveTerm: noop,
    onSyncCalendarUrl: noop,
    onUpdateCalendarPrefs: noop,
    onRequestDisconnectCalendar: noop,
    pairingResetToken: 0,
    onImportIcsFile: noop,
    onClearSampleData: noop,
    onOpenAddManual: noop,
    onStartNewSemester: noop,
    importError: '',
    onClearImportError: noop,
    syncing: false,
    ...overrides,
  };
}

function renderConnection(overrides = {}) {
  return renderToStaticMarkup(
    createElement(ScalsaConnectionView, makeConnectionProps(overrides))
  );
}

function renderDashboard(overrides = {}) {
  const noop = () => {};
  return renderToStaticMarkup(
    createElement(DashboardView, {
      tasks: [],
      activeTerm: '2026/2027 Ganjil',
      syncSummary: null,
      onDismissSummary: noop,
      onSelectTask: noop,
      onToggleDone: noop,
      onNavigateWithFilter: noop,
      onStartNewSemester: noop,
      ...overrides,
    })
  );
}

await test('parse contoh-kalender-scalsa.ics (is due, CATEGORIES, UTC->WIB, no fake URL, daftar hadir dibuang)', () => {
  const parsed = parseIcsText(sampleIcs);
  assert.equal(parsed.isEmptyCalendar, false);
  assert.equal(parsed.events.length, 3);
  assert.equal(parsed.totalRawEvents, 5);
  assert.equal(parsed.skippedAttendanceCount, 2);
  assert.equal(parsed.events.every((e) => e.isAttendance === false), true);
  assert.equal(
    parsed.events.some((e) => /daftar hadir|attendance|kehadiran/i.test(e.title)),
    false
  );

  const first = parsed.events[0];
  assert.equal(first.title, 'Laporan Praktikum Graph BFS & DFS');
  assert.equal(first.courseName, 'Struktur Data & Algoritma');
  assert.equal(first.dueAt, '2026-12-27T16:59:00.000Z');
  assert.equal(first.url, null);
  assert.ok(formatWIBDateTime(first.dueAt).includes('23.59 WIB'));
});

await test('import ulang file .ics sama tidak membuat duplikat & menjaga field lokal + status pengumpulan Kalender', () => {
  const first = importCalendarText(sampleIcs, {
    fileName: 'contoh-kalender-scalsa.ics',
    existingAssignments: [],
    academicTerm: '2026/2027 Ganjil',
  });
  assert.equal(first.assignments.length, 3);
  assert.equal(first.summary.newTasks.length, 3);
  assert.equal(first.summary.skippedAttendanceCount, 2);
  assert.equal(first.assignments[0].source, SOURCES.CALENDAR);

  // User marks calendar item locally as submitted + edits local fields
  const customized = first.assignments.map((t, idx) => {
    if (idx === 0) {
      return {
        ...t,
        submissionStatus: SUBMISSION_STATUS.SUBMITTED,
        localStatus: LOCAL_STATUS.DONE,
        priority: PRIORITY.HIGH,
        notes: 'Sudah unggah di Scalsa',
        checklist: [{ id: 'c1', text: 'Cek PDF', done: true }],
        hidden: true,
        academicTerm: '2026/2027 Ganjil',
      };
    }
    if (idx === 1) {
      return {
        ...t,
        submissionStatus: SUBMISSION_STATUS.DRAFT,
      };
    }
    return t;
  });

  // Re-import exact same file
  const second = importCalendarText(sampleIcs, {
    fileName: 'contoh-kalender-scalsa.ics',
    existingAssignments: customized,
    academicTerm: '2026/2027 Ganjil',
  });
  assert.equal(second.assignments.length, 3);
  assert.equal(second.summary.newTasks.length, 0);
  assert.equal(second.summary.unchangedCount, 3);

  const item0 = second.assignments.find((t) => t.id === customized[0].id);
  assert.equal(item0.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
  assert.equal(item0.localStatus, LOCAL_STATUS.DONE);
  assert.equal(item0.priority, PRIORITY.HIGH);
  assert.equal(item0.notes, 'Sudah unggah di Scalsa');
  assert.equal(item0.checklist.length, 1);
  assert.equal(item0.hidden, true);

  const item1 = second.assignments.find((t) => t.id === customized[1].id);
  assert.equal(item1.submissionStatus, SUBMISSION_STATUS.DRAFT);
});

await test('tugas Kalender yang lewat deadline tetap default Belum terkirim (bukan otomatis Terlambat)', () => {
  const pastIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:past-evt-001@example.invalid
DTSTART:20250101T100000Z
DTEND:20250101T120000Z
SUMMARY:Tugas Lama is due
CATEGORIES:Sistem Operasi
END:VEVENT
END:VCALENDAR`;

  const result = importCalendarText(pastIcs, {
    existingAssignments: [],
    academicTerm: '2026/2027 Ganjil',
    now: new Date('2026-12-25T00:00:00.000Z'),
  });
  assert.equal(result.assignments.length, 1);
  assert.equal(result.assignments[0].submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
});

await test('event berdurasi memakai DTSTART sebagai deadline utama, bukan DTEND', () => {
  const durationIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:dur-evt-001@example.invalid
DTSTART:20261228T100000Z
DTEND:20261228T130000Z
SUMMARY:Kuis Durasi 3 Jam is due
CATEGORIES:Jaringan Komputer
END:VEVENT
BEGIN:VEVENT
UID:no-dtstart-002@example.invalid
DTEND:20261229T150000Z
SUMMARY:Fallback DTEND is due
CATEGORIES:Jaringan Komputer
END:VEVENT
END:VCALENDAR`;

  const parsed = parseIcsText(durationIcs);
  assert.equal(parsed.events[0].dtStart, '2026-12-28T10:00:00.000Z');
  assert.equal(parsed.events[0].dtEnd, '2026-12-28T13:00:00.000Z');
  assert.equal(parsed.events[0].dueAt, '2026-12-28T10:00:00.000Z');
  assert.equal(parsed.events[1].dueAt, '2026-12-29T15:00:00.000Z');
});

await test('CATEGORIES menghormati koma yang di-escape (\\,) tanpa memotong nama mata kuliah', () => {
  const escapedCatIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:cat-evt-001@example.invalid
DTSTART:20261230T080000Z
SUMMARY:Esai Budaya is due
CATEGORIES:Bahasa\\, Sastra dan Budaya,Semester Ganjil
END:VEVENT
END:VCALENDAR`;

  const parsed = parseIcsText(escapedCatIcs);
  assert.equal(parsed.events[0].courseName, 'Bahasa, Sastra dan Budaya');
  assert.deepEqual(parsed.events[0].categories, [
    'Bahasa, Sastra dan Budaya',
    'Semester Ganjil',
  ]);
});

await test('duplikat UID di dalam satu file .ics dideduplikasi & newTasks tidak melebihi jumlah akhir', () => {
  const dupIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:dup-uid-001@example.invalid
DTSTART:20261230T080000Z
SUMMARY:Tugas Versi 1 is due
CATEGORIES:Algoritma
END:VEVENT
BEGIN:VEVENT
UID:dup-uid-001@example.invalid
DTSTART:20261230T100000Z
SUMMARY:Tugas Versi 2 is due
CATEGORIES:Algoritma
END:VEVENT
BEGIN:VEVENT
UID:unique-uid-002@example.invalid
DTSTART:20261231T100000Z
SUMMARY:Tugas Unik is due
CATEGORIES:Algoritma
END:VEVENT
END:VCALENDAR`;

  const res = importCalendarText(dupIcs, {
    existingAssignments: [],
    academicTerm: '2026/2027 Ganjil',
  });
  assert.equal(res.assignments.length, 2);
  assert.equal(res.summary.newTasks.length, 2);
  assert.equal(res.summary.inFileDuplicatesCount, 1);
  const kept = res.assignments.find((t) => t.externalId === 'dup-uid-001@example.invalid');
  assert.equal(kept.title, 'Tugas Versi 2');
  assert.equal(kept.dueAt, '2026-12-30T10:00:00.000Z');
});

await test('event lama yang hilang ditandai missingInLastSync dan tidak dihapus', () => {
  const initial = importCalendarText(sampleIcs, { existingAssignments: [] });
  const updatedIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:scalsa-contoh-evt-001@example.invalid
DTSTART:20261228T165900Z
SUMMARY:Laporan Praktikum Graph BFS & DFS is due
CATEGORIES:Struktur Data & Algoritma
END:VEVENT
END:VCALENDAR`;

  const updated = importCalendarText(updatedIcs, {
    existingAssignments: initial.assignments,
  });
  assert.equal(updated.assignments.length, 3);
  assert.equal(updated.summary.deadlineChanged.length, 1);
  assert.equal(updated.summary.missingItems.length, 2);
  const missing = updated.assignments.find(
    (t) => t.externalId === 'scalsa-contoh-evt-002@example.invalid'
  );
  assert.equal(missing.missingInLastSync, true);
});

await test('kalender valid kosong bukan error & file tidak valid melempar error terstruktur', () => {
  const emptyRes = importCalendarText('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR', {
    markMissing: false,
  });
  assert.equal(emptyRes.summary.isEmptyCalendar, true);
  assert.equal(emptyRes.assignments.length, 0);

  assert.throws(
    () => parseIcsText(''),
    (err) => err.code === ERROR_CODES.EMPTY_FILE
  );
  assert.throws(
    () => parseIcsText('bukan file kalender'),
    (err) => err.code === ERROR_CODES.INVALID_ICS_FILE
  );
});

await test('sanitasi URL memblokir export_execute.php, token, password, kredensial, query, dan hash', () => {
  const rejected1 = sanitizeBaseUrl(
    'https://scalsa.example.edu/calendar/export_execute.php?userid=1&authtoken=secret123'
  );
  assert.equal(rejected1.rejected, true);
  assert.equal(rejected1.value, '');

  const rejected2 = sanitizeBaseUrl('https://scalsa.example.edu/?wstoken=abc123');
  assert.equal(rejected2.rejected, true);
  assert.equal(rejected2.value, '');

  const rejected3 = sanitizeBaseUrl('https://scalsa.example.edu/#token=xyz');
  assert.equal(rejected3.rejected, true);
  assert.equal(rejected3.value, '');

  const stripped = sanitizeBaseUrl(
    'https://user:pass@scalsa.example.edu/lms/?foo=bar#section'
  );
  assert.equal(stripped.rejected, false);
  assert.equal(stripped.value, 'https://scalsa.example.edu/lms');
  assert.ok(stripped.warning);

  // sanitizeSettingsForStorage guarantees sensitive URLs never reach localStorage
  const safeSettings = sanitizeSettingsForStorage({
    scalsaBaseUrl: 'https://scalsa.example.edu/calendar/export_execute.php?authtoken=secret',
  });
  assert.equal('scalsaBaseUrl' in safeSettings, false);

  // Token contoh tidak boleh ikut tersimpan di localStorage melalui field apa pun
  const sampleSecretToken = 'tokenContohRahasia123456';
  const sanitizedPlain = sanitizeSettingsForStorage({
    scalsaBaseUrl: `https://scalsa.example.edu/calendar/export_execute.php?authtoken=${sampleSecretToken}`,
    calendarUrl: `https://scalsa.example.edu/calendar/export_execute.php?authtoken=${sampleSecretToken}`,
    lastErrorMessage: `Gagal mengambil https://scalsa.example.edu/?authtoken=${sampleSecretToken}`,
    hideAttendanceEvents: false,
  });
  assert.equal('calendarUrl' in sanitizedPlain, false);
  assert.equal('hideAttendanceEvents' in sanitizedPlain, false);
  assert.equal(JSON.stringify(sanitizedPlain).includes(sampleSecretToken), false);
  assert.equal(JSON.stringify(sanitizedPlain).includes('authtoken'), false);

  // ICS URL & DESCRIPTION link sanitization drops sensitive URLs
  assert.equal(
    sanitizeExternalUrl('https://scalsa.example.edu/calendar/export_execute.php?authtoken=1'),
    null
  );
  assert.equal(
    sanitizeExternalUrl('https://scalsa.example.edu/mod/assign/view.php?id=99&token=secret'),
    null
  );
  assert.equal(
    sanitizeExternalUrl('https://user:pass@scalsa.example.edu/mod/assign/view.php?id=99'),
    null
  );
  assert.equal(
    sanitizeExternalUrl('https://scalsa.example.edu/mod/assign/view.php?id=99'),
    'https://scalsa.example.edu/mod/assign/view.php?id=99'
  );

  const icsWithToken = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:sec-evt-001@example.invalid
DTSTART:20261230T080000Z
SUMMARY:Uji Sanitasi URL is due
CATEGORIES:Keamanan Informasi
URL:https://scalsa.example.edu/calendar/export_execute.php?authtoken=rahasia
DESCRIPTION:Link sensitif https://scalsa.example.edu/view?wstoken=rahasia2 jangan disimpan
END:VEVENT
END:VCALENDAR`;
  const parsedSec = parseIcsText(icsWithToken);
  assert.equal(parsedSec.events[0].url, null);
});

await test('event daftar hadir selalu dibuang dari .ics dan snapshot ekstensi, termasuk Daftar Hadir Pertemuan 14', () => {
  const attendanceIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:att-14@example.invalid
DTSTART:20261228T010000Z
SUMMARY:Daftar Hadir Pertemuan 14
CATEGORIES:Jaringan Komputer
DESCRIPTION:Presensi perkuliahan rutin.
END:VEVENT
BEGIN:VEVENT
UID:att-rollcall@example.invalid
DTSTART:20261230T030000Z
SUMMARY:Attendance Week 12 Lab
CATEGORIES:Sistem Operasi
END:VEVENT
BEGIN:VEVENT
UID:task-14@example.invalid
DTSTART:20261230T100000Z
SUMMARY:Tugas Normal is due
CATEGORIES:Sistem Operasi
END:VEVENT
END:VCALENDAR`;

  const parsed = parseIcsText(attendanceIcs);
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].title, 'Tugas Normal');
  assert.equal(parsed.skippedAttendanceCount, 2);

  const imported = importCalendarText(attendanceIcs, { existingAssignments: [] });
  assert.equal(imported.assignments.length, 1);
  assert.equal(imported.assignments[0].title, 'Tugas Normal');

  // Legacy option must not re-enable attendance events.
  const legacyOption = importCalendarText(attendanceIcs, {
    existingAssignments: [],
    hideAttendance: false,
  });
  assert.equal(legacyOption.assignments.length, 1);

  const snapshot = buildExtensionSnapshot(attendanceIcs);
  assert.equal(snapshot.events.length, 1);
  assert.equal(snapshot.skippedAttendanceCount, 2);
  assert.equal(snapshot.events[0].title, 'Tugas Normal');
  assert.equal(snapshot.events.some((e) => /daftar hadir|attendance/i.test(e.title)), false);

  const synced = syncFromExtensionSnapshot(snapshot, { existingAssignments: [] });
  assert.equal(synced.assignments.length, 1);
  assert.equal(synced.summary.skippedAttendanceCount, 2);

  // Snapshot lama yang masih menyimpan event absensi juga dibersihkan saat merge.
  const legacySnapshot = {
    ...snapshot,
    skippedAttendanceCount: 0,
    events: [
      ...snapshot.events,
      {
        externalId: 'legacy-att-14',
        source: SOURCES.CALENDAR,
        title: 'Daftar Hadir Pertemuan 14',
        courseName: 'Jaringan Komputer',
        dueAt: '2026-12-28T01:00:00.000Z',
        isAttendance: true,
      },
    ],
  };
  const legacySynced = syncFromExtensionSnapshot(legacySnapshot, {
    existingAssignments: [],
    hideAttendance: false,
  });
  assert.equal(legacySynced.assignments.length, 1);
  assert.equal(legacySynced.summary.skippedAttendanceCount, 1);
});

await test('stub API Moodle sudah dihapus & syncScalsa menjaga catatan lokal', async () => {
  for (const removedApi of ['fetchCourses', 'fetchAssignments', 'fetchSubmissionStatus']) {
    assert.equal(removedApi in scalsaConnectorModule, false);
  }
  assert.equal('SCALSA_NOT_CONNECTED' in ERROR_CODES, false);

  const s1 = await syncScalsa({ existingAssignments: [] });
  assert.equal(s1.mode, 'sample');
  assert.equal(s1.connected, false);
  const modified = s1.assignments.map((t, i) =>
    i === 0 ? { ...t, notes: 'Catatan lokal aman' } : t
  );
  const s2 = await syncScalsa({ existingAssignments: modified });
  assert.equal(s2.assignments[0].notes, 'Catatan lokal aman');
});

await test('logika dua checklist utama, status ringkas, dan sinkronisasi subtugas bekerja sesuai aturan', () => {
  const baseTask = {
    localStatus: LOCAL_STATUS.NOT_STARTED,
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    dueAt: '2026-12-30T16:59:00.000Z',
    checklist: [],
  };
  const now = new Date('2026-12-25T05:00:00.000Z');

  // 1. Belum dikerjakan -> centang Sudah dikerjakan
  assert.equal(getTaskSummaryStatus(baseTask, now).label, 'Belum dikerjakan');
  const afterDone = { ...baseTask, ...toggleTaskDone(baseTask, true) };
  assert.equal(afterDone.localStatus, LOCAL_STATUS.DONE);
  assert.equal(afterDone.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
  assert.equal(getTaskSummaryStatus(afterDone, now).label, 'Sudah dikerjakan, belum terkirim');

  // Uncheck Sudah dikerjakan when not submitted
  const reverted = { ...afterDone, ...toggleTaskDone(afterDone, false) };
  assert.equal(reverted.localStatus, LOCAL_STATUS.NOT_STARTED);

  // 2. Belum dikerjakan -> centang Sudah terkirim di Scalsa (auto-checks Sudah dikerjakan)
  const afterSubmit = { ...baseTask, ...toggleTaskSubmitted(baseTask, true) };
  assert.equal(afterSubmit.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
  assert.equal(afterSubmit.localStatus, LOCAL_STATUS.DONE);
  assert.equal(getTaskSummaryStatus(afterSubmit, now).label, 'Sudah terkirim');

  // Cannot uncheck Sudah dikerjakan while submitted
  assert.equal(toggleTaskDone(afterSubmit, false), null);

  // 3. Uncheck Sudah terkirim -> Sudah dikerjakan stays checked
  const afterUnsubmit = { ...afterSubmit, ...toggleTaskSubmitted(afterSubmit, false) };
  assert.equal(afterUnsubmit.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
  assert.equal(afterUnsubmit.localStatus, LOCAL_STATUS.DONE);
  assert.equal(getTaskSummaryStatus(afterUnsubmit, now).label, 'Sudah dikerjakan, belum terkirim');

  // 4. Graded status label
  assert.equal(
    getTaskSummaryStatus({ ...afterSubmit, submissionStatus: SUBMISSION_STATUS.GRADED }, now).label,
    'Sudah dinilai'
  );

  // 5. Subtasks: all done -> localStatus = done (submissionStatus untouched!)
  const partialList = [
    { id: '1', text: 'A', done: true },
    { id: '2', text: 'B', done: false },
  ];
  const partialPatch = applySubtaskChecklistChange(baseTask, partialList);
  assert.equal(partialPatch.localStatus, LOCAL_STATUS.IN_PROGRESS);
  assert.equal(partialPatch.submissionStatus, undefined);

  const allDoneList = [
    { id: '1', text: 'A', done: true },
    { id: '2', text: 'B', done: true },
  ];
  const allDonePatch = applySubtaskChecklistChange(baseTask, allDoneList);
  assert.equal(allDonePatch.localStatus, LOCAL_STATUS.DONE);
  assert.equal(allDonePatch.submissionStatus, undefined);

  // Uncheck one subtask while NOT submitted -> returns to in_progress
  const uncheckOnePatch = applySubtaskChecklistChange(
    { ...baseTask, ...allDonePatch },
    partialList
  );
  assert.equal(uncheckOnePatch.localStatus, LOCAL_STATUS.IN_PROGRESS);

  // Uncheck one subtask while ALREADY submitted -> does NOT downgrade localStatus
  const lockedSubPatch = applySubtaskChecklistChange(afterSubmit, partialList);
  assert.equal(lockedSubPatch.localStatus, undefined);

  // Empty subtask list leaves manual checklist control untouched
  const emptyPatch = applySubtaskChecklistChange(afterDone, []);
  assert.equal(emptyPatch.localStatus, undefined);
});

await test('snapshot ekstensi masuk pipeline merge tanpa duplikat, deteksi deadline/missing, dan menjaga field lokal', () => {
  const now = new Date('2026-12-26T03:00:00.000Z');
  const snapshot = buildExtensionSnapshot(sampleIcs, { now });
  assert.equal(snapshot.receivedAt, now.toISOString());
  assert.equal(snapshot.totalRawEvents, 3);
  assert.equal(snapshot.events.length, 3);
  assert.equal(snapshot.skippedAttendanceCount, 2);

  const first = syncFromExtensionSnapshot(snapshot, {
    existingAssignments: [],
    academicTerm: '2026/2027 Ganjil',
    now,
  });
  assert.equal(first.mode, 'extension');
  assert.equal(first.assignments.length, 3);
  assert.equal(first.summary.skippedAttendanceCount, 2);
  assert.equal(first.summary.newTasks.length, 3);

  const customized = first.assignments.map((t, idx) =>
    idx === 0
      ? {
          ...t,
          submissionStatus: SUBMISSION_STATUS.SUBMITTED,
          localStatus: LOCAL_STATUS.DONE,
          priority: PRIORITY.HIGH,
          notes: 'Catatan lokal ekstensi',
          checklist: [{ id: 'c1', text: 'Cek ulang', done: true }],
          hidden: true,
        }
      : t
  );

  const again = syncFromExtensionSnapshot(snapshot, {
    existingAssignments: customized,
    academicTerm: '2026/2027 Ganjil',
    now,
  });
  assert.equal(again.assignments.length, 3);
  assert.equal(again.summary.newTasks.length, 0);
  assert.equal(again.summary.unchangedCount, 3);
  const kept = again.assignments.find((t) => t.id === customized[0].id);
  assert.equal(kept.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
  assert.equal(kept.localStatus, LOCAL_STATUS.DONE);
  assert.equal(kept.priority, PRIORITY.HIGH);
  assert.equal(kept.notes, 'Catatan lokal ekstensi');
  assert.equal(kept.checklist.length, 1);
  assert.equal(kept.hidden, true);

  const updatedIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:scalsa-contoh-evt-001@example.invalid
DTSTART:20261229T165900Z
SUMMARY:Laporan Praktikum Graph BFS & DFS is due
CATEGORIES:Struktur Data & Algoritma
END:VEVENT
END:VCALENDAR`;
  const updatedSnapshot = buildExtensionSnapshot(updatedIcs, { now });
  const updated = syncFromExtensionSnapshot(updatedSnapshot, {
    existingAssignments: customized,
    academicTerm: '2026/2027 Ganjil',
    now,
  });
  assert.equal(updated.assignments.length, 3);
  assert.equal(updated.summary.deadlineChanged.length, 1);
  assert.equal(updated.summary.missingItems.length, 2);
  const missing = updated.assignments.find(
    (t) => t.externalId === 'scalsa-contoh-evt-002@example.invalid'
  );
  assert.equal(missing.missingInLastSync, true);
  assert.equal(missing.localStatus, customized[1].localStatus);
});

await test('snapshot ekstensi deduplikasi UID duplikat di dalam satu iCalendar', () => {
  const dupIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:dup-snap-001@example.invalid
DTSTART:20261230T080000Z
SUMMARY:Versi 1 is due
CATEGORIES:Algoritma
END:VEVENT
BEGIN:VEVENT
UID:dup-snap-001@example.invalid
DTSTART:20261230T100000Z
SUMMARY:Versi 2 is due
CATEGORIES:Algoritma
END:VEVENT
END:VCALENDAR`;
  const snapshot = buildExtensionSnapshot(dupIcs);
  assert.equal(snapshot.totalRawEvents, 2);
  assert.equal(snapshot.events.length, 1);
  assert.equal(snapshot.inFileDuplicatesCount, 1);
  const merged = syncFromExtensionSnapshot(snapshot, { existingAssignments: [] });
  assert.equal(merged.assignments.length, 1);
  assert.equal(merged.assignments[0].title, 'Versi 2');
});

await test('tugas Kalender lewat deadline tanpa konfirmasi berstatus Perlu konfirmasi, bukan Terlambat', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const overdueCalendar = {
    id: 'calendar:past-confirm',
    source: SOURCES.CALENDAR,
    externalId: 'past-confirm',
    courseName: 'Sistem Operasi',
    academicTerm: '2026/2027 Ganjil',
    title: 'Tugas Lama Perlu Cek',
    dueAt: '2026-12-23T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
    priority: PRIORITY.MEDIUM,
    notes: '',
    checklist: [],
    hidden: false,
  };
  assert.equal(needsSubmissionConfirmation(overdueCalendar, now), true);
  const summary = getTaskSummaryStatus(overdueCalendar, now);
  assert.equal(summary.key, 'needs_confirmation');
  assert.equal(summary.label, 'Perlu konfirmasi');
  assert.equal(summary.variant, 'badge-warning');
  assert.notEqual(summary.label, 'Terlambat');
});

await test('konfirmasi Sudah terkirim mengubah status menjadi terkirim dan selesai dikerjakan', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const overdueCalendar = {
    id: 'calendar:confirm-submitted',
    source: SOURCES.CALENDAR,
    externalId: 'confirm-submitted',
    title: 'Tugas Sudah Terkirim',
    dueAt: '2026-12-23T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
  };
  const submitted = { ...overdueCalendar, ...confirmTaskSubmitted(overdueCalendar) };
  assert.equal(submitted.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
  assert.equal(submitted.localStatus, LOCAL_STATUS.DONE);
  assert.equal(
    submitted.submissionConfirmation,
    SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED
  );
  assert.equal(getTaskSummaryStatus(submitted, now).label, 'Sudah terkirim');
  assert.equal(needsSubmissionConfirmation(submitted, now), false);
});

await test('konfirmasi Belum terkirim mencatat konfirmasi dan status ringkas menjadi Terlambat', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const overdueCalendar = {
    id: 'calendar:confirm-not-submitted',
    source: SOURCES.CALENDAR,
    externalId: 'confirm-not-submitted',
    title: 'Tugas Belum Terkirim',
    dueAt: '2026-12-23T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
  };
  const confirmed = { ...overdueCalendar, ...confirmTaskNotSubmitted(overdueCalendar) };
  assert.equal(confirmed.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
  assert.equal(
    confirmed.submissionConfirmation,
    SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED
  );
  assert.equal(needsSubmissionConfirmation(confirmed, now), false);
  const summary = getTaskSummaryStatus(confirmed, now);
  assert.equal(summary.key, 'overdue');
  assert.equal(summary.label, 'Terlambat');

  // Unchecking "Sudah terkirim di Scalsa" records an explicit not-submitted confirmation.
  const submitted = { ...overdueCalendar, ...confirmTaskSubmitted(overdueCalendar) };
  const unsubmitted = { ...submitted, ...toggleTaskSubmitted(submitted, false) };
  assert.equal(unsubmitted.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
  assert.equal(
    unsubmitted.submissionConfirmation,
    SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED
  );
  assert.equal(needsSubmissionConfirmation(unsubmitted, now), false);
});

await test('sinkronisasi dan impor ulang Kalender tidak menimpa konfirmasi dan semua field lokal', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const multiIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:confirm-merge-001@example.invalid
DTSTART:20261220T050000Z
SUMMARY:Tugas Lampau is due
CATEGORIES:Sistem Operasi
END:VEVENT
BEGIN:VEVENT
UID:confirm-merge-002@example.invalid
DTSTART:20261230T050000Z
SUMMARY:Tugas Mendatang is due
CATEGORIES:Sistem Operasi
END:VEVENT
END:VCALENDAR`;

  const first = importCalendarText(multiIcs, {
    fileName: 'kalender.ics',
    existingAssignments: [],
    academicTerm: '2026/2027 Ganjil',
    now,
  });
  assert.equal(first.assignments.length, 2);
  for (const task of first.assignments) {
    assert.equal(task.submissionConfirmation, SUBMISSION_CONFIRMATION.UNKNOWN);
  }

  const customized = first.assignments.map((task) => {
    if (task.externalId === 'confirm-merge-001@example.invalid') {
      return {
        ...task,
        submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
        submissionConfirmation: SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED,
        localStatus: LOCAL_STATUS.IN_PROGRESS,
        notes: 'Catatan belum terkirim',
        priority: PRIORITY.HIGH,
        checklist: [{ id: 'x1', text: 'Cek berkas', done: true }],
        hidden: true,
        academicTerm: '2026/2027 Ganjil Khusus',
      };
    }
    return {
      ...task,
      submissionStatus: SUBMISSION_STATUS.SUBMITTED,
      submissionConfirmation: SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED,
      localStatus: LOCAL_STATUS.DONE,
      notes: 'Sudah dikirim',
      priority: PRIORITY.LOW,
      checklist: [{ id: 'x2', text: 'Simpan bukti', done: true }],
      hidden: false,
      academicTerm: '2026/2027 Ganjil',
    };
  });

  const assertPreserved = (result) => {
    assert.equal(result.assignments.length, 2);
    const past = result.assignments.find(
      (t) => t.externalId === 'confirm-merge-001@example.invalid'
    );
    assert.equal(
      past.submissionConfirmation,
      SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED
    );
    assert.equal(past.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
    assert.equal(past.localStatus, LOCAL_STATUS.IN_PROGRESS);
    assert.equal(past.notes, 'Catatan belum terkirim');
    assert.equal(past.priority, PRIORITY.HIGH);
    assert.equal(past.checklist.length, 1);
    assert.equal(past.hidden, true);
    assert.equal(past.academicTerm, '2026/2027 Ganjil Khusus');

    const future = result.assignments.find(
      (t) => t.externalId === 'confirm-merge-002@example.invalid'
    );
    assert.equal(
      future.submissionConfirmation,
      SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED
    );
    assert.equal(future.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
    assert.equal(future.localStatus, LOCAL_STATUS.DONE);
    assert.equal(future.notes, 'Sudah dikirim');
    assert.equal(future.priority, PRIORITY.LOW);
    assert.equal(future.checklist.length, 1);
    assert.equal(future.academicTerm, '2026/2027 Ganjil');
  };

  const reimported = importCalendarText(multiIcs, {
    fileName: 'kalender.ics',
    existingAssignments: customized,
    academicTerm: '2026/2027 Ganjil',
    now,
  });
  assertPreserved(reimported);

  const snapshot = buildExtensionSnapshot(multiIcs, { now });
  const resynced = syncFromExtensionSnapshot(snapshot, {
    existingAssignments: customized,
    academicTerm: '2026/2027 Ganjil',
  });
  assertPreserved(resynced);
});

await test('tugas Kalender belum lewat deadline tidak menjadi Perlu konfirmasi & tugas manual lewat deadline tetap Terlambat', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const futureCalendar = {
    id: 'calendar:future-confirm',
    source: SOURCES.CALENDAR,
    externalId: 'future-confirm',
    title: 'Tugas Mendatang',
    dueAt: '2026-12-30T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
  };
  assert.equal(needsSubmissionConfirmation(futureCalendar, now), false);
  assert.equal(getTaskSummaryStatus(futureCalendar, now).label, 'Belum dikerjakan');

  const manualOverdue = {
    id: 'manual:past',
    source: SOURCES.MANUAL,
    externalId: 'manual-past',
    title: 'Tugas Manual Lewat',
    dueAt: '2026-12-23T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
  };
  assert.equal(needsSubmissionConfirmation(manualOverdue, now), false);
  const summary = getTaskSummaryStatus(manualOverdue, now);
  assert.equal(summary.key, 'overdue');
  assert.equal(summary.label, 'Terlambat');
});

await test('Dashboard dan tab Semua Tugas menghitung/menampilkan perlu konfirmasi dan campuran dengan benar', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const term = '2026/2027 Ganjil';
  const base = {
    source: SOURCES.CALENDAR,
    courseName: 'Sistem Operasi',
    academicTerm: term,
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
    priority: PRIORITY.MEDIUM,
    notes: '',
    checklist: [],
    hidden: false,
    archived: false,
    isSample: false,
    updatedAt: now.toISOString(),
  };
  const needConfirmTask = {
    ...base,
    id: 'calendar:dashboard-confirm',
    externalId: 'dashboard-confirm',
    title: 'Tugas Kalender Perlu Cek',
    dueAt: '2026-12-24T05:00:00.000Z',
  };
  const confirmedNotSubmittedTask = {
    ...base,
    id: 'calendar:dashboard-not-submitted',
    externalId: 'dashboard-not-submitted',
    title: 'Tugas Kalender Sudah Dikonfirmasi Belum',
    dueAt: '2026-12-23T05:00:00.000Z',
    submissionConfirmation: SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED,
  };

  const onlyConfirmStats = computeDashboardStats([needConfirmTask], now);
  assert.equal(onlyConfirmStats.needsConfirmation, 1);
  assert.equal(onlyConfirmStats.overdueConfirmed, 0);
  const onlyConfirmCard = getDashboardAttentionCard(onlyConfirmStats);
  assert.equal(onlyConfirmCard.label, 'Perlu Konfirmasi');
  assert.equal(onlyConfirmCard.value, 1);
  assert.equal(
    onlyConfirmCard.hint,
    'Deadline lewat, cek sudah terkirim atau belum'
  );
  assert.equal(onlyConfirmCard.variant, 'kpi-warning');
  assert.equal(onlyConfirmCard.range, 'confirm');

  const mixedStats = computeDashboardStats(
    [needConfirmTask, confirmedNotSubmittedTask],
    now
  );
  assert.equal(mixedStats.needsConfirmation, 1);
  assert.equal(mixedStats.overdueConfirmed, 1);
  const mixedCard = getDashboardAttentionCard(mixedStats);
  assert.equal(mixedCard.label, 'Perlu Perhatian');
  assert.equal(mixedCard.value, 2);
  assert.equal(mixedCard.hint, '1 perlu konfirmasi · 1 terlambat');
  assert.equal(mixedCard.range, 'overdue');

  assert.ok(TASK_SIMPLE_TABS.some((tab) => tab.label === 'Perlu Konfirmasi'));
  assert.ok(!TASK_SIMPLE_TABS.some((tab) => tab.label === 'Terlambat'));

  const baseFilters = {
    search: '',
    term,
    course: 'all',
    localStatus: 'all',
    submissionStatus: 'all',
    range: 'all',
    sort: 'due_asc',
    showHidden: false,
  };
  const confirmMatching = [needConfirmTask, confirmedNotSubmittedTask].filter((task) =>
    taskMatchesFilters(task, { ...baseFilters, range: 'confirm' }, now)
  );
  assert.deepEqual(confirmMatching.map((t) => t.id), [needConfirmTask.id]);

  const overdueMatching = [needConfirmTask, confirmedNotSubmittedTask].filter((task) =>
    taskMatchesFilters(task, { ...baseFilters, range: 'overdue' }, now)
  );
  assert.deepEqual(
    overdueMatching.map((t) => t.id).sort(),
    [needConfirmTask.id, confirmedNotSubmittedTask.id].sort()
  );
});

await test('tugas lama tanpa field konfirmasi tetap terbaca aman', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const legacyBase = {
    id: 'calendar:legacy',
    source: SOURCES.CALENDAR,
    externalId: 'legacy',
    title: 'Tugas Lama',
    dueAt: '2026-12-20T05:00:00.000Z',
    localStatus: LOCAL_STATUS.NOT_STARTED,
  };
  const legacyUnsubmitted = {
    ...legacyBase,
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
  };
  assert.equal('submissionConfirmation' in legacyUnsubmitted, false);
  assert.equal(needsSubmissionConfirmation(legacyUnsubmitted, now), true);
  assert.equal(getTaskSummaryStatus(legacyUnsubmitted, now).label, 'Perlu konfirmasi');

  const legacySubmitted = {
    ...legacyBase,
    submissionStatus: SUBMISSION_STATUS.SUBMITTED,
  };
  assert.equal(needsSubmissionConfirmation(legacySubmitted, now), false);
  assert.equal(getTaskSummaryStatus(legacySubmitted, now).label, 'Sudah terkirim');

  const legacyGraded = {
    ...legacyBase,
    submissionStatus: SUBMISSION_STATUS.GRADED,
  };
  assert.equal(needsSubmissionConfirmation(legacyGraded, now), false);
  assert.equal(getTaskSummaryStatus(legacyGraded, now).label, 'Sudah dinilai');

  const legacyDraft = {
    ...legacyBase,
    submissionStatus: SUBMISSION_STATUS.DRAFT,
  };
  assert.equal(needsSubmissionConfirmation(legacyDraft, now), false);
  assert.notEqual(getTaskSummaryStatus(legacyDraft, now).label, 'Perlu konfirmasi');
});

await test('data lama berisi event absensi dibersihkan saat dimuat tanpa menghapus tugas manual dan tugas Kalender lain', () => {
  const keptCalendar = {
    id: 'calendar:keep',
    source: SOURCES.CALENDAR,
    externalId: 'keep',
    title: 'Tugas Kalender Penting',
    courseName: 'Sistem Operasi',
    academicTerm: '2026/2027 Ganjil',
    dueAt: '2026-12-30T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.SUBMITTED,
    localStatus: LOCAL_STATUS.DONE,
    priority: PRIORITY.HIGH,
    notes: 'Catatan harus tetap aman',
    checklist: [{ id: 'c1', text: 'Cek laporan', done: true }],
    hidden: false,
    archived: false,
    isAttendance: false,
  };
  const keptManual = {
    id: 'manual:attendance-title',
    source: SOURCES.MANUAL,
    externalId: 'manual-attendance-title',
    title: 'Daftar Hadir Manual',
    courseName: 'Organisasi',
    academicTerm: '2026/2027 Ganjil',
    dueAt: '2026-12-29T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.IN_PROGRESS,
    priority: PRIORITY.MEDIUM,
    notes: 'Tugas manual pengguna',
    checklist: [],
    hidden: false,
    archived: false,
    isAttendance: false,
  };
  const oldAssignments = [
    {
      ...keptCalendar,
      id: 'calendar:attendance-flag',
      externalId: 'attendance-flag',
      title: 'Kegiatan Kelas',
      isAttendance: true,
    },
    {
      ...keptCalendar,
      id: 'calendar:attendance-title',
      externalId: 'attendance-title',
      title: 'Daftar Hadir Pertemuan 14',
      isAttendance: false,
    },
    keptCalendar,
    keptManual,
  ];
  const oldState = {
    version: 1,
    assignments: oldAssignments,
    settings: {
      activeTerm: '2026/2027 Ganjil',
      knownTerms: ['2026/2027 Ganjil', '2025/2026 Genap'],
      calendarPollIntervalMinutes: 60,
      hideAttendanceEvents: false,
      deadlineNotifications: undefined,
    },
  };

  const previousWindow = globalThis.window;
  const storage = new Map([[STORAGE_KEY, JSON.stringify(oldState)]]);
  globalThis.window = {
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
    },
  };

  try {
    const loaded = loadState();
    assert.deepEqual(
      loaded.assignments.map((task) => task.id).sort(),
      ['calendar:keep', 'manual:attendance-title']
    );
    const loadedCalendar = loaded.assignments.find((task) => task.id === 'calendar:keep');
    assert.equal(loadedCalendar.title, 'Tugas Kalender Penting');
    assert.equal(loadedCalendar.notes, 'Catatan harus tetap aman');
    assert.equal(loadedCalendar.localStatus, LOCAL_STATUS.DONE);
    assert.equal(loadedCalendar.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
    assert.equal(loadedCalendar.priority, PRIORITY.HIGH);
    assert.equal(loadedCalendar.checklist.length, 1);
    assert.equal(loadedCalendar.checklist[0].done, true);

    const loadedManual = loaded.assignments.find(
      (task) => task.id === 'manual:attendance-title'
    );
    assert.equal(loadedManual.title, 'Daftar Hadir Manual');
    assert.equal(loadedManual.notes, 'Tugas manual pengguna');
    assert.equal(loadedManual.localStatus, LOCAL_STATUS.IN_PROGRESS);
    assert.equal(loadedManual.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);

    assert.equal('hideAttendanceEvents' in loaded.settings, false);
    assert.equal(loaded.settings.calendarPollIntervalMinutes, 60);

    // Saving an old in-memory state also strips attendance records safely.
    saveState(oldState);
    const saved = JSON.parse(storage.get(STORAGE_KEY));
    assert.deepEqual(
      saved.assignments.map((task) => task.id).sort(),
      ['calendar:keep', 'manual:attendance-title']
    );
    assert.equal('hideAttendanceEvents' in saved.settings, false);

    assert.deepEqual(
      sanitizeLoadedAssignments(oldAssignments).map((task) => task.id).sort(),
      ['calendar:keep', 'manual:attendance-title']
    );
  } finally {
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  }
});

await test('Dashboard, Semua Tugas, dan hitungan mengabaikan daftar hadir tetapi mempertahankan tugas manual', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const term = '2026/2027 Ganjil';
  const base = {
    source: SOURCES.CALENDAR,
    courseName: 'Jaringan Komputer',
    academicTerm: term,
    dueAt: '2026-12-24T05:00:00.000Z',
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    localStatus: LOCAL_STATUS.NOT_STARTED,
    priority: PRIORITY.MEDIUM,
    notes: '',
    checklist: [],
    hidden: false,
    archived: false,
    isSample: false,
    updatedAt: now.toISOString(),
  };
  const attendanceFlag = {
    ...base,
    id: 'calendar:attendance-flag',
    externalId: 'attendance-flag',
    title: 'Kegiatan Kelas',
    isAttendance: true,
  };
  const attendanceTitle = {
    ...base,
    id: 'calendar:attendance-title',
    externalId: 'attendance-title',
    title: 'Daftar Hadir Pertemuan 14',
    isAttendance: false,
  };
  const normalCalendar = {
    ...base,
    id: 'calendar:normal',
    externalId: 'normal',
    title: 'Tugas Normal',
  };
  const manualAttendanceTitle = {
    ...base,
    id: 'manual:attendance-title',
    source: SOURCES.MANUAL,
    externalId: 'manual-attendance-title',
    title: 'Daftar Hadir Manual',
  };

  assert.equal(isAttendanceLikeTask(attendanceFlag), true);
  assert.equal(isAttendanceLikeTask(attendanceTitle), true);
  assert.equal(isAttendanceLikeTask(manualAttendanceTitle), false);

  const filters = {
    search: '',
    term,
    course: 'all',
    localStatus: 'all',
    submissionStatus: 'all',
    range: 'all',
    sort: 'due_asc',
    showHidden: true,
  };
  assert.equal(taskMatchesFilters(attendanceFlag, filters, now), false);
  assert.equal(taskMatchesFilters(attendanceTitle, filters, now), false);
  assert.equal(taskMatchesFilters(normalCalendar, filters, now), true);
  assert.equal(taskMatchesFilters(manualAttendanceTitle, filters, now), true);

  const statsOnlyAttendance = computeDashboardStats([attendanceFlag, attendanceTitle], now);
  assert.deepEqual(statsOnlyAttendance, {
    dueToday: 0,
    dueNext7Days: 0,
    notStarted: 0,
    inProgress: 0,
    submitted: 0,
    overdueUnsubmitted: 0,
    needsConfirmation: 0,
    overdueConfirmed: 0,
    doneButUnsubmitted: 0,
  });
  assert.equal(getDashboardAttentionCard(statsOnlyAttendance).value, 0);

  const visibleIds = [attendanceFlag, attendanceTitle, normalCalendar, manualAttendanceTitle]
    .filter((task) => !isAttendanceLikeTask(task))
    .map((task) => task.id)
    .sort();
  assert.deepEqual(visibleIds, ['calendar:normal', 'manual:attendance-title']);
});

await test('UI tidak lagi memuat kotak Batasan jujur, API Scalsa/Moodle, konfigurasi API, atau toggle kehadiran', () => {
  const connectionSource = fs.readFileSync(
    path.join(root, 'src', 'components', 'ScalsaConnectionView.jsx'),
    'utf8'
  );
  const wizardSource = fs.readFileSync(
    path.join(root, 'src', 'components', 'NewSemesterModal.jsx'),
    'utf8'
  );

  for (const forbidden of [
    'Batasan jujur Ekstensi Chrome',
    'API Scalsa/Moodle',
    'Konfigurasi API Scalsa',
    'Rancangan fungsi API Moodle',
    'Sembunyikan event kehadiran',
    'hideAttendanceEvents',
    'PLANNED_MOODLE_FUNCTIONS',
    'fetchAssignments',
    'fetchCourses',
    'fetchSubmissionStatus',
    'SCALSA_NOT_CONNECTED',
  ]) {
    assert.equal(
      connectionSource.includes(forbidden),
      false,
      `ScalsaConnectionView masih memuat: ${forbidden}`
    );
  }
  assert.ok(connectionSource.includes('1. Ekstensi Chrome'));
  assert.ok(connectionSource.includes('2. Impor File (.ics)'));
  assert.ok(connectionSource.includes('3. Manual'));
  assert.equal(connectionSource.includes('4. Manual'), false);

  for (const forbidden of [
    'Sembunyikan event kehadiran',
    'hideAttendance',
    'hideAttendanceEvents',
  ]) {
    assert.equal(
      wizardSource.includes(forbidden),
      false,
      `NewSemesterModal masih memuat: ${forbidden}`
    );
  }
});

await test('detail tugas Kalender sebelum deadline menampilkan kotak Sudah dikirim ke Scalsa dengan tombol yang bisa dikoreksi', () => {
  const futureCalendar = makeCalendarTask();
  const pendingHtml = renderTaskDetail(futureCalendar);

  assert.ok(pendingHtml.includes('Sudah dikirim ke Scalsa?'));
  assert.ok(pendingHtml.includes('Detail lainnya'));
  assert.ok(pendingHtml.includes('Belum dikerjakan'));
  assert.ok(
    pendingHtml.indexOf('Sudah dikirim ke Scalsa?') < pendingHtml.indexOf('Detail lainnya'),
    'kotak tombol harus tampil sebelum Detail lainnya'
  );
  assert.equal(pendingHtml.includes('Deskripsi tersembunyi'), false);

  const pendingSubmittedBtn = getButtonMarkup(pendingHtml, 'Sudah terkirim');
  const pendingNotSubmittedBtn = getButtonMarkup(pendingHtml, 'Belum terkirim');
  assert.ok(pendingSubmittedBtn.includes('btn-primary'));
  assert.equal(pendingSubmittedBtn.includes('btn-secondary'), false);
  assert.ok(pendingNotSubmittedBtn.includes('btn-secondary'));
  assert.equal(pendingNotSubmittedBtn.includes('btn-primary'), false);
  assert.ok(pendingSubmittedBtn.includes('aria-pressed="false"'));
  assert.ok(pendingNotSubmittedBtn.includes('aria-pressed="false"'));
  assert.equal(pendingSubmittedBtn.includes('disabled'), false);
  assert.equal(pendingNotSubmittedBtn.includes('disabled'), false);

  const submittedTask = { ...futureCalendar, ...confirmTaskSubmitted(futureCalendar) };
  const submittedHtml = renderTaskDetail(submittedTask);
  const submittedActiveBtn = getButtonMarkup(submittedHtml, 'Sudah terkirim');
  const submittedOtherBtn = getButtonMarkup(submittedHtml, 'Belum terkirim');
  assert.ok(submittedActiveBtn.includes('aria-pressed="true"'));
  assert.ok(submittedActiveBtn.includes('btn-primary'));
  assert.equal(submittedActiveBtn.includes('btn-secondary'), false);
  assert.ok(submittedActiveBtn.includes('is-selected'));
  assert.ok(submittedOtherBtn.includes('btn-secondary'));
  assert.equal(submittedOtherBtn.includes('btn-primary'), false);
  assert.equal(submittedOtherBtn.includes('is-selected'), false);
  assert.ok(submittedOtherBtn.includes('aria-pressed="false"'));
  assert.equal(submittedOtherBtn.includes('disabled'), false);
  assert.ok(submittedHtml.includes('Sudah terkirim'));

  const notSubmittedTask = {
    ...submittedTask,
    ...confirmTaskNotSubmitted(submittedTask),
  };
  const notSubmittedHtml = renderTaskDetail(notSubmittedTask);
  const notSubmittedActiveBtn = getButtonMarkup(notSubmittedHtml, 'Belum terkirim');
  const notSubmittedOtherBtn = getButtonMarkup(notSubmittedHtml, 'Sudah terkirim');
  assert.ok(notSubmittedActiveBtn.includes('aria-pressed="true"'));
  assert.ok(notSubmittedActiveBtn.includes('btn-secondary'));
  assert.equal(notSubmittedActiveBtn.includes('btn-primary'), false);
  assert.ok(notSubmittedActiveBtn.includes('is-selected'));
  assert.ok(notSubmittedOtherBtn.includes('aria-pressed="false"'));
  assert.ok(notSubmittedOtherBtn.includes('btn-primary'));
  assert.equal(notSubmittedOtherBtn.includes('btn-secondary'), false);
  assert.equal(notSubmittedOtherBtn.includes('is-selected'), false);
  assert.equal(notSubmittedOtherBtn.includes('disabled'), false);
});

await test('detail tugas manual dan tugas dinilai tidak menampilkan tombol Scalsa yang bisa menurunkan status', () => {
  const manualHtml = renderTaskDetail(
    makeCalendarTask({
      id: 'manual:1',
      source: SOURCES.MANUAL,
      externalId: 'manual-1',
      title: 'Tugas Manual',
    })
  );
  assert.equal(manualHtml.includes('Sudah dikirim ke Scalsa?'), false);
  assert.equal(/<button[^>]*>Sudah terkirim<\/button>/.test(manualHtml), false);
  assert.equal(/<button[^>]*>Belum terkirim<\/button>/.test(manualHtml), false);

  const gradedTask = makeCalendarTask({
    id: 'calendar:graded',
    externalId: 'graded@example.invalid',
    title: 'Kuis Sudah Dinilai',
    submissionStatus: SUBMISSION_STATUS.GRADED,
    localStatus: LOCAL_STATUS.DONE,
    grade: '95',
  });
  const gradedHtml = renderTaskDetail(gradedTask);
  assert.ok(gradedHtml.includes('Sudah dinilai'));
  assert.equal(gradedHtml.includes('Sudah dikirim ke Scalsa?'), false);
  assert.equal(/<button[^>]*>Sudah terkirim<\/button>/.test(gradedHtml), false);
  assert.equal(/<button[^>]*>Belum terkirim<\/button>/.test(gradedHtml), false);
  assert.equal(confirmTaskSubmitted(gradedTask), null);
  assert.equal(confirmTaskNotSubmitted(gradedTask), null);
  assert.equal(toggleTaskSubmitted(gradedTask, false), null);
});

await test('klik Sudah terkirim sebelum deadline menyelesaikan tugas dan membatalkan pengingat berikutnya', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const futureCalendar = makeCalendarTask({
    dueAt: new Date(now.getTime() + 5 * DAY_MS).toISOString(),
  });
  const settings = { activeTerm: '2026/2027 Ganjil' };
  const before = buildDeadlineNotificationSchedule({
    assignments: [futureCalendar],
    settings,
    now,
  });
  assert.equal(before.tasks.length, 1);

  const patch = confirmTaskSubmitted(futureCalendar);
  const submitted = { ...futureCalendar, ...patch };
  assert.equal(submitted.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
  assert.equal(submitted.localStatus, LOCAL_STATUS.DONE);
  assert.equal(
    submitted.submissionConfirmation,
    SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED
  );
  assert.equal(getTaskSummaryStatus(submitted, now).label, 'Sudah terkirim');
  assert.equal(needsSubmissionConfirmation(submitted, now), false);

  const after = buildDeadlineNotificationSchedule({
    assignments: [submitted],
    settings,
    now,
  });
  assert.equal(after.tasks.length, 0);
});

await test('klik Belum terkirim menjaga status selesai dan memberi Terlambat hanya saat deadline lewat', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');

  const futureDone = makeCalendarTask({
    id: 'calendar:future-done',
    externalId: 'future-done@example.invalid',
    dueAt: new Date(now.getTime() + 5 * DAY_MS).toISOString(),
    localStatus: LOCAL_STATUS.DONE,
  });
  const futurePatch = confirmTaskNotSubmitted(futureDone);
  assert.equal('localStatus' in futurePatch, false);
  const futureConfirmed = { ...futureDone, ...futurePatch };
  assert.equal(futureConfirmed.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
  assert.equal(
    futureConfirmed.submissionConfirmation,
    SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED
  );
  assert.equal(futureConfirmed.localStatus, LOCAL_STATUS.DONE);
  assert.equal(
    getTaskSummaryStatus(futureConfirmed, now).label,
    'Sudah dikerjakan, belum terkirim'
  );

  const futureNotStarted = makeCalendarTask({
    id: 'calendar:future-not-started',
    externalId: 'future-not-started@example.invalid',
    dueAt: new Date(now.getTime() + 5 * DAY_MS).toISOString(),
    localStatus: LOCAL_STATUS.NOT_STARTED,
  });
  const futureConfirmed2 = {
    ...futureNotStarted,
    ...confirmTaskNotSubmitted(futureNotStarted),
  };
  assert.equal(futureConfirmed2.localStatus, LOCAL_STATUS.NOT_STARTED);
  assert.equal(getTaskSummaryStatus(futureConfirmed2, now).label, 'Belum dikerjakan');

  const overdueDone = makeCalendarTask({
    id: 'calendar:overdue-done',
    externalId: 'overdue-done@example.invalid',
    dueAt: new Date(now.getTime() - DAY_MS).toISOString(),
    localStatus: LOCAL_STATUS.DONE,
  });
  assert.equal(needsSubmissionConfirmation(overdueDone, now), true);
  assert.equal(getTaskSummaryStatus(overdueDone, now).label, 'Perlu konfirmasi');
  const overduePatch = confirmTaskNotSubmitted(overdueDone);
  assert.equal('localStatus' in overduePatch, false);
  const overdueConfirmed = { ...overdueDone, ...overduePatch };
  assert.equal(overdueConfirmed.localStatus, LOCAL_STATUS.DONE);
  assert.equal(
    overdueConfirmed.submissionConfirmation,
    SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED
  );
  assert.equal(needsSubmissionConfirmation(overdueConfirmed, now), false);
  const overdueSummary = getTaskSummaryStatus(overdueConfirmed, now);
  assert.equal(overdueSummary.key, 'overdue');
  assert.equal(overdueSummary.label, 'Terlambat');

  const overdueHtml = renderTaskDetail(overdueConfirmed);
  assert.ok(overdueHtml.includes('Terlambat'));
  assert.ok(overdueHtml.includes('Sudah dikirim ke Scalsa?'));
});

await test('pilihan Sudah terkirim/Belum terkirim tersimpan lokal dan tidak tertimpa impor ulang maupun sinkronisasi', () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const term = '2026/2027 Ganjil';
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:choice-past-001@example.invalid
DTSTART:20261220T050000Z
SUMMARY:Tugas Lampau is due
CATEGORIES:Sistem Operasi
END:VEVENT
BEGIN:VEVENT
UID:choice-future-002@example.invalid
DTSTART:20261230T050000Z
SUMMARY:Tugas Mendatang is due
CATEGORIES:Kalkulus 2025A
END:VEVENT
END:VCALENDAR`;

  const first = importCalendarText(ics, {
    fileName: 'kalender.ics',
    existingAssignments: [],
    academicTerm: term,
    now,
  });
  const past = first.assignments.find((task) => task.title === 'Tugas Lampau');
  const future = first.assignments.find((task) => task.title === 'Tugas Mendatang');
  const customized = [
    { ...past, ...confirmTaskNotSubmitted(past) },
    { ...future, ...confirmTaskSubmitted(future) },
  ];

  const assertChoices = (assignments) => {
    assert.equal(assignments.length, 2);
    const pastResult = assignments.find((task) => task.title === 'Tugas Lampau');
    assert.equal(pastResult.submissionStatus, SUBMISSION_STATUS.NOT_SUBMITTED);
    assert.equal(
      pastResult.submissionConfirmation,
      SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED
    );
    assert.equal(pastResult.localStatus, past.localStatus);
    const futureResult = assignments.find((task) => task.title === 'Tugas Mendatang');
    assert.equal(futureResult.submissionStatus, SUBMISSION_STATUS.SUBMITTED);
    assert.equal(
      futureResult.submissionConfirmation,
      SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED
    );
    assert.equal(futureResult.localStatus, LOCAL_STATUS.DONE);
  };

  const reimported = importCalendarText(ics, {
    fileName: 'kalender.ics',
    existingAssignments: customized,
    academicTerm: term,
    now,
  });
  assertChoices(reimported.assignments);

  const snapshot = buildExtensionSnapshot(ics, { now });
  const resynced = syncFromExtensionSnapshot(snapshot, {
    existingAssignments: customized,
    academicTerm: term,
  });
  assertChoices(resynced.assignments);

  const previousWindow = globalThis.window;
  const storage = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
    },
  };
  try {
    saveState({
      version: 1,
      assignments: customized,
      settings: { activeTerm: term },
    });
    const loaded = loadState();
    assertChoices(loaded.assignments);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

await test('detail tugas tidak memuat dua checklist besar, tetapi tombol konfirmasi tetap tersedia', () => {
  const drawerSource = fs.readFileSync(
    path.join(root, 'src', 'components', 'TaskDetailDrawer.jsx'),
    'utf8'
  );
  const cssSource = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');

  for (const forbidden of [
    'Sudah dikerjakan',
    'Sudah terkirim di Scalsa',
    'main-checklist-group',
    'main-check-row',
    'main-check-copy',
    'Status terkirim ditandai manual karena kalender Scalsa',
    'Batasan jujur Ekstensi Chrome',
    'API Scalsa/Moodle',
    'Daftar Hadir',
    'daftar hadir',
    'attendance',
  ]) {
    assert.equal(
      drawerSource.includes(forbidden),
      false,
      `TaskDetailDrawer masih memuat: ${forbidden}`
    );
  }
  for (const forbiddenCss of ['.main-checklist-group', '.main-check-row', '.main-check-copy']) {
    assert.equal(cssSource.includes(forbiddenCss), false);
  }

  for (const required of [
    'Sudah dikirim ke Scalsa?',
    'Sudah terkirim',
    'Belum terkirim',
    'Detail lainnya',
    'confirmTaskSubmitted',
    'confirmTaskNotSubmitted',
  ]) {
    assert.ok(drawerSource.includes(required), `TaskDetailDrawer kehilangan: ${required}`);
  }
});

await test('ringkasan sinkronisasi ekstensi dan impor kalender asli tidak pernah diberi label Contoh Scalsa atau Mode contoh', () => {
  for (const mode of ['extension', 'calendar_file']) {
    const html = renderSyncSummary(
      makeSyncSummary({
        mode,
        newTasks: [{ id: 'calendar:baru', title: 'Tugas Baru Asli', courseName: 'Kalkulus' }],
      })
    );
    assert.ok(html.includes('Perubahan dari Scalsa'));
    assert.ok(html.includes('Sinkronisasi terakhir pukul 12.35 WIB.'));
    assert.equal(html.includes('Contoh Scalsa'), false);
    assert.equal(html.includes('Ringkasan Sinkronisasi'), false);
    assert.equal(html.includes('Mode contoh'), false);
  }

  const sampleHtml = renderSyncSummary(makeSyncSummary({ mode: 'sample' }));
  assert.ok(sampleHtml.includes('Perubahan dari Data Contoh'));
  assert.equal(sampleHtml.includes('Contoh Scalsa'), false);
  assert.equal(sampleHtml.includes('Mode contoh'), false);
});

await test('ringkasan perubahan semua nol tampil sebagai satu kalimat tanpa empat kartu nol', () => {
  const html = renderSyncSummary(makeSyncSummary(), () => {});
  assert.ok(html.includes('Perubahan dari Scalsa'));
  assert.ok(
    html.includes(
      'Sinkronisasi terakhir pukul 12.35 WIB. Angka di bawah menunjukkan perubahan sejak sinkronisasi sebelumnya.'
    )
  );
  assert.ok(html.includes('Tidak ada perubahan sejak sinkronisasi sebelumnya.'));
  assert.equal(html.includes('summary-stat'), false);
  assert.equal(html.includes('summary-grid'), false);
  assert.equal(html.includes('Tugas baru'), false);
  assert.equal(html.includes('Deadline berubah'), false);
  assert.equal(html.includes('Mata kuliah baru'), false);
  assert.equal(html.includes('Tugas tidak muncul lagi di Scalsa'), false);
  assert.ok(html.includes('aria-label="Tutup ringkasan perubahan"'));
});

await test('ringkasan perubahan hanya menampilkan jenis perubahan bernilai lebih dari nol beserta nama tugas', () => {
  const changedHtml = renderSyncSummary(
    makeSyncSummary({
      newTasks: [
        { id: 'calendar:a', title: 'Laporan Praktikum Graph', courseName: 'Struktur Data' },
      ],
      deadlineChanged: [
        {
          id: 'calendar:b',
          title: 'Kuis 13',
          courseName: 'Kalkulus 2025A',
          oldDueAt: '2026-12-27T16:59:00.000Z',
          newDueAt: '2026-12-28T16:59:00.000Z',
        },
      ],
    })
  );
  assert.ok(changedHtml.includes('Tugas baru'));
  assert.ok(changedHtml.includes('Laporan Praktikum Graph'));
  assert.ok(changedHtml.includes('Deadline berubah'));
  assert.ok(changedHtml.includes('Kuis 13'));
  assert.ok(changedHtml.includes('Struktur Data'));
  assert.equal(changedHtml.includes('Mata kuliah baru'), false);
  assert.equal(changedHtml.includes('Tugas tidak muncul lagi di Scalsa'), false);
  assert.equal(changedHtml.includes('Tidak ada perubahan sejak sinkronisasi sebelumnya.'), false);

  const otherHtml = renderSyncSummary(
    makeSyncSummary({
      newCourses: ['Sistem Operasi'],
      missingItems: [{ id: 'calendar:c', title: 'Tugas Lama', courseName: 'Sistem Operasi' }],
    })
  );
  assert.ok(otherHtml.includes('Mata kuliah baru'));
  assert.ok(otherHtml.includes('Sistem Operasi'));
  assert.ok(otherHtml.includes('Tugas tidak muncul lagi di Scalsa'));
  assert.ok(
    otherHtml.includes(
      'Tugas lama tetap disimpan di KuliahKu dan tidak dihapus otomatis.'
    )
  );
  assert.ok(otherHtml.includes('Tugas Lama'));
  assert.equal(otherHtml.includes('Tugas baru'), false);
  assert.equal(otherHtml.includes('Deadline berubah'), false);
});

await test('ringkasan perubahan hanya tampil di Dashboard, tidak duplikat di halaman Koneksi Scalsa', () => {
  const summary = makeSyncSummary({
    newTasks: [{ id: 'calendar:a', title: 'Tugas Dashboard', courseName: 'Kalkulus' }],
  });
  const dashboardHtml = renderDashboard({ syncSummary: summary });
  assert.ok(dashboardHtml.includes('Perubahan dari Scalsa'));
  assert.ok(dashboardHtml.includes('Tugas baru'));
  assert.ok(dashboardHtml.includes('Tugas Dashboard'));

  const connectionHtml = renderConnection({ syncSummary: summary });
  assert.equal(connectionHtml.includes('Perubahan dari Scalsa'), false);
  assert.equal(connectionHtml.includes('Sinkronisasi terakhir pukul'), false);
  assert.equal(connectionHtml.includes('Tugas Dashboard'), false);

  const connectionSource = fs.readFileSync(
    path.join(root, 'src', 'components', 'ScalsaConnectionView.jsx'),
    'utf8'
  );
  assert.equal(connectionSource.includes('SyncSummaryBanner'), false);
});

await test('halaman Koneksi menampilkan langkah mulai saat belum terhubung dan pesan terhubung saat koneksi aktif', () => {
  const unconnectedHtml = renderConnection();
  assert.ok(unconnectedHtml.includes('Mulai dari sini'));
  assert.ok(unconnectedHtml.includes('Pasang ekstensi KuliahKu di Chrome.'));
  assert.ok(
    unconnectedHtml.includes('Isi Calendar URL dan kode pairing di pengaturan ekstensi.')
  );
  assert.ok(unconnectedHtml.includes('untuk melihat tugas.'));
  assert.ok(unconnectedHtml.includes('Sinkronkan Sekarang'));
  assert.equal(unconnectedHtml.includes('Sudah terhubung ke Scalsa.'), false);

  const syncButtonMatch = unconnectedHtml.match(
    /<button\b[^>]*>[\s\S]*?Sinkronkan Sekarang[\s\S]*?<\/button>/
  );
  assert.ok(syncButtonMatch, 'Tombol Sinkronkan Sekarang harus dirender');
  const syncButtonOpen = syncButtonMatch[0].slice(
    0,
    syncButtonMatch[0].indexOf('>') + 1
  );
  assert.ok(syncButtonOpen.includes('btn btn-primary'));
  assert.equal(syncButtonOpen.includes('btn-secondary'), false);

  const connectedHtml = renderConnection({
    calendarStatus: {
      connected: true,
      extensionEverConnected: true,
      extensionLastSyncedAt: '2026-12-26T05:35:00.000Z',
      lastSyncedAt: '2026-12-26T05:35:00.000Z',
    },
  });
  assert.ok(connectedHtml.includes('Sudah terhubung ke Scalsa.'));
  assert.ok(
    connectedHtml.includes(
      'Tugas diperbarui otomatis saat KuliahKu dibuka dan berkala selama Chrome aktif.'
    )
  );
  assert.ok(connectedHtml.includes('Sinkronkan Sekarang'));
  assert.equal(connectedHtml.includes('Mulai dari sini'), false);
  assert.equal(connectedHtml.includes('Cara memasang ekstensi di Chrome'), false);
  assert.equal(connectedHtml.includes('Load unpacked'), false);
  assert.equal(connectedHtml.includes('chrome://extensions'), false);
});

await test('Semester & Data Lokal berada di Pengaturan lanjutan yang tertutup secara bawaan', () => {
  const html = renderConnection();
  const detailsTag = html.match(/<details[^>]*>/);
  assert.ok(detailsTag, 'Harus ada elemen details untuk Pengaturan lanjutan');
  assert.equal(/\bopen\b/.test(detailsTag[0]), false, 'Pengaturan lanjutan harus tertutup bawaan');

  const summaryIndex = html.indexOf('Pengaturan lanjutan');
  const semesterIndex = html.indexOf('Semester &amp; Data Lokal');
  const closingIndex = html.indexOf('</details>');
  assert.ok(summaryIndex > detailsTag.index);
  assert.ok(semesterIndex > summaryIndex);
  assert.ok(closingIndex > semesterIndex);
  assert.ok(html.includes('Label semester aktif'));
  assert.ok(html.includes('Simpan Label Aktif'));
  assert.ok(html.includes('Kosongkan Data Contoh'));

  // Istilah teknis yang tidak perlu tidak muncul pada teks utama halaman Koneksi.
  assert.equal(
    /\b(snapshot|mode contoh|uid|backend|localstorage)\b/i.test(html),
    false,
    'Teks utama halaman Koneksi tidak boleh memuat istilah teknis yang membingungkan'
  );
});

await test('pengaturan notifikasi deadline tetap sederhana dan mudah ditemukan di halaman Koneksi', () => {
  const html = renderConnection();
  assert.ok(html.includes('Notifikasi deadline'));
  assert.ok(html.includes('Tugas baru dan deadline berubah'));
  assert.ok(html.includes('3 hari sebelum'));
  assert.ok(html.includes('1 hari sebelum'));
  assert.ok(html.includes('6 jam sebelum'));
  assert.ok(html.includes('Tes notifikasi'));
  assert.ok(
    html.includes('Notifikasi bekerja selama Chrome berjalan. Tab KuliahKu boleh ditutup.')
  );

  const htmlWithoutTaskChanges = renderConnection({
    settings: {
      ...makeConnectionProps().settings,
      deadlineNotifications: {
        enabled: true,
        taskChanges: false,
        reminders: { d3: true, d1: true, h6: true },
      },
    },
  });
  assert.ok(htmlWithoutTaskChanges.includes('Tugas baru dan deadline berubah'));
  assert.ok(htmlWithoutTaskChanges.includes('3 hari sebelum'));
});

await test('launcher satu klik dan pemasang shortcut tetap tersedia', () => {
  for (const fileName of ['Buka-KuliahKu.ps1', 'Pasang-Shortcut-KuliahKu.ps1', 'KuliahKu.ico']) {
    assert.equal(fs.existsSync(path.join(root, fileName)), true, `${fileName} hilang`);
  }
  const launcher = fs.readFileSync(path.join(root, 'Buka-KuliahKu.ps1'), 'utf8');
  assert.ok(launcher.includes('http://127.0.0.1:3001/api/health'));
  assert.ok(launcher.includes('http://127.0.0.1:5173/'));
  assert.ok(launcher.includes('run dev'));
  const shortcut = fs.readFileSync(path.join(root, 'Pasang-Shortcut-KuliahKu.ps1'), 'utf8');
  assert.ok(shortcut.includes('Buka-KuliahKu.ps1'));
  assert.ok(shortcut.includes('KuliahKu.ico'));
});

console.log(`\nALL ${passed} TEST SUITES PASSED`);
process.exit(0);
