import { getPurchaserHome } from '@/domain/purchasing';
import { Screen } from '@/ui/kit/Screen';
import { purchaserAccess } from '../access';
import { TaskBoard } from '../TaskBoard';

/** «Закупить»: задачи закупщика (заявки склада, нехватка, минимум) — взять, отпустить, купить несколько сразу. Число на главной = строкам здесь. */
export default async function PurchaserTasksPage() {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const home = await getPurchaserHome(access.data);
  if (!home.ok) throw new Error(`purchaser tasks: ${home.error.code}`);
  return (
    <Screen titleKey="purchasing.ui.tasks.title" backHref="/p">
      <TaskBoard tasks={home.data.tasks} meId={access.data.actor.userId} />
    </Screen>
  );
}
