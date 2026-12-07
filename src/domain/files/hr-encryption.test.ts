import { spawnSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db/client';
import { files, hrDocuments } from '@/db/schema';
import { uploadHrDocument } from '@/domain/payroll';
import { config, logger } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import { encryptPlainHrFiles, readPhoto, storePhoto } from './index';

// Сбой посередине `files:encrypt-hr`: удаление файла с этим именем падает, как если бы процесс умер после UPDATE (остальное — настоящий диск).
// Домен уже загружен setup-файлом Vitest с настоящим fs, поэтому тест сбоя берёт свежую копию модуля (`freshEncryptHr`).
// С `hold` удаление не падает, а ждёт: запуск стоит посередине (тест второго запуска).
const crash = vi.hoisted(() => ({ onName: null as string | null, hold: null as Promise<void> | null, held: false, release: () => {} }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const rm: typeof actual.rm = async (target, options) => {
    if (crash.onName && String(target).endsWith(crash.onName)) {
      if (!crash.hold) throw new Error('процесс упал');
      crash.held = true;
      await crash.hold;
    }
    return actual.rm(target, options);
  };
  return { ...actual, rm };
});

// Шифрование кадровых файлов (E1, решение 9): шов — загрузка через payroll/hr, чтение readPhoto и сырые байты на диске.
let w: World;
let pw: PayrollWorld;
const T0 = new Date('2026-12-04T07:00:00Z');
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 0xff, 0xd9]);
const TEST_KEY_B64 = process.env.HR_FILES_KEY!; // тестовый ключ из vitest.config.ts — им же шифрует загрузка
const KEY_ENV = { HR_FILES_KEY: TEST_KEY_B64 };
const PDF = new Uint8Array([...Buffer.from('%PDF-1.4\n'), ...Buffer.from('кадровый договор')]);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  pw = await makePayrollWorld(w);
});
afterEach(() => {
  crash.release(); // упавший тест не оставляет запуск висеть на удалении
  Object.assign(crash, { onName: null, hold: null, held: false });
  vi.restoreAllMocks();
});

async function uploadHr(bytes: Uint8Array<ArrayBuffer>, mimeType: string) {
  const r = await uploadHrDocument(w.ctx.chief, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'contract', bytes, mimeType, consentGiven: true });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const [row] = await getDb().select({ file: files }).from(hrDocuments).innerJoin(files, eq(files.id, hrDocuments.fileId))
    .where(eq(hrDocuments.id, r.data.hrDocumentId));
  return row.file;
}
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const onDisk = (relPath: string) => readFile(path.join(config.uploadDir, relPath));
async function opened(ctx: Ctx, fileId: string) {
  const r = await readPhoto(ctx, { fileId });
  if (!r.ok) return r;
  return { ok: true as const, bytes: new Uint8Array(await new Response(r.data.stream).arrayBuffer()), size: r.data.size, mimeType: r.data.mimeType };
}

