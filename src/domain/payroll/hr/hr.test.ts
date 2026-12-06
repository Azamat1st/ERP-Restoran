import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, contractPeriods, employees, entityEvents, viewLog } from '@/db/schema';
import { act } from '@/domain/alerts';
import { readPhoto } from '@/domain/files';
import { withTx } from '@/domain/platform';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import { addContractPeriod, addWorkDays, getHrAccess, getHrOverview, markMvdNotice, runHrDocumentsCheck, savePatentDetails, uploadHrDocument } from './index';

let w: World;
let pw: PayrollWorld;
const T0 = new Date('2026-12-04T07:00:00Z'); // пятница, 12:00 в Ташкенте
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3]);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  pw = await makePayrollWorld(w);
});

const upload = (ctx = w.ctx.chief, over: Partial<Parameters<typeof uploadHrDocument>[1]> = {}) =>
  uploadHrDocument(ctx, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'passport', bytes: JPEG, mimeType: 'image/jpeg', consentGiven: true, ...over });
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};
const foreigner = async (hireDate: string) => getDb().update(employees).set({ citizenship: 'Узбекистан', hireDate }).where(eq(employees.id, pw.official));
const openAlerts = async (type: string) => (await getDb().select().from(alerts)).filter((a) => a.type === type && a.status === 'open');
const clockAt = (iso: string) => w.setNow(new Date(iso));

