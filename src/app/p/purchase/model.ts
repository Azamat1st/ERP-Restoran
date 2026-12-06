// Состояние формы закупки и перевод его во вход команды. Чистые функции: работают и в браузере без сети.
import type { Product } from '@/domain/catalog/types';
import type { DocumentView } from '@/domain/ledger/types';
import { parseQty } from '@/domain/catalog/units';
import type { Id, Money } from '@/domain/platform/types';
import { taskLeftQty, type PaymentMethod, type PurchaseBootstrap, type PurchaseInput } from '@/domain/purchasing/types';
import { lineBaseQty } from '@/domain/purchasing/warnings';
import type { QtyInputValue } from '@/ui/kit/QtyInput';

export type Kind = 'self' | 'supplier_order';
export type PhotoRole = 'receipt' | 'invoice' | 'goods';
export const PHOTO_ROLES: PhotoRole[] = ['receipt', 'invoice', 'goods'];
export const MAX_LINES = 50;
export const MAX_PHOTOS = 10;

export type Line = { key: string; productId: Id; qty: QtyInputValue; price: Money | null; priceConfirmed: boolean; overTaskReason: string; taskIds: Id[] };
export type Header = { supplierId: Id | null; toLocationId: Id; invoiceNumber: string; noReceipt: boolean; receiptTotal: Money | null;
  totalMismatchReason: string; deliveryDate: string; deliveryNote: string;
  /** Оплата (таск 14). Нет в снимке черновика и записи очереди первого круга — читать через `withPayment`. */
  paymentMethod: PaymentMethod | null; legalEntityId: Id | null };

/** Оплата по умолчанию: своя закупка — подотчёт, заказ — долг; ИП пуст — сервер подставит ИП поставщика. */
export const defaultPaymentMethod = (kind: Kind): PaymentMethod => (kind === 'self' ? 'advance' : 'debt');

/** Шапка из старого снимка (без полей оплаты) — с умолчаниями. */
export const withPayment = (h: Omit<Header, 'paymentMethod' | 'legalEntityId'> & Partial<Pick<Header, 'paymentMethod' | 'legalEntityId'>>, kind: Kind): Header =>
  ({ ...h, paymentMethod: h.paymentMethod ?? defaultPaymentMethod(kind), legalEntityId: h.legalEntityId ?? null });

/** ИП по умолчанию: выбранный вручную, иначе ИП поставщика (из справочных данных — работает без сети). */
export const legalEntityFor = (h: Header, suppliers: { id: Id; defaultLegalEntityId?: Id | null }[]): Id | null =>
  h.legalEntityId ?? suppliers.find((s) => s.id === h.supplierId)?.defaultLegalEntityId ?? null;

