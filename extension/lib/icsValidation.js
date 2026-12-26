/**
 * Lightweight RFC 5545 envelope check performed in the extension before
 * sending anything to the local KuliahKu backend.
 */
export function validateIcalendarText(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      ok: false,
      code: 'EMPTY_RESPONSE',
      message: 'Respons kalender dari Scalsa kosong. Buka Scalsa di tab Chrome biasa lalu tekan Sinkronkan sekarang.',
    };
  }

  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let beginIndex = -1;
  let endIndex = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim().toUpperCase();
    if (beginIndex === -1 && line === 'BEGIN:VCALENDAR') {
      beginIndex = i;
    }
    if (line === 'END:VCALENDAR') {
      endIndex = i;
    }
  }

  if (beginIndex === -1 || endIndex === -1 || endIndex <= beginIndex) {
    return {
      ok: false,
      code: 'INVALID_ICS',
      message:
        'Respons Scalsa bukan file iCalendar yang valid (tidak memuat BEGIN:VCALENDAR sampai END:VCALENDAR). Buka Scalsa di tab Chrome biasa, selesaikan verifikasi bila muncul, lalu tekan Sinkronkan sekarang.',
    };
  }

  return { ok: true };
}
