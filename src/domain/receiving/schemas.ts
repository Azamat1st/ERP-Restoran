// Схемы входа команд приёмки (правило 3: команда первым делом проверяет вход zod-схемой).
import { z } from 'zod';

export const uuid = z.uuid('errors.field.invalid');
const MAX_QTY = 1_000_000;
const MAX_PIECE_WEIGHT = 10_000;
export const qtyFields = {
  productId: uuid,
  qty: z.number().finite().min(0).max(MAX_QTY).nullable(),
  unit: z.string().trim().max(50).nullish(),
  pieces: z.number().int().min(0).max(100_000).nullish(),
  pieceWeights: z.array(z.number().positive().max(MAX_PIECE_WEIGHT)).max(500).nullish(),
};
export const receiptLineSchema = z.object({ ...qtyFields, lineId: uuid.nullable(), notReceived: z.boolean().optional(),
  note: z.string().trim().max(500).nullish(), photoIds: z.array(uuid).max(10).optional() });
export const keySchema = z.string().trim().min(8).max(100);
export const clientTime = z.iso.datetime({ offset: true });
export const photoIdsSchema = z.array(uuid).max(20);
