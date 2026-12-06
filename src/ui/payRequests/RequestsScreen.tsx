import { listLocations, listSuppliers } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listPaymentRequests, listRequestEntities } from '@/domain/payables';
import type { Ctx } from '@/domain/platform/types';
import { NoAccess } from '@/ui/kit/NoAccess';
import { CreateRequestForm } from './CreateRequestForm';
import { RequestList } from './RequestList';

/** Содержимое экранов заявок (сеть, банк ИП, точка, закупщик): форма создания (если можно) и список в области читателя. */
export async function RequestsBody({ ctx, locationId }: { ctx: Ctx; locationId?: string | null }) {
  const list = await listPaymentRequests(ctx);
  if (!list.ok) return <NoAccess />;
  const canCreate = can(ctx.actor, 'payment_request.create', { locationId: locationId ?? undefined, authorUserId: ctx.actor.userId });
  let form: React.ReactNode = null;
  if (canCreate) {
    const [entities, locations, suppliers] = await Promise.all([listRequestEntities(ctx), listLocations(ctx, { activeOnly: true }), listSuppliers(ctx, { activeOnly: true })]);
    const opt = <T extends { id: string; name: string }>(r: { ok: boolean; data?: T[] }) => (r.ok && r.data ? r.data.map((x) => ({ value: x.id, label: x.name })) : []);
    form = <CreateRequestForm entities={opt(entities)} locations={opt(locations)} suppliers={opt(suppliers)} lockedLocationId={locationId} />;
  }
  return <div className="flex flex-col gap-4">{form}<RequestList rows={list.data} ctx={ctx} /></div>;
}
