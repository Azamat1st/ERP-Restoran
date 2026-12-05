import { getLocale, getTranslations } from 'next-intl/server';
import type { EmployeeCard, RateInfo } from '@/domain/payroll/types';
import type { Id, Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';

type Translate = Awaited<ReturnType<typeof getTranslations>>;

/** Подпись ставки: «60 000 ₽ · оклад», «12 %». Ставка есть только у вида `full` — иначе вызывающий не зовёт. */
export function rateLabel(rate: RateInfo, t: Translate, opts: { locale: Locale; symbol: string }): string {
  const kind = t(`rateKind.${rate.kind}`);
  if (rate.kind === 'percent') return `${rate.percent} % · ${t(`percentBase.${rate.percentBase ?? 'location_revenue'}`)}`;
  return `${formatMoney(rate.amount ?? 0, opts)} · ${kind}`;
}

export type EmployeeRowsProps = { cards: EmployeeCard[]; locationNames: ReadonlyMap<Id, string>; currencySymbol: string };

/** Список сотрудников на ListCard: ставка — только тем, кому проекция её оставила (`currentRate` не null). */
export async function EmployeeRows({ cards, locationNames, currencySymbol }: EmployeeRowsProps) {
  const t = await getTranslations('payroll.screen');
  const locale = resolveLocale(await getLocale());
  if (cards.length === 0) return <p className="text-body text-ink-muted">{t('list.empty')}</p>;
  return (
    <ul className="space-y-2" data-testid="employee-list">
      {cards.map((c) => (
        <li key={c.id}>
          <ListCard
            href={`/employee/${c.id}`}
            title={c.fullName}
            meta={`${c.position} · ${c.locationId ? (locationNames.get(c.locationId) ?? '') : t('list.office')}`}
            value={c.currentRate ? rateLabel(c.currentRate, t, { locale, symbol: currencySymbol }) : undefined}
            tag={<Tag tone={c.status === 'active' ? 'ok' : c.status === 'pending' ? 'warn' : 'neutral'}>{`${t(`employment.${c.employment}`)} · ${t(`status.${c.status}`)}`}</Tag>}
          />
        </li>
      ))}
    </ul>
  );
}
