import pg from 'pg';

const DISPOSABLE_DB = /_e2e$/;

const WORKSPACE_KINDS = ['network', 'restaurant', 'market', 'warehouse', 'cex', 'purchasing', 'accounting', 'ip_bank', 'cash'];
/**
 * Знакомство с платформой (U.3.6) в базе erp_e2e считается пройденным у каждой новой учётки: иначе затемнение первого входа
 * перекрыло бы экран всем старым спекам. Это триггер только этой базы — приложение и прод-сборка про него не знают.
 * Спек знакомства включает его явно: `enableTourFor(login)`.
 */
const MARK_TOURS_SEEN_SQL = `
CREATE OR REPLACE FUNCTION e2e_mark_tours_seen() RETURNS trigger AS $$
BEGIN
  INSERT INTO user_tours (user_id, tour_key, version, outcome, at)
  SELECT NEW.id, k, 1000, 'skipped', now() FROM unnest(ARRAY[${[...WORKSPACE_KINDS.map((k) => `'ws:${k}'`), "'sec:auto'"].join(', ')}]) AS k
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS e2e_mark_tours_seen ON users;
CREATE TRIGGER e2e_mark_tours_seen AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION e2e_mark_tours_seen();
`;

/** Включает знакомство одной учётке: стирает её отметки (как «Пройти заново»). Только *_e2e. */
export async function enableTourFor(login: string): Promise<void> {
  const url = process.env.DATABASE_URL_E2E;
  if (!url || !DISPOSABLE_DB.test(url)) throw new Error('enableTourFor работает только с базой *_e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DELETE FROM user_tours WHERE user_id = (SELECT id FROM users WHERE login = $1)', [login]);
  } finally {
    await client.end();
  }
}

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
    await client.query(MARK_TOURS_SEEN_SQL);
  } finally {
    await client.end();
  }
}
