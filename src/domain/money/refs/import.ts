// Импорт справочников денег из xlsx/csv по шаблону (M.3.12): ИП, счета, терминалы, статьи расходов и доходов (с арендаторами).
// Предпросмотр (`dryRun`) ничего не пишет: читает файл, сверяет ссылки и находит уже существующие записи. «Записать» — тот же файл
// ещё раз: перепроверка и построчная запись командами справочников (у каждой свои права, проверки и журнал). Уже существующее
// пропускается, ключ идемпотентности строки выводится из её содержимого — повтор файла ничего не задваивает.
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { bankAccounts, cardTerminals, expenseArticles, incomeArticles, legalEntities, locations } from '@/db/schema';
import { readImportFile } from '@/domain/catalog/importFile';
import { translator } from '@/domain/catalog/translate';
import { can } from '@/domain/identity/permissions';
import { err, ok, validationError } from '@/domain/platform';
import type { Ctx, Id, Locale, Result } from '@/domain/platform/types';
import { bankAccountSchema, legalEntitySchema, terminalSchema, upsertBankAccount, upsertLegalEntity, upsertTerminal } from './banking';
import { expenseArticleSchema, incomeArticleSchema, upsertExpenseArticle, upsertIncomeArticle } from './articles';

export const MONEY_IMPORT_KINDS = ['legal_entity', 'bank_account', 'terminal', 'expense_article', 'income_article'] as const;
export type MoneyImportKind = (typeof MONEY_IMPORT_KINDS)[number];

/** Колонки шаблона по виду: порядок = порядок столбцов файла; подписи — `money.refs.import.col.<id>`. */
export const MONEY_IMPORT_COLUMNS: Record<MoneyImportKind, readonly string[]> = {
  legal_entity: ['name', 'inn', 'taxRegime'],
  bank_account: ['legalEntity', 'bank', 'accountNumber'],
  terminal: ['location', 'legalEntity', 'accountNumber', 'reconCode'],
  expense_article: ['name', 'parent', 'isGeneral', 'receiptPhotoMin'],
  income_article: ['name', 'isRent', 'tenant', 'premises', 'expectedAmount'],
};
/** Право на импорт вида = право на сам справочник. */
export const MONEY_IMPORT_PERMISSION: Record<MoneyImportKind, 'money.refs.manage' | 'money.articles.manage'> = {
  legal_entity: 'money.refs.manage', bank_account: 'money.refs.manage', terminal: 'money.refs.manage',
  expense_article: 'money.articles.manage', income_article: 'money.articles.manage',
};
const REQUIRED: Record<MoneyImportKind, readonly string[]> = {
  legal_entity: ['name'], bank_account: ['legalEntity', 'bank', 'accountNumber'], terminal: ['location', 'legalEntity'],
  expense_article: ['name'], income_article: ['name'],
};

export type MoneyImportError = { row: number; column: string; messageKey: string };
export type MoneyImportSummary = { toCreate: number; toSkip: number; created: number; errors: MoneyImportError[] };

const inputSchema = z.object({
  kind: z.enum(MONEY_IMPORT_KINDS), fileName: z.string().min(1).max(200), bytes: z.custom<Uint8Array>((v) => v instanceof Uint8Array), dryRun: z.boolean(),
});

const norm = (value: string) => value.trim().toLowerCase();
const YES = new Set(['да', 'ha', 'yes', 'true', '1', '+']);
const NO = new Set(['', 'нет', "yo'q", 'yoq', 'no', 'false', '0', '-']);
const MONEY_PATTERN = /^\d+([.,]\d{1,2})?$/;

