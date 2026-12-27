import { ApiError } from './api';

export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong. Try again.');
export const errorFix = (error: unknown): string | undefined => (error instanceof ApiError ? error.fix : undefined);

// 12:04 for today, otherwise the date and the time. Times are shown in the browser's zone.
export function formatTime(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

// +12125550142 as +1 212 555 0142, for a North American number. Other numbers stay as they are.
export function formatPhone(phone: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return match ? `+1 ${match[1]} ${match[2]} ${match[3]}` : phone;
}

// A price exactly as Sent reported it: every digit up to six, and at least two decimals, so 0.0125 is $0.0125 and never $0.013.
export function dollars(value: number): string {
  const [whole = '0', decimals = ''] = Number(value.toFixed(6)).toString().split('.');
  return `$${whole}.${decimals.padEnd(2, '0')}`;
}

// What Sent says went wrong, followed by what to do about it. Sent's reason and the help for its code can say the same thing, and then it is shown once.
export function whyText(reason: string | null, help: string | null): { reason: string | null; help: string | null } {
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (reason && help && plain(help).startsWith(plain(reason))) return { reason: null, help };
  return { reason, help };
}

export const channelName = (channel: string): string => (channel === 'rcs' ? 'RCS' : channel === 'sms' ? 'SMS' : channel === 'mms' ? 'MMS' : channel === 'whatsapp' ? 'WhatsApp' : 'Not chosen yet');
