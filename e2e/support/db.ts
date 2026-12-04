import pg from 'pg';

const DISPOSABLE_DB = /_e2e$/;

/** Очищает базу erp_e2e между сценариями (TRUNCATE всех таблиц и сброс последовательностей). Только *_e2e. */
export async function resetE2eDb(): Promise<void> {
  const url = process.env.DATABASE_URL_E2E;
  if (!url) throw new Error('Не задан ключ окружения DATABASE_URL_E2E');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ name: string }>('select current_database() as name');
    if (!DISPOSABLE_DB.test(rows[0].name)) throw new Error(`resetE2eDb отказался чистить базу «${rows[0].name}»`);
    const tables = await client.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public'");
    if (tables.rows.length > 0) {
      await client.query(`TRUNCATE ${tables.rows.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
    }
    const sequences = await client.query<{ name: string }>(
      "select sequence_name as name from information_schema.sequences where sequence_schema = 'public'",
    );
    for (const s of sequences.rows) await client.query(`ALTER SEQUENCE "${s.name}" RESTART`);
  } finally {
    await client.end();
  }
}
