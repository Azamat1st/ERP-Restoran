'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { Id, Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { warnOffline } from '@/offline/idb';
import { outbox, type ShiftOutboxEntry } from '@/offline/outbox';
import { confirmDeviceUser } from '@/offline/reset';
import { warmShell } from '@/offline/service-worker';
import { useOutboxRunner } from '@/offline/useOutbox';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { NetworkBanner } from '@/ui/kit/NetworkBanner';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

/**
 * Очередь смены на экране отчёта (M.3.14): подтверждает владельца устройства (страница могла прийти из кэша service worker), запускает отправку,
 * следит за очередью. `userId` null — владелец не подтверждён: «Сдать» без сети не ставит смену в очередь.
 */
export function useShiftQueue(userId: Id): { ownerId: Id | null; queue: ShiftOutboxEntry[]; sent: Id[] } {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [queue, setQueue] = useState<ShiftOutboxEntry[]>([]);
  const [sent, setSent] = useState<Id[]>([]);
  useEffect(() => {
    let alive = true;
    confirmDeviceUser(userId).then((ok) => { if (alive) setConfirmed(ok); if (ok && navigator.onLine) warmShell(); }, (error: unknown) => warnOffline('confirm owner', error));
    return () => { alive = false; };
  }, [userId]);
  useOutboxRunner(confirmed ? userId : null);
  useEffect(() => {
    if (!confirmed) return undefined;
    let alive = true;
    const refresh = () => {
      outbox.listShifts(userId).then((list) => { if (alive) setQueue(list); }, (error: unknown) => warnOffline('shift queue', error));
      const done = outbox.sentShifts().map((s) => s.shiftId);
      setSent((prev) => (prev.length === done.length ? prev : done));
    };
    const unsubscribe = outbox.subscribe(refresh);
    refresh();
    return () => { alive = false; unsubscribe(); };
  }, [confirmed, userId]);
  // смена ушла: локальный черновик больше не нужен, а сервер перерисует экран «сдано»
  const doneKey = sent.join(',');
  useEffect(() => {
    if (!doneKey) return;
    for (const shiftId of sent) drafts.clear(draftKey('/l/report', shiftId));
    router.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- срабатывает на новую ушедшую смену
  }, [doneKey]);
  return { ownerId: confirmed ? userId : null, queue, sent };
}

/** Смена в очереди: «ждёт отправки», «войдите снова» или «не отправлена» с «Исправить и сдать заново». */
export function QueuedShift({ entry, sent, timeZone }: { entry: ShiftOutboxEntry; sent: boolean; timeZone: string }) {
  const t = useTranslations('offline.shift');
  const tr = useTranslations();
  const locale = useLocale() as Locale;
  const router = useRouter();
  const failed = entry.state === 'failed';
  const keys = !entry.error ? [] : entry.error.fields && Object.keys(entry.error.fields).length > 0 ? [...new Set(Object.values(entry.error.fields))] : [entry.error.messageKey];
  const fix = () => { outbox.remove(entry.idempotencyKey).then(() => router.refresh(), (error: unknown) => warnOffline('shift fix', error)); };
  return (
    <Screen titleKey="cash.report.title" backHref="/l">
      <NetworkBanner pendingCount={failed ? 0 : 1} />
      <div className={`space-y-2 rounded-card border p-4 ${TONE_CLASSES[sent ? 'ok' : failed ? 'bad' : entry.state === 'login' ? 'warn' : 'neutral']}`} data-testid="shift-queued" data-state={sent ? 'sent' : entry.state} role="status">
        <p className="text-body font-semibold">{sent ? t('sent') : failed ? t('failedTitle') : entry.state === 'login' ? t('login') : t('queued')}</p>
        <p className="text-small">{formatDateTime(entry.savedAt, { locale, timeZone })}</p>
        {!sent && !failed && <p className="text-body">{t('queuedHint')}</p>}
        {failed && keys.map((k) => <p key={k} className="text-body">{tr(k, { code: String(entry.error?.meta?.status ?? '') })}</p>)}
        {entry.state === 'login' && <a href="/login?next=%2Fl%2Freport" className={SECONDARY_BUTTON}>{tr('offline.loginAction')}</a>}
        {failed && <button type="button" onClick={fix} className={SECONDARY_BUTTON}>{t('fix')}</button>}
      </div>
    </Screen>
  );
}
