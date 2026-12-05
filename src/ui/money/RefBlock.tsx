import Link from 'next/link';
import type { ReactNode } from 'react';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';

export type RefItem = { id: string; title: ReactNode; meta: ReactNode; tag?: ReactNode; href?: string };

/** Блок справочника: заголовок, строки-карточки, панель правки и форма «Добавить» (последние две — только у тех, кто может писать). */
export function RefBlock({ title, items, empty, editPanel, newForm }: {
  title: string; items: RefItem[]; empty: string; editPanel?: ReactNode; newForm?: ReactNode;
}) {
  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="text-h2">{title}</h2>
      {editPanel}
      {items.length === 0 ? <p className="text-small text-ink-muted">{empty}</p> : (
        <div className="flex flex-col gap-2">{items.map((i) => <ListCard key={i.id} title={i.title} meta={i.meta} tag={i.tag} href={i.href} />)}</div>
      )}
      {newForm}
    </section>
  );
}

export function InactiveTag({ label }: { label: string }) {
  return <Tag tone="neutral">{label}</Tag>;
}

export function EditSheet({ title, children, closeHref, closeLabel }: { title: string; children: ReactNode; closeHref: string; closeLabel: string }) {
  return (
    <div className="space-y-3 rounded-card bg-white p-4" data-testid="ref-edit">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-body font-semibold">{title}</h3>
        <Link href={closeHref} className="text-small text-ink-muted underline">{closeLabel}</Link>
      </div>
      {children}
    </div>
  );
}
