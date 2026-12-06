import { getLocale, getTranslations } from 'next-intl/server';
import type { StockEditPermit, StockEditState } from '@/domain/movement';
import type { Ctx, Id, Locale, Result } from '@/domain/platform/types';
import { Tag } from '@/ui/kit/Tag';
import { type Tone, TONE_CLASSES } from '@/ui/kit/tone';
import { monthLabel } from '@/ui/payroll/sheet/format';
import { StockEditRequest } from './StockEditRequest';

const PERMIT_TONE: Record<StockEditPermit['state'], Tone> = { pending: 'transit', approved: 'ok', rejected: 'bad' };

/**
 * Полоса «месяц закрыт» на карточке документа (история 15, решение 6.7 части A1): документ двигал остаток в закрытом месяце —
 * правка и отмена только с разрешения учредителя. Состояние и права — `getStockEditState` (его читает страница один раз, см. `stockEditView`);
 * документ не того месяца — ничего не рисуется.
 */
export async function StockMonthBlock({ ctx, doc, state }: { ctx: Ctx; doc: { id: Id }; state: Result<StockEditState> }) {
  const [t, locale] = await Promise.all([getTranslations('movement.stockMonth.ui'), getLocale() as Promise<Locale>]);
  if (!state.ok) {
    if (state.error.code === 'NOT_FOUND' || state.error.code === 'FORBIDDEN') return null;
    return <p role="alert" className={`mt-6 rounded-card border p-3 text-body ${TONE_CLASSES.bad}`}>{t('loadFailed')}</p>;
  }
  const { closed, month, permit, canRequest } = state.data;
  if (!closed) return null;
  const mayAsk = canRequest && permit?.state !== 'pending' && permit?.state !== 'approved';
  return (
    <section data-testid="stock-month-closed" className={`mt-6 space-y-3 rounded-card border p-4 ${TONE_CLASSES.warn}`}>
      <p className="text-h2 font-semibold">{t('band', { month: monthLabel(month, locale) })}</p>
      {permit ? <Tag tone={PERMIT_TONE[permit.state]}>{t(permit.state)}</Tag> : <p className="text-body">{t('bandHint')}</p>}
      {mayAsk && <StockEditRequest documentId={doc.id} own={ctx.actor.role === 'admin'} />}
    </section>
  );
}
