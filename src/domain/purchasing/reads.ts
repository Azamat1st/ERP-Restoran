// Чтение для экранов закупщика: главная, данные формы (офлайн-кэш), история цен, текст заказа поставщику (§8, §13, §15).
import { localDaySql, localDayTextSql } from '@/domain/platform/businessDaySql';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { listMyExplanationRequests } from '@/domain/alerts';
import { getSettings, listLocations, listProducts, listSuppliers, translator } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { err, ok, validationError, withTx } from '@/domain/platform';
import { advanceSnapshotIn } from '@/domain/payables';
import type { Ctx, DocStatus, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { priceRefs } from './refs';
import { purchaserTaskSql } from './taskSql';
import { queryTasks } from './tasks';
import { FREQUENT_PRODUCTS, type PurchaseBootstrap, type PurchaserHome, type PurchaseLineInput } from './types';

type Rows = { rows: Record<string, unknown>[] };
const RECENT = 5;
const HISTORY_LIMIT = 500;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const run = async (q: ReturnType<typeof sql>) => ((await getDb().execute(q)) as unknown as Rows).rows;
const purchaserOnly = (ctx: Ctx) => can(ctx.actor, 'purchase.create');

/** Главная закупщика: «Спросили: …», задачи, «В пути: N», последние закупки. */
export async function getPurchaserHome(ctx: Ctx): Promise<Result<PurchaserHome>> {
  if (!purchaserOnly(ctx)) return err('FORBIDDEN');
  const asked = await listMyExplanationRequests(ctx);
  const me = ctx.actor.userId;
  const [count] = await run(sql`SELECT count(*)::int AS n FROM documents WHERE type = 'purchase' AND author_user_id = ${me}::uuid AND status IN ('ordered', 'in_transit')`);
  const [mine] = await run(sql`SELECT count(*)::int AS n FROM purchase_tasks WHERE ${purchaserTaskSql(sql`${me}::uuid`)}`);
  const recent = await run(sql`SELECT d.id::text AS id, d.number, d.status, s.name AS supplier, d.created_at FROM documents d
    LEFT JOIN suppliers s ON s.id = d.supplier_id WHERE d.type = 'purchase' AND d.author_user_id = ${me}::uuid ORDER BY d.created_at DESC LIMIT ${RECENT}`);
  return ok({
    explanationsRequested: asked.ok ? asked.data.filter((a) => a.status === 'waiting_explanation') : [],
    tasks: await queryTasks(['open', 'in_progress'], { meId: me }), myTaskCount: Number(mine?.n ?? 0), inTransitCount: Number(count?.n ?? 0),
    recent: recent.map((r) => ({ documentId: String(r.id), number: Number(r.number), status: r.status as DocStatus, supplierName: String(r.supplier ?? ''),
      createdAt: new Date(r.created_at as string).toISOString() })),
  });
}

async function lastBySupplier(me: Id): Promise<Record<Id, PurchaseLineInput[]>> {
  const rows = await run(sql`WITH last AS (SELECT DISTINCT ON (d.supplier_id) d.id, d.supplier_id, d.current_revision FROM documents d
      WHERE d.type = 'purchase' AND d.status <> 'cancelled' AND d.author_user_id = ${me}::uuid AND d.supplier_id IS NOT NULL
      ORDER BY d.supplier_id, d.created_at DESC)
    SELECT last.supplier_id::text AS supplier_id, dl.product_id::text AS product_id, dl.qty::float8 AS qty, dl.entered_qty::float8 AS entered_qty,
      dl.entered_unit, dl.pieces, dl.price_per_unit::float8 AS price
    FROM last JOIN document_lines dl ON dl.document_id = last.id AND dl.revision = last.current_revision ORDER BY last.supplier_id, dl.line_no`);
  const out: Record<Id, PurchaseLineInput[]> = {};
  for (const r of rows) {
    (out[String(r.supplier_id)] ??= []).push({ productId: String(r.product_id), qty: n(r.entered_qty) ?? Number(r.qty),
      unit: (r.entered_unit as string | null) ?? null, pieces: n(r.pieces), pricePerUnit: n(r.price) });
  }
  return out;
}

/** Данные формы закупки (кэшируются для работы без сети): справочники, задачи, цены, 8 частых, прошлая закупка по поставщику. */
export async function getPurchaseBootstrap(ctx: Ctx): Promise<Result<PurchaseBootstrap>> {
  if (!purchaserOnly(ctx)) return err('FORBIDDEN');
  const [settings, products, suppliers, locations] = await Promise.all([getSettings(), listProducts(ctx, { activeOnly: true }),
    listSuppliers(ctx, { activeOnly: true }), listLocations(ctx, { activeOnly: true })]);
  if (!products.ok || !suppliers.ok || !locations.ok) return err('FORBIDDEN');
  const refs = await withTx((tx) => priceRefs(tx, { productIds: products.data.map((p) => p.id), now: ctx.now, thresholds: settings.thresholds, timezone: settings.timezone }));
  const frequent = await run(sql`SELECT dl.product_id::text AS id FROM documents d
    JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
    WHERE d.type = 'purchase' AND d.status <> 'cancelled' AND d.author_user_id = ${ctx.actor.userId}::uuid
    GROUP BY dl.product_id ORDER BY count(*) DESC, max(d.created_at) DESC LIMIT ${FREQUENT_PRODUCTS}`);
  const active = new Set(products.data.map((p) => p.id));
  const advance = await withTx((tx) => advanceSnapshotIn(tx, ctx));
  const legalEntities = (await run(sql`SELECT id::text AS id, name FROM legal_entities WHERE is_active ORDER BY name`)).map((r) => ({ id: String(r.id), name: String(r.name) }));
  return ok({ advance, legalEntities, generatedAt: ctx.now.toISOString(), products: products.data, suppliers: suppliers.data, locations: locations.data,
    openTasks: await queryTasks(['open', 'in_progress'], { meId: ctx.actor.userId, hideAssignedToOthers: true }), priceRefs: refs, frequentProductIds: frequent.map((r) => String(r.id)).filter((id) => active.has(id)),
    lastBySupplier: await lastBySupplier(ctx.actor.userId), thresholds: settings.thresholds, currencySymbol: settings.currencySymbol });
}

const historySchema = z.object({ productId: z.uuid(), supplierId: z.uuid().optional(),
  from: z.string().regex(LOCAL_DATE).optional(), to: z.string().regex(LOCAL_DATE).optional() });

/** История цен товара: дата, поставщик, цена за единицу — новые сверху (история 43). */
export async function getPriceHistory(ctx: Ctx, input: { productId: Id; supplierId?: Id; from?: LocalDate; to?: LocalDate }):
  Promise<Result<{ date: LocalDate; supplierName: string; price: Money; documentId: Id; number: number }[]>> {
  if (!purchaserOnly(ctx)) return err('FORBIDDEN');
  const parsed = historySchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { productId, supplierId, from, to } = parsed.data;
  const tz = (await getSettings()).timezone;
  const day = localDaySql(sql`d.created_at`, tz);
  const rows = await run(sql`SELECT ${localDayTextSql(sql`d.created_at`, tz)} AS date, s.name AS supplier, dl.price_per_unit::float8 AS price,
      d.id::text AS id, d.number
    FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision LEFT JOIN suppliers s ON s.id = d.supplier_id
    WHERE d.type = 'purchase' AND d.status <> 'cancelled' AND dl.price_per_unit IS NOT NULL AND dl.product_id = ${productId}::uuid
      ${supplierId ? sql`AND d.supplier_id = ${supplierId}::uuid` : sql``} ${from ? sql`AND ${day} >= ${from}::date` : sql``}
      ${to ? sql`AND ${day} <= ${to}::date` : sql``}
    ORDER BY d.created_at DESC, dl.line_no LIMIT ${HISTORY_LIMIT}`);
  return ok(rows.map((r) => ({ date: String(r.date), supplierName: String(r.supplier ?? ''), price: Number(r.price), documentId: String(r.id), number: Number(r.number) })));
}

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_m, k: string) => values[k] ?? '');

