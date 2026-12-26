(() => {
  'use strict';

  const MESSAGE_TYPE = 'KULIAHKU_FETCH_CALENDAR_FROM_SCALSA_TAB';
  const ALLOWED_ORIGIN = 'https://fst.scalsa.uhb.ac.id';
  const ALLOWED_HOST = 'fst.scalsa.uhb.ac.id';
  const ALLOWED_PATH = '/calendar/export_execute.php';
  const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
  const FETCH_TIMEOUT_MS = 15000;
  const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
  const CONTENT_TYPE_CATEGORIES = ['calendar', 'html', 'text', 'other', 'unknown'];
  const ROUTE = 'scalsa-tab';

  function categorizeContentType(rawContentType) {
    const contentType = String(rawContentType || '')
      .toLowerCase()
      .split(';')[0]
      .trim();
    if (!contentType) return 'unknown';
    if (
      contentType.includes('text/calendar') ||
      contentType.includes('application/calendar') ||
      contentType.includes('text/x-vcalendar')
    ) {
      return 'calendar';
    }
    if (contentType === 'text/html' || contentType === 'application/xhtml+xml') {
      return 'html';
    }
    if (contentType.startsWith('text/')) return 'text';
    return 'other';
  }

  function safeHttpStatus(value) {
    return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
  }

  function safeCategory(value) {
    return CONTENT_TYPE_CATEGORIES.includes(value) ? value : 'unknown';
  }

  function fail(requestId, code, httpStatus = null, contentTypeCategory = 'unknown') {
    return {
      ok: false,
      requestId,
      code,
      httpStatus: safeHttpStatus(httpStatus),
      contentTypeCategory: safeCategory(contentTypeCategory),
      route: ROUTE,
    };
  }

  function validateCalendarUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return { ok: false };

    const trimmed = rawUrl.trim();
    if (trimmed.includes('#')) return { ok: false };
    if (/\s/.test(trimmed)) return { ok: false };

    const afterScheme = trimmed.replace(/^https:\/\//i, '');
    const authority = afterScheme.split(/[/?#]/, 1)[0] || '';
    if (authority.includes('@')) return { ok: false };

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false };
    }

    if (parsed.protocol !== 'https:') return { ok: false };
    if (parsed.username || parsed.password) return { ok: false };

    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || hostname.endsWith('.')) return { ok: false };
    if (hostname !== ALLOWED_HOST) return { ok: false };
    if (parsed.port) return { ok: false };
    if (parsed.pathname !== ALLOWED_PATH) return { ok: false };

    const authToken = parsed.searchParams.get('authtoken');
    if (!authToken || !authToken.trim()) return { ok: false };

    return { ok: true, normalizedUrl: parsed.toString() };
  }

  function validateIcalendarText(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return { ok: false, code: 'EMPTY_RESPONSE' };
    }
    const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    let beginIndex = -1;
    let endIndex = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim().toUpperCase();
      if (beginIndex === -1 && line === 'BEGIN:VCALENDAR') beginIndex = i;
      if (line === 'END:VCALENDAR') endIndex = i;
    }
    if (beginIndex === -1 || endIndex === -1 || endIndex <= beginIndex) {
      return { ok: false, code: 'INVALID_ICS' };
    }
    return { ok: true };
  }

  function looksLikeHtml(contentTypeCategory, bodyText) {
    if (contentTypeCategory === 'html') return true;
    return /^\s*(<!doctype html|<html|<head|<body)/i.test(String(bodyText || ''));
  }

  function safeCancelBody(response) {
    try {
      const result = response?.body?.cancel?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Best effort only
    }
  }

  function codedError(code) {
    const err = new Error(code);
    err.safeCode = code;
    return err;
  }

  async function readBodyWithLimit(response, { maxBytes, signal }) {
    const lengthHeader = response.headers?.get?.('content-length');
    if (lengthHeader) {
      const declared = Number(lengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        safeCancelBody(response);
        throw codedError('RESPONSE_TOO_LARGE');
      }
    }

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let totalBytes = 0;
      let text = '';

      const onAbort = () => {
        try {
          const pending = reader.cancel();
          if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        } catch {
          // Ignore cancel errors
        }
      };

      if (signal?.aborted) {
        onAbort();
        throw codedError('FETCH_TIMEOUT');
      }

      if (signal?.addEventListener) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (signal?.aborted) throw codedError('FETCH_TIMEOUT');
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
              onAbort();
              throw codedError('RESPONSE_TOO_LARGE');
            }
            text += decoder.decode(value, { stream: true });
          }
        }
        text += decoder.decode();
        return text;
      } finally {
        if (signal?.removeEventListener) {
          signal.removeEventListener('abort', onAbort);
        }
      }
    }

    const text = await response.text();
    if (signal?.aborted) throw codedError('FETCH_TIMEOUT');
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw codedError('RESPONSE_TOO_LARGE');
    }
    return text;
  }

  async function handleFetch(requestId) {
    if (typeof location === 'undefined' || location?.origin !== ALLOWED_ORIGIN) {
      return fail(requestId, 'WRONG_ORIGIN');
    }

    let stored;
    try {
      stored = await chrome.storage.local.get(['calendarUrl']);
    } catch {
      return fail(requestId, 'STORAGE_ERROR');
    }

    const validation = validateCalendarUrl(stored?.calendarUrl);
    if (!validation.ok) {
      return fail(requestId, 'INVALID_CALENDAR_URL');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      let response;
      try {
        response = await fetch(validation.normalizedUrl, {
          method: 'GET',
          credentials: 'include',
          redirect: 'manual',
          cache: 'no-store',
          referrerPolicy: 'same-origin',
          signal: controller.signal,
          headers: {
            Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
          },
        });
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
          return fail(requestId, 'FETCH_TIMEOUT');
        }
        return fail(requestId, 'NETWORK_ERROR');
      }

      if (controller.signal.aborted) {
        return fail(requestId, 'FETCH_TIMEOUT');
      }

      const status = response?.status;
      const category = categorizeContentType(response?.headers?.get?.('content-type'));

      if (response?.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
        safeCancelBody(response);
        return fail(requestId, 'REDIRECT_NOT_ALLOWED', status, category);
      }

      if (status === 401 || status === 403 || status === 503) {
        safeCancelBody(response);
        return fail(requestId, 'VERIFICATION_REQUIRED', status, category);
      }

      if (status !== 200) {
        safeCancelBody(response);
        return fail(requestId, 'HTTP_ERROR', status, category);
      }

      if (category === 'html') {
        safeCancelBody(response);
        return fail(requestId, 'VERIFICATION_REQUIRED', status, category);
      }

      let bodyText;
      try {
        bodyText = await readBodyWithLimit(response, {
          maxBytes: MAX_RESPONSE_BYTES,
          signal: controller.signal,
        });
      } catch (err) {
        if (err?.safeCode === 'RESPONSE_TOO_LARGE') {
          return fail(requestId, 'RESPONSE_TOO_LARGE', status, category);
        }
        if (
          err?.safeCode === 'FETCH_TIMEOUT' ||
          controller.signal.aborted ||
          err?.name === 'AbortError' ||
          err?.name === 'TimeoutError'
        ) {
          return fail(requestId, 'FETCH_TIMEOUT', status, category);
        }
        return fail(requestId, 'NETWORK_ERROR', status, category);
      }

      if (looksLikeHtml(category, bodyText)) {
        return fail(requestId, 'VERIFICATION_REQUIRED', status, category);
      }

      const icsCheck = validateIcalendarText(bodyText);
      if (!icsCheck.ok) {
        return fail(requestId, icsCheck.code, status, category);
      }

      return {
        ok: true,
        requestId,
        icsText: bodyText,
        httpStatus: 200,
        route: ROUTE,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!sender || sender.id !== chrome.runtime.id) return false;
    if (!message || typeof message !== 'object') return false;
    if (message.type !== MESSAGE_TYPE) return false;

    const requestId = message.requestId;
    if (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) return false;

    handleFetch(requestId)
      .then((response) => {
        try {
          sendResponse(response);
        } catch {
          // Message port may already be closed
        }
      })
      .catch(() => {
        try {
          sendResponse(fail(requestId, 'UNKNOWN_ERROR'));
        } catch {
          // Message port may already be closed
        }
      });

    return true;
  });
})();