/** Рубли из ячейки («1 500,50») → копейки без плавающей точки; null — не число. */
export function rublesToKopecks(raw: string): number | null {
  const cleaned = raw.replace(/[\s ]/g, '');
  if (!MONEY_PATTERN.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.replace(',', '.').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

type Lookups = {
  entities: Map<string, Id>; accounts: Map<string, { id: Id; entityId: Id }>; locationIds: Map<string, Id>;
  expense: Map<string, Id>; income: Set<string>;
  /** Статьи верхнего уровня, которые создают более ранние строки этого же файла (родитель для подстатей ниже). */
  fileParents: Set<string>;
  /** Существующие терминалы: `точка|ИП|код сверки`. */
  terminals: Set<string>;
};
type Row = Record<string, string>;
type Planned = { skip: boolean; run: (key: string) => Promise<Result<unknown>> };
type Parsed = { errors: MoneyImportError[]; planned: Planned | null };

async function loadLookups(): Promise<Lookups> {
  const db = getDb();
  const [entities, accounts, locs, expense, income, terminals] = await Promise.all([
    db.select().from(legalEntities).where(eq(legalEntities.isActive, true)),
    db.select().from(bankAccounts),
    db.select().from(locations).where(eq(locations.isActive, true)),
    db.select().from(expenseArticles),
    db.select().from(incomeArticles),
    db.select().from(cardTerminals),
  ]);
  return {
    entities: new Map(entities.map((e) => [norm(e.name), e.id])),
    accounts: new Map(accounts.map((a) => [a.accountNumber.toLowerCase(), { id: a.id, entityId: a.legalEntityId }])),
    locationIds: new Map(locs.map((l) => [norm(l.name), l.id])),
    expense: new Map(expense.map((a) => [`${a.parentId ?? ''}|${norm(a.name)}`, a.id])),
    income: new Set(income.map((a) => norm(a.name))),
    fileParents: new Set(),
    terminals: new Set(terminals.map((x) => terminalKey(x.locationId, x.legalEntityId, x.reconCode ?? ''))),
  };
}

/** Верхняя статья по имени — для подстатьи, чей родитель создан раньше в том же файле. */
async function expenseIdByName(name: string): Promise<Id | null> {
  const rows = await getDb().select().from(expenseArticles);
  return rows.find((a) => a.parentId === null && norm(a.name) === norm(name))?.id ?? null;
}

const terminalKey = (locationId: string, entityId: string, reconCode: string) => `${locationId}|${entityId}|${reconCode.trim().toLowerCase()}`;

/** Те же схемы, что у команд записи: предпросмотр не обещает строку, которую запись отвергнет. Поле схемы → колонка файла. */
const SCHEMA_COLUMN: Record<string, string> = { legalEntityId: 'legalEntity', locationId: 'location', bankAccountId: 'accountNumber', parentId: 'parent' };
function schemaErrors(schema: z.ZodType, payload: Record<string, unknown>, rowNo: number, kind: MoneyImportKind): MoneyImportError[] {
  const parsed = schema.safeParse({ idempotencyKey: 'preview', ...payload });
  if (parsed.success) return [];
  const seenColumns = new Set<string>();
  return parsed.error.issues.flatMap((issue) => {
    const field = String(issue.path[0] ?? '');
    const column = SCHEMA_COLUMN[field] ?? (MONEY_IMPORT_COLUMNS[kind].includes(field) ? field : MONEY_IMPORT_COLUMNS[kind][0]);
    if (seenColumns.has(column)) return [];
    seenColumns.add(column);
    return [rowError(rowNo, column, issue.message.startsWith('errors.') || issue.message.startsWith('money.') ? issue.message : 'errors.field.invalid')];
  });
}

const rowError = (rowNo: number, column: string, messageKey: string): MoneyImportError => ({ row: rowNo, column, messageKey });
const unknownRef = 'money.refs.import.err.unknownRef';

function boolCell(raw: string): boolean | null {
  const value = norm(raw);
  if (YES.has(value)) return true;
  return NO.has(value) ? false : null;
}

function parseRow(ctx: Ctx, kind: MoneyImportKind, rowNo: number, row: Row, look: Lookups, seen: Set<string>): Parsed {
  const errors: MoneyImportError[] = [];
  for (const column of REQUIRED[kind]) if (!row[column]) errors.push(rowError(rowNo, column, 'errors.field.required'));
  const fail = (column: string, messageKey: string) => errors.push(rowError(rowNo, column, messageKey));
  const dupe = (id: string) => { if (seen.has(id)) fail(MONEY_IMPORT_COLUMNS[kind][0], 'import.error.duplicate'); seen.add(id); };
  const check = (schema: z.ZodType, payload: Record<string, unknown>) => { if (errors.length === 0) errors.push(...schemaErrors(schema, payload, rowNo, kind)); };
  const done = (planned: Planned): Parsed => ({ errors, planned: errors.length > 0 ? null : planned });
  const skipped: Planned = { skip: true, run: async () => ok(undefined) };

  if (kind === 'legal_entity') {
    if (row.name) dupe(norm(row.name));
    const exists = look.entities.has(norm(row.name));
    check(legalEntitySchema, { name: row.name, inn: row.inn, taxRegime: row.taxRegime });
    return done(exists ? skipped : { skip: false, run: (idempotencyKey) => upsertLegalEntity(ctx, {
      idempotencyKey, name: row.name, inn: row.inn, taxRegime: row.taxRegime }) });
  }
  if (kind === 'bank_account') {
    const entityId = look.entities.get(norm(row.legalEntity));
    if (row.legalEntity && !entityId) fail('legalEntity', unknownRef);
    if (row.accountNumber) dupe(row.accountNumber.toLowerCase());
    const existing = look.accounts.get(row.accountNumber.toLowerCase());
    if (existing && entityId && existing.entityId !== entityId) fail('accountNumber', 'money.refs.err.accountNumberTaken');
    const exists = existing !== undefined;
    check(bankAccountSchema, { legalEntityId: entityId, bank: row.bank, accountNumber: row.accountNumber });
    return done(exists ? skipped : { skip: false, run: (idempotencyKey) => upsertBankAccount(ctx, {
      idempotencyKey, legalEntityId: entityId as string, bank: row.bank, accountNumber: row.accountNumber }) });
  }
  if (kind === 'terminal') {
    const locationId = look.locationIds.get(norm(row.location));
    const entityId = look.entities.get(norm(row.legalEntity));
    if (row.location && !locationId) fail('location', unknownRef);
    if (row.legalEntity && !entityId) fail('legalEntity', unknownRef);
    const account = row.accountNumber ? look.accounts.get(row.accountNumber.toLowerCase()) : null;
    if (row.accountNumber && !account) fail('accountNumber', unknownRef);
    else if (account && entityId && account.entityId !== entityId) fail('accountNumber', 'money.refs.err.accountOtherEntity');
    if (locationId && entityId) dupe(terminalKey(locationId, entityId, row.reconCode));
    check(terminalSchema, { locationId, legalEntityId: entityId, bankAccountId: account?.id ?? null, reconCode: row.reconCode });
    const exists = locationId !== undefined && entityId !== undefined && look.terminals.has(terminalKey(locationId, entityId, row.reconCode));
    return done(exists ? skipped : { skip: false, run: (idempotencyKey) => upsertTerminal(ctx, {
      idempotencyKey, locationId: locationId as string, legalEntityId: entityId as string, bankAccountId: account?.id ?? null, reconCode: row.reconCode }) });
  }
  if (kind === 'expense_article') {
    const parentKey = norm(row.parent);
    const knownParentId = row.parent ? look.expense.get(`|${parentKey}`) ?? null : null;
    const parentInFile = row.parent !== '' && !knownParentId && look.fileParents.has(parentKey);
    if (row.parent && !knownParentId && !parentInFile) fail('parent', unknownRef);
    const isGeneral = boolCell(row.isGeneral);
    if (isGeneral === null) fail('isGeneral', 'errors.field.invalid');
    const photoMin = row.receiptPhotoMin ? rublesToKopecks(row.receiptPhotoMin) : null;
    if (row.receiptPhotoMin && photoMin === null) fail('receiptPhotoMin', 'errors.field.invalid');
    dupe(`${parentKey}|${norm(row.name)}`);
    const exists = look.expense.has(`${knownParentId ?? ''}|${norm(row.name)}`);
    check(expenseArticleSchema, { name: row.name, parentId: knownParentId, isGeneral: isGeneral === true, receiptPhotoMin: photoMin });
    if (!row.parent && row.name) look.fileParents.add(norm(row.name));
    return done(exists ? skipped : { skip: false, run: async (idempotencyKey) => {
      const parentId = parentInFile ? await expenseIdByName(row.parent) : knownParentId;
      return upsertExpenseArticle(ctx, { idempotencyKey, name: row.name, parentId, isGeneral: isGeneral === true, receiptPhotoMin: photoMin });
    } });
  }
  const isRent = boolCell(row.isRent);
  if (isRent === null) fail('isRent', 'errors.field.invalid');
  if (isRent && !row.tenant) fail('tenant', 'errors.field.required');
  const amount = row.expectedAmount ? rublesToKopecks(row.expectedAmount) : null;
  if (row.expectedAmount && amount === null) fail('expectedAmount', 'errors.field.invalid');
  if (row.name) dupe(norm(row.name));
  const exists = look.income.has(norm(row.name));
  check(incomeArticleSchema, { name: row.name, isRent: isRent === true, tenant: row.tenant, premises: row.premises, expectedAmount: amount, recurrence: isRent ? 'monthly' : 'none' });
  return done(exists ? skipped : { skip: false, run: (idempotencyKey) => upsertIncomeArticle(ctx, {
    idempotencyKey, name: row.name, isRent: isRent === true, tenant: row.tenant, premises: row.premises, expectedAmount: amount,
    recurrence: isRent ? 'monthly' : 'none' }) });
}

/** Ключ идемпотентности строки: вид + содержимое ячеек. Повтор того же файла тем же автором — та же запись. */
function rowKey(kind: MoneyImportKind, cells: string[]): string {
  return createHash('sha256').update([kind, ...cells.map(norm)].join('\u0001')).digest('hex').slice(0, 40);
}

/**
 * Предпросмотр и запись импорта справочника. Право — как у самого справочника (ИП, счета, терминалы — учредитель;
 * статьи и арендаторы — главный бухгалтер). С ошибками в файле не пишет ничего; ошибка команды посреди записи останавливает
 * импорт, уже записанное остаётся (повтор файла продолжит с того же места).
 */
export async function importMoneyRefs(ctx: Ctx, input: z.input<typeof inputSchema>): Promise<Result<MoneyImportSummary>> {
  const parsedInput = inputSchema.safeParse(input);
  if (!parsedInput.success) return validationError(parsedInput.error);
  const { kind, fileName, bytes, dryRun } = parsedInput.data;
  if (!can(ctx.actor, MONEY_IMPORT_PERMISSION[kind])) return err('FORBIDDEN');
  const columns = MONEY_IMPORT_COLUMNS[kind];
  const cells = await readImportFile(fileName, bytes, columns.length);
  if (!cells.ok) return cells;
  const look = await loadLookups();
  const seen = new Set<string>();
  const errors: MoneyImportError[] = [];
  const plans: { rowNo: number; cells: string[]; planned: Planned }[] = [];
  cells.data.forEach((raw, index) => {
    if (raw.every((c) => c === '')) return;
    const rowNo = index + 2;
    const row = Object.fromEntries(columns.map((column, i) => [column, raw[i]])) as Row;
    const parsed = parseRow(ctx, kind, rowNo, row, look, seen);
    errors.push(...parsed.errors);
    if (parsed.planned) plans.push({ rowNo, cells: raw, planned: parsed.planned });
  });
  const toSkip = plans.filter((p) => p.planned.skip).length;
  const summary = { toCreate: plans.length - toSkip, toSkip, created: 0, errors };
  if (dryRun || errors.length > 0) return ok(summary);
  let created = 0;
  for (const { rowNo, cells: raw, planned } of plans) {
    if (planned.skip) continue;
    const result = await planned.run(rowKey(kind, raw));
    if (!result.ok) {
      const column = Object.keys(result.error.fields ?? {})[0] ?? columns[0];
      const messageKey = (result.error.fields?.[column] as string | undefined) ?? result.error.messageKey;
      return ok({ ...summary, created, errors: [rowError(rowNo, columns.includes(column) ? column : columns[0], messageKey)] });
    }
    if (!('replayed' in result && result.replayed)) created += 1;
  }
  return ok({ ...summary, created });
}

/** Шаблон xlsx: колонки вида на языке пользователя, шапка закреплена. */
export async function moneyImportTemplate(kind: MoneyImportKind, locale: Locale): Promise<Uint8Array> {
  const { default: ExcelJS } = await import('exceljs');
  const t = await translator(locale);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t(`money.refs.import.kind.${kind}`).slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = MONEY_IMPORT_COLUMNS[kind].map((id) => {
    const header = t(`money.refs.import.col.${id}`);
    return { header, key: id, width: Math.max(16, header.length + 2) };
  });
  sheet.getRow(1).font = { bold: true };
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
