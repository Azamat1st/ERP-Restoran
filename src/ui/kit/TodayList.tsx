'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Icon } from './Icon';

/** На главной не больше трёх карточек: остальное — по «Все задачи». */
export const TODAY_LIMIT = 3;

export type TaskCardData = {
  id: string;
  /** Что сделать: «Принять товар № 123». */
  title: string;
  /** Откуда: «Склад → Ресторан 1». */
  source: string;
  /** Срок: «осталось 3 ч»; просрочку экран передаёт в `overdue`. */
  due?: string;
  overdue?: boolean;
  href: string;
  /** Кнопки в карточке (решение без перехода). */
  actions?: ReactNode;
};

/** Карточка задачи: что, откуда, срок. Название — ссылка на дело; кнопки решения лежат под ним. */
export function TaskCard({ task }: { task: TaskCardData }) {
  return (
    <li className="rounded-card bg-white p-4">
      <Link href={task.href} className="flex min-h-row items-center gap-3 text-ink">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-semibold">{task.title}</span>
          <span className="text-small text-ink-muted">{task.source}</span>
          {task.due && <span className={`text-small font-semibold ${task.overdue ? 'text-red-text' : 'text-ink-muted'}`}>{task.due}</span>}
        </span>
        <Icon name="chevron-right" className="shrink-0 text-ink-muted" />
      </Link>
      {task.actions && <div className="mt-2 flex gap-2">{task.actions}</div>}
    </li>
  );
}

/** «Сегодня»: до трёх карточек и «Все задачи (N)». Пусто — «На сегодня всё сделано». */
export function TodayList({ tasks, total, allHref }: { tasks: TaskCardData[]; total: number; allHref: string }) {
  const t = useTranslations('kit.today');
  return (
    <section aria-labelledby="today-title" data-tour="today" className="flex flex-col gap-2">
      <h2 id="today-title" className="text-h2">
        {t('title')}
      </h2>
      {tasks.length === 0 ? (
        <p className="rounded-card bg-white p-4 text-body text-ink-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tasks.slice(0, TODAY_LIMIT).map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </ul>
      )}
      {total > 0 && (
        <Link href={allHref} className="flex min-h-tap items-center text-body font-semibold text-ink underline">
          {t('all', { count: total })}
        </Link>
      )}
    </section>
  );
}
