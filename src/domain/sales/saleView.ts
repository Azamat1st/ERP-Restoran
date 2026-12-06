// Чтение отгрузки покупателю для карточки и экрана приёмки (решение 19 части A2B): отгружено и принято, цены по `seesMoney`,
// разрешённые действия, долг по `sales.debts.view`.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog';
import type { PackUnit } from '@/domain/catalog/types';
import { can } from '@/domain/identity/permissions';
import { canSee, seesMoney } from '@/domain/ledger/access';
import { err, localDateIn, ok, validationError } from '@/domain/platform';
import type { BaseUnit, Ctx, Id, Money, Result } from '@/domain/platform/types';
import { saleDebtOf } from './debts';
import type { SaleLine, SaleView } from './types';

type Head = { id: string; number: number; status: SaleView['status']; current_revision: number; location_id: string; location: string;
  from_location_id: string | null; to_location_id: string | null; author_user_id: string; customer_id: string; customer: string; inn: string | null;
  created_at: Date | string; carrier_text: string | null; reason_text: string | null; accepted_on: string | null };
type LineRow = { revision: number; product_id: string; name: string; base_unit: BaseUnit; qty: number; price: string | number | null;
  pack_units: PackUnit[] | null; has_pieces: boolean };

const ACCEPTED = ['received', 'received_with_discrepancy'];

export async function getSale(ctx: Ctx, input: { documentId: Id }): Promise<Result<SaleView>> {
  const parsed = z.object({ documentId: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const db = getDb();
  const head = (await db.execute(sql`SELECT d.id::text, d.number, d.status, d.current_revision, d.location_id::text, l.name AS location,
      d.from_location_id::text, d.to_location_id::text, d.author_user_id::text, d.customer_id::text, c.name AS customer, c.inn, d.created_at,
      d.carrier_text, d.reason_text,
      (SELECT sv_e.data->>'acceptedOn' FROM document_events sv_e WHERE sv_e.document_id = d.id AND sv_e.kind = 'revised'
        AND sv_e.data ? 'acceptedOn' ORDER BY sv_e.id LIMIT 1) AS accepted_on
    FROM documents d JOIN locations l ON l.id = d.location_id JOIN customers c ON c.id = d.customer_id
    WHERE d.id = ${parsed.data.documentId}::uuid AND d.type = 'sale'`)).rows[0] as Head | undefined;
  if (!head) return err('NOT_FOUND');
  const visible = canSee(ctx.actor, { type: 'sale', authorUserId: head.author_user_id, locationId: head.location_id, fromLocationId: head.from_location_id,
    toLocationId: head.to_location_id });
  if (!visible) return err('FORBIDDEN');
  const rows = (await db.execute(sql`SELECT dl.revision, dl.product_id::text, p.name, p.base_unit, dl.qty::float8 AS qty, dl.price_per_unit AS price,
      p.pack_units, p.has_pieces
    FROM document_lines dl JOIN products p ON p.id = dl.product_id
    WHERE dl.document_id = ${head.id}::uuid AND dl.revision IN (1, ${head.current_revision}) ORDER BY dl.revision, dl.line_no`)).rows as LineRow[];
  const money = seesMoney(ctx.actor);
  const accepted = ACCEPTED.includes(head.status) || (head.status === 'cancelled' && head.current_revision > 1);
  const current = rows.filter((r) => r.revision === head.current_revision);
  const lines: SaleLine[] = rows.filter((r) => r.revision === 1).map((r) => {
    const now = current.find((x) => x.product_id === r.product_id);
    const price: Money | null = r.price === null ? null : Number(r.price);
    const counted = accepted ? (now?.qty ?? 0) : r.qty;
    return { productId: r.product_id, productName: r.name, unit: r.base_unit, shipped: r.qty, accepted: accepted ? (now?.qty ?? 0) : null,
      price: money ? price : null, sum: money && price !== null ? Math.round(counted * price) : null,
      packUnits: r.pack_units ?? [], hasPieces: r.has_pieces };
  });
  const { timezone } = await getSettings();
  const inLoc = { locationId: head.location_id };
  const debt = can(ctx.actor, 'sales.debts.view') ? await db.transaction((tx) => saleDebtOf(tx, head.id)) : null;
  return ok({
    id: head.id, number: Number(head.number), status: head.status, revision: head.current_revision,
    location: { id: head.location_id, name: head.location }, customer: { id: head.customer_id, name: head.customer, inn: head.inn },
    createdAt: new Date(head.created_at).toISOString(), shippedOn: localDateIn(new Date(head.created_at), timezone), acceptedOn: head.accepted_on,
    today: localDateIn(ctx.now, timezone), carrierText: head.carrier_text, note: head.reason_text, lines,
    total: money ? lines.reduce((a, l) => a + (l.sum ?? 0), 0) : null, debt,
    actions: {
      accept: head.status === 'in_transit' && can(ctx.actor, 'sale.accept', inLoc),
      correct: ACCEPTED.includes(head.status) && can(ctx.actor, 'sale.correct'),
      cancel: head.status === 'in_transit' ? can(ctx.actor, 'sale.create', inLoc) : ACCEPTED.includes(head.status) && ctx.actor.role === 'admin',
    },
  });
}
