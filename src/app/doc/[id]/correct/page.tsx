import { notFound } from 'next/navigation';
import { getSettings } from '@/domain/catalog';
import { getDocument } from '@/domain/ledger';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { correctionKind } from '../correction';
import { CorrectionForm } from './CorrectionForm';

/** /doc/[id]/correct — исправление админом после приёмки (§7): закупка или приёмка, с обязательной причиной. */
export default async function CorrectPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (ctx.actor.role !== 'admin') return <NoAccess />;
  const { id } = await params;
  const result = await getDocument(ctx, { id });
  if (!result.ok) {
    if (result.error.code === 'FORBIDDEN') return <NoAccess />;
    notFound();
  }
  const doc = result.data;
  const kind = correctionKind(doc);
  if (!kind) notFound();
  const settings = await getSettings();
  const rows = doc.lines.map((l) => ({ lineId: l.id, productName: l.productName, unit: l.unit, qty: l.qty ?? 0, price: l.pricePerUnit ?? null,
    pieces: l.pieces ?? null }));
  return (
    <Screen titleKey={kind === 'purchase' ? 'receiving.ui.doc.purchaseTitle' : 'receiving.ui.doc.receiptTitle'} titleValues={{ number: doc.number }}
      backHref={`/doc/${doc.id}`}>
      <CorrectionForm documentId={doc.id} revision={doc.revision} kind={kind} rows={rows} currencySymbol={settings.currencySymbol} />
    </Screen>
  );
}
