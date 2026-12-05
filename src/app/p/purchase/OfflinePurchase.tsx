'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { Id, Locale } from '@/domain/platform/types';
import type { PurchaseBootstrap } from '@/domain/purchasing/types';
import { formatDateTime } from '@/i18n/format';
import { bootstrapCache, newestBootstrap } from '@/offline/bootstrap-cache';
import { formDrafts } from '@/offline/form-drafts';
import { warnOffline } from '@/offline/idb';
import { outbox } from '@/offline/outbox';
import { OutboxStatus } from '@/offline/OutboxStatus';
import { confirmDeviceUser } from '@/offline/reset';
import { useOutboxRunner, useOutboxView, waitingCount } from '@/offline/useOutbox';
import { Screen } from '@/ui/kit/Screen';
import { NetworkBanner } from '@/ui/kit/NetworkBanner';
import { useOnline } from '@/ui/kit/online';
import { PRIMARY_BUTTON, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { type Kind, screenFor } from './model';
import { PurchaseFlow } from './PurchaseFlow';
import { type FormSnapshot, purchaseDraftKey } from './snapshot';

type Props = { bootstrap: PurchaseBootstrap; kind: Kind; taskIds: Id[]; supplierId: Id | null; timeZone: string; userId: Id };
type Ready = { boot: PurchaseBootstrap; kind: Kind; taskIds: Id[]; supplierId: Id | null; seed: FormSnapshot | null; firstSavedAt: string | null;
  ask: FormSnapshot | null };
const MAX_TASKS = 50;

/** Адрес читаем в браузере: без сети страница приходит из кэша service worker, отрисованная для другого адреса. */
function fromAddress(fallback: Pick<Props, 'kind' | 'taskIds' | 'supplierId'>) {
  const sp = new URLSearchParams(window.location.search);
  const kind: Kind = sp.get('kind') === 'supplier_order' ? 'supplier_order' : sp.get('kind') === 'self' ? 'self' : fallback.kind;
  const tasks = sp.get('tasks');
  return { kind, taskIds: tasks === null ? fallback.taskIds : tasks.split(',').filter(Boolean).slice(0, MAX_TASKS),
    supplierId: sp.get('supplier') ?? fallback.supplierId, outboxKey: sp.get('outbox') };
}

async function prepare(props: Props): Promise<Ready> {
  const cached = await bootstrapCache.get().catch((error: unknown) => { warnOffline('bootstrap get', error); return null; });
  if (!cached || props.bootstrap.generatedAt > cached.generatedAt) bootstrapCache.set(props.bootstrap).catch((error: unknown) => warnOffline('bootstrap set', error));
  const address = fromAddress(props);
  const item = address.outboxKey ? await outbox.get(address.outboxKey).catch(() => null) : null;
  const seed = item && item.userId === props.userId ? (item.form as FormSnapshot | null) : null;
  const kind = seed?.kind ?? address.kind;
  const ask = seed ? null : await formDrafts.load<FormSnapshot>(purchaseDraftKey(kind, props.userId)).catch(() => null);
  return { boot: newestBootstrap(props.bootstrap, cached), kind, taskIds: address.taskIds, supplierId: address.supplierId, seed,
    firstSavedAt: seed ? item?.payload.clientCreatedAt ?? null : null, ask };
}

/**
 * Новая закупка за офлайн-обёрткой (§15): данные — свежее из страницы и кэша, «Данные от …», «Продолжить черновик?», очередь.
 * Страница могла прийти из кэша service worker: форма, черновик и очередь — только если она отрисована для владельца устройства.
 */
export function OfflinePurchase(props: Props) {
  const { bootstrap, timeZone, userId } = props;
  const t = useTranslations('common.draft');
  const to = useTranslations('offline');
  const locale = useLocale() as Locale;
  const online = useOnline();
  const [owner, setOwner] = useState<'checking' | 'confirmed' | 'other'>('checking');
  const activeUser = owner === 'confirmed' ? userId : null;
  useOutboxRunner(activeUser);
  const { items } = useOutboxView(activeUser);
  const [ready, setReady] = useState<Ready | null>(null);
  useEffect(() => {
    let alive = true;
    confirmDeviceUser(userId).then(async (confirmed) => {
      if (!alive) return;
      setOwner(confirmed ? 'confirmed' : 'other');
      if (confirmed) {
        const r = await prepare(props);
        if (alive) setReady(r);
      }
    }).catch((error: unknown) => warnOffline('prepare', error));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- готовим один раз на открытие страницы
  }, []);
  const screen = screenFor(props.kind, null);
  if (owner === 'other') {
    return (
      <Screen {...screen}>
        <div role="alert" className={`space-y-3 rounded-card border p-4 ${TONE_CLASSES.warn}`}>
          <p className="text-body font-semibold">{to('otherUser')}</p>
          <a href="/p" className={SECONDARY_BUTTON}>{to('home')}</a>
        </div>
      </Screen>
    );
  }
  if (!ready) return <Screen {...screen}>{null}</Screen>;
  const draftKey = purchaseDraftKey(ready.kind, userId);
  const dataFrom = !online || ready.boot !== bootstrap ? formatDateTime(ready.boot.generatedAt, { locale, timeZone }) : null;
  const offline = { userId, draftKey, seed: ready.seed, firstSavedAt: ready.firstSavedAt, onSnapshot: (s: FormSnapshot) => { formDrafts.save(draftKey, s).catch((error: unknown) => warnOffline('draft save', error)); } };
  const banner = (
    <div className="mb-4 space-y-3 empty:hidden">
      <NetworkBanner pendingCount={waitingCount(items)} dataFrom={dataFrom} />
      <OutboxStatus items={items} sent={[]} showFailed={false} timeZone={timeZone} />
    </div>
  );
  if (ready.ask) {
    return (
      <Screen {...screenFor(ready.kind, null)}>
        {banner}
        <div role="dialog" aria-label={t('prompt')} className={`space-y-3 rounded-card border p-4 ${TONE_CLASSES.warn}`}>
          <p className="text-body font-semibold">{t('prompt')}</p>
          <div className="flex gap-2">
            <button type="button" className={PRIMARY_BUTTON} onClick={() => setReady({ ...ready, seed: ready.ask, ask: null })}>{t('restore')}</button>
            <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => {
              formDrafts.clear(draftKey).catch((error: unknown) => warnOffline('draft clear', error));
              setReady({ ...ready, ask: null });
            }}>{t('discard')}</button>
          </div>
        </div>
      </Screen>
    );
  }
  return (
    <PurchaseFlow bootstrap={ready.boot} kind={ready.seed?.kind ?? ready.kind} taskIds={ready.taskIds} supplierId={ready.supplierId} edit={null}
      timeZone={timeZone} offline={offline} banner={banner} />
  );
}
