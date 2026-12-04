import type { ReactNode } from 'react';
import { queryToFilters } from '@/ui/table/query';

/** Свёрнутая форма или карточка справочника — без своего состояния. */
export function Fold({ summary, children, id, open }: { summary: string; children: ReactNode; id?: string; open?: boolean }) {
  return (
    <details id={id} open={open} className="rounded-xl border border-gray-200 bg-white p-3">
      <summary className="flex min-h-12 cursor-pointer items-center text-base font-semibold">{summary}</summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

/** Адрес страницы справочника: DataTable добавит к нему применённые фильтры и ?edit=<id> строки. */
export const editHref = (slug: string) => `/a/directory/${slug}`;

export type SearchParams = Record<string, string | string[] | undefined>;

/** Фильтры таблицы из адреса (их туда пишет DataTable), без служебного edit. */
export function filtersFrom(sp: SearchParams): Record<string, unknown> {
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' && k !== 'edit' ? [[k, v]] : [])));
  return queryToFilters(params);
}

/** Панель правки записи, выбранной в строке таблицы: те же формы таска 02. */
export function EditPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section id="edit" aria-label={title} className="space-y-3 rounded-xl border-2 border-gray-900 bg-white p-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