/** Текст заказа поставщику на языке закупщика (§8): «Заказ № 214 · Молочный двор», доставка, строки. */
export async function shareText(ctx: Ctx, input: { documentId: Id }): Promise<Result<{ text: string }>> {
  if (!purchaserOnly(ctx)) return err('FORBIDDEN');
  const parsed = z.object({ documentId: z.uuid() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const [doc] = await run(sql`SELECT d.number, d.kind, d.author_user_id::text AS author, d.delivery_date::text AS delivery_date, d.delivery_note,
      d.current_revision, s.name AS supplier, l.name AS to_name
    FROM documents d LEFT JOIN suppliers s ON s.id = d.supplier_id LEFT JOIN locations l ON l.id = coalesce(d.to_location_id, d.location_id)
    WHERE d.id = ${parsed.data.documentId}::uuid AND d.type = 'purchase'`);
  if (!doc || doc.kind !== 'supplier_order') return err('NOT_FOUND');
  if (doc.author !== ctx.actor.userId && ctx.actor.role !== 'admin') return err('FORBIDDEN');
  const lines = await run(sql`SELECT p.name, p.base_unit, dl.qty::float8 AS qty FROM document_lines dl JOIN products p ON p.id = dl.product_id
    WHERE dl.document_id = ${parsed.data.documentId}::uuid AND dl.revision = ${Number(doc.current_revision)} ORDER BY dl.line_no`);
  const locale = ctx.actor.locale;
  const t = await translator(locale);
  const fmt = new Intl.NumberFormat(locale === 'uz' ? 'uz-Latn-UZ' : 'ru-RU', { maximumFractionDigits: 3 });
  const [, mm, dd] = String(doc.delivery_date ?? '').split('-');
  const text = [
    fill(t('purchasing.share.title'), { number: String(doc.number), supplier: String(doc.supplier ?? '') }),
    fill(t('purchasing.share.delivery'), { date: dd ? `${dd}.${mm}` : '', note: doc.delivery_note ? `, ${doc.delivery_note}` : '', to: String(doc.to_name ?? '') }),
    ...lines.map((l) => fill(t('purchasing.share.line'), { product: String(l.name), qty: fmt.format(Number(l.qty)), unit: t(`common.unit.${l.base_unit}`) })),
  ].join('\n');
  return ok({ text });
}
