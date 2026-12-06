// Мир покупателей (третий круг, САЛОМ): покупатель-заготовка «Покупатель 1» с ИНН и ценами на рис и воду.
// Отдельно от world.ts: общий мир не меняется, чужие счётчики не плывут. Системные статьи уже завёл makeWorld (extendMoneyWorld).
import type { Id, Money } from '@/domain/platform/types';
import type { World } from './world';

/** Цены «Покупателя 1» в копейках: рис за кг, вода за штуку. */
export const SALES_WORLD_PRICES = { rice: 15_000, water: 8_000 } as const;
export const SALES_WORLD_CUSTOMER = { name: 'Покупатель 1', inn: '000000000101', paymentDays: 7 } as const;
/** Дата начала цен мира — заведомо раньше любых часов тестов. */
export const SALES_WORLD_PRICES_FROM = '2020-01-01';

export type SalesWorld = { customerId: Id; prices: { rice: Money; water: Money } };

/** Заводит «Покупателя 1» (автор — учредитель) и его цены на рис и воду. Вызывать после makeWorld(). */
export async function addSalesWorld(w: World): Promise<SalesWorld> {
  const { getDb } = await import('@/db/client');
  const { customerPrices, customers } = await import('@/db/schema');
  const { normName } = await import('@/domain/catalog');
  const now = w.ctx.admin.now; // часы мира (w.setNow), не часы машины
  const adminId = w.ctx.admin.actor.userId;
  return getDb().transaction(async (tx) => {
    const [customer] = await tx.insert(customers).values({
      name: SALES_WORLD_CUSTOMER.name, nameNorm: normName(SALES_WORLD_CUSTOMER.name), inn: SALES_WORLD_CUSTOMER.inn,
      paymentDays: SALES_WORLD_CUSTOMER.paymentDays, idempotencyKey: 'sales-world-customer', createdBy: adminId, createdAt: now,
    }).returning({ id: customers.id });
    await tx.insert(customerPrices).values([
      { productId: w.products.rice, price: SALES_WORLD_PRICES.rice },
      { productId: w.products.water, price: SALES_WORLD_PRICES.water },
    ].map((l) => ({ ...l, customerId: customer.id, validFrom: SALES_WORLD_PRICES_FROM, batchKey: 'sales-world-prices', approvedBy: adminId, createdAt: now })));
    return { customerId: customer.id, prices: { ...SALES_WORLD_PRICES } };
  });
}
