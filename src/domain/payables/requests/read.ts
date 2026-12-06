// Чтение заявок на оплату и платёжный календарь (M-52). Область: учредитель и гл. бухгалтер — все; бух. по ИП — свои ИП; управляющий — своя точка и свои; закупщик — свои.
import { and, asc, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { expenseArticles, legalEntities, locations, paymentRequests, supplierDebtEntries, users } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { approvalState, businessDateOf } from '@/domain/money';
import { err, ok, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { CALENDAR_DAYS, type CalendarDay, type PaymentAllocation, type PaymentCalendar, type PaymentRequestAllocationRow, type PaymentRequestRow, type PaymentRequestStatus } from './types';

const MS_DAY = 86_400_000;
const addDays = (date: string, days: number): string => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * MS_DAY).toISOString().slice(0, 10);

/** Условие области читателя; null — без ограничения, 'none' — ничего не видит. */
export function requestScope(actor: Ctx['actor']): SQL | null | 'none' {
  if (actor.role === 'admin' || actor.role === 'chief_accountant') return null;
  const own = eq(paymentRequests.authorUserId, actor.userId);
  if (actor.role === 'ip_accountant') return (actor.legalEntityIds ?? []).length > 0 ? inArray(paymentRequests.legalEntityId, [...(actor.legalEntityIds ?? [])]) : 'none';
  if (actor.role === 'point_manager') return actor.locationId ? (or(own, eq(paymentRequests.locationId, actor.locationId)) as SQL) : own;
  if (actor.role === 'purchaser') return own;
  return 'none';
}

async function load(tx: Tx, ctx: Ctx, where: SQL | undefined, today: string, order: 'due' | 'new'): Promise<PaymentRequestRow[]> {
  const scope = requestScope(ctx.actor);
  if (scope === 'none') return [];
  const rows = await tx.select({ r: paymentRequests, entity: legalEntities.name, location: locations.name, author: users.fullName }).from(paymentRequests)
    .innerJoin(legalEntities, eq(legalEntities.id, paymentRequests.legalEntityId)).leftJoin(locations, eq(locations.id, paymentRequests.locationId))
    .innerJoin(users, eq(users.id, paymentRequests.authorUserId)).where(and(where, scope ?? undefined))
    .orderBy(order === 'due' ? asc(paymentRequests.dueDate) : desc(paymentRequests.createdAt), asc(paymentRequests.number)).limit(500);
  const states = await approvalState(tx, 'payment_request', rows.map((x) => x.r.id));
  const invoices = await allocationInvoices(tx, rows.flatMap((x) => allocationsOf(x.r.allocations)));
  return rows.map(({ r, entity, location, author }) => {
    const st = states.get(r.id);
    const open = r.status === 'submitted' || r.status === 'checked';
    return { id: r.id, number: r.number, status: r.status, supplierId: r.supplierId, payeeName: r.payeeName, payeeInn: r.payeeInn, amount: r.amount, legalEntityId: r.legalEntityId,
      legalEntityName: entity, locationId: r.locationId, locationName: location, purpose: r.purpose, dueDate: r.dueDate, invoiceFileId: r.invoiceFileId, authorUserId: r.authorUserId,
      authorName: author, createdAt: r.createdAt.toISOString(), sentAt: r.sentAt?.toISOString() ?? null,
      overdue: (r.status === 'approved' || r.status === 'sent') && r.dueDate < today, nextStep: open ? ((st?.next as 'check' | 'approve' | null) ?? null) : null, steps: st?.plan.length ?? 0,
      roleVacant: st?.roleVacant ?? false,
      allocations: allocationsOf(r.allocations).map((a) => ({ ...a, invoiceNumber: invoices.get(a.invoiceEntryId)?.invoiceNumber ?? null, businessDate: invoices.get(a.invoiceEntryId)?.businessDate ?? '' })) };
  });
}

const allocationsOf = (raw: unknown): PaymentAllocation[] => (Array.isArray(raw) ? (raw as PaymentAllocation[]) : []);

/** Номер и дата накладных, на которые заявка распределена (запись-накладная долга; показывается тому, кто видит саму заявку). */
async function allocationInvoices(tx: Tx, allocations: PaymentAllocation[]): Promise<Map<string, Pick<PaymentRequestAllocationRow, 'invoiceNumber' | 'businessDate'>>> {
  if (allocations.length === 0) return new Map();
  const rows = await tx.select({ id: supplierDebtEntries.id, invoiceNumber: supplierDebtEntries.invoiceNumber, businessDate: supplierDebtEntries.businessDate })
    .from(supplierDebtEntries).where(inArray(supplierDebtEntries.id, allocations.map((a) => a.invoiceEntryId)));
  return new Map(rows.map((r) => [r.id, { invoiceNumber: r.invoiceNumber, businessDate: r.businessDate }]));
}

const listSchema = z.object({ statuses: z.array(z.enum(['submitted', 'checked', 'approved', 'sent', 'paid', 'rejected', 'returned', 'cancelled'])).optional() });

/** Список заявок в области читателя; просроченные утверждённые помечены `overdue`. */
export async function listPaymentRequests(ctx: Ctx, input: z.input<typeof listSchema> = {}): Promise<Result<PaymentRequestRow[]>> {
  const parsed = listSchema.safeParse(input);
  if (!parsed.success) return err('VALIDATION');
  if (requestScope(ctx.actor) === 'none') return err('FORBIDDEN');
  const statuses = parsed.data.statuses as PaymentRequestStatus[] | undefined;
  return withTx(async (tx) => ok(await load(tx, ctx, statuses ? inArray(paymentRequests.status, statuses) : undefined, await businessDateOf(tx, ctx.now), 'new')));
}

/** Заявки, которые ждут действия этого человека: шаг утверждения (гл. бухгалтер, учредитель) или «отправить в банк» (бух. по ИП, гл. бухгалтер). Не свои для шагов утверждения. */
export async function waitingRequests(tx: Tx, ctx: Ctx): Promise<{ decide: PaymentRequestRow[]; pay: PaymentRequestRow[] }> {
  const today = await businessDateOf(tx, ctx.now);
  const rows = await load(tx, ctx, inArray(paymentRequests.status, ['submitted', 'checked', 'approved']), today, 'due');
  const decide = rows.filter((r) => r.nextStep !== null && r.authorUserId !== ctx.actor.userId
    && can(ctx.actor, r.nextStep === 'check' ? 'approval.check' : 'approval.final', { authorUserId: r.authorUserId }));
  const pay = rows.filter((r) => r.status === 'approved' && can(ctx.actor, 'payment_request.mark_sent', { legalEntityId: r.legalEntityId }));
  return { decide, pay };
}

/** Платёжный календарь (M-52): утверждённые и отправленные неоплаченные заявки на 14 дней по сроку; просроченные — отдельно сверху. Видят учредитель, гл. бухгалтер и бух. по ИП (свои ИП). */
export async function getPaymentCalendar(ctx: Ctx): Promise<Result<PaymentCalendar>> {
  if (!['admin', 'chief_accountant', 'ip_accountant'].includes(ctx.actor.role)) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const today = await businessDateOf(tx, ctx.now);
    const last = addDays(today, CALENDAR_DAYS - 1);
    const rows = await load(tx, ctx, inArray(paymentRequests.status, ['approved', 'sent']), today, 'due');
    const overdue = rows.filter((r) => r.dueDate < today);
    const days: CalendarDay[] = Array.from({ length: CALENDAR_DAYS }, (_, i) => {
      const date = addDays(today, i);
      const items = rows.filter((r) => r.dueDate === date);
      return { date, total: items.reduce((s, r) => s + r.amount, 0), items };
    });
    const inWindow = rows.filter((r) => r.dueDate >= today && r.dueDate <= last);
    return ok({ today, overdue, overdueTotal: overdue.reduce((s, r) => s + r.amount, 0), days, total: inWindow.reduce((s, r) => s + r.amount, 0) + overdue.reduce((s, r) => s + r.amount, 0) });
  });
}

