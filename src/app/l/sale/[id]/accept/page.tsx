import { notFound, redirect } from 'next/navigation';
import { getSale } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { AcceptForm } from './AcceptForm';

/** Приёмка покупателя по факту (решение 19 части A2B): принятое подставлено отгруженным, дата, фото подписанной накладной. */
export default async function AcceptSalePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const sale = await getSale(ctx, { documentId: id });
  if (!sale.ok) {
    if (sale.error.code === 'NOT_FOUND' || sale.error.code === 'VALIDATION') notFound();
    return <NoAccess />;
  }
  // Уже принятая или отменённая отгрузка — на карточку документа; принимает только точка-источник (и учредитель «за точку»).
  if (sale.data.status !== 'in_transit') redirect(`/doc/${id}`);
  if (!sale.data.actions.accept) return <NoAccess />;
  return <AcceptForm sale={sale.data} />;
}
