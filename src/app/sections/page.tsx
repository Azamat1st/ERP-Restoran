import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { SectionsView } from './SectionsView';

/** «Разделы»: меню пространства на весь экран телефона. Без сессии — ничего (уводит GateRedirect). */
export default async function SectionsPage() {
  if (!(await currentCtx())) return null;
  return (
    <Screen titleKey="nav.sectionsPage.title">
      <SectionsView />
    </Screen>
  );
}
