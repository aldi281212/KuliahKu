import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { validateCalendarUrl, ALLOWED_CALENDAR_HOST } from '../extension/lib/calendarUrl.js';
import { validateIcalendarText } from '../extension/lib/icsValidation.js';
import {
  ExtensionSyncError,
  PAIRING_HEADER,
  SCALSA_DASHBOARD_URL,
  SCALSA_TAB_FETCH_MESSAGE_TYPE,
  SCALSA_TAB_MATCH_PATTERN,
  performExtensionSync,
  sendCalendarToBackend,
} from '../extension/lib/syncEngine.js';
import { fetchCalendarFromScalsaTab, selectScalsaTab } from '../extension/lib/scalsaTab.js';
import * as syncEngineModule from '../extension/lib/syncEngine.js';

const root = process.cwd();
let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const VALID_URL = `https://${ALLOWED_CALENDAR_HOST}/calendar/export_execute.php?userid=42&authtoken=token_contoh_rahasia_123`;
const TEST_TOKEN = 'token_contoh_rahasia_123';
const TEST_PAIRING = 'kode_pairing_rahasia_contoh';
const TEST_ICS =
  'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:ok-1@example.invalid\r\nDTSTART:20261230T080000Z\r\nSUMMARY:Tugas OK is due\r\nEND:VEVENT\r\nEND:VCALENDAR';

const scalsaFetchCode = fs.readFileSync(path.join(root, 'extension', 'scalsa-fetch.js'), 'utf8');
const popupCode = fs.readFileSync(path.join(root, 'extension', 'popup.js'), 'utf8');

function loadScalsaContentScript({
  origin = 'https://fst.scalsa.uhb.ac.id',
  storedUrl = VALID_URL,
  fetchImpl = async () => {
    throw new Error('fetch tidak diharapkan');
  },
  chromeId = 'ext-test-id',
  timers = {},
} = {}) {
  const listeners = [];
  const storageReads = [];
  const chrome = {
    runtime: {
      id: chromeId,
      onMessage: {
        addListener(listener) {
          listeners.push(listener);
        },
      },
    },
    storage: {
      local: {
        async get(keys) {
          storageReads.push(keys);
          if (Array.isArray(keys) && keys.includes('calendarUrl') && storedUrl !== undefined) {
            return { calendarUrl: storedUrl };
          }
          return {};
        },
      },
    },
  };

  const context = {
    chrome,
    location: { origin },
    fetch: fetchImpl,
    URL,
    Response,
    Headers,
    Request,
    TextDecoder,
    TextEncoder,
    AbortController,
    setTimeout: timers.setTimeout || setTimeout,
    clearTimeout: timers.clearTimeout || clearTimeout,
    console,
  };
  vm.runInNewContext(scalsaFetchCode, context, { filename: 'scalsa-fetch.js' });
  return { listener: listeners[0], storageReads, context };
}

function sendToContentScript(listener, message, sender = { id: 'ext-test-id' }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    let returnValue;
    try {
      returnValue = listener(message, sender, (response) => finish(response));
    } catch (err) {
      finish({ __threw: err });
      return;
    }
    if (returnValue !== true && !settled) {
      finish({ __notHandled: true, returnValue });
    }
  });
}

function createFakeTabs({
  tabs = [],
  createdTabStatus = 'loading',
  sendMessageImpl = async () => {
    throw new Error('sendMessage belum diatur');
  },
} = {}) {
  const calls = { query: [], create: [], get: [], update: [], remove: [], sendMessage: [] };
  const state = new Map(tabs.map((tab) => [tab.id, { ...tab }]));
  const updatedListeners = new Set();
  let nextId = 900;

  const api = {
    async query(queryInfo) {
      calls.query.push(queryInfo);
      if (queryInfo?.url === SCALSA_TAB_MATCH_PATTERN) {
        return [...state.values()].map((tab) => ({ ...tab }));
      }
      return [];
    },
    async create(properties) {
      calls.create.push(properties);
      const id = nextId;
      nextId += 1;
      const tab = {
        id,
        url: properties.url,
        active: properties.active === true,
        status: createdTabStatus,
      };
      state.set(id, tab);
      return { ...tab };
    },
    async get(tabId) {
      calls.get.push(tabId);
      const tab = state.get(tabId);
      return tab ? { ...tab } : null;
    },
    async update(tabId, properties) {
      calls.update.push({ tabId, properties });
      const tab = state.get(tabId);
      if (tab) Object.assign(tab, properties);
      return tab ? { ...tab } : null;
    },
    async remove(tabId) {
      calls.remove.push(tabId);
      state.delete(tabId);
    },
    async sendMessage(tabId, message) {
      calls.sendMessage.push({ tabId, message: { ...message } });
      return sendMessageImpl(tabId, message, calls, api);
    },
    onUpdated: {
      addListener(listener) {
        updatedListeners.add(listener);
      },
      removeListener(listener) {
        updatedListeners.delete(listener);
      },
    },
    emitUpdated(tabId, changeInfo, tab) {
      for (const listener of [...updatedListeners]) {
        listener(tabId, changeInfo, tab || state.get(tabId));
      }
    },
    scheduleComplete(tabId, delayMs = 5) {
      setTimeout(() => {
        const tab = state.get(tabId);
        if (!tab) return;
        tab.status = 'complete';
        api.emitUpdated(tabId, { status: 'complete' }, { ...tab });
      }, delayMs);
    },
  };
  return { api, calls, state };
}

function successTabResponse(requestId) {
  return { ok: true, requestId, icsText: TEST_ICS, httpStatus: 200, route: 'scalsa-tab' };
}

await test('validasi calendar URL ekstensi menerima URL resmi persis dan menolak variasi tidak aman', () => {
  const valid = validateCalendarUrl(VALID_URL);
  assert.equal(valid.ok, true);
  assert.equal(valid.hostLabel, ALLOWED_CALENDAR_HOST);
  assert.equal(new URL(valid.normalizedUrl).searchParams.get('authtoken'), TEST_TOKEN);

  const invalidCases = [
    '',
    'bukan url',
    'http://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=abc',
    'https://fst.scalsa.uhb.ac.id.evil.example/calendar/export_execute.php?authtoken=abc',
    'https://evil.example/calendar/export_execute.php?authtoken=abc',
    'https://fst.scalsa.uhb.ac.id./calendar/export_execute.php?authtoken=abc',
    'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php/?authtoken=abc',
    'https://fst.scalsa.uhb.ac.id/calendar/other.php?authtoken=abc',
    'https://fst.scalsa.uhb.ac.id:8443/calendar/export_execute.php?authtoken=abc',
    'https://user:pass@fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=abc',
    'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=abc#frag',
    'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?userid=42',
    'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=%20%20',
    'https://fst.scalsa.uhb.ac.id/calendar/export_execute.php?authtoken=abc def',
  ];

  for (const raw of invalidCases) {
    const result = validateCalendarUrl(raw);
    assert.equal(result.ok, false, `seharusnya ditolak: ${raw}`);
    assert.equal(result.errorCode, 'INVALID_CALENDAR_URL');
    assert.equal(JSON.stringify(result).includes(TEST_TOKEN), false);
  }
});

