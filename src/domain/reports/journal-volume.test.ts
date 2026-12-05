// История 85, §17: журнал за год быстрый. Объём года (~55 тыс. документов, ~550 тыс. строк, ~600 тыс. движений) пишется один раз
// set-based SQL; для каждого фильтра журнала — план настоящего запроса первой страницы (EXPLAIN) и время ответа.
import { performance } from 'node:perf_hooks';
import { type SQL, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db/client';
import { DOC_TYPES } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { runReport } from './index';

const T0 = new Date('2026-12-05T06:00:00Z');
const YEAR_DOCUMENTS = 55_000;
const LINES_PER_DOCUMENT = 10;
/** Год в секундах / документов в году: документы ровно покрывают год до T0. */
const SECONDS_BETWEEN_DOCUMENTS = Math.floor((365 * 86_400) / YEAR_DOCUMENTS);
const PRODUCT_COPIES = 100;
const GENERATE_TIMEOUT_MS = 300_000;
/** Доказательство — план (индексы, без Seq Scan); время — грубая страховка от полного прохода года, с запасом на полный прогон набора. */
const FIRST_PAGE_BUDGET_MS = 5_000;
const PAGE_SIZE = 50;
/** Таблицы, полный проход которых запрещён (§17: «фильтры идут по индексам»). */
const BIG_TABLES = ['documents', 'document_lines', 'stock_movements'];
/** Индексы §17 документов и строк. */
const SECTION_17_INDEXES = ['documents_created_idx', 'documents_location_created_idx', 'documents_type_status_idx', 'document_lines_product_idx'];

let w: World;
const dialect = new PgDialect();

async function generateYear() {
  const db = getDb();
  // Товаров до 5 000 (§17): копии товаров мира, чтобы фильтр «Товар» был избирательным, как в жизни.
  await db.execute(sql`INSERT INTO products SELECT (jsonb_populate_record(NULL::products,
      to_jsonb(p) || jsonb_build_object('id', gen_random_uuid(), 'name', p.name || ' ' || g, 'name_norm', p.name_norm || ' ' || g))).*
    FROM products p, generate_series(1, ${PRODUCT_COPIES}::int) g`);
  const types = sql`ARRAY[${sql.join(DOC_TYPES.map((t) => sql`${t}`), sql`, `)}]::text[]`;
  await db.execute(sql`WITH u AS (SELECT array_agg(id ORDER BY id) a FROM users), l AS (SELECT array_agg(id ORDER BY id) a FROM locations)
    INSERT INTO documents (type, number, status, location_id, author_user_id, created_at, client_created_at, session_id, device_id, idempotency_key)
    SELECT (${types})[1 + g % cardinality(${types})], 1000000 + g, 'posted', l.a[1 + (g / 7) % cardinality(l.a)], u.a[1 + (g / 3) % cardinality(u.a)],
      ${T0.toISOString()}::timestamptz - make_interval(secs => g * ${SECONDS_BETWEEN_DOCUMENTS}::int),
      ${T0.toISOString()}::timestamptz - make_interval(secs => g * ${SECONDS_BETWEEN_DOCUMENTS}::int), (SELECT s.id FROM sessions s ORDER BY s.id LIMIT 1), 'volume', 'volume:' || g
    FROM generate_series(1, ${YEAR_DOCUMENTS}::int) g, u, l`);
  await db.execute(sql`WITH p AS (SELECT array_agg(id ORDER BY id) a FROM products)
    INSERT INTO document_lines (document_id, revision, line_no, product_id, qty, created_at)
    SELECT d.id, 1, n, p.a[1 + ((d.number::bigint * ${LINES_PER_DOCUMENT}::int + n) * 7919) % cardinality(p.a)], 1 + n % 5, d.created_at
    FROM documents d, generate_series(1, ${LINES_PER_DOCUMENT}::int) n, p WHERE d.device_id = 'volume'`);
  // Движение на каждую строку и второе плечо у каждой десятой строки (перемещения) — ~600 тыс.
  await db.execute(sql`INSERT INTO stock_movements (document_id, revision, location_id, product_id, qty_delta, at)
    SELECT dl.document_id, 1, d.location_id, dl.product_id, dl.qty, d.created_at FROM document_lines dl JOIN documents d ON d.id = dl.document_id
    CROSS JOIN generate_series(1, 2) leg WHERE d.device_id = 'volume' AND (leg = 1 OR dl.line_no = 1)`);
  await db.execute(sql`ANALYZE products, documents, document_lines, stock_movements`);
}

type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; Plans?: PlanNode[] };
const nodes = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(nodes)];

