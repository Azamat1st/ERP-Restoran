import { can } from '@/domain/identity/permissions';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { CustomerForm } from '../CustomerForm';

/** Новый покупатель: название, ИНН, телефон, срок оплаты (по умолчанию 7 дней). */
export default async function NewCustomerPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (!can(ctx.actor, 'sales.customers.manage')) return <NoAccess />;
  return <CustomerForm customer={null} backHref="/a/customers" />;
}
