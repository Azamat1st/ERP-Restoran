'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { decideLineAction } from '@/ui/bank/actions';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

/** Похожее движение для показа: описание собрано на сервере («Расход № 12 от 03.12.2026 на 15 000 ₽ · ООО Аренда · «Аренда»»). */
export type RecordedItem = { movementId: number; text: string };

/** «Похоже на уже введённое» (R47): у каждого похожего движения — «Отметить учтённой»: строка исключается без второй проводки. */
export function RecordedHint({ lineId, items }: { lineId: string; items: RecordedItem[] }) {
  const t = useTranslations('bank');
  const router = useRouter();
  const picked = useRef(0);
  const send = useSubmit<unknown>(() => decideLineAction({ lineId, decision: 'recorded', movementId: picked.current }), { onDone: () => router.refresh() });
  const mark = (movementId: number) => { picked.current = movementId; void send.submit(); };
  return (
    <div className="space-y-2 rounded-card bg-white p-3" data-testid="recorded-hint">
      <p className="text-small font-medium">{t('recorded.hint')}</p>
      <FormStatus state={send.state} onRetry={send.retry} />
      {items.map((c) => (
        <div key={c.movementId} className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-small" data-testid="recorded-candidate">{c.text}</span>
          <button type="button" className={SECONDARY_BUTTON} disabled={send.state.kind === 'sending'} data-testid="line-recorded" onClick={() => mark(c.movementId)}>{t('line.alreadyRecorded')}</button>
        </div>
      ))}
    </div>
  );
}

/** Строка «Исключено · Уже учтён в ERP»: с чем совпала и «Вернуть к разбору», если отметили по ошибке или запись в ERP потом отменили (`reversed`). */
export function ReopenLine({ lineId, matched, reversed }: { lineId: string; matched: string | null; reversed: boolean }) {
  const t = useTranslations('bank');
  const router = useRouter();
  const send = useSubmit<unknown>(() => decideLineAction({ lineId, decision: 'reopen' }), { onDone: () => router.refresh() });
  return (
    <div className="space-y-2" data-testid="recorded-as">
      {matched && <p className="text-small">{t('recorded.matched', { what: matched })}</p>}
      {reversed && <p role="alert" className={`rounded-control border p-3 text-small ${TONE_CLASSES.warn}`} data-testid="recorded-reversed">{t('recorded.reversed')}</p>}
      <FormStatus state={send.state} onRetry={send.retry} />
      <button type="button" className={SECONDARY_BUTTON} disabled={send.state.kind === 'sending'} data-testid="line-reopen" onClick={() => void send.submit()}>{t('line.reopen')}</button>
    </div>
  );
}
