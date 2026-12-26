import {
  ExtensionSyncError,
  SCALSA_DASHBOARD_URL,
  SCALSA_EXPORT_PATH,
  SCALSA_HOST,
  SCALSA_TAB_FETCH_MESSAGE_TYPE,
  SCALSA_TAB_MATCH_PATTERN,
  SCALSA_TAB_ROUTE,
} from './syncEngine.js';
import { validateIcalendarText } from './icsValidation.js';
import { validateCalendarUrl } from './calendarUrl.js';

export const DEFAULT_SCALSA_TAB_LOAD_TIMEOUT_MS = 20000;
export const DEFAULT_SCALSA_TAB_RETRY_ATTEMPTS = 12;
export const DEFAULT_SCALSA_TAB_RETRY_DELAY_MS = 250;
export const DEFAULT_SCALSA_TAB_MESSAGE_TIMEOUT_MS = 30000;

const VERIFICATION_TAB_CODES = new Set(['VERIFICATION_REQUIRED', 'REDIRECT_NOT_ALLOWED']);
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function createRequestId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall back to random hex below
  }
  let id = '';
  for (let i = 0; i < 24; i += 1) {
    id += Math.floor(Math.random() * 16).toString(16);
  }
  return id;
}

function isNoReceiverError(err) {
  const message = String(err?.message || err || '').toLowerCase();
  return (
    message.includes('receiving end does not exist') ||
    message.includes('could not establish connection')
  );
}

function waitForTabComplete(tabs, tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      try {
        tabs?.onUpdated?.removeListener?.(listener);
      } catch {
        // Ignore listener cleanup failures
      }
    };

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ok) resolve();
      else throw new ExtensionSyncError('SCALSA_TAB_TIMEOUT', undefined, { route: SCALSA_TAB_ROUTE });
    };

    const listener = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo?.status === 'complete' || tab?.status === 'complete') {
        try {
          finish(true);
        } catch (err) {
          reject(err);
        }
      }
    };

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new ExtensionSyncError('SCALSA_TAB_TIMEOUT', undefined, { route: SCALSA_TAB_ROUTE }));
    }, timeoutMs);

    try {
      tabs?.onUpdated?.addListener?.(listener);
    } catch {
      // Polling via tabs.get below is still attempted
    }

    Promise.resolve()
      .then(() => tabs?.get?.(tabId))
      .then((tab) => {
        if (tab?.status === 'complete') {
          try {
            finish(true);
          } catch (err) {
            reject(err);
          }
        }
      })
      .catch(() => {});
  });
}

function sendTabMessageWithTimeout(sendMessage, tabId, message, timeoutMs, timers = {}) {
  const setTimer = timers.setTimeout || setTimeout;
  const clearTimer = timers.clearTimeout || clearTimeout;
  let timer = null;
  return new Promise((resolve, reject) => {
    let settled = false;
    timer = setTimer(() => {
      if (settled) return;
      settled = true;
      reject(new Error('MESSAGE_TIMEOUT'));
    }, timeoutMs);

    Promise.resolve()
      .then(() => sendMessage(tabId, message))
      .then(
        (response) => {
          if (settled) return;
          settled = true;
          clearTimer(timer);
          resolve(response);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimer(timer);
          reject(err);
        }
      );
  });
}

function parseTabResponse(response, requestId) {
  if (!response || typeof response !== 'object' || response.requestId !== requestId) {
    throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, { route: SCALSA_TAB_ROUTE });
  }

  if (response.ok === true) {
    if (
      response.route !== SCALSA_TAB_ROUTE ||
      response.httpStatus !== 200 ||
      typeof response.icsText !== 'string'
    ) {
      throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, { route: SCALSA_TAB_ROUTE });
    }
    const icsCheck = validateIcalendarText(response.icsText);
    if (!icsCheck.ok) {
      throw new ExtensionSyncError(
        icsCheck.code === 'EMPTY_RESPONSE' ? 'EMPTY_RESPONSE' : 'INVALID_ICS',
        undefined,
        { route: SCALSA_TAB_ROUTE, httpStatus: 200, contentTypeCategory: 'calendar' }
      );
    }
    return response.icsText;
  }

  if (response.ok === false) {
    const code =
      typeof response.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(response.code)
        ? response.code
        : 'UNKNOWN_ERROR';
    throw new ExtensionSyncError(code, undefined, {
      route: SCALSA_TAB_ROUTE,
      httpStatus: response.httpStatus,
      contentTypeCategory: response.contentTypeCategory,
    });
  }

  throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, { route: SCALSA_TAB_ROUTE });
}

