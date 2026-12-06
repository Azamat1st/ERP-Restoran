import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import type { Ctx, Id } from '@/domain/platform/types';
import { type Comparison, type ComparisonStatus, getComparison, getIncomingComparison } from '@/domain/receiving';
import { SECONDARY_BUTTON, type Tone, TONE_CLASSES } from '@/ui/kit/tone';
import { ComparisonTable } from '@/ui/receiving/ComparisonTable';
import { correctionKind } from './correction';
import { stockEditView } from './stockMonth';

const STATUS_TONE: Record<ComparisonStatus, Tone> = { match: 'ok', within_tolerance: 'warn', discrepancy: 'bad' };
const ACCEPTED = ['received', 'received_with_discrepancy'];

/** Сверка на экране документа (история 31): у принятой закупки или отгрузки и у приёмки; суммы и слепоту решает домен. */
async function comparisonFor(ctx: Ctx, doc: DocumentView): Promise<Comparison | null> {
  if ((doc.type === 'purchase' || doc.type === 'transfer') && ACCEPTED.includes(doc.status)) {
    const r = await getIncomingComparison(ctx, { documentId: doc.id });
    return r.ok ? r.data : null;
  }
  if (doc.type === 'receipt' && doc.status === 'done') {
    const r = await getComparison(ctx, { receiptId: doc.id });
    return r.ok ? r.data : null;
  }
  return null;
}

/** Месяц приёмки закрыт без разрешения — признак самой приёмки, которую правит ссылка, а не документа карточки (решение 6.7 части A1). */
async function receiptLocked(ctx: Ctx, doc: DocumentView, receiptId: Id, cardLocked: boolean): Promise<boolean> {
  return receiptId === doc.id ? cardLocked : (await stockEditView(ctx, receiptId)).locked;
}

/**
 * Блок «Сверка приёмки» и кнопки админа «Исправить закупку» / «Исправить приёмку» (история 37). У закупщика после приёмки кнопок нет;
 * `locked` — месяц документа карточки закрыт без разрешения: нет «Исправить закупку», вместо кнопок полоса с просьбой (решение 6.7 части A1);
 * «Исправить приёмку» прячет закрытый месяц самой приёмки.
 */
export async function ReceivingBlock({ ctx, doc, locked = false }: { ctx: Ctx; doc: DocumentView; locked?: boolean }) {
  const comparison = await comparisonFor(ctx, doc);
  const isAdmin = ctx.actor.role === 'admin';
  const fixPurchase = isAdmin && !locked && correctionKind(doc) === 'purchase';
  const receiptId = doc.type === 'receipt' ? doc.id : comparison?.receiptId ?? null;
  const fixReceipt = isAdmin && receiptId !== null && (doc.type !== 'receipt' || correctionKind(doc) === 'receipt')
    && !(await receiptLocked(ctx, doc, receiptId, locked));
  if (!comparison && !fixPurchase) return null;
  const [t, settings] = await Promise.all([getTranslations('receiving.ui'), getSettings()]);
  return (
    <section className="mt-5 space-y-3" aria-label={t('doc.comparison')}>
      <h2 className="text-h2 font-semibold">{t('doc.comparison')}</h2>
      {comparison && (
        <>
          <p className={`rounded-card border p-3 text-body font-semibold ${TONE_CLASSES[STATUS_TONE[comparison.status]]}`}>{t(`result.${comparison.status}`)}</p>
          <ComparisonTable comparison={comparison} currencySymbol={settings.currencySymbol} />
        </>
      )}
      {(fixPurchase || fixReceipt) && (
        <div className="flex flex-wrap gap-2">
          {fixPurchase && <Link href={`/doc/${doc.id}/correct`} className={SECONDARY_BUTTON}>{t('doc.correctPurchase')}</Link>}
          {fixReceipt && <Link href={`/doc/${receiptId}/correct`} className={SECONDARY_BUTTON}>{t('doc.correctReceipt')}</Link>}
        </div>
      )}
    </section>
  );
}
