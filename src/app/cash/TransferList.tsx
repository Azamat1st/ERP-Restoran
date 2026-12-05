import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import type { TransferListRow } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import type { Locale, Role } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';
import type { Tone } from '@/ui/kit/tone';
import { ConfirmTransfer } from './_forms/ConfirmTransfer';

const TONE: Record<string, Tone> = { awaiting_counterparty: 'transit', done: 'ok', rejected: 'bad', awaiting_approval: 'warn', approved: 'ok' };

/** Кто подтверждает: управляющий — снятия у своей точки; гл. бухгалтер и учредитель — акты приёма и пересчёты главной кассы. */
const canConfirm = (role: Role, kind: TransferListRow['kind']) =>
  (role === 'point_manager' && kind === 'pickup') || ((role === 'chief_accountant' || role === 'admin') && kind !== 'pickup');

/** Список передач: «в пути» видны обеим сторонам, подтверждающая сторона жмёт «Подтвердить» тут же; у каждой строки — ссылка на акт для печати. */
export async function TransferList({ rows, role }: { rows: TransferListRow[]; role: Role }) {
  const [t, locale, settings] = await Promise.all([getTranslations('transfers'), getLocale(), getSettings()]);
  const money = (v: number) => formatMoney(v, { locale: locale as Locale, symbol: settings.currencySymbol });
  if (rows.length === 0) return <p className="text-small text-ink-muted" data-testid="transfers-empty">{t('ui.empty')}</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="transfer-list">
      {rows.map((row) => (
        <div key={row.id} className="flex flex-col gap-2" data-testid={`transfer-${row.number}`}>
          <ListCard title={`${t(`kind.${row.kind}`)} № ${row.number}`}
            meta={`${row.authorName}${row.locationName ? ` · ${row.locationName}` : ''} · ${formatDateTime(row.createdAt, { locale: locale as Locale, timeZone: settings.timezone })}`}
            value={money(row.amount)} tag={<Tag tone={TONE[row.status] ?? 'neutral'}>{t(`status.${row.status}`)}</Tag>} />
          {row.shortageAmount ? <p className="px-1 text-small text-red-text">{t('ui.shortage', { amount: money(row.shortageAmount) })}</p> : null}
          {row.status === 'awaiting_counterparty' && canConfirm(role, row.kind) && (
            <ConfirmTransfer docId={row.id} currencySymbol={settings.currencySymbol} needsCount={row.kind === 'handover'} />
          )}
          <Link href={`/money/doc/${row.id}/print`} className="px-1 text-small font-semibold text-ink underline">{t('ui.act')}</Link>
        </div>
      ))}
    </div>
  );
}
