export const CALENDAR_GENERATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A calendar generation ID is a random local identifier. It is never derived
 * from the Calendar URL or token.
 */
export function isValidCalendarGenerationId(value) {
  return typeof value === 'string' && CALENDAR_GENERATION_ID_PATTERN.test(value);
}

export function generateCalendarGenerationId() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error('Crypto randomUUID tidak tersedia untuk membuat ID generasi kalender.');
}

/**
 * Keeps the existing generation ID when the exact same normalized Calendar URL
 * is saved again. A different URL or a missing/invalid ID gets a fresh random ID.
 */
export function resolveGenerationIdForUrlSave({
  normalizedUrl,
  storedUrl,
  storedGenerationId,
  generate = generateCalendarGenerationId,
} = {}) {
  if (
    typeof normalizedUrl === 'string' &&
    normalizedUrl.length > 0 &&
    typeof storedUrl === 'string' &&
    storedUrl === normalizedUrl &&
    isValidCalendarGenerationId(storedGenerationId)
  ) {
    return storedGenerationId;
  }
  return generate();
}
