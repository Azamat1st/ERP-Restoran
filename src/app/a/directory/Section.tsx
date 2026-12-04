import type { ReactNode } from 'react';

/** Свёрнутая форма или карточка справочника — без своего состояния. */
export function Fold({ summary, children, id, open }: { summary: string; children: ReactNode; id?: string; open?: boolean }) {
  return (
    <details id={id} open={open} className="rounded-xl border border-gray-200 bg-white p-3">
      <summary className="flex min-h-12 cursor-pointer items-center text-base font-semibold">{summary}</summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

export function Row({ title, meta, children }: { title: string; meta: string; children?: ReactNode }) {
  return (
    <li className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
      <p className="text-base font-semibold">{title}</p>
      <p className="text-base text-gray-600">{meta}</p>
      {children}
    </li>
  );
}