export function selectScalsaTab(tabs) {
  const candidates = (Array.isArray(tabs) ? tabs : []).filter((tab) => {
    if (!tab || !Number.isInteger(tab.id)) return false;
    if (tab.status !== 'complete') return false;
    if (typeof tab.url !== 'string') return false;
    try {
      const parsed = new URL(tab.url);
      if (parsed.protocol !== 'https:') return false;
      if (parsed.hostname.toLowerCase() !== SCALSA_HOST) return false;
      if (parsed.pathname === SCALSA_EXPORT_PATH) return false;
      return true;
    } catch {
      return false;
    }
  });

  candidates.sort((a, b) => {
    const activeDiff = (b.active ? 1 : 0) - (a.active ? 1 : 0);
    if (activeDiff !== 0) return activeDiff;
    const aLast = Number.isFinite(a.lastAccessed) ? a.lastAccessed : 0;
    const bLast = Number.isFinite(b.lastAccessed) ? b.lastAccessed : 0;
    if (bLast !== aLast) return bLast - aLast;
    return (b.id || 0) - (a.id || 0);
  });

  return candidates[0] || null;
}

async function closeTabQuietly(tabs, tabId) {
  try {
    await tabs.remove(tabId);
  } catch {
    // Tab may already be closed by the user
  }
}

async function activateTabQuietly(tabs, tabId) {
  try {
    await tabs.update(tabId, { active: true });
  } catch {
    // Activation is best effort; the tab stays open for the user
  }
}

export async function fetchCalendarFromScalsaTab({
  tabs = typeof chrome !== 'undefined' ? chrome.tabs : undefined,
  sendMessage = null,
  requestId: providedRequestId = null,
  loadTimeoutMs = DEFAULT_SCALSA_TAB_LOAD_TIMEOUT_MS,
  retryAttempts = DEFAULT_SCALSA_TAB_RETRY_ATTEMPTS,
  retryDelayMs = DEFAULT_SCALSA_TAB_RETRY_DELAY_MS,
  messageTimeoutMs = DEFAULT_SCALSA_TAB_MESSAGE_TIMEOUT_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timers = {},
} = {}) {
  if (!tabs || typeof tabs.query !== 'function' || typeof tabs.sendMessage !== 'function') {
    throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, { route: SCALSA_TAB_ROUTE });
  }

  const requestId =
    typeof providedRequestId === 'string' && REQUEST_ID_PATTERN.test(providedRequestId)
      ? providedRequestId
      : createRequestId();
  const tabMessage = { type: SCALSA_TAB_FETCH_MESSAGE_TYPE, requestId };
  const send =
    typeof sendMessage === 'function' ? sendMessage : (tabId, message) => tabs.sendMessage(tabId, message);

  let existingTabs = [];
  try {
    existingTabs = await tabs.query({ url: SCALSA_TAB_MATCH_PATTERN });
  } catch {
    existingTabs = [];
  }

  const selectedTab = selectScalsaTab(existingTabs);
  if (selectedTab) {
    try {
      const response = await sendTabMessageWithTimeout(
        send,
        selectedTab.id,
        tabMessage,
        messageTimeoutMs,
        timers
      );
      return parseTabResponse(response, requestId);
    } catch (err) {
      if (!isNoReceiverError(err)) {
        if (err instanceof ExtensionSyncError) throw err;
        if (String(err?.message || '').includes('MESSAGE_TIMEOUT')) {
          throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, {
            route: SCALSA_TAB_ROUTE,
          });
        }
        throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, {
          route: SCALSA_TAB_ROUTE,
        });
      }
      // Tab lama tidak memiliki content script aktif; buat tab dashboard baru.
    }
  }

  let createdTab;
  try {
    createdTab = await tabs.create({ url: SCALSA_DASHBOARD_URL, active: false });
  } catch {
    throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, { route: SCALSA_TAB_ROUTE });
  }

  const createdTabId = createdTab?.id;
  if (!Number.isInteger(createdTabId)) {
    throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, { route: SCALSA_TAB_ROUTE });
  }

  try {
    await waitForTabComplete(tabs, createdTabId, loadTimeoutMs);

    let response = null;
    let lastDeliveryError = null;
    const attempts = Math.max(1, Math.floor(retryAttempts));
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        response = await sendTabMessageWithTimeout(
          send,
          createdTabId,
          tabMessage,
          messageTimeoutMs,
          timers
        );
        lastDeliveryError = null;
        break;
      } catch (err) {
        if (!isNoReceiverError(err)) {
          throw err;
        }
        lastDeliveryError = err;
        if (attempt < attempts - 1) {
          await sleep(retryDelayMs);
        }
      }
    }

    if (lastDeliveryError) {
      throw new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, {
        route: SCALSA_TAB_ROUTE,
      });
    }

    const icsText = parseTabResponse(response, requestId);
    await closeTabQuietly(tabs, createdTabId);
    return icsText;
  } catch (err) {
    const syncError =
      err instanceof ExtensionSyncError
        ? err
        : new ExtensionSyncError('SCALSA_TAB_UNAVAILABLE', undefined, { route: SCALSA_TAB_ROUTE });

    if (VERIFICATION_TAB_CODES.has(syncError.code)) {
      await activateTabQuietly(tabs, createdTabId);
      throw syncError;
    }

    await closeTabQuietly(tabs, createdTabId);
    throw syncError;
  }
}

export { validateCalendarUrl };
