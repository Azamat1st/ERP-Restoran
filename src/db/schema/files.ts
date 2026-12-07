import { boolean, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { pk, ts } from './columns';

/** Фото. path — относительно UPLOAD_DIR. */
export const files = pgTable('files', {
  id: pk(),
  path: text('path').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  purpose: text('purpose').notNull(),
  uploadedBy: uuid('uploaded_by').notNull(),
  uploadedAt: ts('uploaded_at').notNull(),
  exifTakenAt: ts('exif_taken_at'),
  clientTakenAt: ts('client_taken_at'),
  takenAtSource: text('taken_at_source').$type<'exif' | 'file' | 'unknown'>().notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  /** Файл на диске зашифрован AES-256-GCM (кадровые, R53); size — открытого содержимого, sha256 — HMAC-SHA256 открытого с HR_FILES_KEY. */
  encrypted: boolean('encrypted').notNull().default(false),
});
