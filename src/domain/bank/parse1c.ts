// Разбор выписки 1CClientBankExchange (M.3.12): чистая функция, без базы. Кодировки: UTF-8, Windows (CP1251), DOS (CP866).
import { err, ok } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import type { ParsedLine, ParsedStatement } from './types';

/** «1234,56» или «1 234.5» → копейки; не число — null. */
export function toKopecks(raw: string | undefined | null): number | null {
  const s = (raw ?? '').replace(/[\s ]/g, '').replace(',', '.');
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const kop = Number(m[2]) * 100 + Number((m[3] ?? '0').padEnd(2, '0'));
  return m[1] ? -kop : kop;
}

/** «05.12.2026» → «2026-12-05»; уже ISO — как есть; иначе null. */
export function toIsoDate(raw: string | undefined | null): string | null {
  const s = (raw ?? '').trim();
  const dmy = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function decode(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* не UTF-8 — смотрим строку «Кодировка=» */ }
  const raw = new TextDecoder('latin1').decode(bytes);
  const label = /^[^\r\n=]{9}=(DOS|Windows|UTF-8)\s*$/m.exec(raw)?.[1];
  return new TextDecoder(label === 'DOS' ? 'ibm866' : 'windows-1251').decode(bytes);
}

type Block = Map<string, string>;
const field = (b: Block, ...keys: string[]): string | null => { for (const k of keys) { const v = b.get(k)?.trim(); if (v) return v; } return null; };

function blocks(text: string): { accounts: Block[]; docs: Block[] } {
  const accounts: Block[] = []; const docs: Block[] = [];
  let current: Block | null = null; let kind: 'acc' | 'doc' | null = null;
  for (const line of text.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    const key = (eq < 0 ? line : line.slice(0, eq)).trim();
    if (key === 'СекцияРасчСчет') { current = new Map(); kind = 'acc'; continue; }
    if (key === 'СекцияДокумент') { current = new Map(); kind = 'doc'; continue; }
    if (key === 'КонецРасчСчет' || key === 'КонецДокумента') {
      if (current && kind === 'acc') accounts.push(current);
      if (current && kind === 'doc') docs.push(current);
      current = null; kind = null; continue;
    }
    if (current && eq >= 0) current.set(key, line.slice(eq + 1));
  }
  return { accounts, docs };
}

/** Файл может нести несколько счетов: на каждый РасчСчет — своя выписка; документ относится к счёту, который у плательщика или получателя. */
export function parse1CStatements(bytes: Uint8Array): Result<ParsedStatement[]> {
  const text = decode(bytes);
  if (!/^\s*1CClientBankExchange/.test(text)) return err('VALIDATION', 'bank.err.notStatement');
  const { accounts, docs } = blocks(text);
  if (accounts.length === 0) return err('VALIDATION', 'bank.err.noAccountSection');
  const result: ParsedStatement[] = [];
  for (const acc of accounts) {
    const accountNumber = field(acc, 'РасчСчет');
    const periodFrom = toIsoDate(field(acc, 'ДатаНачала')); const periodTo = toIsoDate(field(acc, 'ДатаКонца'));
    if (!accountNumber || !periodFrom || !periodTo) return err('VALIDATION', 'bank.err.badHeader');
    const lines: ParsedLine[] = [];
    for (const d of docs) {
      const payer = field(d, 'ПлательщикСчет', 'ПлательщикРасчСчет'); const payee = field(d, 'ПолучательСчет', 'ПолучательРасчСчет');
      const outgoing = payer === accountNumber; const incoming = payee === accountNumber;
      if (!outgoing && !incoming) continue;
      const amount = toKopecks(field(d, 'Сумма'));
      const date = toIsoDate(outgoing ? field(d, 'ДатаСписано', 'Дата') : field(d, 'ДатаПоступило', 'Дата')) ?? toIsoDate(field(d, 'Дата'));
      if (amount === null || amount <= 0 || !date) return err('VALIDATION', 'bank.err.badDocument', { meta: { number: field(d, 'Номер') } });
      lines.push({ date, docNumber: field(d, 'Номер'), direction: outgoing ? 'out' : 'in', amount,
        name: outgoing ? field(d, 'Получатель1', 'Получатель') : field(d, 'Плательщик1', 'Плательщик'),
        inn: outgoing ? field(d, 'ПолучательИНН') : field(d, 'ПлательщикИНН'),
        account: outgoing ? payee : payer, purpose: field(d, 'НазначениеПлатежа') });
    }
    result.push({ accountNumber, periodFrom, periodTo, opening: toKopecks(field(acc, 'НачальныйОстаток')), totalIn: toKopecks(field(acc, 'ВсегоПоступило')),
      totalOut: toKopecks(field(acc, 'ВсегоСписано')), closing: toKopecks(field(acc, 'КонечныйОстаток')), lines });
  }
  return ok(result);
}

/** Выписка одного счёта; файл с несколькими счетами — отказ (их делит `parse1CStatements`). */
export function parse1CStatement(bytes: Uint8Array): Result<ParsedStatement> {
  const all = parse1CStatements(bytes);
  if (!all.ok) return all;
  return all.data.length === 1 ? ok(all.data[0]) : err('VALIDATION', 'bank.err.severalAccounts');
}
