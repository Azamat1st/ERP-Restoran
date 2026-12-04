'use client';

import type { ReactNode } from 'react';
import { forgetOfflineUser } from './reset';

/** Выход (§15, деньги): сначала стереть с устройства цены и страницы пользователя, потом выход на сервере. Очередь остаётся. */
export function LogoutForm({ action, children }: { action: () => Promise<void>; children: ReactNode }) {
  return (
    <form action={async () => {
      await forgetOfflineUser();
      await action();
    }}>
      {children}
    </form>
  );
}
