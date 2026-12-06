import { getTranslations } from 'next-intl/server';
import { getHrAccess, getHrOverview } from '@/domain/payroll';
import type { Ctx, Id, Locale } from '@/domain/platform/types';
import { formatDate, formatDateTime } from '@/i18n/format';
import { Tag } from '@/ui/kit/Tag';
import { ContractPeriodForm, HrUploadForm, MvdForm, PatentForm } from './HrForms';

function Block({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-card bg-white p-4" data-testid={testId}>
      <h2 className="text-h2">{title}</h2>
      {children}
    </section>
  );
}

/**
 * Кадровые блоки карточки: «Документы», «Трудовой договор», «МВД». Что показать — решает домен (`getHrAccess`): управляющий видит только
 * загрузку файла, бухгалтеры — всё по своим сотрудникам. Файлы открываются через `/api/files/:id`, каждое открытие — в журнале просмотров.
 */
export async function HrSection({ ctx, employeeId, locale, timeZone, today }: { ctx: Ctx; employeeId: Id; locale: Locale; timeZone: string; today: string }) {
  const access = await getHrAccess(ctx, { employeeId });
  if (!access.ok) return null;
  const t = await getTranslations('hr');
  const overview = access.data.canView ? await getHrOverview(ctx, { employeeId }) : null;
  const data = overview?.ok ? overview.data : null;
  const patent = data?.documents.find((d) => d.kind === 'patent') ?? null;
  const hasDocs = (data?.documents ?? []).filter((d) => d.fileId);
  return (
    <>
      <Block title={t('docs.title')} testId="hr-docs">
        {hasDocs.length === 0 ? <p className="text-small text-ink-muted">{t('docs.empty')}</p> : (
          <ul className="space-y-2">
            {hasDocs.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3">
                <a href={`/api/files/${d.fileId}`} target="_blank" rel="noreferrer" className="text-body font-semibold underline" data-testid="hr-doc-link">{t(`kind.${d.kind}`)}</a>
                <span className="text-small text-ink-muted">{formatDateTime(d.createdAt, { locale, timeZone })}</span>
              </li>
            ))}
          </ul>
        )}
        {access.data.canUpload && <HrUploadForm key={data?.documents.length ?? 0} employeeId={employeeId} />}
        {access.data.canEdit && access.data.isForeign && (
          <PatentForm key={patent?.id ?? 'new'} employeeId={employeeId} validTo={patent?.validTo ?? null} patentPayDue={patent?.patentPayDue ?? null} patentRegion={patent?.patentRegion ?? null} />
        )}
      </Block>
      {data && (
        <Block title={t('contract.title')} testId="hr-contract">
          {data.periods.length === 0 ? <p className="text-small text-ink-muted">{t('contract.empty')}</p> : (
            <ul className="space-y-1">
              {data.periods.map((p) => (
                <li key={p.id} className="text-body" data-testid="hr-period">{`${t(`contract.kind.${p.kind}`)}: ${p.fromDate} — ${p.toDate ?? t('contract.open')}`}</li>
              ))}
            </ul>
          )}
          {access.data.canEdit && <ContractPeriodForm key={data.periods.length} employeeId={employeeId} isFirst={data.periods.length === 0} />}
        </Block>
      )}
      {data && access.data.isForeign && (
        <Block title={t('mvd.title')} testId="hr-mvd">
          <div className="flex items-center gap-2">
            <Tag tone={data.mvdNotifiedOn ? 'ok' : 'warn'}>{data.mvdNotifiedOn ? t('mvd.sent', { date: formatDate(data.mvdNotifiedOn) }) : t('mvd.notSent')}</Tag>
            {!data.mvdNotifiedOn && data.mvdDeadline && <span className="text-small text-ink-muted">{t('mvd.deadline', { date: formatDate(data.mvdDeadline) })}</span>}
          </div>
          {access.data.canEdit && <MvdForm employeeId={employeeId} today={today} notifiedOn={data.mvdNotifiedOn} />}
        </Block>
      )}
    </>
  );
}
