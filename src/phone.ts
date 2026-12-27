import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

// E.164 or null. A number without a plus sign is read as a US number, because the console and the examples use US numbers.
export function normalizePhone(value: unknown, defaultCountry: 'US' = 'US'): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || text.length > 40) return null;
  const parsed = parsePhoneNumberFromString(text, defaultCountry);
  return parsed?.isValid() ? parsed.number : null;
}

// The two letter country of an international number, which a phone button of a template asks for. Null when the number cannot be read.
export function countryOf(phone: string): string | null {
  return parsePhoneNumberFromString(phone)?.country ?? null;
}
