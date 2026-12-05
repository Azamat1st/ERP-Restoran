import { getSettings, listProducts } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { IssueForm } from './IssueForm';

const ISSUE_AT = ['warehouse', 'cex'];

/** Выдача работнику (§10, истории 68–70): строки → экран работника с PIN → «Выдано». */
export default async function IssuePage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [home, products, settings] = await Promise.all([getLocationHome(ctx), listProducts(ctx, { activeOnly: true }), getSettings()]);
  if (!home.ok || !ISSUE_AT.includes(home.data.location.type)) return <NoAccess />;
  if (!products.ok) throw new Error(`issue products: ${products.error.code}`);
  return <IssueForm workers={home.data.workers} products={products.data.map(toSheetProduct)} timeZone={settings.timezone} />;
}
