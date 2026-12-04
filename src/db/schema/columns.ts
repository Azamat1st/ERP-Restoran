import { bigint, customType, numeric, timestamp, uuid } from 'drizzle-orm/pg-core';

/** Текст без учёта регистра (логины). */
export const citext = customType<{ data: string }>({ dataType: () => 'citext' });
/** Количество в базовой единице товара — numeric(14,3) (§3). */
export const qty = (name: string) => numeric(name, { precision: 14, scale: 3, mode: 'number' });
/** Деньги — целые копейки, bigint (§3). */
export const money = (name: string) => bigint(name, { mode: 'number' });
/** Момент времени — timestamptz. Без default: время всегда передаёт домен из ctx.now (правило 6). */
export const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
export const pk = () => uuid('id').primaryKey().defaultRandom();
