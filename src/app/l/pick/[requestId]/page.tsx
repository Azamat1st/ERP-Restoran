import { getSettings } from '@/domain/catalog';
import { getPickList } from '@/domain/movement';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { PickFlow } from './PickFlow';

/** Сборка и отгрузка (§13): лист сборки → «Кто везёт» + PIN → «Отгружено» — один маршрут, три экрана. */
export default async function PickPage({ params }: { params: Promise<{ requestId: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { requestId } = await params;
  const [list, settings] = await Promise.all([getPickList(ctx, { requestId }), getSettings()]);
  if (!list.ok && (list.error.code === 'FORBIDDEN' || list.error.code === 'VALIDATION')) return <NoAccess />;
  if (!list.ok) {
    return (
      <Screen titleKey="movement.home.toPick" backHref="/l">
        <EmptyState titleKey={list.error.code === 'NOT_FOUND' ? 'errors.notFound' : list.error.messageKey} actionHref="/l" actionLabelKey="movement.request.toHome" />
      </Screen>
    );
  }
  return <PickFlow list={list.data} timeZone={settings.timezone} />;
}
