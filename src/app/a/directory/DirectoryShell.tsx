'use client';

import type { ReactNode } from 'react';
import { Screen } from '@/ui/kit/Screen';
import { SectionTabs } from '@/ui/nav/SectionTabs';

/** Справочники по разделам (U.3.7 № 18): заголовок — подпись раздела из реестра, вкладки — вкладки этого раздела («Доступы», «Склады и товары», …). */
export function DirectoryShell({ children }: { children: ReactNode }) {
  return (
    <Screen>
      <SectionTabs />
      {children}
    </Screen>
  );
}