/** ИП для формы заявки: любой, кто может создать заявку, выбирает из всех действующих ИП (справочник денег ему закрыт, у закупщика и управляющего он пуст). */
export async function listRequestEntities(ctx: Ctx): Promise<Result<{ id: string; name: string }[]>> {
  if (!can(ctx.actor, 'payment_request.create', { authorUserId: ctx.actor.userId, locationId: ctx.actor.locationId ?? undefined })) return err('FORBIDDEN');
  return ok(await getDb().select({ id: legalEntities.id, name: legalEntities.name }).from(legalEntities).where(eq(legalEntities.isActive, true)).orderBy(asc(legalEntities.name)));
}

/** Статьи расходов для формы заявки: активные; закупщику справочник денег закрыт, поэтому список открыт тому же кругу, что создаёт заявку (как `listRequestEntities`). */
export async function listRequestArticles(ctx: Ctx): Promise<Result<{ id: string; name: string; systemCode: string | null }[]>> {
  if (!can(ctx.actor, 'payment_request.create', { authorUserId: ctx.actor.userId, locationId: ctx.actor.locationId ?? undefined })) return err('FORBIDDEN');
  return ok(await getDb().select({ id: expenseArticles.id, name: expenseArticles.name, systemCode: expenseArticles.systemCode }).from(expenseArticles).where(eq(expenseArticles.isActive, true)).orderBy(asc(expenseArticles.name)));
}

/** Файл-счёт заявки читает тот, кто видит саму заявку (та же область, что `requestScope`): утверждающий должен видеть, что утверждает. */
export async function canSeeRequestFile(ctx: Ctx, fileId: string): Promise<boolean> {
  const scope = requestScope(ctx.actor);
  if (scope === 'none') return false;
  const rows = await getDb().select({ id: paymentRequests.id }).from(paymentRequests)
    .where(scope ? and(eq(paymentRequests.invoiceFileId, fileId), scope) : eq(paymentRequests.invoiceFileId, fileId)).limit(1);
  return rows.length > 0;
}