/** «В подотчёте останется»: остаток из bootstrap минус итог закупки (по чеку, иначе по строкам). Не подотчёт или нет снимка — null. */
export function advanceLeft(args: { method: PaymentMethod | null; balance: Money | null; total: Money | null }): Money | null {
  if (args.method !== 'advance' || args.balance === null || args.total === null) return null;
  return args.balance - args.total;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Введённое число: у упаковки — до 3 знаков, иначе по базовой единице товара. */
export function enteredQty(product: Product | undefined, v: QtyInputValue): number | null {
  if (!product) return null;
  const parsed = parseQty(v.text, v.unit && v.unit !== product.baseUnit ? 'kg' : product.baseUnit);
  return parsed.ok && parsed.value > 0 ? parsed.value : null;
}

export function baseQtyOf(product: Product | undefined, line: Line): number {
  const qty = enteredQty(product, line.qty);
  return qty === null ? 0 : lineBaseQty(product, { qty, unit: line.qty.unit });
}

export const sumOf = (product: Product | undefined, line: Line): Money | null =>
  (line.price === null ? null : Math.round(baseQtyOf(product, line) * line.price));

/** Цена по умолчанию: у закупки — последняя цена товара; у заказа — из прошлой накладной этого поставщика. */
export function priceFor(boot: PurchaseBootstrap, kind: Kind, supplierId: Id | null, productId: Id): Money | null {
  if (kind === 'self') return boot.priceRefs[productId]?.lastPrice ?? null;
  return (supplierId ? boot.lastBySupplier[supplierId]?.find((l) => l.productId === productId)?.pricePerUnit : null) ?? null;
}

export const newLine = (productId: Id, price: Money | null, over: Partial<Line> = {}): Line =>
  ({ key: crypto.randomUUID(), productId, qty: { text: '', unit: null }, price, priceConfirmed: false, overTaskReason: '', taskIds: [], ...over });

/** Закупка из отмеченных задач: одно «куда» (первой задачи), задачи одного товара — одна строка с остатком. */
export function fromTasks(boot: PurchaseBootstrap, taskIds: Id[], kind: Kind): { lines: Line[]; toLocationId: Id } {
  const picked = boot.openTasks.filter((t) => taskIds.includes(t.id));
  if (picked.length === 0) return { lines: [], toLocationId: '' };
  const to = picked[0].toLocationId;
  const groups = new Map<Id, typeof picked>();
  for (const t of picked.filter((x) => x.toLocationId === to)) groups.set(t.productId, [...(groups.get(t.productId) ?? []), t]);
  const lines = [...groups.entries()].map(([productId, group]) => newLine(productId, priceFor(boot, kind, null, productId), {
    qty: { text: String(round3(group.reduce((s, t) => s + taskLeftQty(t), 0))), unit: null },
    taskIds: group.map((t) => t.id) }));
  return { lines, toLocationId: to };
}

export function buildInput(args: { idempotencyKey: string; kind: Kind; header: Header; lines: Line[]; products: Record<Id, Product>;
  photoRoles: PhotoRole[]; clientCreatedAt: string }): PurchaseInput {
  const { kind, header: h } = args;
  const self = kind === 'self';
  return { idempotencyKey: args.idempotencyKey, kind, supplierId: h.supplierId ?? '', toLocationId: h.toLocationId,
    invoiceNumber: h.invoiceNumber.trim() || null, noReceipt: self && h.noReceipt, receiptTotal: self && !h.noReceipt ? h.receiptTotal : null,
    totalMismatchReason: h.totalMismatchReason.trim() || null, deliveryDate: self ? null : h.deliveryDate || null,
    deliveryNote: self ? null : h.deliveryNote.trim() || null, paymentMethod: h.paymentMethod, legalEntityId: h.legalEntityId,
    lines: args.lines.map((l) => {
      const product = args.products[l.productId];
      return { productId: l.productId, taskIds: l.taskIds, qty: enteredQty(product, l.qty) ?? 0, unit: l.qty.unit,
        pieces: product?.hasPieces && l.qty.piecesText ? Number(l.qty.piecesText) : null, pricePerUnit: l.price,
        priceConfirmed: l.priceConfirmed, overTaskReason: l.overTaskReason.trim() || null };
    }),
    photos: args.photoRoles.map((role, n) => ({ fileId: `local:${n}`, role })), clientCreatedAt: args.clientCreatedAt };
}

/** Что мешает перейти к проверке (ключи перевода); сервер повторит те же правила. */
export function formErrors(args: { kind: Kind; header: Header; lines: Line[]; products: Record<Id, Product>; photoRoles: PhotoRole[]; blocking: string[] }): string[] {
  const { kind, header: h, lines } = args;
  const e: string[] = [];
  if (!h.supplierId) e.push('purchasing.ui.err.supplier');
  if (!h.toLocationId) e.push('purchasing.ui.err.to');
  if (lines.length === 0) e.push('purchasing.ui.err.lines');
  if (lines.some((l) => enteredQty(args.products[l.productId], l.qty) === null)) e.push('purchasing.ui.err.qty');
  if (kind === 'supplier_order' && !h.deliveryDate) e.push('purchasing.ui.err.deliveryDate');
  if (kind === 'self') {
    if (lines.some((l) => l.price === null)) e.push('purchasing.ui.err.price');
    if (!h.noReceipt && h.receiptTotal === null) e.push('purchasing.ui.err.receiptTotal');
    if (args.photoRoles.length === 0) e.push('purchasing.err.photoRequired');
    else if (h.noReceipt && !args.photoRoles.includes('goods')) e.push('purchasing.err.scalePhotoRequired');
  }
  return [...e, ...args.blocking];
}

/** Заголовок и «←» экрана закупки: заказ, закупка или исправление своей закупки до приёмки. */
export function screenFor(kind: Kind, edit: { documentId: Id; number: number } | null) {
  return { titleKey: edit ? 'purchasing.ui.edit.title' : kind === 'self' ? 'purchasing.ui.purchase.title' : 'purchasing.ui.order.title',
    titleValues: edit ? { number: edit.number } : undefined, backHref: edit ? `/doc/${edit.documentId}` : '/p' };
}

export type EditSeed = { documentId: Id; number: number; kind: Kind; header: Header; lines: Line[]; photos: { fileId: Id; role: PhotoRole }[] };

/** «Исправить»: та же форма с данными текущей версии документа (фото остаются прежние). */
export function editSeed(doc: DocumentView): EditSeed {
  const h = doc.revisions.find((r) => r.revision === doc.revision)?.header ?? null;
  return { documentId: doc.id, number: doc.number, kind: doc.kind === 'supplier_order' ? 'supplier_order' : 'self',
    header: { supplierId: doc.from?.kind === 'supplier' ? doc.from.id : null, toLocationId: doc.to?.id ?? doc.location.id,
      invoiceNumber: doc.invoiceNumber ?? '', noReceipt: doc.noReceipt, receiptTotal: doc.receiptTotal,
      totalMismatchReason: h?.totalMismatchReason ?? '', deliveryDate: h?.deliveryDate ?? '', deliveryNote: h?.deliveryNote ?? '',
      paymentMethod: h?.paymentMethod ?? null, legalEntityId: h?.paymentLegalEntityId ?? null },
    lines: doc.lines.map((l) => ({ key: l.id, productId: l.productId, qty: { text: String(l.enteredQty ?? l.qty), unit: l.enteredUnit ?? null },
      price: l.pricePerUnit ?? null, priceConfirmed: l.priceConfirmed ?? false, overTaskReason: l.overTaskReason ?? '', taskIds: l.taskIds ?? [] })),
    photos: doc.photos.flatMap((p) => (PHOTO_ROLES.includes(p.role as PhotoRole) ? [{ fileId: p.fileId, role: p.role as PhotoRole }] : [])) };
}

/** Дата дня для людей: 'YYYY-MM-DD' → 'DD.MM.YYYY'. */
export function formatDay(date: string): string {
  const [y, m, d] = date.split('-');
  return d && m && y ? `${d}.${m}.${y}` : date;
}
