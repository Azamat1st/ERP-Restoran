import { adminCtx } from '@/ui/identity/server';
import { KitSample } from '@/ui/kit/KitSample';

/** Служебная страница-образец кита D·Nur: все компоненты на одном экране (390 и 1280 px). Только админ; данных не читает. */
export default async function KitSamplePage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  return <KitSample />;
}
