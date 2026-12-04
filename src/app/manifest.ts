import type { MetadataRoute } from 'next';

// PWA (история 91, §13): название «ERP» и значки — заготовки до решения заказчика («Открытые места»).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'ERP',
    short_name: 'ERP',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