describe('файлы: право и журнал просмотров (M-85, M-87)', () => {
  it('открытие кадрового файла пишет просмотр; управляющий загружает, но не получает файл обратно', async () => {
    const mgrUpload = must(await upload(w.ctx.rest1, { kind: 'contract', mimeType: 'application/pdf', bytes: PDF }));
    const [doc] = must(await getHrOverview(w.ctx.chief, { employeeId: pw.official })).documents;
    expect(doc.mimeType).toBe('application/pdf');
    expect((await readPhoto(w.ctx.rest1, { fileId: doc.fileId! })).ok).toBe(false);
    const before = (await getDb().select().from(viewLog)).length;
    const opened = await readPhoto(w.ctx.chief, { fileId: doc.fileId! });
    expect(opened.ok).toBe(true);
    const log = (await getDb().select().from(viewLog)).slice(before);
    expect(log).toEqual([expect.objectContaining({ userId: w.ctx.chief.actor.userId, entity: 'hr_document', entityId: mgrUpload.hrDocumentId })]);
  });

  it('бух. по ИП видит файлы сотрудников своих ИП и не видит чужих', async () => {
    must(await upload(w.ctx.chief, { kind: 'patent' }));
    must(await upload(w.ctx.chief, { employeeId: pw.ip3Official, kind: 'patent' }));
    const mine = must(await getHrOverview(w.ctx.ipacc, { employeeId: pw.official })).documents[0];
    const theirs = must(await getHrOverview(w.ctx.ipacc2, { employeeId: pw.ip3Official })).documents[0];
    expect((await readPhoto(w.ctx.ipacc, { fileId: mine.fileId! })).ok).toBe(true);
    expect((await readPhoto(w.ctx.ipacc, { fileId: theirs.fileId! }))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await getHrOverview(w.ctx.ipacc, { employeeId: pw.ip3Official })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await getHrAccess(w.ctx.ipacc, { employeeId: pw.ip3Official })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('загрузка: чужая точка, закупщик и ИП без права — FORBIDDEN; без согласия и не тот тип файла — VALIDATION; повтор ключа — тот же документ', async () => {
    for (const ctx of [w.ctx.rest2, w.ctx.purchaser, w.ctx.ipacc]) expect(await upload(ctx)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await upload(w.ctx.chief, { consentGiven: false as unknown as true })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await upload(w.ctx.chief, { bytes: new Uint8Array([1, 2, 3, 4]) })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    const key = randomUUID();
    const first = must(await upload(w.ctx.chief, { idempotencyKey: key }));
    const again = await upload(w.ctx.chief, { idempotencyKey: key });
    expect(again).toMatchObject({ ok: true, replayed: true, data: { hrDocumentId: first.hrDocumentId } });
    expect(await upload(w.ctx.rest1, { idempotencyKey: key })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });
});

describe('гонка одного ключа: повтор, а не ошибка индекса', () => {
  it('два параллельных вызова с одним ключом — оба успешны и создают одну запись', async () => {
    const key = randomUUID();
    const uploads = await Promise.all([upload(w.ctx.chief, { idempotencyKey: key, kind: 'contract' }), upload(w.ctx.chief, { idempotencyKey: key, kind: 'contract' })]);
    expect(uploads.every((r) => r.ok)).toBe(true);
    expect(new Set(uploads.map((r) => (r as { data: { hrDocumentId: string } }).data.hrDocumentId)).size).toBe(1);
    const pkey = randomUUID();
    const periods = await Promise.all([0, 1].map(() => addContractPeriod(w.ctx.ipacc,
      { idempotencyKey: pkey, employeeId: pw.official, kind: 'start', fromDate: '2026-12-01', toDate: null })));
    expect(periods.every((r) => r.ok)).toBe(true);
    expect(periods.filter((r) => r.ok && (r as { replayed?: boolean }).replayed)).toHaveLength(1);
    expect(await getDb().select().from(contractPeriods)).toHaveLength(1);
  });
});

describe('трудовой договор: периоды (M-101)', () => {
  const period = (over: Partial<Parameters<typeof addContractPeriod>[1]> = {}) =>
    addContractPeriod(w.ctx.ipacc, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'start', fromDate: '2026-12-01', toDate: '2027-02-28', ...over });

  it('продление — новым периодом, прежний остаётся; пересечение и второй «start» отклоняются; чужой ИП — FORBIDDEN', async () => {
    must(await period());
    expect(await period({ kind: 'start', fromDate: '2027-03-01', toDate: null })).toMatchObject({ ok: false, error: { messageKey: 'hr.err.contractStarted' } });
    expect(await period({ kind: 'extension', fromDate: '2027-02-28', toDate: '2027-06-30' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'hr.err.periodOverlap' } });
    expect(await period({ kind: 'extension', fromDate: '2026-10-01', toDate: '2026-12-01' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    must(await period({ kind: 'extension', fromDate: '2027-03-01', toDate: null }));
    expect(await period({ kind: 'extension', fromDate: '2028-01-01', toDate: null })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const rows = must(await getHrOverview(w.ctx.chief, { employeeId: pw.official })).periods;
    expect(rows.map((p) => [p.kind, p.fromDate, p.toDate])).toEqual([['start', '2026-12-01', '2027-02-28'], ['extension', '2027-03-01', null]]);
    expect(await period({ employeeId: pw.ip3Official })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await addContractPeriod(w.ctx.rest1, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'extension', fromDate: '2030-01-01', toDate: null })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await period({ kind: 'extension', fromDate: '2030-05-01', toDate: '2030-04-01' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('периоды не переписываются: UPDATE и DELETE запрещены триггером', async () => {
    must(await period());
    await expect(getDb().update(contractPeriods).set({ toDate: '2030-01-01' })).rejects.toThrow();
  });
});

describe('уведомление в МВД (M-99): часы', () => {
  it('срок — 3 рабочих дня по пн–пт: приём в пятницу → среда; тревога со следующего дня, закрывается отметкой', async () => {
    expect(addWorkDays('2026-12-04', 3)).toBe('2026-12-09');
    await foreigner('2026-12-04');
    const run = () => withTx((tx) => runHrDocumentsCheck(tx, { now: w.ctx.chief.now }));
    clockAt('2026-12-09T09:00:00Z'); // среда, срок ещё идёт
    expect(await run()).toBe(0);
    clockAt('2026-12-10T05:00:00Z'); // четверг 10:00 в Ташкенте
    expect(await run()).toBe(1);
    expect(await run()).toBe(0); // повтор без дубля
    expect((await openAlerts('mvd_notice_overdue')).map((a) => a.dedupeKey)).toEqual([`mvd_notice_overdue:${pw.official}`]);
    expect(await markMvdNotice(w.ctx.ipacc2, { employeeId: pw.official, date: '2026-12-10' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await markMvdNotice(w.ctx.ipacc, { employeeId: pw.official, date: '2026-12-11' })).toMatchObject({ ok: false });
    must(await markMvdNotice(w.ctx.ipacc, { employeeId: pw.official, date: '2026-12-10' }));
    expect(await openAlerts('mvd_notice_overdue')).toHaveLength(0);
    expect((await getDb().select().from(alerts).where(eq(alerts.type, 'mvd_notice_overdue')))[0].status).toBe('auto_closed');
    expect(must(await markMvdNotice(w.ctx.ipacc, { employeeId: pw.official, date: '2026-12-10' }))).toEqual({ changed: false });
    must(await markMvdNotice(w.ctx.chief, { employeeId: pw.official, date: '2026-12-09' }));
    const events = (await getDb().select().from(entityEvents)).filter((e) => e.entityId === pw.official).map((e) => e.kind);
    expect(events).toEqual(expect.arrayContaining(['mvd_notice_marked', 'mvd_notice_corrected']));
  });

  it('кнопка тревоги «Отметить отправку» сохраняет фактическую дату из поля, а не сегодняшнюю', async () => {
    await foreigner('2026-12-04');
    clockAt('2026-12-10T05:00:00Z');
    await withTx((tx) => runHrDocumentsCheck(tx, { now: w.ctx.chief.now }));
    const [alert] = await openAlerts('mvd_notice_overdue');
    expect(await act(w.ctx.ipacc, { alertId: alert.id, actionId: 'mark_sent', comment: 'вчера' })).toMatchObject({ ok: false, error: { messageKey: 'hr.err.mvdDateComment' } });
    must(await act(w.ctx.ipacc, { alertId: alert.id, actionId: 'mark_sent', comment: '09.12.2026' }));
    const [row] = await getDb().select().from(employees).where(eq(employees.id, pw.official));
    expect(row.mvdNotifiedOn).toBe('2026-12-09');
  });

  it('гражданин РФ не получает поле и тревогу', async () => {
    await getDb().update(employees).set({ citizenship: 'РФ', hireDate: '2026-11-01' }).where(eq(employees.id, pw.official));
    expect(await markMvdNotice(w.ctx.ipacc, { employeeId: pw.official, date: '2026-12-01' })).toMatchObject({ ok: false, error: { messageKey: 'hr.err.notForeign' } });
    clockAt('2026-12-20T05:00:00Z');
    expect(await withTx((tx) => runHrDocumentsCheck(tx, { now: w.ctx.chief.now }))).toBe(0);
  });
});

describe('тревоги патента и договора (M-87, M-101): часы и пороги из настроек', () => {
  const run = () => withTx((tx) => runHrDocumentsCheck(tx, { now: w.ctx.chief.now }));

  it('оплата патента — за 10 дней, конец патента — за 30; новая дата закрывает тревогу', async () => {
    must(await savePatentDetails(w.ctx.ipacc, { employeeId: pw.official, validTo: '2027-02-01', patentPayDue: '2026-12-31', patentRegion: 'Москва' }));
    clockAt('2026-12-20T05:00:00Z'); // 11 дней до оплаты, 43 до конца
    expect(await run()).toBe(0);
    clockAt('2026-12-21T05:00:00Z'); // 10 дней до оплаты
    expect(await run()).toBe(1);
    clockAt('2027-01-02T05:00:00Z'); // 30 дней до конца
    expect(await run()).toBe(1);
    expect((await openAlerts('hr_document_due')).map((a) => a.dedupeKey.split(':').slice(2).join(':')).sort()).toEqual(['patent_end:2027-02-01', 'patent_pay:2026-12-31']);
    must(await savePatentDetails(w.ctx.ipacc, { employeeId: pw.official, validTo: '2027-02-01', patentPayDue: '2027-03-31', patentRegion: 'Москва' }));
    expect((await openAlerts('hr_document_due')).map((a) => a.dedupeKey.split(':').slice(2).join(':'))).toEqual(['patent_end:2027-02-01']);
    expect(await savePatentDetails(w.ctx.ipacc2, { employeeId: pw.official, validTo: null, patentPayDue: null, patentRegion: null })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('конец договора — за 30 дней от «по»; продление закрывает тревогу', async () => {
    must(await addContractPeriod(w.ctx.chief, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'start', fromDate: '2026-12-01', toDate: '2027-01-31' }));
    clockAt('2026-12-31T05:00:00Z'); // 31 день
    expect(await run()).toBe(0);
    clockAt('2027-01-01T05:00:00Z'); // 30 дней
    expect(await run()).toBe(1);
    must(await addContractPeriod(w.ctx.chief, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'extension', fromDate: '2027-02-01', toDate: null }));
    expect(await openAlerts('hr_document_due')).toHaveLength(0);
    expect(await run()).toBe(0);
  });
});
