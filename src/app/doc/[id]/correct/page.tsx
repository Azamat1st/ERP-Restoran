import { notFound } from 'next/navigation';
import { getSettings } from '@/domain/catalog';
import { getDocument } from '@/domain/ledger';
import type { Ctx, Id } from '@/domain/platform/types';
import { getSale } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { correctionFor, transferRights } from '../correction';
import { CorrectionForm } from './CorrectionForm';
import { SaleCorrectForm } from './SaleCorrectForm';

const TITLES = { purchase: 'receiving.ui.doc.purchaseTitle', receipt: 'receiving.ui.doc.receiptTitle', transfer: 'movement.doc.correctTitle' } as const;

/**
 * /doc/[id]/correct (§7): админ после приёмки — закупка или приёмка с обязательной причиной; отгрузка и возврат на склад — отправитель
 * или админ до приёмки (причина по желанию), после приёмки — только админ с причиной.
 */
export default async function CorrectPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const result = await getDocument(ctx, { id });
  if (!result.ok) {
    if (result.error.code === 'FORBIDDEN') return <NoAccess />;
    notFound();
  }
  const doc = result.data;
  if (doc.type === 'sale') return <SaleCorrection ctx={ctx} documentId={doc.id} />;
  const kind = correctionFor(ctx, doc);
  if (!kind) {
    if (ctx.actor.role !== 'admin') return <NoAccess />;
    notFound();
  }
  const reasonRequired = kind !== 'transfer' || transferRights(ctx, doc).accepted;
  const settings = await getSettings();
  const rows = doc.lines.map((l) => ({ lineId: l.id, productName: l.productName, unit: l.unit, qty: l.qty ?? 0, price: l.pricePerUnit ?? null,
    pieces: l.pieces ?? null }));
  return (
    <Screen titleKey={TITLES[kind]} titleValues={{ number: doc.number }}
      backHref={`/doc/${doc.id}`}>
      <CorrectionForm documentId={doc.id} revision={doc.revision} kind={kind} rows={rows} currencySymbol={settings.currencySymbol}
        reasonRequired={reasonRequired} />
    </Screen>
  );
}

/** Отгрузка покупателю (ревью 08 №4): исправляет после приёмки тот, у кого «Исправить» (`sale.correct`); статус и права решает домен. */
async function SaleCorrection({ ctx, documentId }: { ctx: Ctx; documentId: Id }) {
  const sale = await getSale(ctx, { documentId });
  if (!sale.ok || !sale.data.actions.correct) return <NoAccess />;
  return <SaleCorrectForm sale={sale.data} />;
}
