import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/dashboard',
    name: 'Business OS',
    short_name: 'Business OS',
    description: 'Business operations, messaging, and customer calls.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#fafaf9',
    theme_color: '#88352B',
    icons: [
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
