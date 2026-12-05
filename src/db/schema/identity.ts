import { bigserial, boolean, index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import type { Locale, Role } from '../../domain/platform/types';
import { locations } from './catalog';
import { citext, pk, ts } from './columns';

export const users = pgTable('users', {
  id: pk(),
  fullName: text('full_name').notNull(),
  login: citext('login').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  role: text('role').$type<Role>().notNull(),
  locationId: uuid('location_id').references(() => locations.id),
  locale: text('locale').$type<Locale>().notNull().default('ru'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

export const workers = pgTable('workers', {
  id: pk(),
  fullName: text('full_name').notNull(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  pinHash: text('pin_hash').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

export const sessions = pgTable(
  'sessions',
  {
    id: pk(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id').notNull().references(() => users.id),
    deviceId: text('device_id'),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: ts('created_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** ⊘ Попытки входа и PIN — только вставка; по ним считаются блокировки. */
export const authAttempts = pgTable(
  'auth_attempts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    kind: text('kind').$type<'login' | 'pin'>().notNull(),
    subject: text('subject').notNull(),
    ip: text('ip'),
    actorUserId: uuid('actor_user_id'),
    deviceId: text('device_id'),
    success: boolean('success').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('auth_attempts_subject_idx').on(t.kind, t.subject, t.at), index('auth_attempts_ip_idx').on(t.ip, t.at)],
);

/** Точки менеджера кассы (M-1): нет строк = все активные рестораны и Маркет. Пишет identity (`setServedLocations`). */
export const userLocations = pgTable(
  'user_locations',
  {
    userId: uuid('user_id').notNull().references(() => users.id),
    locationId: uuid('location_id').notNull().references(() => locations.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.locationId] })],
);