/** Первая страница журнала через runReport; SQL страницы перехватывается и разбирается EXPLAIN. */
async function firstPage(filters: Record<string, unknown>) {
  const db = getDb();
  const execute = db.execute.bind(db);
  const seen: SQL[] = [];
  const spy = vi.spyOn(db, 'execute').mockImplementation(((q: SQL) => { seen.push(q); return execute(q); }) as typeof db.execute);
  const started = performance.now();
  const r = await runReport(w.ctx.admin, { reportId: 'journal', filters });
  const ms = performance.now() - started;
  spy.mockRestore();
  if (!r.ok) throw new Error(JSON.stringify(r));
  const pageSql = seen.filter((q) => dialect.sqlToQuery(q).sql.includes('document_lines dl')).at(-1);
  if (!pageSql) throw new Error('запрос страницы журнала не перехвачен');
  const res = await execute(sql`EXPLAIN (FORMAT JSON) ${pageSql}`);
  const plan = nodes(((res.rows[0] as Record<string, unknown>)['QUERY PLAN'] as { Plan: PlanNode }[])[0].Plan);
  return { rows: r.data.rows, nextCursor: r.data.nextCursor, ms, plan };
}

beforeAll(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  await generateYear();
}, GENERATE_TIMEOUT_MS);

afterAll(async () => {
  await resetDb();
});

describe('журнал за год (история 85, §17)', () => {
  it('объём — порядка года', async () => {
    const res = await getDb().execute<{ docs: number; moves: number }>(sql`SELECT (SELECT count(*) FROM documents)::int AS docs,
      (SELECT count(*) FROM stock_movements)::int AS moves`);
    expect(res.rows[0].docs).toBeGreaterThanOrEqual(YEAR_DOCUMENTS);
    expect(res.rows[0].moves).toBeGreaterThan(600_000);
  });

  const cases: [string, () => Record<string, unknown>][] = [
    ['без фильтров', () => ({})],
    ['точка', () => ({ location: w.loc.rest1 })],
    ['товар', () => ({ product: w.products.rice })],
    ['сотрудник', () => ({ person: w.ctx.warehouse.actor.userId })],
    ['вид операции', () => ({ docType: 'transfer' })],
    ['интервал', () => ({ interval: { from: '2026-11-20T00:00:00+05:00', to: '2026-11-20T23:59:59+05:00' } })],
  ];

  it.each(cases)('%s: 50 строк по индексам §17, без полного прохода документов, строк и движений, быстро', async (_name, filters) => {
    const page = await firstPage(filters());
    const seqScans = page.plan.filter((n) => n['Node Type'] === 'Seq Scan' && BIG_TABLES.includes(n['Relation Name'] ?? ''));
    const indexes = page.plan.map((n) => n['Index Name']).filter((i): i is string => Boolean(i));
    expect(page.rows).toHaveLength(PAGE_SIZE);
    expect(page.nextCursor).not.toBeNull();
    expect(seqScans.map((n) => n['Relation Name'])).toEqual([]);
    expect(indexes.filter((i) => SECTION_17_INDEXES.includes(i))).not.toEqual([]);
    expect(page.ms).toBeLessThan(FIRST_PAGE_BUDGET_MS);
  });
});
