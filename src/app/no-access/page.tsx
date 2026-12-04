import { NoAccess } from '@/ui/kit/NoAccess';

/** «Нет доступа»: сюда ведут экраны, если у роли нет прав на адрес (§13 «Сбой»). */
export default function NoAccessPage() {
  return <NoAccess />;
}
