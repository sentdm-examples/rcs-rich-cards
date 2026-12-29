import type { NextConfig } from 'next';

const config: NextConfig = {
  // The image copies the standalone server. `next start` warns when this is set, so only the Docker build sets it.
  ...(process.env.NEXT_OUTPUT === 'standalone' && { output: 'standalone' as const }),
  turbopack: { root: process.cwd() },
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
