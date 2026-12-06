import { getSettings, listLocations, listSuppliers } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { getSupplierDebts, listPaymentRequests, listRequestArticles, listRequestEntities } from '@/domain/payables';
import type { Ctx } from '@/domain/platform/types';
import { NoAccess } from '@/ui/kit/NoAccess';
import { articleLabel } from '@/ui/money/articleName';
import { getTranslations } from 'next-intl/server';
import { CreateRequestForm } from './CreateRequestForm';
import { RequestList } from './RequestList';

/** Содержимое экранов заявок (сеть, банк ИП, точка, закупщик): форма создания (если можно) и список в области читателя. */
export async function RequestsBody({ ctx, locationId }: { ctx: Ctx; locationId?: string | null }) {
  const [list, tAll] = await Promise.all([listPaymentRequests(ctx), getTranslations()]);
  if (!list.ok) return <NoAccess />;
  const canCreate = can(ctx.actor, 'payment_request.create', { locationId: locationId ?? undefined, authorUserId: ctx.actor.userId });
  let form: React.ReactNode = null;
  if (canCreate) {
    const [entities, locations, suppliers, articles, debts, settings] = await Promise.all([listRequestEntities(ctx), listLocations(ctx, { activeOnly: true }), listSuppliers(ctx, { activeOnly: true }),
      listRequestArticles(ctx), getSupplierDebts(ctx), getSettings()]);
    const invoices = debts.ok ? debts.data.suppliers.flatMap((s) => s.invoices).map((i) => ({ entryId: i.entryId, supplierId: i.supplierId, legalEntityId: i.legalEntityId, invoiceNumber: i.invoiceNumber,
      businessDate: i.businessDate, remaining: i.remaining })) : [];
    const opt = <T extends { id: string; name: string }>(r: { ok: boolean; data?: T[] }) => (r.ok && r.data ? r.data.map((x) => ({ value: x.id, label: x.name })) : []);
    form = <CreateRequestForm entities={opt(entities)} locations={opt(locations)} suppliers={opt(suppliers)} articles={articles.ok ? articles.data.map((a) => ({ value: a.id, label: articleLabel(tAll, a) })) : []} invoices={invoices} currencySymbol={settings.currencySymbol} lockedLocationId={locationId} />;
  }
  return <div className="flex flex-col gap-4">{form}<RequestList rows={list.data} ctx={ctx} /></div>;
}
