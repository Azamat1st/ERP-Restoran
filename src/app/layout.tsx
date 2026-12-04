import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { SessionGate } from '@/ui/identity/SessionGate';
import './globals.css';

// Название «ERP» — заготовка (спецификация, «Открытые места»).
export const metadata: Metadata = {
  title: 'ERP',
  applicationName: 'ERP',
  appleWebApp: { capable: true, title: 'ERP', statusBarStyle: 'default' },
  icons: { icon: '/icons/icon-192.png', apple: '/icons/icon-192.png' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale}>
      <body className="min-h-dvh text-base antialiased">
        <NextIntlClientProvider>
          <SessionGate>{children}</SessionGate>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
