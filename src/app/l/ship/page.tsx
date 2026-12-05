import { getSettings, listLocations, listProducts } from '@/domain/catalog';
import { getLocationHome, type ShipKind } from '@/domain/movement';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { ShipForm } from './ShipForm';

const RETURN_FROM = ['restaurant', 'market', 'cex'];

/** Отгрузка без заявки и возврат на склад (§10): форма → «Кто везёт» (+ PIN) → «Отгружено». */
export default async function ShipPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { kind: raw } = await searchParams;
  const kind: ShipKind = raw === 'return' ? 'return' : 'without_request';
  const [home, locations, products, settings] = await Promise.all([getLocationHome(ctx), listLocations(ctx, { activeOnly: true }),
    listProducts(ctx, { activeOnly: true }), getSettings()]);
  if (!home.ok) return <NoAccess />;
  if (!locations.ok) throw new Error(`ship locations: ${locations.error.code}`);
  if (!products.ok) throw new Error(`ship products: ${products.error.code}`);
  const here = home.data.location;
  if (kind === 'return' && !RETURN_FROM.includes(here.type)) return <NoAccess />;
  const targets = locations.data.filter((l) => l.id !== here.id && (kind !== 'return' || l.type === 'warehouse')).map(({ id, name }) => ({ id, name }));
  return <ShipForm kind={kind} targets={targets} products={products.data.map(toSheetProduct)} workers={home.data.workers} timeZone={settings.timezone} />;
}
