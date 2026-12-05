// Резолвер ИП для identity: область бухгалтера по ИП и получатели тревог читаются из `legal_entities.accountant_user_id`.
// Бухгалтер должен быть активным и всё ещё `ip_accountant`: ИП с «осиротевшей» привязкой не открывается никому.
import { and, eq, isNotNull } from 'drizzle-orm';
import { legalEntities, users } from '@/db/schema';
import type { AccountantResolver } from '@/domain/identity/actorScope';

export const ipAccountantResolver: AccountantResolver = {
  async legalEntityIdsOf(db, userId) {
    const rows = await db.select({ id: legalEntities.id }).from(legalEntities)
      .where(and(eq(legalEntities.accountantUserId, userId), eq(legalEntities.isActive, true)));
    return rows.map((r) => r.id);
  },
  async accountantsOf(db, legalEntityId) {
    const rows = await db.select({ id: users.id }).from(legalEntities).innerJoin(users, eq(users.id, legalEntities.accountantUserId))
      .where(and(eq(legalEntities.id, legalEntityId), isNotNull(legalEntities.accountantUserId), eq(users.isActive, true), eq(users.role, 'ip_accountant')));
    return rows.map((r) => r.id);
  },
  async reassign(tx, { fromUserId, toUserId }) {
    await tx.update(legalEntities).set({ accountantUserId: toUserId }).where(eq(legalEntities.accountantUserId, fromUserId));
  },
  async release(tx, { userId }) {
    await tx.update(legalEntities).set({ accountantUserId: null }).where(eq(legalEntities.accountantUserId, userId));
  },
};
