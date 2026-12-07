'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id, Locale } from '@/domain/platform/types';
import type { TaskRow } from '@/domain/purchasing/types';
import { formatDate, formatQty } from '@/i18n/format';
import { EmptyState } from '@/ui/kit/EmptyState';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { AssignSheet, type AssignTarget } from './AssignSheet';

type Group = { request: { id: Id; number: number; locationName: string; urgent: boolean; neededBy: string | null } | null; tasks: TaskRow[] };
type Purchaser = { userId: Id; name: string };

function TaskItem({ task, canAssign, onAssign }: { task: TaskRow; canAssign: boolean; onAssign: () => void }) {
  const t = useTranslations('purchasing.ui.assign');
  const locale = useLocale() as Locale;
  const who = task.assignedTo ? t('assignedTo', { name: task.assignedTo.name }) : task.takenBy ? t('takenBy', { name: task.takenBy.name }) : t('notAssigned');
  return (
    <li className={`rounded-card border bg-white p-4 ${task.urgent ? 'border-red' : 'border-transparent'}`}>
      <p className="flex flex-wrap items-center gap-x-3 text-body">
        <span className="font-semibold">{task.productName}</span>
        <span>{t('left', { qty: formatQty(task.leftQty, locale) })}</span>
        <span className="text-ink-muted">→ {task.toLocationName}</span>
      </p>
      {task.urgent && <p className="text-body font-semibold text-red-text">{t('urgent')}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-small text-ink-muted">{who}</p>
        {canAssign && <button type="button" className={SECONDARY_BUTTON} onClick={onAssign}>{t('assign')}</button>}
      </div>
    </li>
  );
}

/** Страница «Задачи закупки»: группы по заявкам, «Без заявки» последней; «Назначить» и «Назначить заявку» — только учредителю. */
export function AssignBoard({ groups, purchasers, canAssign }: { groups: Group[]; purchasers: Purchaser[]; canAssign: boolean }) {
  const t = useTranslations('purchasing.ui.assign');
  const tm = useTranslations('movement.request');
  const [target, setTarget] = useState<AssignTarget | null>(null);
  if (groups.length === 0) return <EmptyState titleKey="purchasing.ui.assign.none" />;
  return (
    <div className="space-y-6">
      {groups.map((g) => {
        const request = g.request;
        return (
          <section key={request?.id ?? 'none'} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-body font-semibold">
                {request ? t('request', { number: request.number, location: request.locationName }) : t('noRequest')}
                {/* Разделитель — текстом, а не отступом: иначе в тексте заголовка «Шоссек 07.12.2026». */}
                {request?.urgent && <span className="text-red-text">{` · ${t('urgent')}`}</span>}
                {request?.neededBy && <span className="text-ink-muted">{` · ${tm('neededByShort', { date: formatDate(request.neededBy) })}`}</span>}
              </h2>
              {canAssign && request && (
                <button type="button" className={SECONDARY_BUTTON}
                  onClick={() => setTarget({ kind: 'request', requestId: request.id, number: request.number, assigned: g.tasks.some((x) => x.assignedTo) })}>
                  {t('assignRequest')}
                </button>
              )}
            </div>
            <ul className="space-y-3">
              {g.tasks.map((task) => (
                <TaskItem key={task.id} task={task} canAssign={canAssign}
                  onAssign={() => setTarget({ kind: 'task', taskId: task.id, product: task.productName, current: task.assignedTo?.userId ?? null })} />
              ))}
            </ul>
          </section>
        );
      })}
      {target && <AssignSheet target={target} purchasers={purchasers} onClose={() => setTarget(null)} />}
    </div>
  );
}
