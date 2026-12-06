import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import { getPurchaseAdvance } from '@/domain/payables';
import { localDateIn } from '@/domain/platform/businessDay';
import type { Ctx } from '@/domain/platform/types';
import { formatDate } from '@/i18n/format';

/**
 * «Оплачено из подотчёта от 03.12.2026» в карточке закупки (R32, решение 6 части C). Кто видит, решает домен:
 * автор, учредитель и гл. бухгалтер; остальным FORBIDDEN — строки нет. Не «из подотчёта» — тоже нет.
 */
export async function AdvanceLine({ ctx, doc }: { ctx: Ctx; doc: DocumentView }) {
  if (doc.type !== 'purchase') return null;
  const r = await getPurchaseAdvance(ctx, { documentId: doc.id });
  if (!r.ok || !r.data) return null;
  const [t, settings] = await Promise.all([getTranslations('advances.ui'), getSettings()]);
  const text = r.data.kind === 'linked'
    ? t('paidFrom', { date: formatDate(localDateIn(new Date(r.data.issuedAt), settings.timezone)) })
    : t('unlinked');
  return (
    <section className="mt-5 space-y-2" data-testid="purchase-advance">
      <h2 className="text-h2">{t('paidFromTitle')}</h2>
      <p className="text-body">{text}</p>
    </section>
  );
}
