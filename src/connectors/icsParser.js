import { sanitizeExternalUrl } from '../utils/urlSecurity.js';
import { detectAttendanceEvent } from '../utils/attendance.js';
import { ERROR_CODES, ScalsaConnectorError } from './types.js';

export { detectAttendanceEvent };

const URL_IN_TEXT_PATTERN = /https?:\/\/[^\s<>()"']+/i;

const DUE_SUFFIX_PATTERN = /\s+is\s+due\s*$/i;

/**
 * Unfolds RFC 5545 folded content lines (CRLF/LF followed by single space or tab).
 */
function unfoldLines(rawText) {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const unfolded = [];

  for (const line of lines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }

  return unfolded;
}

/**
 * Unescapes RFC 5545 TEXT values.
 */
function unescapeIcsText(value) {
  if (!value) return '';
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * Splits a property line into name, params map, and raw value.
 */
function parsePropertyLine(line) {
  const colonIdx = line.indexOf(':');
  if (colonIdx === -1) return null;

  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const segments = left.split(';');
  const name = segments[0].trim().toUpperCase();
  const params = {};

  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i];
    const eqIdx = seg.indexOf('=');
    if (eqIdx === -1) continue;
    const key = seg.slice(0, eqIdx).trim().toUpperCase();
    const val = seg.slice(eqIdx + 1).trim().replace(/^"|"$/g, '');
    params[key] = val;
  }

  return { name, params, value };
}

/**
 * Parses an ICS date/datetime property into an ISO UTC string.
 * Supports UTC (`Z`), `VALUE=DATE`, `TZID=Asia/Jakarta`, and floating local fallback.
 */
function parseIcsDateValue(rawValue, params = {}) {
  if (!rawValue) return null;
  const val = rawValue.trim();

  // VALUE=DATE -> YYYYMMDD (anchor at 23:59:00+07:00 so it remains on that WIB date as end-of-day deadline)
  if (params.VALUE === 'DATE' || /^\d{8}$/.test(val)) {
    const match = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
    if (!match) return null;
    const [, y, m, d] = match;
    const iso = new Date(`${y}-${m}-${d}T23:59:00+07:00`);
    return Number.isNaN(iso.getTime()) ? null : iso.toISOString();
  }

  // DATETIME -> YYYYMMDDTHHMMSS(Z)?
  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(val);
  if (!dtMatch) {
    const fallback = new Date(val);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }

  const [, y, m, d, hh, mm, ssRaw, zFlag] = dtMatch;
  const ss = ssRaw || '00';

  if (zFlag) {
    const iso = new Date(
      Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))
    );
    return Number.isNaN(iso.getTime()) ? null : iso.toISOString();
  }

  const tzid = (params.TZID || '').toUpperCase();
  if (tzid === 'UTC' || tzid === 'GMT' || tzid === 'ETC/UTC') {
    const iso = new Date(
      Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))
    );
    return Number.isNaN(iso.getTime()) ? null : iso.toISOString();
  }

  if (tzid === 'ASIA/JAKARTA' || tzid === 'WIB') {
    const iso = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`);
    return Number.isNaN(iso.getTime()) ? null : iso.toISOString();
  }

  // Default floating time treated in Asia/Jakarta for Scalsa campus consistency
  const iso = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`);
  return Number.isNaN(iso.getTime()) ? null : iso.toISOString();
}

/**
 * Splits an RFC 5545 comma-separated list (e.g. CATEGORIES) while honoring
 * escaped commas (`\,`) and escaped backslashes (`\\`), then unescapes each entry.
 */
function splitIcsListValue(rawValue) {
  if (!rawValue) return [];
  const items = [];
  let current = '';
  let escaping = false;

  for (let i = 0; i < rawValue.length; i += 1) {
    const ch = rawValue[i];
    if (escaping) {
      current += `\\${ch}`;
      escaping = false;
      continue;
    }
    if (ch === '\\') {
      escaping = true;
      continue;
    }
    if (ch === ',') {
      const cleaned = unescapeIcsText(current);
      if (cleaned) items.push(cleaned);
      current = '';
      continue;
    }
    current += ch;
  }

  if (escaping) {
    current += '\\';
  }
  const finalItem = unescapeIcsText(current);
  if (finalItem) items.push(finalItem);

  return items;
}

