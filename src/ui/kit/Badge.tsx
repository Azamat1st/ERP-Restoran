import type { ReactNode } from 'react';

/** Зелёный значок-число (`.badge`): ставится только там, где есть дело. `label` — подпись для диктора («3 тревоги»). */
export function Badge({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <span
      aria-label={label}
      className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-green px-2 text-small font-bold text-night"
    >
      {children}
    </span>
  );
}
