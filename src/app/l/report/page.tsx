import { addDays, getShiftForm } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import { listWorkers } from '@/domain/identity';
import { localDateIn } from '@/domain/platform';
import { currentCtx } from '@/ui/identity/server';
import { SHELL_MARKER } from '@/offline/sw-source';
import { NoAccess } from '@/ui/kit/NoAccess';
import { withArticleLabels } from '@/ui/money/articleName';
import { getTranslations } from 'next-intl/server';
import { DayTotalScreen } from './DayTotalScreen';
import { ReportScreen } from './ReportScreen';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Смена и ежедневный отчёт точки (M-10 – M-20): `?date=` — день отчёта, по умолчанию сегодня в поясе бизнеса. */
export default async function ReportPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const locationId = ctx.actingLocationId;
  if (!locationId) return <NoAccess />;
  const { date } = await searchParams;
  const settings = await getSettings();
  const today = localDateIn(ctx.now, settings.timezone);
  const [form, workers, t] = await Promise.all([
    getShiftForm(ctx, { locationId, businessDate: date && DATE.test(date) ? date : today }),
    listWorkers(ctx, { locationId, active: true }), getTranslations(),
  ]);
  if (!form.ok) return <NoAccess />;
  // Маркет без ККТ сдаёт итог дня двумя суммами; без метки оболочки — service worker страницу не кэширует (R17)
  if (form.data.entryMode === 'day_total') return <DayTotalScreen data={form.data} links={{ today, yesterday: addDays(today, -1) }} />;
  const refs = { ...form.data.refs, articles: withArticleLabels(t, form.data.refs.articles), incomeArticles: withArticleLabels(t, form.data.refs.incomeArticles) };
  return (
    // Оболочка без сети (M.3.14): service worker кэширует эту страницу, только если в ней есть метка; экран рисует ReportScreen.
    <div {...{ [SHELL_MARKER]: '' }}>
      <ReportScreen data={{ ...form.data, refs }} workers={workers.ok ? workers.data.map((w) => ({ id: w.id, fullName: w.fullName })) : []} links={{ today, yesterday: addDays(today, -1) }}
        userId={ctx.actor.userId} timeZone={settings.timezone} />
    </div>
  );
}