function extractSafeUrl(rawUrl, description) {
  const candidates = [];
  if (rawUrl) candidates.push(rawUrl.trim());
  if (description) {
    const match = URL_IN_TEXT_PATTERN.exec(description);
    if (match) {
      candidates.push(match[0].replace(/[.,;:!?)]+$/, ''));
    }
  }

  for (const candidate of candidates) {
    const safe = sanitizeExternalUrl(candidate);
    if (safe) return safe;
  }
  return null;
}

export function cleanScalsaSummary(rawSummary) {
  const text = (rawSummary || '').trim();
  if (!text) return 'Event tanpa judul';
  return text.replace(DUE_SUFFIX_PATTERN, '').trim() || text;
}

/**
 * Parses raw `.ics` text into structured Scalsa calendar event objects.
 * Does NOT fabricate URLs. Preserves UID for stable deduplication.
 */
export function parseIcsText(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new ScalsaConnectorError(
      ERROR_CODES.EMPTY_FILE,
      'File kalender (.ics) kosong. Pilih file ekspor kalender yang valid.'
    );
  }

  const lines = unfoldLines(rawText);
  const hasBegin = lines.some((l) => l.trim().toUpperCase() === 'BEGIN:VCALENDAR');
  const hasEnd = lines.some((l) => l.trim().toUpperCase() === 'END:VCALENDAR');

  if (!hasBegin || !hasEnd) {
    throw new ScalsaConnectorError(
      ERROR_CODES.INVALID_ICS_FILE,
      'Format file tidak valid. Pastikan file adalah ekspor kalender iCalendar (.ics) yang memuat BEGIN:VCALENDAR dan END:VCALENDAR.'
    );
  }

  const events = [];
  let skippedAttendanceCount = 0;
  let totalRawEvents = 0;
  let current = null;
  let unclosedEvent = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = {};
      unclosedEvent = true;
      continue;
    }

    if (upper === 'END:VEVENT') {
      if (current) {
        const rawSummary = unescapeIcsText(current.SUMMARY?.value || '');
        const description = unescapeIcsText(current.DESCRIPTION?.value || '');
        const categoriesList = splitIcsListValue(current.CATEGORIES?.value || '');
        const rawCategories = categoriesList.join(' ');
        const courseName = categoriesList[0] || 'Mata Kuliah Lainnya';
        const uid = unescapeIcsText(current.UID?.value || '').trim();
        const dtStart = current.DTSTART
          ? parseIcsDateValue(current.DTSTART.value, current.DTSTART.params)
          : null;
        const dtEnd = current.DTEND
          ? parseIcsDateValue(current.DTEND.value, current.DTEND.params)
          : null;
        const url = extractSafeUrl(
          unescapeIcsText(current.URL?.value || ''),
          description
        );
        totalRawEvents += 1;
        const isAttendance = detectAttendanceEvent({
          summary: rawSummary,
          description,
          categories: rawCategories,
        });

        if (isAttendance) {
          // Attendance / roll-call events are never task candidates.
          skippedAttendanceCount += 1;
        } else {
          events.push({
            uid: uid || `fallback-${rawSummary}-${dtStart || dtEnd || totalRawEvents}`,
            hasStableUid: Boolean(uid),
            rawSummary,
            title: cleanScalsaSummary(rawSummary),
            description,
            courseName,
            categories: categoriesList,
            dtStart,
            dtEnd,
            // DTSTART is the primary deadline for Scalsa "is due" events; fall back to DTEND only if DTSTART is absent
            dueAt: dtStart || dtEnd || null,
            url,
            isAttendance: false,
          });
        }
      }
      current = null;
      unclosedEvent = false;
      continue;
    }

    if (current) {
      const prop = parsePropertyLine(rawLine);
      if (prop) {
        current[prop.name] = { params: prop.params, value: prop.value };
      }
    }
  }

  if (unclosedEvent) {
    throw new ScalsaConnectorError(
      ERROR_CODES.INVALID_ICS_FILE,
      'Struktur file .ics tidak lengkap (ada BEGIN:VEVENT tanpa END:VEVENT).'
    );
  }

  return {
    events,
    totalRawEvents,
    skippedAttendanceCount,
    isEmptyCalendar: events.length === 0,
  };
}
