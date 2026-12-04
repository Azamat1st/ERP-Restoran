import { randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDocument } from '@/domain/ledger';
import { listAlerts } from '@/domain/alerts';
import { computePurchaseWarnings, getPurchaseBootstrap, submitPurchaseWithPhotos, type PurchaseInput } from '@/domain/purchasing';
import { runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';

// Таск 08: что видит сервер, когда закупка приходит из очереди телефона (POST /api/purchases → submitPurchaseWithPhotos).
let w: World;
const T0 = new Date('2026-12-04T09:00:00Z');
const MIN = 60_000;
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const jpeg = () => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32), Buffer.from([0xff, 0xd9])]));
const upload = (at: Date) => [{ n: 0, bytes: jpeg(), mimeType: 'image/jpeg', role: 'receipt' as const, exifTakenAt: at.toISOString(), fileModifiedAt: null }];
// 10 л молока × 50 ₽ = 500 ₽, чек есть.
const milk = (pricePerUnit: number, over: Partial<PurchaseInput> = {}): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'self',
  supplierId: w.suppliers.dairy, toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: pricePerUnit * 10,
  totalMismatchReason: null, deliveryDate: null, deliveryNote: null, lines: [{ productId: w.products.milk, qty: 10, pricePerUnit }],
  photos: [{ fileId: 'local:0', role: 'receipt' }], clientCreatedAt: T0.toISOString(), ...over });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('закупка из очереди телефона', () => {
  it('D03: отправлена через 40 минут с телефона, часы которого спешат на 10 минут, — «записано без сети» в исправленное время и «часы телефона: +10 мин»', async () => {
    // Сохранили в 08:20 по серверу; телефон показывал 08:30. Ушла в 09:00 по серверу — на телефоне 09:10.
    const savedAtServer = new Date(T0.getTime() - 40 * MIN);
    const payload = milk(5000, { clientCreatedAt: new Date(T0.getTime() - 30 * MIN).toISOString(), clientSentAt: new Date(T0.getTime() + 10 * MIN).toISOString() });
    const { documentId } = data(await submitPurchaseWithPhotos(w.ctx.purchaser, { payload, photos: upload(savedAtServer) }));

    const doc = data(await getDocument(w.ctx.admin, { id: documentId }));
    expect(doc.createdAt).toBe(T0.toISOString());
    expect(doc.offline).toBe(true);
    expect(doc.recordedOfflineAt).toBe(savedAtServer.toISOString());
    expect(doc.clockSkewMinutes).toBe(10);
    expect(doc.marks).toMatchObject({ offline: true, clockSkew: true });

    const report = data(await runReport(w.ctx.admin, { reportId: 'purchases', filters: { period: { from: '2026-12-01', to: '2026-12-31' }, flag: 'offline' } }));
    expect(report.rows.map((r) => r.number)).toEqual([doc.number]);
  });

  it('закупка, отправленная сразу (clientSentAt ≈ clientCreatedAt), меток не получает и в отчёт по метке не попадает', async () => {
    const payload = milk(5000, { clientSentAt: T0.toISOString() });
    const { documentId } = data(await submitPurchaseWithPhotos(w.ctx.purchaser, { payload, photos: upload(T0) }));
    const doc = data(await getDocument(w.ctx.admin, { id: documentId }));
    expect(doc.marks).toMatchObject({ offline: false, clockSkew: false });
    const report = data(await runReport(w.ctx.admin, { reportId: 'purchases', filters: { period: { from: '2026-12-01', to: '2026-12-31' }, flag: 'offline' } }));
    expect(report.rows).toHaveLength(0);
  });

  it('сервер повторяет проверки при приходе: цены в кэше телефона устарели — телефон роста не видел, тревога price_growth всё равно поднята', async () => {
    const cached = data(await getPurchaseBootstrap(w.ctx.purchaser)); // кэш телефона в 09:00: истории цен молока нет
    w.setNow(new Date(T0.getTime() + 60 * MIN));
    data(await submitPurchaseWithPhotos(w.ctx.purchaser2, { payload: milk(5000, { clientCreatedAt: new Date(T0.getTime() + 60 * MIN).toISOString() }),
      photos: upload(new Date(T0.getTime() + 60 * MIN)) }));

    const offline = milk(7500, { clientCreatedAt: new Date(T0.getTime() + 90 * MIN).toISOString(), clientSentAt: new Date(T0.getTime() + 120 * MIN).toISOString() });
    const products = Object.fromEntries(cached.products.map((p) => [p.id, p]));
    const onPhone = computePurchaseWarnings(offline, { priceRefs: cached.priceRefs, products, tasks: {}, thresholds: cached.thresholds });
    expect(onPhone.lines.some((l) => l.priceGrowth)).toBe(false);

    w.setNow(new Date(T0.getTime() + 120 * MIN));
    const sent = data(await submitPurchaseWithPhotos(w.ctx.purchaser, { payload: offline, photos: upload(new Date(T0.getTime() + 90 * MIN)) }));
    expect(sent.alerts).toContain('price_growth');
    const alerts = data(await listAlerts(w.ctx.admin, { type: ['price_growth'] }));
    expect(alerts.items.map((a) => a.document?.id)).toEqual([sent.documentId]);
  });
});
