import { listProducts, listSuppliers } from '@/domain/catalog';
import { currentCtx } from '@/ui/identity/server';
import { toSheetProduct } from '../products';
import { UnplannedForm } from './UnplannedForm';

/** Приход без заказа (история 57): поставщик → слепой подсчёт → накладная (тот же шаг, что у заказа) → результат. */
export default async function UnplannedPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [suppliers, products] = await Promise.all([listSuppliers(ctx, { activeOnly: true }), listProducts(ctx, { activeOnly: true })]);
  if (!suppliers.ok) throw new Error(`unplanned suppliers: ${suppliers.error.code}`);
  if (!products.ok) throw new Error(`unplanned products: ${products.error.code}`);
  return <UnplannedForm suppliers={suppliers.data.map(({ id, name }) => ({ id, name }))} products={products.data.map(toSheetProduct)} />;
}
