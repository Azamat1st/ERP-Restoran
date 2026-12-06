import { notFound } from 'next/navigation';
import { getCustomer } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { CustomerForm } from '../../CustomerForm';

/** «Изменить» реквизиты покупателя; каждое изменение пишется в журнал изменений справочников. */
export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const res = await getCustomer(ctx, { id: (await params).id });
  if (!res.ok) return res.error.code === 'FORBIDDEN' ? <NoAccess /> : notFound();
  return <CustomerForm customer={res.data} backHref={`/a/customers/${res.data.id}`} />;
}
