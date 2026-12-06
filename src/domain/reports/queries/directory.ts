// Запросы справочников (таск 04): сотрудники, работники, точки, товары, поставщики, минимальные остатки.
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { STOCK_LOCATION_TYPES } from '@/domain/catalog/types';
import { pinLocks } from '@/domain/identity/attempts';
import type { LocationType } from '@/domain/platform/types';
import { contains, iso, num, sqlReport, str, where } from './sql';

export const usersQuery = sqlReport({
  base: ({ filters: f }) => sql`
    SELECT u.id::text AS row_id, u.full_name AS sort_key, u.full_name, u.login::text AS login, u.role, l.name AS location,
      u.locale, u.is_active, u.must_change_password, u.created_at
    FROM users u LEFT JOIN locations l ON l.id = u.location_id
    ${where([
      str(f.location) && sql`u.location_id = ${f.location}`,
      str(f.role) && sql`u.role = ${f.role}`,
      str(f.search) && sql`(u.full_name ILIKE ${contains(String(f.search))} OR u.login::text ILIKE ${contains(String(f.search))})`,
    ])}`,
  toRow: (r) => ({ id: r.row_id, fullName: r.full_name, login: r.login, role: r.role, location: r.location ?? null, locale: r.locale,
    active: r.is_active, mustChangePassword: r.must_change_password, createdAt: iso(r.created_at) }),
});

export const workersQuery = sqlReport({
  base: ({ filters: f }) => sql`
    SELECT w.id::text AS row_id, w.full_name AS sort_key, w.full_name, l.name AS location, w.location_id::text AS location_id, w.is_active
    FROM workers w JOIN locations l ON l.id = w.location_id
    ${where([
      str(f.location) && sql`w.location_id = ${f.location}`,
      str(f.search) && sql`w.full_name ILIKE ${contains(String(f.search))}`,
    ])}`,
  toRow: (r) => ({ id: r.row_id, fullName: r.full_name, location: r.location, locationId: r.location_id, active: r.is_active, pinLockedUntil: null }),
  enrich: async (rows, { ctx }) => {
    const locks = await pinLocks(getDb(), { workerIds: rows.map((r) => String(r.id)), now: ctx.now });
    return rows.map((r) => ({ ...r, pinLockedUntil: iso(locks.get(String(r.id)) ?? null) }));
  },
});

export const locationsQuery = sqlReport({
  base: ({ filters: f }) => sql`
    SELECT id::text AS row_id, name AS sort_key, name, type, cex_kind, is_active, is_placeholder_name FROM locations
    ${where([str(f.search) && sql`name ILIKE ${contains(String(f.search))}`])}`,
  toRow: (r) => ({ id: r.row_id, name: r.name, type: r.type, cexKind: r.cex_kind ?? null, tracksStock: STOCK_LOCATION_TYPES.includes(r.type as LocationType),
    active: r.is_active, placeholder: r.is_placeholder_name }),
});

const packText = (packs: unknown) =>
  (Array.isArray(packs) ? packs : []).map((p: { name: string; factor: number }) => `${p.name} ${p.factor}`).join(', ') || null;

export const productsQuery = sqlReport({
  base: ({ filters: f }) => sql`
    SELECT p.id::text AS row_id, p.name AS sort_key, p.name, p.group_name, p.base_unit, p.pack_units, p.is_meat, p.has_pieces,
      l.name AS supply_location, p.is_active, p.needs_review
    FROM products p LEFT JOIN locations l ON l.id = p.supply_location_id
    ${where([
      f.review === true && sql`p.needs_review`,
      str(f.search) && sql`p.name ILIKE ${contains(String(f.search))}`,
    ])}`,
  toRow: (r) => ({ id: r.row_id, name: r.name, group: r.group_name ?? null, unit: r.base_unit, packUnits: packText(r.pack_units),
    isMeat: r.is_meat, hasPieces: r.has_pieces, supplyLocation: r.supply_location ?? null, active: r.is_active, needsReview: r.needs_review }),
});

export const suppliersQuery = sqlReport({
  base: ({ filters: f }) => sql`
    SELECT id::text AS row_id, name AS sort_key, name, phone, note, is_active, needs_review FROM suppliers
    ${where([
      f.review === true && sql`needs_review`,
      str(f.search) && sql`(name ILIKE ${contains(String(f.search))} OR phone ILIKE ${contains(String(f.search))})`,
    ])}`,
  toRow: (r) => ({ id: r.row_id, name: r.name, phone: r.phone ?? null, note: r.note ?? null, active: r.is_active, needsReview: r.needs_review }),
});

export const minStockQuery = sqlReport({
  base: ({ filters: f }) => sql`
    SELECT ms.product_id::text || ':' || ms.location_id::text AS row_id, p.name AS sort_key, p.name AS product, l.name AS location,
      ms.product_id::text AS product_id, ms.location_id::text AS location_id, p.base_unit, ms.min_qty,
      COALESCE((SELECT SUM(sm.qty_delta) FROM stock_movements sm WHERE sm.location_id = ms.location_id AND sm.product_id = ms.product_id), 0) AS current
    FROM min_stock ms JOIN products p ON p.id = ms.product_id JOIN locations l ON l.id = ms.location_id
    ${where([
      str(f.location) && sql`ms.location_id = ${f.location}`,
      str(f.product) && sql`ms.product_id = ${f.product}`,
    ])}`,
  toRow: (r) => {
    const minQty = num(r.min_qty) ?? 0;
    const current = num(r.current) ?? 0;
    return { id: r.row_id, productId: r.product_id, locationId: r.location_id, product: r.product, location: r.location, unit: r.base_unit,
      minQty, current, belowMin: current < minQty };
  },
});
