import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { Manrope, Plus_Jakarta_Sans } from 'next/font/google';
import { SessionGate } from '@/ui/identity/SessionGate';
import './globals.css';

// Шрифты D·Nur (решение О4): у Plus Jakarta Sans нет обычной кириллицы, её рисует Manrope. Без
// `adjustFontFallback: false` вторым в цепочке встаёт local("Arial") и кириллица на iPhone идёт в Arial.
// Стек — `--font-sans` в globals.css: Jakarta → Manrope → системные.
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin', 'latin-ext'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-jakarta',
  display: 'swap',
  adjustFontFallback: false,
});
const manrope = Manrope({
  subsets: ['cyrillic', 'latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-manrope',
  display: 'swap',
  adjustFontFallback: false, // и здесь: иначе Next добавит `Manrope Fallback` с local("Arial")
});

// Название «ERP» — заготовка (спецификация, «Открытые места»).
export const metadata: Metadata = {
  title: 'ERP',
  applicationName: 'ERP',
  appleWebApp: { capable: true, title: 'ERP', statusBarStyle: 'default' },
  icons: { icon: '/icons/icon-192.png', apple: '/icons/icon-192.png' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#F3F5F2' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${jakarta.variable} ${manrope.variable}`}>
      <body className="min-h-dvh font-sans text-input antialiased">
        <NextIntlClientProvider>
          <SessionGate>{children}</SessionGate>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
