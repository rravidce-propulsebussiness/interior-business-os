import type { NextConfig } from 'next';
const isProduction = process.env.NODE_ENV === 'production';
const config: NextConfig = {
  // Ensures the browser reloads instead of submitting a stale Server Action
  // across Hostinger deployments. Build script assigns a fresh ID per build.
  ...(process.env.NEXT_DEPLOYMENT_ID
    ? { deploymentId: process.env.NEXT_DEPLOYMENT_ID }
    : {}),
  distDir:
    process.env.E2E_RECOVERY_BUILD === 'true' ? '.next-recovery' : '.next',
  transpilePackages: [
    '@business-os/ui',
    '@business-os/auth',
    '@business-os/database',
    '@business-os/shared',
    '@business-os/core',
    '@business-os/cutlist-engine',
    '@business-os/quotation-engine',
    '@business-os/website-builder',
    '@business-os/brochure-builder',
    '@business-os/industry-interior',
  ],
  poweredByHeader: false,
  // Project photo/PDF/short MP4 evidence is capped separately at 8 MiB,
  // but multipart Server Action posts need some additional framing room.
  experimental: {
    agentUpgrade: 'security',
    serverActions: { bodySizeLimit: '10mb' },
    // Hostinger exposes the host's CPU count but limits process/thread creation.
    // Without this cap, Next.js attempted 63 page-data workers and SIGABRT'd
    // in Rust/Tokio with 'Resource temporarily unavailable (os error 11)'.
    // Only the hosted Next build enables this; normal CI/dev builds are unchanged.
    ...(process.env.BUSINESS_OS_HOSTED_BUILD === '1'
      ? {
          cpus: 2,
          workerThreads: false,
          staticGenerationMaxConcurrency: 2,
        }
      : {}),
  },
  outputFileTracingIncludes: {
    '/*': ['../../packages/industry-interior/assets/*.webp'],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          ...(isProduction
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]
            : []),
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(self), geolocation=()',
          },
        ],
      },
      {
        source: '/whatsapp-call-sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Content-Security-Policy',
            value: "default-src 'self'; script-src 'self'",
          },
        ],
      },
      {
        source: '/q/:path*',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      // Authenticated quotation preview is deliberately framed only by this
      // same-origin CRM workspace. Other routes retain DENY.
      {
        source: '/dashboard/quotations/:id/preview',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        ],
      },
      {
        source: '/auth/recovery',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: '/reset-password',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
};
export default config;
