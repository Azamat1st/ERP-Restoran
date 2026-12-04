'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id, Locale } from '@/domain/platform/types';
import type { TaskRow } from '@/domain/purchasing/types';
import { formatQty } from '@/i18n/format';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { releaseTaskAction, takeTaskAction } from './actions';

/** «Мои задачи» на главной закупщика: карточки, выбор нескольких с одним «куда» → закупка открывается заполненной. */
export function TaskBoard({ tasks, meId }: { tasks: TaskRow[]; meId: Id }) {
  const t = useTranslations('purchasing.ui.tasks');
  const tr = useTranslations();
  const locale = useLocale() as Locale;
  const [selected, setSelected] = useState<Id[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selectedTo = tasks.find((x) => x.id === selected[0])?.toLocationId ?? null;
  const toggle = (id: Id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  async function run(action: (id: Id) => ReturnType<typeof takeTaskAction>, id: Id) {
    setBusy(true);
    setError(null);
    const r = await action(id);
    setBusy(false);
    if ('crash' in r) setError(tr('errors.internal', { code: r.crash.requestId }));
    else if (!r.ok) setError(tr(r.error.messageKey));
  }

  return (
    <section aria-labelledby="my-tasks" className="space-y-3">
      <h2 id="my-tasks" className="text-lg font-semibold">{t('title')}</h2>
      {tasks.length === 0 ? <p className="text-base text-gray-700">{t('none')}</p> : (
        <ul className="space-y-3">
          {tasks.map((task) => (
            <li key={task.id} className={`rounded-xl border bg-white p-3 ${task.urgent ? 'border-red-400' : 'border-gray-200'}`}>
              <label className="flex min-h-12 items-center gap-3 text-base">
                <input type="checkbox" className="h-6 w-6" checked={selected.includes(task.id)}
                  disabled={selectedTo !== null && selectedTo !== task.toLocationId} onChange={() => toggle(task.id)} />
                <span className="font-semibold">{task.productName}</span>
                <span>{formatQty(Math.max(0, task.qty - task.purchasedQty), locale)}</span>
                <span className="text-gray-700">→ {task.toLocationName}</span>
              </label>
              {task.urgent && <p className="text-base font-semibold text-red-700">{t('urgent')}{task.urgentReason ? `: ${task.urgentReason}` : ''}</p>}
              {task.requestNumber !== null && <p className="text-base text-gray-700">{t('fromRequest', { number: task.requestNumber })}</p>}
              {task.takenBy && <p className="text-base text-gray-700">{t('takenBy', { name: task.takenBy.name })}</p>}
              <div className="mt-2 flex gap-2">
                {task.status === 'open' && <button type="button" disabled={busy} className={SECONDARY_BUTTON} onClick={() => run(takeTaskAction, task.id)}>{t('take')}</button>}
                {task.status === 'in_progress' && task.takenBy?.userId === meId && (
                  <button type="button" disabled={busy} className={SECONDARY_BUTTON} onClick={() => run(releaseTaskAction, task.id)}>{t('release')}</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-base text-red-700">{error}</p>}
      {selected.length > 0 && (
        <Link href={`/p/purchase?tasks=${selected.join(',')}`} className={`${PRIMARY_BUTTON} w-full`}>{t('buySelected', { count: selected.length })}</Link>
      )}
    </section>
  );
}
