import { getSettings, listProducts, listSuppliers } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { StockOpForm } from '../write-off/StockOpForm';

const RETURN_AT = ['warehouse', 'cex'];

/** Возврат поставщику (§10): склад и цех; поставщик, ссылка на закупку по желанию, причина, фото обязательно. Форма → «Записано». */
export default async function SupplierReturnPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [home, products, suppliers, settings] = await Promise.all([getLocationHome(ctx), listProducts(ctx, { activeOnly: true }),
    listSuppliers(ctx, { activeOnly: true }), getSettings()]);
  if (!home.ok || !RETURN_AT.includes(home.data.location.type)) return <NoAccess />;
  if (!products.ok) throw new Error(`supplier-return products: ${products.error.code}`);
  if (!suppliers.ok) throw new Error(`supplier-return suppliers: ${suppliers.error.code}`);
  return <StockOpForm kind="supplierReturn" products={products.data.map(toSheetProduct)} timeZone={settings.timezone}
    suppliers={suppliers.data.map(({ id, name }) => ({ id, name }))} />;
}
