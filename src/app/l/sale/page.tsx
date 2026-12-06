import { listProducts } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import { listCustomers, SALE_SOURCE_TYPES } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { SaleForm } from './SaleForm';

const isSource = (type: string): boolean => (SALE_SOURCE_TYPES as readonly string[]).includes(type);

/** Отгрузка покупателю (решение 19 части A2B): склад или Маркет выбирает покупателя и товары; цены и перерасход проверяет домен. */
export default async function SalePage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const home = await getLocationHome(ctx);
  if (!home.ok || !isSource(home.data.location.type)) return <NoAccess />;
  const [customers, products] = await Promise.all([listCustomers(ctx, { activeOnly: true }), listProducts(ctx, { activeOnly: true })]);
  if (!customers.ok) return <NoAccess />;
  if (!products.ok) throw new Error(`sale products: ${products.error.code}`);
  return <SaleForm customers={customers.data.map(({ id, name }) => ({ id, name }))} products={products.data.map(toSheetProduct)} />;
}
