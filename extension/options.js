import { validateCalendarUrl } from './lib/calendarUrl.js';
import { resolveGenerationIdForUrlSave } from './lib/calendarGeneration.js';

const urlForm = document.getElementById('urlForm');
const calendarUrlInput = document.getElementById('calendarUrlInput');
const clearUrlButton = document.getElementById('clearUrlButton');
const urlSavedStatus = document.getElementById('urlSavedStatus');
const urlMessage = document.getElementById('urlMessage');

const pairingForm = document.getElementById('pairingForm');
const pairingCodeInput = document.getElementById('pairingCodeInput');
const clearPairingButton = document.getElementById('clearPairingButton');
const pairingSavedStatus = document.getElementById('pairingSavedStatus');
const pairingMessage = document.getElementById('pairingMessage');

const intervalInfo = document.getElementById('intervalInfo');
const lastStatusInfo = document.getElementById('lastStatusInfo');
const clearAllButton = document.getElementById('clearAllButton');

function setLine(element, text, kind) {
  element.textContent = text;
  element.className = kind ? `status-line ${kind}` : 'status-line';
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

async function refreshSavedState() {
  const stored = await chrome.storage.local.get([
    'calendarUrl',
    'calendarGenerationId',
    'pairingCode',
    'pollIntervalMinutes',
    'lastSyncStatus',
  ]);

  const hasUrl = typeof stored.calendarUrl === 'string' && stored.calendarUrl.length > 0;
  const hasPairing = typeof stored.pairingCode === 'string' && stored.pairingCode.length > 0;
  const interval = [15, 30, 60].includes(Number(stored.pollIntervalMinutes))
    ? Number(stored.pollIntervalMinutes)
    : 30;

  // Never render the stored URL or pairing code back into the page.
  calendarUrlInput.value = '';
  pairingCodeInput.value = '';

  urlSavedStatus.textContent = hasUrl
    ? 'Calendar URL: tersimpan (tidak ditampilkan kembali)'
    : 'Calendar URL: belum tersimpan';
  urlSavedStatus.className = hasUrl ? 'status-line ok' : 'status-line warn';

  pairingSavedStatus.textContent = hasPairing
    ? 'Kode pairing: tersimpan (tidak ditampilkan kembali)'
    : 'Kode pairing: belum tersimpan';
  pairingSavedStatus.className = hasPairing ? 'status-line ok' : 'status-line warn';

  intervalInfo.textContent = `${interval} menit (mengikuti KuliahKu)`;
  const status = stored.lastSyncStatus;
  if (status && typeof status === 'object') {
    const label =
      status.state === 'ok'
        ? 'Berhasil'
        : status.state === 'unconfigured'
          ? 'Belum diatur'
          : 'Gagal';
    lastStatusInfo.textContent = `${label} · ${formatWibTime(status.lastSyncAt)}`;
  } else {
    lastStatusInfo.textContent = 'Belum pernah sinkron';
  }
}

async function notifySettingsUpdated({ cleared = false } = {}) {
  await new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: 'KULIAHKU_SETTINGS_UPDATED', cleared },
      () => {
        void chrome.runtime.lastError;
        resolve();
      }
    );
  });
}

urlForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const validation = validateCalendarUrl(calendarUrlInput.value);
  if (!validation.ok) {
    setLine(urlMessage, validation.errorMessage, 'error');
    return;
  }

  const stored = await chrome.storage.local.get(['calendarUrl', 'calendarGenerationId']);
  const calendarGenerationId = resolveGenerationIdForUrlSave({
    normalizedUrl: validation.normalizedUrl,
    storedUrl: stored.calendarUrl,
    storedGenerationId: stored.calendarGenerationId,
  });
  await chrome.storage.local.set({
    calendarUrl: validation.normalizedUrl,
    calendarGenerationId,
  });
  calendarUrlInput.value = '';
  setLine(urlMessage, 'Calendar URL valid dan tersimpan secara lokal di ekstensi.', 'ok');
  await notifySettingsUpdated();
  await refreshSavedState();
});

pairingForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const cleaned = pairingCodeInput.value.trim();
  if (!cleaned) {
    setLine(pairingMessage, 'Kode pairing wajib diisi.', 'error');
    return;
  }
  if (cleaned.length > 256 || /\s/.test(cleaned)) {
    setLine(pairingMessage, 'Format kode pairing tidak valid. Salin ulang dari KuliahKu.', 'error');
    return;
  }

  await chrome.storage.local.set({ pairingCode: cleaned });
  pairingCodeInput.value = '';
  setLine(pairingMessage, 'Kode pairing tersimpan secara lokal di ekstensi.', 'ok');
  await notifySettingsUpdated();
  await refreshSavedState();
});

clearUrlButton.addEventListener('click', async () => {
  await chrome.storage.local.remove(['calendarUrl', 'calendarGenerationId']);
  setLine(urlMessage, 'Calendar URL tersimpan dihapus dari ekstensi.', 'ok');
  await notifySettingsUpdated();
  await refreshSavedState();
});

clearPairingButton.addEventListener('click', async () => {
  await chrome.storage.local.remove(['pairingCode']);
  setLine(pairingMessage, 'Kode pairing tersimpan dihapus dari ekstensi.', 'ok');
  await notifySettingsUpdated();
  await refreshSavedState();
});

clearAllButton.addEventListener('click', async () => {
  await chrome.storage.local.remove([
    'calendarUrl',
    'calendarGenerationId',
    'pairingCode',
    'lastSyncStatus',
    'pollIntervalMinutes',
    'notificationSchedule',
    'notificationHistory',
    'notificationScheduleUpdatedAt',
  ]);
  setLine(urlMessage, 'Calendar URL tersimpan dihapus.', 'ok');
  setLine(pairingMessage, 'Kode pairing tersimpan dihapus.', 'ok');
  await notifySettingsUpdated({ cleared: true });
  await refreshSavedState();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  refreshSavedState().catch(() => {});
});

refreshSavedState().catch(() => {});
