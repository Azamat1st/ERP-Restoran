import { can } from '@/domain/identity/permissions';
import { listTasksForAssign } from '@/domain/purchasing';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { AssignBoard } from './AssignBoard';

/** «Задачи закупки» (R24): открытые задачи по заявкам; учредитель назначает закупщика, гл. бухгалтер видит то же без кнопок. */
export default async function PurchasingTasksPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const data = await listTasksForAssign(ctx);
  if (!data.ok) return <NoAccess />;
  return (
    <Screen titleKey="nav.tab.purchasingTasks" backHref="/a/reports/purchases">
      <AssignBoard groups={data.data.groups} purchasers={data.data.purchasers} canAssign={can(ctx.actor, 'tasks.assign')} />
    </Screen>
  );
}
