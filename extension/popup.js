const statusBadge = document.getElementById('statusBadge');
const statusMessage = document.getElementById('statusMessage');
const syncDiagnostics = document.getElementById('syncDiagnostics');
const lastStatusEl = document.getElementById('lastStatus');
const lastSyncTimeEl = document.getElementById('lastSyncTime');
const intervalTextEl = document.getElementById('intervalText');
const configStateEl = document.getElementById('configState');
const verificationHelp = document.getElementById('verificationHelp');
const syncButton = document.getElementById('syncButton');
const optionsButton = document.getElementById('optionsButton');

const VERIFICATION_CODES = new Set([
  'VERIFICATION_REQUIRED',
  'REDIRECT_NOT_ALLOWED',
  'HTTP_ERROR',
  'INVALID_ICS',
  'SCALSA_TAB_UNAVAILABLE',
  'SCALSA_TAB_TIMEOUT',
]);

const CONTENT_TYPE_CATEGORIES = ['calendar', 'html', 'text', 'other', 'unknown'];

function formatSafeDiagnostics(status) {
  if (!status || status.state !== 'error') return '';
  const parts = [];
  const httpStatus = Number(status.httpStatus);
  if (Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) {
    parts.push(`HTTP ${httpStatus}`);
  }
  if (status.route === 'scalsa-tab') {
    parts.push('tab Scalsa');
  }
  if (CONTENT_TYPE_CATEGORIES.includes(status.contentTypeCategory)) {
    parts.push(`tipe ${status.contentTypeCategory}`);
  }
  return parts.join(' · ');
}

function renderDiagnostics(status) {
  const text = formatSafeDiagnostics(status);
  syncDiagnostics.textContent = text;
  syncDiagnostics.hidden = !text;
}

function formatWibTime(iso) {
  if (!iso || typeof iso !== 'string') return 'Belum pernah';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Belum pernah';
  try {
    const formatted = new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta',
    }).format(date);
    return `${formatted} WIB`;
  } catch {
    return date.toLocaleString();
  }
}

function setBadge(kind, text) {
  statusBadge.className = `badge badge-${kind}`;
  statusBadge.textContent = text;
}

function render(stored) {
  const status =
    stored.lastSyncStatus && typeof stored.lastSyncStatus === 'object'
      ? stored.lastSyncStatus
      : null;
  const interval = [15, 30, 60].includes(Number(stored.pollIntervalMinutes))
    ? Number(stored.pollIntervalMinutes)
    : 30;
  const hasUrl = typeof stored.calendarUrl === 'string' && stored.calendarUrl.length > 0;
  const hasPairing = typeof stored.pairingCode === 'string' && stored.pairingCode.length > 0;

  intervalTextEl.textContent = `${interval} menit`;
  configStateEl.textContent = `Calendar URL ${hasUrl ? 'tersimpan' : 'belum'} · Pairing ${
    hasPairing ? 'tersimpan' : 'belum'
  }`;
  verificationHelp.hidden = true;
  renderDiagnostics(status);

  if (!status) {
    renderDiagnostics(null);
    if (hasUrl && hasPairing) {
      setBadge('neutral', 'Belum pernah sinkron');
      lastStatusEl.textContent = 'Belum pernah sinkron';
      lastSyncTimeEl.textContent = 'Belum pernah';
      statusMessage.className = 'message';
      statusMessage.textContent =
        'Konfigurasi tersimpan. Tekan Sinkronkan sekarang untuk mengambil kalender terbaru.';
    } else {
      setBadge('warning', 'Perlu pengaturan');
      lastStatusEl.textContent = 'Belum diatur';
      lastSyncTimeEl.textContent = 'Belum pernah';
      statusMessage.className = 'message';
      statusMessage.textContent =
        'Buka Pengaturan untuk mengisi Calendar URL Scalsa dan kode pairing dari halaman Koneksi Scalsa KuliahKu.';
    }
    return;
  }

  lastSyncTimeEl.textContent = formatWibTime(status.lastSyncAt);

  if (status.state === 'ok') {
    setBadge('ok', 'Sinkron berhasil');
    lastStatusEl.textContent = 'Berhasil';
    statusMessage.className = 'message';
    statusMessage.textContent = `${status.message || 'Sinkronisasi berhasil.'} (${Number(
      status.eventCount || 0
    )} event, ${Number(status.taskCount || 0)} tugas)`;
  } else if (status.state === 'unconfigured') {
    setBadge('warning', 'Perlu pengaturan');
    lastStatusEl.textContent = 'Belum diatur';
    statusMessage.className = 'message';
    statusMessage.textContent =
      status.message ||
      'Calendar URL dan kode pairing belum diatur di halaman Pengaturan ekstensi.';
  } else {
    setBadge('error', 'Sinkron gagal');
    lastStatusEl.textContent = 'Gagal';
    statusMessage.className = 'message error';
    statusMessage.textContent = status.message || 'Sinkronisasi gagal. Coba lagi.';
    if (VERIFICATION_CODES.has(status.code)) {
      verificationHelp.hidden = false;
    }
  }
}

async function loadAndRender() {
  const stored = await chrome.storage.local.get([
    'lastSyncStatus',
    'pollIntervalMinutes',
    'calendarUrl',
    'pairingCode',
  ]);
  render({
    lastSyncStatus: stored.lastSyncStatus,
    pollIntervalMinutes: stored.pollIntervalMinutes,
    calendarUrl: stored.calendarUrl,
    pairingCode: stored.pairingCode,
  });
}

syncButton.addEventListener('click', async () => {
  syncButton.disabled = true;
  const originalLabel = syncButton.textContent;
  syncButton.textContent = 'Menyinkronkan...';
  statusMessage.className = 'message';
  statusMessage.textContent =
    'Mengambil kalender terbaru melalui tab Scalsa dan backend lokal...';
  syncDiagnostics.textContent = '';
  syncDiagnostics.hidden = true;

  try {
    await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'KULIAHKU_SYNC_NOW' }, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });
    await loadAndRender();
  } catch {
    setBadge('error', 'Sinkron gagal');
    statusMessage.className = 'message error';
    statusMessage.textContent =
      'Ekstensi tidak dapat menghubungi service worker. Muat ulang ekstensi di chrome://extensions lalu coba lagi.';
  } finally {
    syncButton.disabled = false;
    syncButton.textContent = originalLabel;
  }
});

optionsButton.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (
    changes.lastSyncStatus ||
    changes.pollIntervalMinutes ||
    changes.calendarUrl ||
    changes.pairingCode
  ) {
    loadAndRender().catch(() => {});
  }
});

loadAndRender().catch(() => {
  setBadge('error', 'Gagal memuat status');
});