await test('content script Scalsa menolak sender lain, tipe pesan salah, requestId tidak valid, origin salah, dan URL tidak valid', async () => {
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return new Response(TEST_ICS, { status: 200, headers: { 'Content-Type': 'text/calendar' } });
  };
  const { listener, storageReads } = loadScalsaContentScript({ fetchImpl });

  const validMessage = { type: SCALSA_TAB_FETCH_MESSAGE_TYPE, requestId: 'req-valid-1' };

  const wrongSender = await sendToContentScript(listener, validMessage, { id: 'ext-lain' });
  assert.equal(wrongSender.__notHandled, true);
  const missingSender = await sendToContentScript(listener, validMessage, {});
  assert.equal(missingSender.__notHandled, true);

  const wrongType = await sendToContentScript(listener, { ...validMessage, type: 'PESAN_LAIN' });
  assert.equal(wrongType.__notHandled, true);

  const missingRequestId = await sendToContentScript(listener, {
    type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
  });
  assert.equal(missingRequestId.__notHandled, true);

  const badRequestId = await sendToContentScript(listener, {
    type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
    requestId: 'x'.repeat(200),
  });
  assert.equal(badRequestId.__notHandled, true);

  assert.equal(fetchCalls, 0);
  assert.equal(storageReads.length, 0);

  // Origin salah: tolak tanpa fetch.
  const wrongOrigin = loadScalsaContentScript({
    origin: 'https://evil.example',
    fetchImpl,
  });
  const wrongOriginResponse = await sendToContentScript(wrongOrigin.listener, validMessage);
  assert.equal(wrongOriginResponse.ok, false);
  assert.equal(wrongOriginResponse.code, 'WRONG_ORIGIN');
  assert.equal(wrongOriginResponse.route, 'scalsa-tab');
  assert.equal(fetchCalls, 0);

  // Calendar URL tersimpan tidak valid: tolak tanpa fetch dan tanpa membocorkan token.
  const invalidUrls = [
    null,
    '',
    `http://${ALLOWED_CALENDAR_HOST}/calendar/export_execute.php?authtoken=${TEST_TOKEN}`,
    `https://evil.example/calendar/export_execute.php?authtoken=${TEST_TOKEN}`,
    `https://${ALLOWED_CALENDAR_HOST}/calendar/export_execute.php`,
    `https://${ALLOWED_CALENDAR_HOST}/calendar/export_execute.php?authtoken=${TEST_TOKEN}#frag`,
    `https://user:pass@${ALLOWED_CALENDAR_HOST}/calendar/export_execute.php?authtoken=${TEST_TOKEN}`,
    `https://${ALLOWED_CALENDAR_HOST}:8443/calendar/export_execute.php?authtoken=${TEST_TOKEN}`,
  ];
  for (const storedUrl of invalidUrls) {
    const script = loadScalsaContentScript({ storedUrl, fetchImpl });
    const response = await sendToContentScript(script.listener, validMessage);
    assert.equal(response.ok, false);
    assert.equal(response.code, 'INVALID_CALENDAR_URL');
    assert.equal(response.route, 'scalsa-tab');
    assert.equal(response.httpStatus, null);
    assert.equal(JSON.stringify(response).includes(TEST_TOKEN), false);
  }
  assert.equal(fetchCalls, 0);
});

await test('content script membaca calendarUrl dari chrome.storage.local, fetch same-origin, credentials, redirect manual, cache no-store, dan validasi iCalendar', async () => {
  let fetchCalls = 0;
  let receivedUrl = '';
  let receivedInit = null;
  const fetchImpl = async (url, init) => {
    fetchCalls += 1;
    receivedUrl = url;
    receivedInit = init;
    return new Response(TEST_ICS, {
      status: 200,
      headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
    });
  };
  const { listener, storageReads } = loadScalsaContentScript({ storedUrl: VALID_URL, fetchImpl });
  const message = { type: SCALSA_TAB_FETCH_MESSAGE_TYPE, requestId: 'req-fetch-1' };
  const response = await sendToContentScript(listener, message);

  assert.equal(JSON.stringify(storageReads), JSON.stringify([['calendarUrl']]));
  assert.equal(fetchCalls, 1);
  assert.equal(receivedUrl, VALID_URL);
  assert.equal(receivedInit.method, 'GET');
  assert.equal(receivedInit.credentials, 'include');
  assert.equal(receivedInit.redirect, 'manual');
  assert.equal(receivedInit.cache, 'no-store');
  assert.equal(receivedInit.referrerPolicy, 'same-origin');
  assert.ok(receivedInit.headers.Accept.includes('text/calendar'));
  assert.ok(receivedInit.signal instanceof AbortSignal);
  assert.deepEqual(Object.keys(response).sort(), ['httpStatus', 'icsText', 'ok', 'requestId', 'route']);
  assert.equal(response.ok, true);
  assert.equal(response.requestId, 'req-fetch-1');
  assert.equal(response.httpStatus, 200);
  assert.equal(response.route, 'scalsa-tab');
  assert.equal(response.icsText, TEST_ICS);

  // Respons bukan iCalendar harus ditolak.
  const invalidIcs = loadScalsaContentScript({
    fetchImpl: async () =>
      new Response('bukan ics', { status: 200, headers: { 'Content-Type': 'text/plain' } }),
  });
  const invalidIcsResponse = await sendToContentScript(invalidIcs.listener, {
    type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
    requestId: 'req-invalid-ics',
  });
  assert.equal(invalidIcsResponse.ok, false);
  assert.equal(invalidIcsResponse.code, 'INVALID_ICS');
  assert.equal(invalidIcsResponse.httpStatus, 200);
  assert.equal(invalidIcsResponse.contentTypeCategory, 'text');
  assert.equal('icsText' in invalidIcsResponse, false);

  const emptyIcs = loadScalsaContentScript({
    fetchImpl: async () =>
      new Response('', { status: 200, headers: { 'Content-Type': 'text/calendar' } }),
  });
  const emptyResponse = await sendToContentScript(emptyIcs.listener, {
    type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
    requestId: 'req-empty-ics',
  });
  assert.equal(emptyResponse.ok, false);
  assert.equal(emptyResponse.code, 'EMPTY_RESPONSE');
  assert.equal(emptyResponse.contentTypeCategory, 'calendar');
});

