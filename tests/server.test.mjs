import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createServerApp, PAIRING_HEADER, CALENDAR_GENERATION_HEADER } from '../server/app.js';
import { createExtensionStore } from '../server/extensionStore.js';
import { MAX_EXTENSION_BODY_BYTES } from '../server/extensionSync.js';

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

const LOCAL_ORIGIN = 'http://127.0.0.1:5173';
const EXT_ORIGIN = `chrome-extension://${'a'.repeat(32)}`;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuliahku-srv-test-'));
let currentNow = new Date('2026-12-26T03:00:00.000Z');

const apiServer = createServerApp({
  localDataDir: tempDir,
  nowFn: () => currentNow,
  maxExtensionBodyBytes: 4096,
});
await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
const apiPort = apiServer.address().port;

function rawRequest({
  method = 'GET',
  pathname = '/',
  headers = {},
  body,
} = {}) {
  return new Promise((resolve, reject) => {
    const hasContentType = Object.keys(headers).some(
      (k) => k.toLowerCase() === 'content-type' && headers[k] !== undefined
    );
    const payload =
      body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    const definedHeaders = Object.fromEntries(
      Object.entries(headers).filter(([, v]) => v !== undefined)
    );
    const mergedHeaders = {
      ...(hasContentType ? {} : { 'Content-Type': 'application/json' }),
      ...(payload !== null ? { 'Content-Length': String(payload.length) } : {}),
      ...definedHeaders,
    };
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: apiPort,
        method,
        path: pathname,
        headers: mergedHeaders,
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => {
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function captureLogs(fn) {
  const logs = [];
  const original = console.log;
  console.log = (...args) => {
    logs.push(args.map(String).join(' '));
  };
  try {
    const result = await fn();
    return { result, logs: logs.join('\n') };
  } finally {
    console.log = original;
  }
}

let pairingCode = '';
let rotatedPairingCode = '';

await test('status awal tidak membocorkan rahasia & kode pairing hanya untuk frontend lokal valid', async () => {
  const statusRes = await rawRequest({
    pathname: '/api/calendar/status',
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.json.connected, false);
  assert.equal(statusRes.json.extensionEverConnected, false);
  assert.equal(statusRes.json.extensionLastSyncedAt, null);
  assert.equal(statusRes.json.pairingAvailable, true);
  assert.equal(JSON.stringify(statusRes.json).includes('pairingCode'), false);

  const pairingRes = await rawRequest({
    pathname: '/api/calendar/pairing',
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(pairingRes.status, 200);
  pairingCode = pairingRes.json.pairingCode;
  assert.equal(typeof pairingCode, 'string');
  assert.ok(pairingCode.length >= 32);

  const foreignOriginPairing = await rawRequest({
    pathname: '/api/calendar/pairing',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(foreignOriginPairing.status, 403);
  assert.equal(foreignOriginPairing.json.errorCode, 'FORBIDDEN_ORIGIN');
  assert.equal(foreignOriginPairing.text.includes(pairingCode), false);

  const foreignOriginStatus = await rawRequest({
    pathname: '/api/calendar/status',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(foreignOriginStatus.status, 403);

  const foreignHost = await rawRequest({
    pathname: '/api/health',
    headers: { Host: 'evil.example', Origin: LOCAL_ORIGIN },
  });
  assert.equal(foreignHost.status, 403);
  assert.equal(foreignHost.json.errorCode, 'FORBIDDEN_HOST');

  assert.equal(MAX_EXTENSION_BODY_BYTES, 2 * 1024 * 1024);
});

await test('endpoint ekstensi menolak Host asing, Origin non-ekstensi, pairing salah/hilang, content-type salah, body terlalu besar, dan isi bukan iCalendar', async () => {
  const validHeaders = {
    Host: `127.0.0.1:${apiPort}`,
    Origin: EXT_ORIGIN,
    'Content-Type': 'text/calendar; charset=utf-8',
    [PAIRING_HEADER]: pairingCode,
    [CALENDAR_GENERATION_HEADER]: '11111111-2222-3333-8444-555555555555',
  };
  const pathname = '/api/calendar/extension-sync';

  const foreignHost = await rawRequest({
    method: 'POST',
    pathname,
    headers: { ...validHeaders, Host: 'evil.example' },
    body: sampleIcs,
  });
  assert.equal(foreignHost.status, 403);
  assert.equal(foreignHost.json.errorCode, 'FORBIDDEN_HOST');
  assert.equal(foreignHost.text.includes(pairingCode), false);

  const localFrontendOrigin = await rawRequest({
    method: 'POST',
    pathname,
    headers: { ...validHeaders, Origin: LOCAL_ORIGIN },
    body: sampleIcs,
  });
  assert.equal(localFrontendOrigin.status, 403);
  assert.equal(localFrontendOrigin.json.errorCode, 'FORBIDDEN_ORIGIN');

  const noOrigin = await rawRequest({
    method: 'POST',
    pathname,
    headers: { ...validHeaders, Origin: undefined },
    body: sampleIcs,
  });
  assert.equal(noOrigin.status, 403);
  assert.equal(noOrigin.json.errorCode, 'FORBIDDEN_ORIGIN');

  const missingPairing = await rawRequest({
    method: 'POST',
    pathname,
    headers: { ...validHeaders, [PAIRING_HEADER]: undefined },
    body: sampleIcs,
  });
  assert.equal(missingPairing.status, 401);
  assert.equal(missingPairing.json.errorCode, 'PAIRING_REQUIRED');

  const wrongPairing = await rawRequest({
    method: 'POST',
    pathname,
    headers: { ...validHeaders, [PAIRING_HEADER]: 'kode-pairing-salah-sekali' },
    body: sampleIcs,
  });
  assert.equal(wrongPairing.status, 401);
  assert.equal(wrongPairing.json.errorCode, 'PAIRING_INVALID');

  const wrongMethod = await rawRequest({
    method: 'GET',
    pathname,
    headers: validHeaders,
  });
  assert.equal(wrongMethod.status, 405);

  const wrongContentType = await rawRequest({
    method: 'POST',
    pathname,
    headers: { ...validHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ics: sampleIcs }),
  });
  assert.equal(wrongContentType.status, 415);
  assert.equal(wrongContentType.json.errorCode, 'UNSUPPORTED_MEDIA_TYPE');

  const notIcs = await rawRequest({
    method: 'POST',
    pathname,
    headers: validHeaders,
    body: 'Halo ini bukan file iCalendar',
  });
  assert.equal(notIcs.status, 400);
  assert.equal(notIcs.json.errorCode, 'INVALID_ICS_FILE');

  const emptyBody = await rawRequest({
    method: 'POST',
    pathname,
    headers: validHeaders,
    body: '',
  });
  assert.equal(emptyBody.status, 400);
  assert.equal(emptyBody.json.errorCode, 'EMPTY_CALENDAR_BODY');

  const tooLarge = await rawRequest({
    method: 'POST',
    pathname,
    headers: validHeaders,
    body: `BEGIN:VCALENDAR\r\n${'A'.repeat(5000)}\r\nEND:VCALENDAR`,
  });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.json.errorCode, 'BODY_TOO_LARGE');

  const statusRes = await rawRequest({
    pathname: '/api/calendar/status',
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(statusRes.json.extensionEverConnected, false);
  assert.equal(createExtensionStore({ localDataDir: tempDir }).readSnapshot(), null);
});

await test('sinkron ekstensi valid menyimpan snapshot atomik, status jujur, respons ringkas, tanpa rahasia di log/status/snapshot', async () => {
  const validHeaders = {
    Origin: EXT_ORIGIN,
    'Content-Type': 'text/calendar; charset=utf-8',
    [PAIRING_HEADER]: pairingCode,
    [CALENDAR_GENERATION_HEADER]: '11111111-2222-3333-8444-555555555555',
  };
  const { result: res, logs } = await captureLogs(() =>
    rawRequest({
      method: 'POST',
      pathname: '/api/calendar/extension-sync',
      headers: validHeaders,
      body: sampleIcs,
    })
  );

  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.json).sort(), [
    'changes',
    'eventCount',
    'ok',
    'status',
    'syncedAt',
    'taskCount',
  ]);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.status, 'ok');
  assert.equal(res.json.eventCount, 3);
  assert.equal(res.json.taskCount, 3);
  assert.equal(res.json.syncedAt, currentNow.toISOString());
  assert.equal(res.json.changes.baseline, true);
  assert.equal(res.json.changes.newTasksCount, 0);
  assert.equal(res.json.changes.deadlineChangedCount, 0);
  assert.equal(res.json.changes.totalChanges, 0);
  assert.deepEqual(res.json.changes.newTasks, []);
  assert.deepEqual(res.json.changes.deadlineChanges, []);

  const secretStrings = [
    pairingCode,
    'authtoken',
    'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php',
  ];
  for (const secret of secretStrings) {
    assert.equal(res.text.includes(secret), false);
    assert.equal(logs.includes(secret), false);
  }
  assert.ok(logs.includes('extension_sync_ok'));

  const snapshotFile = path.join(tempDir, 'extension-snapshot.json');
  assert.equal(fs.existsSync(snapshotFile), true);
  const snapshotRaw = fs.readFileSync(snapshotFile, 'utf8');
  for (const secret of secretStrings) {
    assert.equal(snapshotRaw.includes(secret), false);
  }
  const snapshot = JSON.parse(snapshotRaw);
  assert.equal(snapshot.receivedAt, currentNow.toISOString());
  assert.equal(snapshot.events.length, 3);
  assert.equal(snapshot.skippedAttendanceCount, 2);
  assert.equal(snapshot.events.every((e) => e.source === 'calendar'), true);
  assert.equal(
    snapshot.events.some((e) => /daftar hadir|attendance|kehadiran/i.test(e.title)),
    false
  );

  const statusRes = await rawRequest({
    pathname: '/api/calendar/status',
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.json.connected, true);
  assert.equal(statusRes.json.extensionEverConnected, true);
  assert.equal(statusRes.json.extensionLastSyncedAt, currentNow.toISOString());
  assert.equal(statusRes.json.lastSyncRoute, 'extension');
  assert.equal(statusRes.json.lastSyncRouteLabel, 'Ekstensi Chrome');
  for (const secret of secretStrings) {
    assert.equal(statusRes.text.includes(secret), false);
  }

  const snapshotRes = await rawRequest({
    pathname: '/api/calendar/snapshot',
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(snapshotRes.status, 200);
  assert.equal(snapshotRes.json.snapshot.events.length, 3);
  assert.equal(snapshotRes.json.snapshot.skippedAttendanceCount, 2);
  assert.equal(snapshotRes.json.snapshot.receivedAt, currentNow.toISOString());
  assert.equal(
    snapshotRes.json.snapshot.events.some((e) =>
      /daftar hadir|attendance|kehadiran/i.test(e.title)
    ),
    false
  );
  for (const secret of secretStrings) {
    assert.equal(snapshotRes.text.includes(secret), false);
  }
});

await test('rotasi kode pairing membatalkan kode lama dan status tetap tanpa rahasia', async () => {
  const rotateRes = await rawRequest({
    method: 'POST',
    pathname: '/api/calendar/pairing/rotate',
    headers: { Origin: LOCAL_ORIGIN },
    body: '{}',
  });
  assert.equal(rotateRes.status, 200);
  rotatedPairingCode = rotateRes.json.pairingCode;
  assert.notEqual(rotatedPairingCode, pairingCode);
  assert.equal(rotateRes.json.status.pairingCode, undefined);
  assert.equal(JSON.stringify(rotateRes.json.status).includes(rotatedPairingCode), false);

  const oldCodeRes = await rawRequest({
    method: 'POST',
    pathname: '/api/calendar/extension-sync',
    headers: {
      Origin: EXT_ORIGIN,
      'Content-Type': 'text/calendar',
      [PAIRING_HEADER]: pairingCode,
    },
    body: sampleIcs,
  });
  assert.equal(oldCodeRes.status, 401);
  assert.equal(oldCodeRes.json.errorCode, 'PAIRING_INVALID');

  const newCodeRes = await rawRequest({
    method: 'POST',
    pathname: '/api/calendar/extension-sync',
    headers: {
      Origin: EXT_ORIGIN,
      'Content-Type': 'text/plain; charset=utf-8',
      [PAIRING_HEADER]: rotatedPairingCode,
      [CALENDAR_GENERATION_HEADER]: '11111111-2222-3333-8444-555555555555',
    },
    body: sampleIcs,
  });
  assert.equal(newCodeRes.status, 200);
  assert.equal(newCodeRes.json.ok, true);
});

await test('preferensi lokal memerlukan Origin lokal, tersimpan, dan status tetap tanpa kode pairing', async () => {
  const noOrigin = await rawRequest({
    method: 'PATCH',
    pathname: '/api/calendar/preferences',
    headers: {},
    body: JSON.stringify({ pollIntervalMinutes: 15 }),
  });
  assert.equal(noOrigin.status, 403);
  assert.equal(noOrigin.json.errorCode, 'ORIGIN_REQUIRED');

  // Data backend lama dengan hideAttendanceEvents tetap aman dibaca/diabaikan.
  const legacyPrefsFile = path.join(tempDir, 'preferences.json');
  fs.writeFileSync(
    legacyPrefsFile,
    JSON.stringify({ pollIntervalMinutes: 15, hideAttendanceEvents: false })
  );
  const legacyStatus = await rawRequest({
    pathname: '/api/calendar/status',
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(legacyStatus.status, 200);
  assert.equal(legacyStatus.json.pollIntervalMinutes, 15);
  assert.equal('hideAttendanceEvents' in legacyStatus.json, false);

  const res = await rawRequest({
    method: 'PATCH',
    pathname: '/api/calendar/preferences',
    headers: { Origin: LOCAL_ORIGIN },
    body: JSON.stringify({ pollIntervalMinutes: 60, hideAttendanceEvents: false }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.status.pollIntervalMinutes, 60);
  assert.equal('hideAttendanceEvents' in res.json.status, false);
  const savedPrefs = JSON.parse(fs.readFileSync(legacyPrefsFile, 'utf8'));
  assert.equal(savedPrefs.pollIntervalMinutes, 60);
  assert.equal('hideAttendanceEvents' in savedPrefs, false);
  assert.equal(res.text.includes(rotatedPairingCode), false);
  assert.equal(res.json.status.pairingCode, undefined);
});

await test('ringkasan perubahan backend: resync tanpa perubahan diam, UID baru dan deadline berubah terdeteksi sekali, absensi dan sinkron gagal diabaikan', async () => {
  const validHeaders = {
    Origin: EXT_ORIGIN,
    'Content-Type': 'text/calendar; charset=utf-8',
    [PAIRING_HEADER]: rotatedPairingCode,
    [CALENDAR_GENERATION_HEADER]: '11111111-2222-3333-8444-555555555555',
  };
  const syncIcs = (body) =>
    rawRequest({
      method: 'POST',
      pathname: '/api/calendar/extension-sync',
      headers: validHeaders,
      body,
    });

  // Sinkron ulang isi yang sama tidak melaporkan perubahan.
  const unchanged = await syncIcs(sampleIcs);
  assert.equal(unchanged.status, 200);
  assert.equal(unchanged.json.changes.baseline, false);
  assert.equal(unchanged.json.changes.totalChanges, 0);
  assert.deepEqual(unchanged.json.changes.newTasks, []);
  assert.deepEqual(unchanged.json.changes.deadlineChanges, []);

  const updatedIcs = sampleIcs
    .replace('DTSTART:20270103T150000Z', 'DTSTART:20270105T150000Z')
    .replace(
      'END:VCALENDAR',
      [
        'BEGIN:VEVENT',
        'UID:scalsa-contoh-evt-006@example.invalid',
        'DTSTAMP:20261224T170000Z',
        'DTSTART:20270104T165900Z',
        'DTEND:20270104T165900Z',
        'SUMMARY:Kuis 14 is due',
        'CATEGORIES:Kalkulus 2025A',
        'DESCRIPTION:CATATAN PRIBADI RAHASIA https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=RAHASIA_DESKRIPSI',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:scalsa-contoh-att-007@example.invalid',
        'DTSTAMP:20261224T170000Z',
        'DTSTART:20270102T010000Z',
        'DTEND:20270102T024000Z',
        'SUMMARY:Daftar Hadir Pertemuan 15',
        'CATEGORIES:Kalkulus 2025A',
        'DESCRIPTION:Presensi rutin.',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\n')
    );

  const changed = await syncIcs(updatedIcs);
  assert.equal(changed.status, 200);
  assert.equal(changed.json.changes.baseline, false);
  assert.equal(changed.json.changes.newTasksCount, 1);
  assert.equal(changed.json.changes.deadlineChangedCount, 1);
  assert.equal(changed.json.changes.totalChanges, 2);
  assert.deepEqual(changed.json.changes.newTasks, [
    {
      type: 'new',
      title: 'Kuis 14',
      courseName: 'Kalkulus 2025A',
      dueAt: '2027-01-04T16:59:00.000Z',
    },
  ]);
  assert.deepEqual(changed.json.changes.deadlineChanges, [
    {
      type: 'deadline_changed',
      title: 'Presentasi Arsitektur Microservices',
      courseName: 'Rekayasa Perangkat Lunak',
      oldDueAt: '2027-01-03T15:00:00.000Z',
      newDueAt: '2027-01-05T15:00:00.000Z',
    },
  ]);
  for (const forbidden of [
    pairingCode,
    rotatedPairingCode,
    'authtoken',
    'RAHASIA_DESKRIPSI',
    'CATATAN PRIBADI',
    'Daftar Hadir Pertemuan 15',
    'att-007',
  ]) {
    assert.equal(changed.text.includes(forbidden), false, `respons ringkasan bocor: ${forbidden}`);
  }

  // Perubahan yang sama tidak dilaporkan dua kali.
  const repeated = await syncIcs(updatedIcs);
  assert.equal(repeated.status, 200);
  assert.equal(repeated.json.changes.totalChanges, 0);
  assert.deepEqual(repeated.json.changes.newTasks, []);
  assert.deepEqual(repeated.json.changes.deadlineChanges, []);

  // Event daftar hadir baru saja tidak pernah memicu perubahan.
  const attendanceOnlyIcs = updatedIcs.replace(
    'END:VCALENDAR',
    [
      'BEGIN:VEVENT',
      'UID:scalsa-contoh-att-008@example.invalid',
      'DTSTAMP:20261224T170000Z',
      'DTSTART:20270103T010000Z',
      'DTEND:20270103T024000Z',
      'SUMMARY:Attendance Week 13 Lab',
      'CATEGORIES:Sistem Operasi',
      'DESCRIPTION:Kehadiran praktikum.',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n')
  );
  const attendanceOnly = await syncIcs(attendanceOnlyIcs);
  assert.equal(attendanceOnly.status, 200);
  assert.equal(attendanceOnly.json.changes.totalChanges, 0);

  // Sinkron gagal tidak mengubah snapshot dan tidak melaporkan perubahan.
  const snapshotBeforeFailure = fs.readFileSync(
    path.join(tempDir, 'extension-snapshot.json'),
    'utf8'
  );
  const failed = await syncIcs('BUKAN FILE ICALENDAR');
  assert.equal(failed.status, 400);
  assert.equal(failed.json.changes, undefined);
  assert.equal(
    fs.readFileSync(path.join(tempDir, 'extension-snapshot.json'), 'utf8'),
    snapshotBeforeFailure
  );
});

await test('snapshot ekstensi lama berisi event absensi dibersihkan saat dibaca', () => {
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuliahku-legacy-snap-'));
  try {
    const store = createExtensionStore({ localDataDir: legacyDir });
    fs.writeFileSync(
      path.join(legacyDir, 'extension-snapshot.json'),
      JSON.stringify({
        version: 1,
        receivedAt: currentNow.toISOString(),
        syncedAt: currentNow.toISOString(),
        totalRawEvents: 2,
        inFileDuplicatesCount: 0,
        isEmptyCalendar: false,
        events: [
          {
            id: 'calendar:att-14',
            source: 'calendar',
            externalId: 'att-14',
            title: 'Daftar Hadir Pertemuan 14',
            dueAt: '2026-12-28T01:00:00.000Z',
            isAttendance: true,
          },
          {
            id: 'calendar:keep',
            source: 'calendar',
            externalId: 'keep',
            title: 'Tugas Normal',
            dueAt: '2026-12-30T10:00:00.000Z',
            isAttendance: false,
          },
        ],
      })
    );
    const snapshot = store.readSnapshot();
    assert.equal(snapshot.events.length, 1);
    assert.equal(snapshot.events[0].externalId, 'keep');
    assert.equal(snapshot.events[0].title, 'Tugas Normal');
    assert.equal(snapshot.totalRawEvents, 1);
    assert.equal(snapshot.skippedAttendanceCount, 1);
  } finally {
    fs.rmSync(legacyDir, { recursive: true, force: true });
  }
});

await test('putus koneksi menghapus config lama, pairing, snapshot, profile browser lama, dan unduhan sementara tanpa menyentuh file lain', async () => {
  const legacyConfig = path.join(tempDir, 'config.json');
  const pairingFile = path.join(tempDir, 'pairing.json');
  const snapshotFile = path.join(tempDir, 'extension-snapshot.json');
  const browserProfile = path.join(tempDir, 'browser-profile');
  const downloads = path.join(tempDir, 'downloads');
  const keepFile = path.join(tempDir, 'keep-local-data.txt');
  fs.writeFileSync(legacyConfig, '{"calendarUrl":"https://example.invalid/?authtoken=old"}');
  fs.mkdirSync(path.join(browserProfile, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(browserProfile, 'Default', 'Cookies'), 'old');
  fs.mkdirSync(downloads, { recursive: true });
  fs.writeFileSync(path.join(downloads, 'old.ics'), 'old');
  fs.writeFileSync(keepFile, 'jangan dihapus');
  assert.equal(fs.existsSync(pairingFile), true);
  assert.equal(fs.existsSync(snapshotFile), true);

  const missingOrigin = await rawRequest({
    method: 'DELETE',
    pathname: '/api/calendar/config',
  });
  assert.equal(missingOrigin.status, 403);
  assert.equal(fs.existsSync(pairingFile), true);
  assert.equal(fs.existsSync(snapshotFile), true);

  const { result: res, logs } = await captureLogs(() =>
    rawRequest({
      method: 'DELETE',
      pathname: '/api/calendar/config',
      headers: { Origin: LOCAL_ORIGIN },
    })
  );
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.status.connected, false);
  assert.equal(res.json.status.extensionEverConnected, false);
  assert.equal(res.json.status.extensionLastSyncedAt, null);
  assert.equal(res.json.status.pairingAvailable, false);
  assert.equal(res.json.status.lastSyncRoute, null);
  assert.equal(res.text.includes(rotatedPairingCode), false);

  for (const removed of [legacyConfig, pairingFile, snapshotFile, browserProfile, downloads]) {
    assert.equal(fs.existsSync(removed), false, `${removed} harus dihapus`);
  }
  assert.equal(fs.existsSync(keepFile), true);
  assert.equal(logs.includes(rotatedPairingCode), false);
  assert.equal(logs.includes('authtoken'), false);
});

await test('jalur lama fetch langsung/browser otomatis dinonaktifkan (HTTP 410)', async () => {
  for (const pathname of ['/api/calendar/config', '/api/calendar/sync']) {
    const res = await rawRequest({
      method: 'POST',
      pathname,
      headers: { Origin: LOCAL_ORIGIN },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 410);
    assert.equal(res.json.errorCode, 'EXTENSION_REQUIRED');
    assert.equal(res.json.status.extensionEverConnected, false);
  }
});

await test('panggilan GET snapshot setelah putus koneksi mengembalikan null', async () => {
  const res = await rawRequest({
    pathname: '/api/calendar/snapshot',
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.snapshot, null);
});

apiServer.close();
fs.rmSync(tempDir, { recursive: true, force: true });

console.log(`\nALL ${passed} SERVER TEST SUITES PASSED`);
