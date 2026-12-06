'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id, Locale } from '@/domain/platform/types';
import { taskCoveredQty, type TaskRow } from '@/domain/purchasing/types';
import { formatDate, formatQty } from '@/i18n/format';
import { OverflowMenu } from '@/ui/kit/OverflowMenu';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { releaseTaskAction, takeTaskAction } from './actions';
import { CloseRemainderSheet } from './CloseRemainderSheet';

type Props = { task: TaskRow; meId: Id; selected?: boolean; selectable?: boolean; onToggle?: () => void; readOnly?: boolean };

/**
 * Карточка задачи доски: товар, «осталось» (taskLeftQty), куда; «Взять» / «Отпустить»; «⋯ → Не докупать», когда по строке
 * что-то куплено и остаток есть (R30). Назначенная другому — только чтение: без галочки и кнопок (R24).
 */
export function TaskCard({ task, meId, selected = false, selectable = true, onToggle, readOnly = false }: Props) {
  const t = useTranslations('purchasing.ui.tasks');
  const tm = useTranslations('movement.request');
  const tr = useTranslations();
  const locale = useLocale() as Locale;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const takenByOther = task.takenBy !== null && task.takenBy.userId !== meId;
  const canClose = !readOnly && !takenByOther && taskCoveredQty(task) > 0 && task.leftQty > 0;

  async function run(action: typeof takeTaskAction) {
    setBusy(true);
    setError(null);
    const r = await action(task.id);
    setBusy(false);
    if ('crash' in r) setError(tr('errors.internal', { code: r.crash.requestId }));
    else if (!r.ok) setError(tr(r.error.messageKey));
  }

  const what = (
    <>
      <span className="font-semibold">{task.productName}</span>
      <span>{t('left', { qty: formatQty(task.leftQty, locale) })}</span>
      <span className="text-ink-muted">→ {task.toLocationName}</span>
    </>
  );
  return (
    <li className={`rounded-card border bg-white p-4 ${task.urgent ? 'border-red' : 'border-transparent'}`}>
      <div className="flex items-start gap-2">
        {readOnly ? <p className="flex min-h-row flex-1 flex-wrap items-center gap-3 text-body">{what}</p> : (
          <label className="flex min-h-row flex-1 flex-wrap items-center gap-3 text-body">
            <input type="checkbox" className="size-6 accent-black" checked={selected} disabled={!selectable} onChange={onToggle} />
            {what}
          </label>
        )}
        {canClose && <OverflowMenu items={[{ id: 'closeRemainder', label: t('closeRemainder'), onSelect: () => setClosing(true) }]} />}
      </div>
      {task.urgent && <p className="text-body font-semibold text-red-text">{t('urgent')}{task.urgentReason ? `: ${task.urgentReason}` : ''}</p>}
      {task.neededBy && <p className="text-body font-semibold">{tm('neededByShort', { date: formatDate(task.neededBy) })}</p>}
      {task.requestNumber !== null && <p className="text-small text-ink-muted">{t('fromRequest', { number: task.requestNumber })}</p>}
      {readOnly && task.assignedTo && <p className="text-small text-ink-muted">{t('assignedTo', { name: task.assignedTo.name })}</p>}
      {task.takenBy && <p className="text-small text-ink-muted">{t('takenBy', { name: task.takenBy.name })}</p>}
      {!readOnly && (
        <div className="mt-2 flex gap-2">
          {task.status === 'open' && <button type="button" disabled={busy} className={SECONDARY_BUTTON} onClick={() => run(takeTaskAction)}>{t('take')}</button>}
          {task.status === 'in_progress' && task.takenBy?.userId === meId && (
            <button type="button" disabled={busy} className={SECONDARY_BUTTON} onClick={() => run(releaseTaskAction)}>{t('release')}</button>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-body text-red-text">{error}</p>}
      {canClose && <CloseRemainderSheet open={closing} onClose={() => setClosing(false)} task={task} />}
    </li>
  );
}