describe('кадровые файлы на диске зашифрованы (E1)', () => {
  it('PDF и JPEG: на диске не %PDF и не FFD8 и не равны входу; через readPhoto — исходные байты и верный size', async () => {
    for (const [bytes, mime] of [[PDF, 'application/pdf'], [JPEG, 'image/jpeg']] as const) {
      const row = await uploadHr(bytes, mime);
      expect(row.encrypted).toBe(true);
      expect(row.size).toBe(bytes.length);
      const raw = await onDisk(row.path);
      expect(raw.subarray(0, 4).toString('latin1')).not.toBe('%PDF');
      expect([raw[0], raw[1]]).not.toEqual([0xff, 0xd8]);
      expect(raw.includes(Buffer.from(bytes.subarray(0, 8)))).toBe(false);
      const back = await opened(w.ctx.chief, row.id);
      expect(back).toMatchObject({ ok: true, size: bytes.length, mimeType: mime });
      expect(Buffer.from((back as { bytes: Uint8Array }).bytes).equals(Buffer.from(bytes))).toBe(true);
    }
  });

  it('некадровый файл не шифруется: байты на диске — как загружены', async () => {
    const r = await storePhoto(w.ctx.purchaser, { idempotencyKey: randomUUID(), bytes: JPEG, mimeType: 'image/jpeg', purpose: 'goods', exifTakenAt: null, fileModifiedAt: null });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const [row] = await getDb().select().from(files).where(eq(files.id, r.data.fileId));
    expect(row).toMatchObject({ encrypted: false, sha256: sha(JPEG) });
    expect((await onDisk(row.path)).equals(Buffer.from(JPEG))).toBe(true);
  });

  it('подменённый на диске файл (не тот ключ или тег) → NOT_FOUND и запись files.decrypt_failed в логе', async () => {
    const row = await uploadHr(PDF, 'application/pdf');
    const raw = await onDisk(row.path);
    raw[raw.length - 1] ^= 0xff;
    await writeFile(path.join(config.uploadDir, row.path), raw);
    const spy = vi.spyOn(logger, 'error');
    expect(await readPhoto(w.ctx.chief, { fileId: row.id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(spy).toHaveBeenCalledWith('files.decrypt_failed', { fileId: row.id });
  });
});

const sameBytes = (r: unknown, expected: Uint8Array) => Buffer.from((r as { bytes: Uint8Array }).bytes).equals(Buffer.from(expected));

describe('кадровые файлы до шифрования (E2)', () => {
  it('строка encrypted = false читается как есть; files:encrypt-hr шифрует её, файл открывается; повторный запуск ничего не портит', async () => {
    const row = await uploadHr(PDF, 'application/pdf');
    await writeFile(path.join(config.uploadDir, row.path), PDF); // как лежал до R53: открытый файл
    await getDb().update(files).set({ encrypted: false }).where(eq(files.id, row.id));
    expect(sameBytes(await opened(w.ctx.chief, row.id), PDF)).toBe(true);

    expect(await encryptPlainHrFiles(KEY_ENV)).toEqual({ encrypted: 1, missing: 0 });
    const [after] = await getDb().select().from(files).where(eq(files.id, row.id));
    expect(after).toMatchObject({ encrypted: true, size: PDF.length, sha256: row.sha256 });
    expect(after.path).not.toBe(row.path);
    expect(existsSync(path.join(config.uploadDir, row.path))).toBe(false);
    expect((await onDisk(after.path)).subarray(0, 4).toString('latin1')).not.toBe('%PDF');
    expect(sameBytes(await opened(w.ctx.chief, row.id), PDF)).toBe(true);

    expect(await encryptPlainHrFiles(KEY_ENV)).toEqual({ encrypted: 0, missing: 0 });
    const [again] = await getDb().select().from(files).where(eq(files.id, row.id));
    expect(again.path).toBe(after.path);
    expect(sameBytes(await opened(w.ctx.chief, row.id), PDF)).toBe(true);
  });
});

// Блок ревью 23: шифровать и удалять открытые копии — только явно заданным верным ключом сервера (необратимо, персональные данные).

/** Кадровый файл, как лежал до R53: открытый на диске, `encrypted = false`, sha256 открытого содержимого. */
async function plainHrRow() {
  const row = await uploadHr(PDF, 'application/pdf');
  await writeFile(path.join(config.uploadDir, row.path), PDF);
  await getDb().update(files).set({ encrypted: false, sha256: sha(PDF) }).where(eq(files.id, row.id));
  return row;
}
async function untouched(row: { id: string; path: string }) {
  const [same] = await getDb().select().from(files).where(eq(files.id, row.id));
  expect(same).toMatchObject({ path: row.path, encrypted: false, sha256: sha(PDF) });
  expect((await onDisk(row.path)).equals(Buffer.from(PDF))).toBe(true);
}

describe('files:encrypt-hr без явного верного HR_FILES_KEY ничего не трогает', () => {
  it('без HR_FILES_KEY в окружении — отказ с именем ключа при любом NODE_ENV', async () => {
    const row = await plainHrRow();
    for (const env of [{}, { NODE_ENV: 'development' }, { NODE_ENV: 'test' }, { NODE_ENV: 'production' }, { HR_FILES_KEY: '' }]) {
      await expect(encryptPlainHrFiles(env)).rejects.toThrow(/HR_FILES_KEY/);
    }
    await untouched(row);
  });

  it('HR_FILES_KEY не тот (уже зашифрованный файл им не открывается) — отказ «не тот», значения ключа в тексте нет', async () => {
    const sealed = await uploadHr(JPEG, 'image/jpeg'); // зашифрован ключом сервера
    const row = await plainHrRow();
    const otherKey = Buffer.from('other-hr-files-key-0123456789abc').toString('base64');
    const refused = await encryptPlainHrFiles({ HR_FILES_KEY: otherKey }).then(() => null, (e: Error) => e);
    expect(refused?.message).toMatch(/HR_FILES_KEY не тот/);
    expect(refused?.message).not.toContain(otherKey);
    await untouched(row);
    expect(sameBytes(await opened(w.ctx.chief, sealed.id), JPEG)).toBe(true);
  });

  it('скрипт вне production без HR_FILES_KEY: выход 1, текст называет ключ, значения встроенного ключа в выводе нет', async () => {
    const row = await plainHrRow();
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/encrypt-hr-files.ts'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, USER: process.env.USER, HOME: process.env.HOME, NODE_ENV: 'development', DATABASE_URL: process.env.DATABASE_URL, APP_URL: 'http://localhost:3000',
        UPLOAD_DIR: config.uploadDir, LOG_LEVEL: 'warn' },
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/HR_FILES_KEY/);
    expect(run.stdout + run.stderr).not.toContain('dev-only');
    await untouched(row);
  });
});

async function freshEncryptHr() {
  vi.resetModules();
  return (await import('./encryptHr')).encryptPlainHrFiles;
}

describe('files:encrypt-hr после сбоя посередине', () => {
  it('упали после UPDATE (открытая копия не удалена) — повторный запуск её убирает, зашифрованный файл открывается', async () => {
    const row = await plainHrRow();
    const failing = await freshEncryptHr();
    crash.onName = path.basename(row.path);
    await expect(failing(KEY_ENV)).rejects.toThrow('процесс упал');
    const [mid] = await getDb().select().from(files).where(eq(files.id, row.id));
    expect(mid.encrypted).toBe(true);
    expect(existsSync(path.join(config.uploadDir, row.path))).toBe(true); // открытая копия осталась

    crash.onName = null;
    expect(await encryptPlainHrFiles(KEY_ENV)).toEqual({ encrypted: 0, missing: 0 });
    expect(existsSync(path.join(config.uploadDir, row.path))).toBe(false);
    expect(sameBytes(await opened(w.ctx.chief, row.id), PDF)).toBe(true);
  });

  it('второй запуск, пока первый идёт, отказывает и ничего не трогает; первый доходит до конца', async () => {
    const row = await plainHrRow();
    const first = await freshEncryptHr();
    Object.assign(crash, { onName: path.basename(row.path), hold: new Promise<void>((resolve) => { crash.release = resolve; }) });
    const running = first(KEY_ENV);
    await vi.waitFor(() => expect(crash.held).toBe(true));
    const second = await encryptPlainHrFiles(KEY_ENV).then(() => null, (e: Error) => e);
    expect(second?.message).toMatch(/уже идёт/);
    expect(existsSync(path.join(config.uploadDir, row.path))).toBe(true);
    crash.release();
    expect(await running).toEqual({ encrypted: 1, missing: 0 });
    expect(existsSync(path.join(config.uploadDir, row.path))).toBe(false);
    expect(sameBytes(await opened(w.ctx.chief, row.id), PDF)).toBe(true);
  });
});

describe('sha256 кадрового файла — HMAC с ключом, а не хэш содержимого', () => {
  // По открытому sha256 владелец копии документа подтвердил бы, что он лежит в базе; HMAC без ключа не сверить.
  const hmac = (bytes: Uint8Array) => createHmac('sha256', Buffer.from(TEST_KEY_B64, 'base64')).update(bytes).digest('hex');

  it('загрузка и files:encrypt-hr пишут HMAC-SHA256 открытого содержимого с HR_FILES_KEY', async () => {
    const uploaded = await uploadHr(JPEG, 'image/jpeg');
    expect(uploaded.sha256).not.toBe(sha(JPEG));
    expect(uploaded.sha256).toBe(hmac(JPEG));

    const row = await plainHrRow();
    await encryptPlainHrFiles(KEY_ENV);
    const [after] = await getDb().select().from(files).where(eq(files.id, row.id));
    expect(after.sha256).not.toBe(sha(PDF));
    expect(after.sha256).toBe(hmac(PDF));
  });
});
