export const JAKARTA_TZ = 'Asia/Jakarta';

const dateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: JAKARTA_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const dateTimePartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: JAKARTA_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const longDateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: JAKARTA_TZ,
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const fullDateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: JAKARTA_TZ,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const shortDateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: JAKARTA_TZ,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const dayMonthFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: JAKARTA_TZ,
  day: 'numeric',
  month: 'short',
});

const timeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: JAKARTA_TZ,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const monthYearFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: JAKARTA_TZ,
  month: 'long',
  year: 'numeric',
});

export function toValidDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function getWIBDateKey(value) {
  const d = toValidDate(value);
  if (!d) return '';
  return dateKeyFormatter.format(d);
}

export function getWIBTimeLabel(value) {
  const d = toValidDate(value);
  if (!d) return '-';
  // Normalize ':' to '.' for crisp Indonesian WIB style (e.g. 22.35 WIB)
  const raw = timeFormatter.format(d).replace(':', '.');
  return `${raw} WIB`;
}

export function formatWIBDateTime(value) {
  const d = toValidDate(value);
  if (!d) return 'Tanpa deadline';
  return `${shortDateFormatter.format(d)}, ${getWIBTimeLabel(d)}`;
}

export function formatReadableDeadline(value) {
  const d = toValidDate(value);
  if (!d) return 'Tanpa deadline';
  return `${longDateFormatter.format(d)} · ${getWIBTimeLabel(d)}`;
}

export function formatShortRemaining(dueAt, now = new Date()) {
  const due = toValidDate(dueAt);
  if (!due) return '';
  const diffMs = due.getTime() - now.getTime();
  const absMs = Math.abs(diffMs);
  const totalMinutes = Math.floor(absMs / 60000);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);

  let unitText = '';
  if (days > 0) {
    unitText = `${days} hari`;
  } else if (totalHours > 0) {
    unitText = `${totalHours} jam`;
  } else if (totalMinutes > 0) {
    unitText = `${totalMinutes} menit`;
  } else {
    unitText = 'kurang dari 1 menit';
  }

  return diffMs < 0 ? `Terlambat ${unitText}` : `${unitText} lagi`;
}

export function formatWIBFullDate(value) {
  const d = toValidDate(value);
  if (!d) return '-';
  return fullDateFormatter.format(d);
}

export function formatWIBShortDate(value) {
  const d = toValidDate(value);
  if (!d) return '-';
  return shortDateFormatter.format(d);
}

export function formatWIBDayMonth(value) {
  const d = toValidDate(value);
  if (!d) return '-';
  return dayMonthFormatter.format(d);
}

export function formatWIBMonthYear(year, monthIndex) {
  const d = new Date(Date.UTC(year, monthIndex, 15, 5, 0, 0));
  return monthYearFormatter.format(d);
}

export function formatLastSyncText(isoString) {
  const d = toValidDate(isoString);
  if (!d) return 'Belum pernah sinkron';
  const todayKey = getWIBDateKey(new Date());
  const syncKey = getWIBDateKey(d);
  const timeLabel = getWIBTimeLabel(d);
  if (syncKey === todayKey) {
    return `Terakhir sinkron: ${timeLabel}`;
  }
  return `Terakhir sinkron: ${dayMonthFormatter.format(d)}, ${timeLabel}`;
}

export function isoToWIBInputValue(value) {
  const d = toValidDate(value);
  if (!d) return '';
  const parts = dateTimePartsFormatter.formatToParts(d);
  const map = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`;
}

export function wibInputValueToIso(inputValue) {
  if (!inputValue || typeof inputValue !== 'string') return null;
  const trimmed = inputValue.trim();
  if (!trimmed) return null;
  const withSeconds = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
  const d = new Date(`${withSeconds}+07:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function getRelativeDeadlineInfo(dueAt, now = new Date()) {
  const due = toValidDate(dueAt);
  if (!due) {
    return {
      text: 'Tanpa deadline',
      isOverdue: false,
      isDueSoon24h: false,
      isDueToday: false,
      isDueNext7Days: false,
      diffMs: Infinity,
    };
  }

  const diffMs = due.getTime() - now.getTime();
  const absMs = Math.abs(diffMs);
  const totalMinutes = Math.floor(absMs / 60000);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const minutes = totalMinutes % 60;

  let durationText = '';
  if (days > 0) {
    durationText = hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`;
  } else if (hours > 0) {
    durationText = minutes > 0 ? `${hours} jam ${minutes} mnt` : `${hours} jam`;
  } else if (minutes > 0) {
    durationText = `${minutes} menit`;
  } else {
    durationText = 'kurang dari 1 menit';
  }

  const isOverdue = diffMs < 0;
  const isDueToday = getWIBDateKey(due) === getWIBDateKey(now);
  const isDueSoon24h = !isOverdue && diffMs <= 24 * 60 * 60 * 1000;
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const isDueNext7Days = !isOverdue && diffMs <= sevenDaysMs;

  return {
    text: isOverdue ? `Terlambat ${durationText}` : `Sisa ${durationText}`,
    isOverdue,
    isDueSoon24h,
    isDueToday,
    isDueNext7Days,
    diffMs,
  };
}

export function getCurrentWIBYearMonth(now = new Date()) {
  const key = getWIBDateKey(now);
  const [year, month] = key.split('-').map(Number);
  return { year, monthIndex: month - 1 };
}

export function dateKeyToReadableHeader(dateKey) {
  if (!dateKey || dateKey === 'no-deadline') return 'Tanpa deadline';
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 5, 0, 0));
  const todayKey = getWIBDateKey(new Date());
  const tomorrowKey = getWIBDateKey(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const base = fullDateFormatter.format(date);
  if (dateKey === todayKey) return `Hari ini — ${base}`;
  if (dateKey === tomorrowKey) return `Besok — ${base}`;
  return base;
}
