import { redirect } from 'next/navigation';

const UUID = /^[0-9a-f-]{36}$/i;

/** Ссылка из строки таблицы `/money/report?edit=<id>` ведёт на карточку отчёта дня. */
export default async function ReportRedirect({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { edit } = await searchParams;
  redirect(edit && UUID.test(edit) ? `/money/report/${edit}` : '/');
}
