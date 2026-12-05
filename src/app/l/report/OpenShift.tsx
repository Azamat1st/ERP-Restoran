'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { OpenShiftResult, ShiftFormData } from '@/domain/cash';
import { NOT_WORKED_REASONS, type NotWorkedReason, type ShiftKind } from '@/domain/cash/types';
import type { Money } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { Tag } from '@/ui/kit/Tag';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { markNotWorkedAction, openShiftAction } from './actions';
import { Choice, Section } from './fields';

const OPEN_FORM_ID = 'open-shift';

/** Открытие смены (M-10): сначала вслепую пересчитать кассу и ввести «принято»; только после записи — «сдано прошлой сменой» и разница. */
export function OpenShift({ data, kind, header }: { data: ShiftFormData; kind: ShiftKind; header: ReactNode }) {
  const t = useTranslations('cash.report');
  const router = useRouter();
  const locale = resolveLocale(useLocale());
  const money = (v: Money) => formatMoney(v, { locale, symbol: data.currencySymbol });
  const [count, setCount] = useState<Money | null>(null);
  const [opened, setOpened] = useState<OpenShiftResult | null>(null);
  const [notWorked, setNotWorked] = useState(false);
  const [reason, setReason] = useState<NotWorkedReason>('day_off');
  const open = useSubmit<OpenShiftResult>((idempotencyKey) => openShiftAction({ idempotencyKey, locationId: data.location.id, kind, businessDate: data.businessDate, openedCount: count ?? 0 }),
    { onDone: setOpened });
  const skip = useSubmit<unknown>((idempotencyKey) => markNotWorkedAction({ idempotencyKey, locationId: data.location.id, kind, businessDate: data.businessDate, reason }),
    { onDone: () => router.refresh() });

  if (opened) {
    return (
      <Screen titleKey="cash.report.title" backHref="/l">
        <div className="space-y-4" data-testid="opened">
          {header}
          <Section title={t('openedTitle')}>
            <p className="text-body">{t('openedCounted', { amount: money(count ?? 0) })}</p>
            <p className="text-body">{t('openedHanded', { amount: money(opened.handedOver) })}</p>
            <p className="flex items-center gap-2 text-body font-semibold">
              {t('openedDiff')}
              <Tag tone={opened.diff === 0 ? 'ok' : 'warn'}>{opened.diff > 0 ? '+' : ''}{money(opened.diff)}</Tag>
            </p>
            {opened.diff !== 0 && <p className="text-small text-ink-muted">{t('openedGapNote')}</p>}
            <button type="button" className={PRIMARY_BUTTON} onClick={() => router.refresh()}>{t('continue')}</button>
          </Section>
        </div>
      </Screen>
    );
  }

  return (
    <Screen titleKey="cash.report.title" backHref="/l"
      primaryAction={notWorked ? { labelKey: 'cash.report.markNotWorked', form: 'not-worked' } : { labelKey: 'cash.report.open', form: OPEN_FORM_ID, disabled: count === null }}>
      <div className="space-y-4">
        {header}
        {notWorked ? (
          <form id="not-worked" className="space-y-3" onSubmit={(e) => { e.preventDefault(); void skip.submit(); }}>
            <FormStatus state={skip.state} onRetry={skip.retry} />
            <Section title={t('notWorkedTitle')} hint={t('notWorkedHint')}>
              <Choice label={t('notWorkedReason')} value={reason} onChange={setReason} options={NOT_WORKED_REASONS.map((r) => ({ id: r, label: t(`reason.${r}`) }))} />
              <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setNotWorked(false)}>{t('back')}</button>
            </Section>
          </form>
        ) : (
          <form id={OPEN_FORM_ID} className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (count !== null) void open.submit(); }}>
            <FormStatus state={open.state} onRetry={open.retry} />
            <Section title={t('openTitle', { kind: t(`shiftKind.${kind}`) })} hint={t('openHint')}>
              <MoneyInput name="opened" label={t('openedCount')} value={count} currencySymbol={data.currencySymbol} onChange={setCount} />
              <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setNotWorked(true)}>{t('notWorkedButton')}</button>
            </Section>
          </form>
        )}
      </div>
    </Screen>
  );
}
