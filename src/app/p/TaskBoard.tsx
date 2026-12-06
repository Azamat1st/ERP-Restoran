'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { assignedToOther, type TaskRow } from '@/domain/purchasing/types';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { TaskCard } from './TaskCard';

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-body font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/**
 * «Мои задачи» закупщика (R24): «Назначено вам» — первыми, «Все задачи» — свободные и взятые мной, «Назначено другим (N)» —
 * свёрнуто и только для чтения. Выбор нескольких с одним «куда» → закупка открывается заполненной.
 */
export function TaskBoard({ tasks, meId }: { tasks: TaskRow[]; meId: Id }) {
  const t = useTranslations('purchasing.ui.tasks');
  const [selected, setSelected] = useState<Id[]>([]);
  const mine = tasks.filter((x) => x.assignedTo?.userId === meId);
  const free = tasks.filter((x) => !x.assignedTo);
  const others = tasks.filter((x) => assignedToOther(x, meId));
  const selectedTo = tasks.find((x) => x.id === selected[0])?.toLocationId ?? null;
  const toggle = (id: Id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const list = (rows: TaskRow[]) => (
    <ul className="space-y-3">
      {rows.map((task) => (
        <TaskCard key={task.id} task={task} meId={meId} selected={selected.includes(task.id)}
          selectable={selectedTo === null || selectedTo === task.toLocationId} onToggle={() => toggle(task.id)} />
      ))}
    </ul>
  );

  return (
    <section aria-label={t('title')} className="space-y-5">
      {mine.length + free.length === 0 && <p className="rounded-card bg-white p-4 text-body text-ink-muted">{t('none')}</p>}
      {mine.length > 0 && <Block title={t('assignedToYou')}>{list(mine)}</Block>}
      {free.length > 0 && <Block title={t('allTasks')}>{list(free)}</Block>}
      {others.length > 0 && (
        <details className="rounded-card bg-white p-4" data-testid="assigned-to-others">
          <summary className="flex min-h-tap cursor-pointer items-center text-body font-semibold">{t('assignedToOthers', { count: others.length })}</summary>
          <ul className="mt-3 space-y-3">
            {others.map((task) => <TaskCard key={task.id} task={task} meId={meId} readOnly />)}
          </ul>
        </details>
      )}
      {selected.length > 0 && (
        <Link href={`/p/purchase?tasks=${selected.join(',')}`} className={`${PRIMARY_BUTTON} w-full`}>{t('buySelected', { count: selected.length })}</Link>
      )}
    </section>
  );
}
