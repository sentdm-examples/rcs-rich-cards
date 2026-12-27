import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import './globals.css';

// The Content Security Policy of proxy.ts carries a nonce for each request, so no page may be prerendered, the not found page included: a static page has no
// nonce on its scripts, and the browser blocks them.
export const dynamic = 'force-dynamic';

const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%23000'/%3E%3Crect x='7' y='9' width='18' height='11' rx='3' fill='none' stroke='%23fdfcfc' stroke-width='2.4'/%3E%3Cpath d='M11 25l3-5' stroke='%23fdfcfc' stroke-width='2.4' stroke-linecap='round'/%3E%3C/svg%3E";

export const metadata: Metadata = {
  title: { default: 'RCS rich cards', template: '%s | RCS rich cards' },
  description: 'Compose a card or a carousel once, preview it as RCS and as the SMS fallback, and send it through the Sent API with an idempotency key.',
  icons: { icon: ICON },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  preload('/fonts/inter-latin-wght-normal.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