await test('content script menerapkan timeout total dan batas respons 2 MiB (Content-Length dan streaming)', async () => {
  // Timeout: timer palsu langsung memicu abort saat fetch menggantung.
  const timeoutScript = loadScalsaContentScript({
    fetchImpl: (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
    timers: {
      setTimeout: (fn) => setTimeout(fn, 0),
      clearTimeout,
    },
  });
  const timeoutResponse = await sendToContentScript(timeoutScript.listener, {
    type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
    requestId: 'req-timeout',
  });
  assert.equal(timeoutResponse.ok, false);
  assert.equal(timeoutResponse.code, 'FETCH_TIMEOUT');
  assert.equal(timeoutResponse.httpStatus, null);

  // Content-Length di atas 2 MiB ditolak sebelum membaca body.
  const contentLengthScript = loadScalsaContentScript({
    fetchImpl: async () =>
      new Response('BEGIN:VCALENDAR\r\nEND:VCALENDAR', {
        status: 200,
        headers: {
          'Content-Type': 'text/calendar',
          'Content-Length': String(2 * 1024 * 1024 + 1),
        },
      }),
  });
  const contentLengthResponse = await sendToContentScript(contentLengthScript.listener, {
    type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
    requestId: 'req-too-large-header',
  });
  assert.equal(contentLengthResponse.ok, false);
  assert.equal(contentLengthResponse.code, 'RESPONSE_TOO_LARGE');
  assert.equal(contentLengthResponse.httpStatus, 200);
  assert.equal(contentLengthResponse.contentTypeCategory, 'calendar');

  // Streaming tanpa Content-Length melebihi 2 MiB juga ditolak.
  const hugeBody = `BEGIN:VCALENDAR\r\n${'X'.repeat(2 * 1024 * 1024 + 10)}\r\nEND:VCALENDAR`;
  const streamingScript = loadScalsaContentScript({
    fetchImpl: async () =>
      new Response(hugeBody, {
        status: 200,
        headers: { 'Content-Type': 'text/calendar' },
      }),
  });
  const streamingResponse = await sendToContentScript(streamingScript.listener, {
    type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
    requestId: 'req-too-large-stream',
  });
  assert.equal(streamingResponse.ok, false);
  assert.equal(streamingResponse.code, 'RESPONSE_TOO_LARGE');
  assert.equal(streamingResponse.httpStatus, 200);
  assert.equal('icsText' in streamingResponse, false);
});

await test('HTML/401/403/503/redirect menghasilkan error verifikasi aman dengan HTTP status dan kategori content-type tanpa body/token', async () => {
  const scenarios = [
    {
      label: 'cloudflare-403-html',
      response: new Response('<!doctype html><html><title>Just a moment...</title></html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
      expectedCode: 'VERIFICATION_REQUIRED',
      expectedStatus: 403,
      expectedCategory: 'html',
    },
    {
      label: 'cloudflare-403-other',
      response: new Response('blocked body rahasia', {
        status: 403,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
      expectedCode: 'VERIFICATION_REQUIRED',
      expectedStatus: 403,
      expectedCategory: 'other',
    },
    {
      label: 'cloudflare-503-html',
      response: new Response('<html><body>Checking your browser</body></html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html' },
      }),
      expectedCode: 'VERIFICATION_REQUIRED',
      expectedStatus: 503,
      expectedCategory: 'html',
    },
    {
      label: 'cloudflare-503-text',
      response: new Response('Service unavailable', {
        status: 503,
        headers: { 'Content-Type': 'text/plain' },
      }),
      expectedCode: 'VERIFICATION_REQUIRED',
      expectedStatus: 503,
      expectedCategory: 'text',
    },
    {
      label: 'login-html-200',
      response: new Response('<html><body>Login Scalsa body_rahasia</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
      expectedCode: 'VERIFICATION_REQUIRED',
      expectedStatus: 200,
      expectedCategory: 'html',
    },
    {
      label: 'unauthorized',
      response: new Response('Unauthorized body_rahasia', {
        status: 401,
        headers: { 'Content-Type': 'text/plain' },
      }),
      expectedCode: 'VERIFICATION_REQUIRED',
      expectedStatus: 401,
      expectedCategory: 'text',
    },
    {
      label: 'forbidden',
      response: new Response('Forbidden body_rahasia', { status: 403 }),
      expectedCode: 'VERIFICATION_REQUIRED',
      expectedStatus: 403,
      expectedCategory: 'text',
    },
    {
      label: 'redirect',
      response: new Response(null, {
        status: 302,
        headers: { Location: `https://evil.example/?authtoken=${TEST_TOKEN}` },
      }),
      expectedCode: 'REDIRECT_NOT_ALLOWED',
      expectedStatus: 302,
      expectedCategory: 'unknown',
    },
    {
      label: 'other-status',
      response: new Response('server error body_rahasia', {
        status: 500,
        headers: { 'Content-Type': 'text/plain' },
      }),
      expectedCode: 'HTTP_ERROR',
      expectedStatus: 500,
      expectedCategory: 'text',
    },
  ];

  for (const scenario of scenarios) {
    let calls = 0;
    const script = loadScalsaContentScript({
      fetchImpl: async () => {
        calls += 1;
        return scenario.response;
      },
    });
    const response = await sendToContentScript(script.listener, {
      type: SCALSA_TAB_FETCH_MESSAGE_TYPE,
      requestId: `req-${scenario.label}`,
    });
    assert.equal(response.ok, false, scenario.label);
    assert.equal(response.code, scenario.expectedCode, scenario.label);
    assert.equal(response.httpStatus, scenario.expectedStatus, scenario.label);
    assert.equal(response.contentTypeCategory, scenario.expectedCategory, scenario.label);
    assert.equal(response.route, 'scalsa-tab', scenario.label);
    assert.equal(calls, 1, `${scenario.label} tidak boleh retry`);
    assert.equal('icsText' in response, false, scenario.label);
    const serialized = JSON.stringify(response);
    assert.equal(serialized.includes(TEST_TOKEN), false, scenario.label);
    assert.equal(serialized.includes('body_rahasia'), false, scenario.label);
    assert.equal(serialized.includes('<html'), false, scenario.label);
    assert.equal(/kedaluwarsa|expired/i.test(serialized), false, scenario.label);
  }
});

await test('validasi isi iCalendar wajib BEGIN:VCALENDAR sampai END:VCALENDAR', () => {
  assert.equal(validateIcalendarText('bukan ics').ok, false);
  assert.equal(validateIcalendarText('BEGIN:VCALENDAR\r\nEND:VCALENDAR').ok, true);
  assert.equal(validateIcalendarText('END:VCALENDAR\r\nBEGIN:VCALENDAR').ok, false);
  assert.equal(validateIcalendarText('').ok, false);
});

await test('performExtensionSync memakai hasil tab Scalsa, tanpa fallback fetch service worker, lalu mengirim ke backend dengan header pairing dan pipeline ringkas', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://fst.scalsa.uhb.ac.id/')) {
      throw new Error('Service worker tidak boleh fetch Scalsa');
    }
    return new Response(
      JSON.stringify({
        ok: true,
        status: 'ok',
        eventCount: 1,
        taskCount: 1,
        syncedAt: '2026-12-26T01:02:03.000Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  let tabFetchCalls = 0;
  const result = await performExtensionSync({
    pairingCode: TEST_PAIRING,
    calendarGenerationId: '11111111-2222-3333-8444-555555555555',
    fetchCalendarFromTab: async () => {
      tabFetchCalls += 1;
      return TEST_ICS;
    },
    fetchImpl,
    backendTimeoutMs: 2000,
  });
  assert.equal(tabFetchCalls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ok');
  assert.equal(result.syncedAt, '2026-12-26T01:02:03.000Z');
  assert.equal(result.eventCount, 1);
  assert.equal(result.taskCount, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:3001/api/calendar/extension-sync');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers[PAIRING_HEADER], TEST_PAIRING);
  assert.ok(calls[0].init.headers['Content-Type'].startsWith('text/calendar'));
  assert.equal(calls[0].init.body, TEST_ICS);
  assert.equal(Object.keys(result).sort().join(','), 'code,eventCount,message,ok,status,syncedAt,taskCount');

  // Kegagalan tab tidak boleh memicu fetch Scalsa dari service worker.
  const failureFetchCalls = [];
  const failure = await performExtensionSync({
    pairingCode: TEST_PAIRING,
    calendarGenerationId: '11111111-2222-3333-8444-555555555555',
    fetchCalendarFromTab: async () => {
      throw new ExtensionSyncError('VERIFICATION_REQUIRED', undefined, {
        route: 'scalsa-tab',
        httpStatus: 403,
        contentTypeCategory: 'html',
      });
    },
    fetchImpl: async (...args) => {
      failureFetchCalls.push(args);
      throw new Error('tidak boleh dipanggil');
    },
  }).then(
    () => null,
    (err) => err
  );
  assert.ok(failure instanceof ExtensionSyncError);
  assert.equal(failure.code, 'VERIFICATION_REQUIRED');
  assert.equal(failure.route, 'scalsa-tab');
  assert.equal(failure.httpStatus, 403);
  assert.equal(failure.contentTypeCategory, 'html');
  assert.equal(failureFetchCalls.length, 0);
  assert.equal(typeof syncEngineModule.fetchScalsaCalendar, 'undefined');

  // Backend response extra secret fields are never forwarded to the page/popup result.
  const compact = await sendCalendarToBackend(
    'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
    TEST_PAIRING,
    {
      calendarGenerationId: '11111111-2222-3333-8444-555555555555',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            status: 'ok',
            eventCount: 0,
            taskCount: 0,
            syncedAt: '2026-12-26T01:02:03.000Z',
            calendarUrl: VALID_URL,
            pairingCode: TEST_PAIRING,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.equal(JSON.stringify(compact).includes(TEST_TOKEN), false);
  assert.equal(JSON.stringify(compact).includes(TEST_PAIRING), false);
});

await test('sendCalendarToBackend hanya meneruskan ringkasan perubahan aman dan mengabaikan field sensitif', async () => {
  const makeResponse = (changes) => async () =>
    new Response(
      JSON.stringify({
        ok: true,
        status: 'ok',
        eventCount: 1,
        taskCount: 1,
        syncedAt: '2026-12-26T01:02:03.000Z',
        changes,
        calendarUrl: VALID_URL,
        pairingCode: TEST_PAIRING,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const withChanges = await sendCalendarToBackend('BEGIN:VCALENDAR\r\nEND:VCALENDAR', TEST_PAIRING, {
    calendarGenerationId: '11111111-2222-3333-8444-555555555555',
    fetchImpl: makeResponse({
      baseline: false,
      newTasksCount: 1,
      deadlineChangedCount: 1,
      totalChanges: 2,
      newTasks: [
        {
          type: 'new',
          title: 'Kuis 14',
          courseName: 'Kalkulus 2025A',
          dueAt: '2027-01-04T16:59:00.000Z',
          notes: 'CATATAN RAHASIA',
          calendarUrl: VALID_URL,
          token: 'TOKEN_RAHASIA',
          checklist: [{ text: 'CHECKLIST RAHASIA' }],
        },
      ],
      deadlineChanges: [
        {
          type: 'deadline_changed',
          title: 'Presentasi',
          courseName: 'RPL',
          oldDueAt: '2027-01-03T15:00:00.000Z',
          newDueAt: '2027-01-05T15:00:00.000Z',
          pairingCode: TEST_PAIRING,
        },
      ],
      extraSensitive: 'BOCOR',
    }),
  });
  assert.equal(withChanges.changes.baseline, false);
  assert.equal(withChanges.changes.totalChanges, 2);
  assert.equal(withChanges.changes.newTasks.length, 1);
  assert.equal(withChanges.changes.deadlineChanges.length, 1);
  assert.deepEqual(Object.keys(withChanges.changes.newTasks[0]).sort(), [
    'courseName',
    'dueAt',
    'title',
    'type',
  ]);
  assert.deepEqual(Object.keys(withChanges.changes.deadlineChanges[0]).sort(), [
    'courseName',
    'newDueAt',
    'oldDueAt',
    'title',
    'type',
  ]);
  for (const forbidden of [
    TEST_TOKEN,
    TEST_PAIRING,
    VALID_URL,
    'RAHASIA',
    'authtoken',
    'calendarUrl',
    'pairingCode',
  ]) {
    assert.equal(JSON.stringify(withChanges).includes(forbidden), false, `bocor: ${forbidden}`);
  }

  const baseline = await sendCalendarToBackend('BEGIN:VCALENDAR\r\nEND:VCALENDAR', TEST_PAIRING, {
    calendarGenerationId: '11111111-2222-3333-8444-555555555555',
    fetchImpl: makeResponse({ baseline: true, totalChanges: 0 }),
  });
  assert.equal(baseline.changes.baseline, true);
  assert.equal(baseline.changes.totalChanges, 0);

  const withoutSummary = await sendCalendarToBackend(
    'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
    TEST_PAIRING,
    {
      calendarGenerationId: '11111111-2222-3333-8444-555555555555',
      fetchImpl: makeResponse('bukan-objek'),
    }
  );
  assert.equal('changes' in withoutSummary, false);
});

await test('service worker memilih tab Scalsa aktif yang sudah complete, tidak memilih tab export, dan tidak menutup/menavigasi tab pengguna', async () => {
  const exportTab = {
    id: 3,
    url: `https://${ALLOWED_CALENDAR_HOST}/calendar/export_execute.php?authtoken=${TEST_TOKEN}`,
    status: 'complete',
    active: false,
    lastAccessed: 9999,
  };
  const loadingTab = {
    id: 4,
    url: `https://${ALLOWED_CALENDAR_HOST}/my/`,
    status: 'loading',
    active: true,
    lastAccessed: 9000,
  };
  const { api, calls } = createFakeTabs({
    tabs: [
      {
        id: 1,
        url: `https://${ALLOWED_CALENDAR_HOST}/my/`,
        status: 'complete',
        active: false,
        lastAccessed: 100,
      },
      {
        id: 2,
        url: `https://${ALLOWED_CALENDAR_HOST}/course/view.php?id=1`,
        status: 'complete',
        active: true,
        lastAccessed: 50,
      },
      exportTab,
      loadingTab,
    ],
    sendMessageImpl: async (tabId, message) => successTabResponse(message.requestId),
  });

  const icsText = await fetchCalendarFromScalsaTab({
    tabs: api,
    requestId: 'req-tab-existing',
    retryDelayMs: 1,
    messageTimeoutMs: 1000,
  });

  assert.equal(icsText, TEST_ICS);
  assert.deepEqual(calls.query, [{ url: SCALSA_TAB_MATCH_PATTERN }]);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.update.length, 0);
  assert.equal(calls.remove.length, 0);
  assert.equal(calls.sendMessage.length, 1);
  assert.equal(calls.sendMessage[0].tabId, 2);
  assert.deepEqual(Object.keys(calls.sendMessage[0].message).sort(), ['requestId', 'type']);
  assert.equal(calls.sendMessage[0].message.type, SCALSA_TAB_FETCH_MESSAGE_TYPE);
  assert.equal(calls.sendMessage[0].message.requestId, 'req-tab-existing');

  const serializedMessage = JSON.stringify(calls.sendMessage[0].message);
  for (const forbidden of [
    TEST_TOKEN,
    'authtoken',
    'calendarUrl',
    TEST_PAIRING,
    'pairing',
    'export_execute.php',
  ]) {
    assert.equal(serializedMessage.includes(forbidden), false, `pesan SW tidak boleh memuat ${forbidden}`);
  }

  // Tab export dan tab yang belum complete tidak pernah dipilih.
  assert.equal(selectScalsaTab([exportTab, loadingTab]), null);
});

await test('bila tidak ada tab cocok, service worker membuat tab dashboard tidak aktif, menunggu content script siap, lalu menutup tab buatannya setelah sukses', async () => {
  let createdId = null;
  let attempt = 0;
  const { api, calls } = createFakeTabs({
    tabs: [],
    createdTabStatus: 'loading',
    sendMessageImpl: async (tabId, message) => {
      attempt += 1;
      if (attempt <= 2) {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      }
      return successTabResponse(message.requestId);
    },
  });
  const originalCreate = api.create;
  api.create = async (properties) => {
    const created = await originalCreate(properties);
    createdId = created.id;
    api.scheduleComplete(created.id, 5);
    return created;
  };

  const icsText = await fetchCalendarFromScalsaTab({
    tabs: api,
    requestId: 'req-new-tab',
    retryDelayMs: 1,
    retryAttempts: 5,
    messageTimeoutMs: 1000,
    loadTimeoutMs: 1000,
  });

  assert.equal(icsText, TEST_ICS);
  assert.equal(calls.create.length, 1);
  assert.deepEqual(calls.create[0], { url: SCALSA_DASHBOARD_URL, active: false });
  assert.equal(calls.sendMessage.length, 3);
  assert.ok(calls.sendMessage.every((entry) => entry.tabId === createdId));
  assert.ok(calls.sendMessage.every((entry) => entry.message.requestId === 'req-new-tab'));
  assert.ok(calls.sendMessage.every((entry) => entry.message.type === SCALSA_TAB_FETCH_MESSAGE_TYPE));
  assert.deepEqual(calls.remove, [createdId]);
  assert.equal(calls.update.length, 0);
});

await test('tab lama tanpa content script diganti satu tab dashboard baru tanpa menutup tab pengguna, dan percobaan fetch tetap satu', async () => {
  const { api, calls } = createFakeTabs({
    tabs: [
      {
        id: 7,
        url: `https://${ALLOWED_CALENDAR_HOST}/my/`,
        status: 'complete',
        active: true,
        lastAccessed: 10,
      },
    ],
    createdTabStatus: 'loading',
    sendMessageImpl: async (tabId, message) => {
      if (tabId === 7) {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      }
      return successTabResponse(message.requestId);
    },
  });
  const originalCreate = api.create;
  api.create = async (properties) => {
    const created = await originalCreate(properties);
    api.scheduleComplete(created.id, 5);
    return created;
  };

  const icsText = await fetchCalendarFromScalsaTab({
    tabs: api,
    requestId: 'req-old-tab',
    retryDelayMs: 1,
    retryAttempts: 3,
    messageTimeoutMs: 1000,
    loadTimeoutMs: 1000,
  });

  assert.equal(icsText, TEST_ICS);
  assert.equal(calls.sendMessage.filter((entry) => entry.tabId === 7).length, 1);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.remove.length, 1);
  assert.notEqual(calls.remove[0], 7);
  assert.equal(calls.update.length, 0);
});

await test('bila tab buatan ekstensi memerlukan verifikasi, tab diaktifkan dan dibiarkan terbuka; kegagalan lain menutup tab', async () => {
  const createHarness = (responseFactory) => {
    const harness = createFakeTabs({
      tabs: [],
      createdTabStatus: 'loading',
      sendMessageImpl: async (tabId, message) => responseFactory(message.requestId),
    });
    const originalCreate = harness.api.create;
    harness.api.create = async (properties) => {
      const created = await originalCreate(properties);
      harness.api.scheduleComplete(created.id, 5);
      return created;
    };
    return harness;
  };

  const verificationHarness = createHarness((requestId) => ({
    ok: false,
    requestId,
    code: 'VERIFICATION_REQUIRED',
    httpStatus: 403,
    contentTypeCategory: 'html',
    route: 'scalsa-tab',
  }));
  const verificationError = await fetchCalendarFromScalsaTab({
    tabs: verificationHarness.api,
    requestId: 'req-verify-tab',
    retryDelayMs: 1,
    messageTimeoutMs: 1000,
    loadTimeoutMs: 1000,
  }).then(
    () => null,
    (err) => err
  );
  assert.ok(verificationError instanceof ExtensionSyncError);
  assert.equal(verificationError.code, 'VERIFICATION_REQUIRED');
  assert.equal(verificationError.route, 'scalsa-tab');
  assert.equal(verificationError.httpStatus, 403);
  assert.equal(verificationError.contentTypeCategory, 'html');
  assert.equal(verificationHarness.calls.sendMessage.length, 1);
  assert.equal(verificationHarness.calls.update.length, 1);
  assert.equal(verificationHarness.calls.update[0].properties.active, true);
  assert.equal(verificationHarness.calls.remove.length, 0);
  assert.equal(verificationError.message.includes('Sinkronkan sekarang'), true);
  assert.equal(/kedaluwarsa|expired/i.test(verificationError.message), false);

  const otherFailureHarness = createHarness((requestId) => ({
    ok: false,
    requestId,
    code: 'HTTP_ERROR',
    httpStatus: 500,
    contentTypeCategory: 'text',
    route: 'scalsa-tab',
  }));
  const otherError = await fetchCalendarFromScalsaTab({
    tabs: otherFailureHarness.api,
    requestId: 'req-http-error-tab',
    retryDelayMs: 1,
    messageTimeoutMs: 1000,
    loadTimeoutMs: 1000,
  }).then(
    () => null,
    (err) => err
  );
  assert.ok(otherError instanceof ExtensionSyncError);
  assert.equal(otherError.code, 'HTTP_ERROR');
  assert.equal(otherFailureHarness.calls.sendMessage.length, 1);
  assert.equal(otherFailureHarness.calls.update.length, 0);
  assert.equal(otherFailureHarness.calls.remove.length, 1);

  // Kegagalan dari tab pengguna tidak membuat tab baru dan tidak retry fetch.
  const userTabHarness = createFakeTabs({
    tabs: [
      {
        id: 5,
        url: `https://${ALLOWED_CALENDAR_HOST}/my/`,
        status: 'complete',
        active: true,
        lastAccessed: 1,
      },
    ],
    sendMessageImpl: async (tabId, message) => ({
      ok: false,
      requestId: message.requestId,
      code: 'VERIFICATION_REQUIRED',
      httpStatus: 403,
      contentTypeCategory: 'html',
      route: 'scalsa-tab',
    }),
  });
  const userTabError = await fetchCalendarFromScalsaTab({
    tabs: userTabHarness.api,
    requestId: 'req-user-tab-fail',
    retryDelayMs: 1,
    messageTimeoutMs: 1000,
    loadTimeoutMs: 1000,
  }).then(
    () => null,
    (err) => err
  );
  assert.equal(userTabError.code, 'VERIFICATION_REQUIRED');
  assert.equal(userTabHarness.calls.sendMessage.length, 1);
  assert.equal(userTabHarness.calls.create.length, 0);
  assert.equal(userTabHarness.calls.update.length, 0);
  assert.equal(userTabHarness.calls.remove.length, 0);
});

await test('content bridge hanya menerima pesan KuliahKu dari origin lokal yang benar dan mengembalikan status ringkas', () => {
  const bridgeCode = fs.readFileSync(path.join(root, 'extension', 'content-bridge.js'), 'utf8');
  const listeners = [];
  const sentToWorker = [];
  const posted = [];
  const workerResponse = {
    ok: true,
    status: 'ok',
    code: 'OK',
    message: 'Sinkronisasi berhasil.',
    syncedAt: '2026-12-26T01:02:03.000Z',
    eventCount: 3,
    taskCount: 3,
    calendarUrl: VALID_URL,
    pairingCode: 'bocor',
    route: 'scalsa-tab',
    httpStatus: 200,
  };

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
  const context = { window: fakeWindow, chrome: fakeChrome, console };
  vm.runInNewContext(bridgeCode, context, { filename: 'content-bridge.js' });

  assert.equal(listeners.length, 1);
  const listener = listeners[0];

  const sendEvent = (data, origin = 'http://127.0.0.1:5173', source = fakeWindow) => {
    listener({ data, origin, source });
  };

  const validRequest = {
    type: 'KULIAHKU_EXTENSION_SYNC_REQUEST',
    channel: 'kuliahku-extension-v1',
    requestId: 'req-1',
    pollIntervalMinutes: 30,
  };

  sendEvent({ ...validRequest, type: 'PESAN_LAIN' });
  sendEvent({ ...validRequest, channel: 'channel-lain' });
  sendEvent(validRequest, 'http://127.0.0.1:5174');
  sendEvent(validRequest, 'https://evil.example');
  sendEvent(validRequest, 'http://127.0.0.1:5173', {});
  assert.equal(sentToWorker.length, 0);
  assert.equal(posted.length, 0);

  sendEvent(validRequest);
  assert.equal(sentToWorker.length, 1);
  assert.equal(sentToWorker[0].type, 'KULIAHKU_BRIDGE_SYNC');
  assert.equal(sentToWorker[0].pollIntervalMinutes, 30);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].targetOrigin, 'http://127.0.0.1:5173');
  assert.equal(posted[0].payload.type, 'KULIAHKU_EXTENSION_SYNC_RESPONSE');
  assert.equal(posted[0].payload.requestId, 'req-1');
  assert.deepEqual(Object.keys(posted[0].payload.result).sort(), [
    'code',
    'eventCount',
    'message',
    'ok',
    'status',
    'syncedAt',
    'taskCount',
  ]);
  assert.equal(JSON.stringify(posted[0].payload).includes('bocor'), false);
  assert.equal(JSON.stringify(posted[0].payload).includes('authtoken'), false);
  assert.equal(JSON.stringify(posted[0].payload).includes(TEST_TOKEN), false);
});

await test('background menyimpan diagnostik aman di status terakhir tanpa membocorkan URL/token/pairing/body HTML', async () => {
  const storageData = {
    calendarUrl: VALID_URL,
    pairingCode: TEST_PAIRING,
    lastSyncStatus: {
      state: 'error',
      lastSyncAt: '2026-12-25T01:02:03.000Z',
      eventCount: 4,
      taskCount: 5,
    },
  };
  const tabsState = [
    {
      id: 21,
      url: `https://${ALLOWED_CALENDAR_HOST}/my/`,
      status: 'complete',
      active: true,
      lastAccessed: 100,
    },
  ];
  let tabResponseMode = 'success';
  const backgroundFetchCalls = [];
  const notificationCalls = [];

  const fakeChrome = {
    runtime: {
      id: 'ext-bg-test',
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener() {} },
    },
    storage: {
      local: {
        async get(keys) {
          const result = {};
          for (const key of Array.isArray(keys) ? keys : [keys]) {
            if (key in storageData) result[key] = storageData[key];
          }
          return result;
        },
        async set(values) {
          Object.assign(storageData, values);
        },
        async remove(keys) {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete storageData[key];
        },
      },
      onChanged: { addListener() {} },
    },
    alarms: {
      async get() {
        return null;
      },
      async create() {},
      onAlarm: { addListener() {} },
    },
    action: {
      async setBadgeBackgroundColor() {},
      async setBadgeText() {},
    },
    notifications: {
      async create(id, options) {
        notificationCalls.push({ id, options });
        return id;
      },
      async clear() {
        return true;
      },
      async getAll() {
        return {};
      },
    },
    tabs: {
      async query(queryInfo) {
        assert.deepEqual(queryInfo, { url: SCALSA_TAB_MATCH_PATTERN });
        return tabsState.map((tab) => ({ ...tab }));
      },
      async create() {
        throw new Error('tidak boleh membuat tab saat tab pengguna tersedia');
      },
      async get(tabId) {
        return tabsState.find((tab) => tab.id === tabId) || null;
      },
      async update(tabId, properties) {
        const tab = tabsState.find((item) => item.id === tabId);
        if (tab) Object.assign(tab, properties);
        return tab;
      },
      async remove() {
        throw new Error('tab pengguna tidak boleh ditutup');
      },
      async sendMessage(tabId, message) {
        assert.equal(tabId, 21);
        assert.deepEqual(Object.keys(message).sort(), ['requestId', 'type']);
        if (tabResponseMode === 'success') {
          return successTabResponse(message.requestId);
        }
        return {
          ok: false,
          requestId: message.requestId,
          code: 'VERIFICATION_REQUIRED',
          httpStatus: 403,
          contentTypeCategory: 'html',
          route: 'scalsa-tab',
        };
      },
      onUpdated: {
        addListener() {},
        removeListener() {},
      },
    },
  };

  const previousChrome = globalThis.chrome;
  const previousFetch = globalThis.fetch;
  let backgroundModule = null;
  try {
    globalThis.chrome = fakeChrome;
    globalThis.fetch = async (url, init) => {
      backgroundFetchCalls.push({ url, init });
      if (String(url).startsWith('https://fst.scalsa.uhb.ac.id/')) {
        throw new Error('Service worker tidak boleh fetch Scalsa');
      }
      return new Response(
        JSON.stringify({
          ok: true,
          status: 'ok',
          eventCount: 2,
          taskCount: 3,
          syncedAt: '2026-12-26T05:06:07.000Z',
          changes: {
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
          },
          calendarUrl: VALID_URL,
          pairingCode: TEST_PAIRING,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    backgroundModule = await import('../extension/background.js');

    const successResult = await backgroundModule.runSyncNow('test');
    assert.equal(successResult.ok, true);
    assert.equal(backgroundFetchCalls.length, 1);
    assert.equal(
      backgroundFetchCalls[0].url,
      'http://127.0.0.1:3001/api/calendar/extension-sync'
    );
    assert.equal(backgroundFetchCalls[0].init.headers[PAIRING_HEADER], TEST_PAIRING);
    assert.equal(backgroundFetchCalls[0].init.body, TEST_ICS);
    assert.equal(storageData.lastSyncStatus.state, 'ok');
    assert.equal(storageData.lastSyncStatus.route, 'scalsa-tab');
    assert.equal(storageData.lastSyncStatus.httpStatus, 200);
    assert.equal(JSON.stringify(storageData.lastSyncStatus).includes(TEST_TOKEN), false);
    assert.equal(JSON.stringify(storageData.lastSyncStatus).includes(TEST_PAIRING), false);
    assert.equal(JSON.stringify(successResult).includes(TEST_TOKEN), false);
    assert.equal(JSON.stringify(successResult).includes(TEST_PAIRING), false);
    assert.equal('changes' in successResult, false);
    assert.equal(notificationCalls.length, 1);
    assert.ok(notificationCalls[0].id.startsWith('kuliahku-task-change-'));
    assert.equal(notificationCalls[0].options.title, '1 tugas baru dari Scalsa');
    assert.ok(notificationCalls[0].options.message.includes('Kuis 14'));
    assert.ok(notificationCalls[0].options.message.includes('Kalkulus 2025A'));
    assert.ok(
      notificationCalls[0].options.message.includes(
        'Deadline Senin, 4 Januari 2027 pukul 23.59 WIB'
      )
    );
    for (const forbidden of [TEST_TOKEN, TEST_PAIRING, VALID_URL, 'authtoken']) {
      assert.equal(JSON.stringify(notificationCalls[0]).includes(forbidden), false);
    }

    tabResponseMode = 'verification';
    backgroundFetchCalls.length = 0;
    const errorResult = await backgroundModule.runSyncNow('test');
    assert.equal(errorResult.ok, false);
    assert.equal(errorResult.code, 'VERIFICATION_REQUIRED');
    assert.equal(backgroundFetchCalls.length, 0);
    assert.equal(notificationCalls.length, 1, 'sinkron gagal tidak boleh menotifikasi');
    assert.equal(storageData.lastSyncStatus.state, 'error');
    assert.equal(storageData.lastSyncStatus.code, 'VERIFICATION_REQUIRED');
    assert.equal(storageData.lastSyncStatus.route, 'scalsa-tab');
    assert.equal(storageData.lastSyncStatus.httpStatus, 403);
    assert.equal(storageData.lastSyncStatus.contentTypeCategory, 'html');
    const serializedStatus = JSON.stringify(storageData.lastSyncStatus);
    const serializedResult = JSON.stringify(errorResult);
    for (const forbidden of [
      TEST_TOKEN,
      'authtoken',
      TEST_PAIRING,
      'kode_pairing',
      VALID_URL,
      '<html',
      '<!doctype',
      'body_rahasia',
    ]) {
      assert.equal(serializedStatus.includes(forbidden), false, `status bocor: ${forbidden}`);
      assert.equal(serializedResult.includes(forbidden), false, `hasil publik bocor: ${forbidden}`);
    }
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
    globalThis.fetch = previousFetch;
  }
});

await test('popup menampilkan diagnostik ringkas dan tidak membocorkan calendar URL/token/kode pairing/body HTML', async () => {
  const elements = new Map();
  function makeElement(id) {
    const element = {
      id,
      textContent: '',
      className: '',
      hidden: false,
      disabled: false,
      listeners: {},
      addEventListener(type, handler) {
        this.listeners[type] = handler;
      },
    };
    elements.set(id, element);
    return element;
  }
  for (const id of [
    'statusBadge',
    'statusMessage',
    'syncDiagnostics',
    'lastStatus',
    'lastSyncTime',
    'intervalText',
    'configState',
    'verificationHelp',
    'syncButton',
    'optionsButton',
  ]) {
    makeElement(id);
  }

  const stored = {
    lastSyncStatus: {
      state: 'error',
      code: 'VERIFICATION_REQUIRED',
      message:
        'Scalsa meminta verifikasi atau menolak akses. Tampilkan tab Scalsa di Chrome, selesaikan verifikasi bila muncul, lalu tekan Sinkronkan sekarang lagi.',
      route: 'scalsa-tab',
      httpStatus: 403,
      contentTypeCategory: 'html',
      lastAttemptAt: '2026-12-26T05:06:07.000Z',
      calendarUrl: VALID_URL,
      token: TEST_TOKEN,
      pairingCode: TEST_PAIRING,
      bodyHtml: '<!doctype html><html>body_rahasia</html>',
    },
    pollIntervalMinutes: 30,
    calendarUrl: VALID_URL,
    pairingCode: TEST_PAIRING,
  };

  const fakeChrome = {
    storage: {
      local: {
        async get() {
          return stored;
        },
      },
      onChanged: { addListener() {} },
    },
    runtime: {
      lastError: null,
      openOptionsPage() {},
      sendMessage(message, callback) {
        if (callback) callback({ ok: true });
      },
    },
  };
  const context = {
    document: {
      getElementById(id) {
        return elements.get(id) || null;
      },
    },
    chrome: fakeChrome,
    Intl,
    Date,
    Number,
    Set,
    Promise,
    console,
  };
  vm.runInNewContext(popupCode, context, { filename: 'popup.js' });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const diagnostics = elements.get('syncDiagnostics');
  assert.equal(diagnostics.hidden, false);
  assert.equal(diagnostics.textContent, 'HTTP 403 · tab Scalsa · tipe html');
  assert.equal(elements.get('verificationHelp').hidden, false);
  const allDisplayed = [...elements.values()].map((el) => el.textContent).join('\n');
  for (const forbidden of [
    TEST_TOKEN,
    'authtoken',
    'export_execute.php',
    TEST_PAIRING,
    '<html',
    '<!doctype',
    'body_rahasia',
    'calendarUrl',
    'pairingCode',
  ]) {
    assert.equal(allDisplayed.includes(forbidden), false, `popup bocor: ${forbidden}`);
  }
});

await test('manifest MV3 0.1.4 hanya menambah izin notifications, tetap minimal, dan tanpa izin terlarang', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, '0.1.4');
  assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'notifications', 'storage']);
  assert.deepEqual([...manifest.host_permissions].sort(), [
    'http://127.0.0.1:3001/*',
    'https://fst.scalsa.uhb.ac.id/*',
  ]);
  for (const forbidden of [
    'cookies',
    'history',
    'debugger',
    'webRequest',
    'downloads',
    'nativeMessaging',
    'tabs',
  ]) {
    assert.equal(manifest.permissions.includes(forbidden), false, `izin terlarang: ${forbidden}`);
  }
  assert.equal(
    JSON.stringify(manifest.host_permissions).includes('<all_urls>'),
    false
  );
  assert.equal(manifest.content_scripts.length, 2);

  const bridgeScript = manifest.content_scripts.find((entry) =>
    entry.js.includes('content-bridge.js')
  );
  const scalsaScript = manifest.content_scripts.find((entry) =>
    entry.js.includes('scalsa-fetch.js')
  );
  assert.ok(bridgeScript);
  assert.deepEqual(bridgeScript.matches, ['http://127.0.0.1:5173/*']);
  assert.ok(scalsaScript);
  assert.deepEqual(scalsaScript.matches, ['https://fst.scalsa.uhb.ac.id/*']);
  assert.equal(scalsaScript.run_at, 'document_start');
  assert.equal(JSON.stringify(manifest.content_scripts).includes('<all_urls>'), false);
  assert.equal(Boolean(manifest.web_accessible_resources), false);

  const backgroundJs = fs.readFileSync(path.join(root, 'extension', 'background.js'), 'utf8');
  assert.equal(/\bfetch\s*\(/.test(backgroundJs), false);
  assert.equal(backgroundJs.includes('fetchScalsaCalendar'), false);

  assert.equal(manifest.background.type, 'module');
  assert.ok(manifest.options_ui.page);
  assert.ok(manifest.action.default_popup);

  const optionsJs = fs.readFileSync(path.join(root, 'extension', 'options.js'), 'utf8');
  const optionsHtml = fs.readFileSync(path.join(root, 'extension', 'options.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(root, 'extension', 'popup.js'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(root, 'extension', 'popup.html'), 'utf8');
  assert.equal(optionsJs.includes('chrome.storage.sync'), false);
  assert.ok(optionsJs.includes('chrome.storage.local'));
  assert.ok(optionsHtml.includes('id="calendarUrlInput"'));
  assert.ok(/id="calendarUrlInput"[\s\S]*?type="password"/.test(optionsHtml));
  assert.ok(popupJs.includes('Sinkronkan sekarang') || popupHtml.includes('Sinkronkan sekarang'));
  assert.ok(optionsHtml.includes('Reload'));
  assert.ok(popupHtml.includes('tab Scalsa'));
  assert.equal(/\.textContent\s*=\s*[^;\n]*calendarUrl\b/.test(popupJs), false);
  assert.equal(/\.textContent\s*=\s*[^;\n]*stored\.calendarUrl\b/.test(optionsJs), false);
});

await test('vite.config.js tetap mengabaikan .kuliahku-local dan Playwright/browser otomatis tetap tidak ada', () => {
  const viteConfig = fs.readFileSync(path.join(root, 'vite.config.js'), 'utf8');
  assert.ok(viteConfig.includes("ignored: ['**/.kuliahku-local/**']"));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(Boolean(pkg.dependencies?.['playwright-core']), false);
  assert.equal(Boolean(pkg.devDependencies?.playwright), false);
  assert.equal(Boolean(pkg.devDependencies?.['playwright-core']), false);
  assert.equal(fs.existsSync(path.join(root, 'server', 'browserCalendar.js')), false);

  const forbiddenImportPattern = /from\s+['"][^'"]*playwright|require\(\s*['"][^'"]*playwright|@playwright\/test/;
  const sourceFiles = [
    ...fs
      .readdirSync(path.join(root, 'extension'))
      .filter((file) => file.endsWith('.js'))
      .map((file) => path.join('extension', file)),
    ...fs
      .readdirSync(path.join(root, 'extension', 'lib'))
      .filter((file) => file.endsWith('.js'))
      .map((file) => path.join('extension', 'lib', file)),
    ...fs
      .readdirSync(path.join(root, 'tests'))
      .filter((file) => file.endsWith('.mjs'))
      .map((file) => path.join('tests', file)),
    ...fs
      .readdirSync(path.join(root, 'server'))
      .filter((file) => file.endsWith('.js'))
      .map((file) => path.join('server', file)),
    ...fs
      .readdirSync(path.join(root, 'scripts'))
      .filter((file) => file.endsWith('.mjs') || file.endsWith('.js'))
      .map((file) => path.join('scripts', file)),
  ];
  for (const relativeFile of sourceFiles) {
    const source = fs.readFileSync(path.join(root, relativeFile), 'utf8');
    assert.equal(
      forbiddenImportPattern.test(source),
      false,
      `tidak boleh memakai Playwright/browser otomatis: ${relativeFile}`
    );
  }
});

console.log(`\nALL ${passed} EXTENSION TEST SUITES PASSED`);
