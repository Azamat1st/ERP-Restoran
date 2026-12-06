// Проверка входа закупки (zod) и правила видов (§8): self — фото, цены, итого; «Без чека» — фото на весах; заказ — дата доставки.
import { z } from 'zod';
import { MAX_PURCHASE_LINES, PAYMENT_METHODS, PURCHASE_KINDS, PURCHASE_PHOTO_ROLES, type PurchaseInput } from './types';

const uuid = z.uuid('errors.field.invalid');
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const money = z.number().int().min(0).max(1e13);
const isoTime = z.iso.datetime({ offset: true });

export const lineSchema = z.object({
  productId: uuid, taskIds: z.array(uuid).max(20).optional(), qty: z.number().positive().max(1_000_000),
  unit: z.string().max(60).nullish().transform((v) => v || null), pieces: z.number().int().min(0).max(100_000).nullish().transform((v) => v ?? null),
  pricePerUnit: money.nullable(), priceConfirmed: z.boolean().optional(), overTaskReason: optText(500),
});

export const purchaseSchema = z.object({
  idempotencyKey: uuid, kind: z.enum(PURCHASE_KINDS), supplierId: uuid, toLocationId: uuid,
  invoiceNumber: optText(100), noReceipt: z.boolean(), receiptTotal: money.nullable(), totalMismatchReason: optText(500),
  deliveryDate: z.string().regex(LOCAL_DATE).nullish().transform((v) => v ?? null), deliveryNote: optText(200),
  lines: z.array(lineSchema).min(1, 'errors.field.required').max(MAX_PURCHASE_LINES),
  photos: z.array(z.object({ fileId: uuid, role: z.enum(PURCHASE_PHOTO_ROLES) })).max(10),
  clientCreatedAt: isoTime, clientSentAt: isoTime.nullish().transform((v) => v ?? null),
  paymentMethod: z.enum(PAYMENT_METHODS).nullish().transform((v) => v ?? null), legalEntityId: uuid.nullish().transform((v) => v ?? null),
});
export type ParsedPurchase = z.infer<typeof purchaseSchema>;

/** Правила вида: поле → ключ перевода. Пусто — всё на месте. */
export function kindRuleErrors(p: ParsedPurchase): Record<string, string> {
  const fields: Record<string, string> = {};
  if (p.kind === 'supplier_order') {
    if (!p.deliveryDate) fields.deliveryDate = 'errors.field.required';
    return fields;
  }
  if (p.photos.length === 0) fields.photos = 'purchasing.err.photoRequired';
  else if (p.noReceipt && !p.photos.some((ph) => ph.role === 'goods')) fields.photos = 'purchasing.err.scalePhotoRequired';
  if (!p.noReceipt && p.receiptTotal === null) fields.receiptTotal = 'errors.field.required';
  p.lines.forEach((l, i) => {
    if (l.pricePerUnit === null) fields[`lines.${i}.pricePerUnit`] = 'errors.field.required';
  });
  return fields;
}

export const asInput = (p: ParsedPurchase): PurchaseInput => p as PurchaseInput;
