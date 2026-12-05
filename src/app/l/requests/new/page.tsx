import { listProducts } from '@/domain/catalog';
import { currentCtx } from '@/ui/identity/server';
import { toSheetProduct } from '../../receive/products';
import { RequestForm } from './RequestForm';

/** Заявка (§10, §13): форма → «Отправлено». */
export default async function NewRequestPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const products = await listProducts(ctx, { activeOnly: true });
  if (!products.ok) throw new Error(`request products: ${products.error.code}`);
  return <RequestForm products={products.data.map(toSheetProduct)} />;
}
