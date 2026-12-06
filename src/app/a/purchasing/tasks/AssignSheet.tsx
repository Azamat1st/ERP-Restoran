'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { Pill } from '@/ui/kit/Pill';
import { Sheet } from '@/ui/kit/Sheet';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { assignRequestAction, assignTaskAction } from './actions';

export type AssignTarget =
  | { kind: 'task'; taskId: Id; product: string; current: Id | null }
  | { kind: 'request'; requestId: Id; number: number; assigned: boolean };

/** Лист «Кому назначить»: чипы активных закупщиков (нажатие назначает), «Снять назначение», если назначение есть. */
export function AssignSheet({ target, purchasers, onClose }: { target: AssignTarget; purchasers: { userId: Id; name: string }[]; onClose: () => void }) {
  const t = useTranslations('purchasing.ui.assign');
  const tr = useTranslations();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = target.kind === 'task' ? target.current : null;
  const hasAssignment = target.kind === 'task' ? target.current !== null : target.assigned;

  async function choose(purchaserUserId: Id | null) {
    setBusy(true);
    setError(null);
    const r = target.kind === 'task'
      ? await assignTaskAction({ taskId: target.taskId, purchaserUserId })
      : await assignRequestAction({ requestId: target.requestId, purchaserUserId });
    setBusy(false);
    if ('crash' in r) return setError(tr('errors.internal', { code: r.crash.requestId }));
    if (!r.ok) return setError(tr(r.error.fields?.purchaserUserId ?? r.error.messageKey));
    onClose();
    router.refresh();
  }

  const title = target.kind === 'task' ? t('sheetTask', { product: target.product }) : t('sheetRequest', { number: target.number });
  return (
    <Sheet open onClose={onClose} title={title}>
      {purchasers.length === 0 ? <p className="text-body text-ink-muted">{t('noPurchasers')}</p> : (
        <div className="flex flex-wrap gap-2">
          {purchasers.map((p) => (
            <Pill key={p.userId} disabled={busy} selected={current === p.userId} className="border border-line-input" onClick={() => choose(p.userId)}>{p.name}</Pill>
          ))}
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-body text-red-text">{error}</p>}
      {hasAssignment && (
        <button type="button" disabled={busy} className={`${SECONDARY_BUTTON} mt-6 w-full`} onClick={() => choose(null)}>{t('unassign')}</button>
      )}
    </Sheet>
  );
}
