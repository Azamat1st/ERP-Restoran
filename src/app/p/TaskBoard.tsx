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
    <section aria-label={t('title')} className="space-y-3">
      {tasks.length === 0 ? <p className="rounded-card bg-white p-4 text-body text-ink-muted">{t('none')}</p> : (
        <ul className="space-y-3">
          {tasks.map((task) => (
            <li key={task.id} className={`rounded-card border bg-white p-4 ${task.urgent ? 'border-red' : 'border-transparent'}`}>
              <label className="flex min-h-row flex-wrap items-center gap-3 text-body">
                <input type="checkbox" className="size-6 accent-black" checked={selected.includes(task.id)}
                  disabled={selectedTo !== null && selectedTo !== task.toLocationId} onChange={() => toggle(task.id)} />
                <span className="font-semibold">{task.productName}</span>
                <span>{formatQty(Math.max(0, task.qty - task.purchasedQty), locale)}</span>
                <span className="text-ink-muted">→ {task.toLocationName}</span>
              </label>
              {task.urgent && <p className="text-body font-semibold text-red-text">{t('urgent')}{task.urgentReason ? `: ${task.urgentReason}` : ''}</p>}
              {task.requestNumber !== null && <p className="text-small text-ink-muted">{t('fromRequest', { number: task.requestNumber })}</p>}
              {task.takenBy && <p className="text-small text-ink-muted">{t('takenBy', { name: task.takenBy.name })}</p>}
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
      {error && <p role="alert" className="text-body text-red-text">{error}</p>}
      {selected.length > 0 && (
        <Link href={`/p/purchase?tasks=${selected.join(',')}`} className={`${PRIMARY_BUTTON} w-full`}>{t('buySelected', { count: selected.length })}</Link>
      )}
    </section>
  );
}
