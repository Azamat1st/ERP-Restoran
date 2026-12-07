import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { getEmployee, getEmployeeDebtBalance, getOpenDismissal, listUnlinkedAccounts } from '@/domain/payroll';
import { localDateIn } from '@/domain/platform';
import { resolveLocale } from '@/i18n/locale';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import { formatDate, formatMoney } from '@/i18n/format';
import { AdvanceForm, DismissDecision, DismissForm, OpeningDebtForm } from '@/ui/payroll/EmployeeMoney';
import { CancelTransferButton, LinkForm, RateForm, TransferForm } from '@/ui/payroll/EmployeeActions';
import { rateLabel } from '@/ui/payroll/EmployeeRows';
import { HrSection } from '@/ui/payroll/HrSection';
import { transferLine } from '@/ui/payroll/transferLine';

const MONTH_LEN = 7;

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-small text-ink-muted">{label}</dt>
      <dd className="text-right text-body">{value}</dd>
    </div>
  );
}

/** Карточка сотрудника. Что видно — решает проекция домена: ставки и архив только у `full`; нет права — «Нет доступа» даже по прямой ссылке. */
export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const res = await getEmployee(ctx, { employeeId: id });
  if (!res.ok) return <NoAccess />;
  const { card, assignments } = res.data;
  const t = await getTranslations('payroll.screen');
  const locale = resolveLocale(await getLocale());
  const [settings, locs] = await Promise.all([getSettings(), listLocations(ctx, {})]);
  const locations = (locs.ok ? locs.data : []).filter((l) => l.isActive).map((l) => ({ id: l.id, name: l.name }));
  const names = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  const isFull = card.view === 'full';
  const rateOpts = { locale, symbol: settings.currencySymbol };
  const today = localDateIn(ctx.now, settings.timezone);
  const unlinked = isFull && !card.userId && !card.workerId ? await listUnlinkedAccounts(ctx) : null;
  const isActive = card.status === 'active';
  const [debt, openDismissal] = isFull ? await Promise.all([getEmployeeDebtBalance(ctx, { employeeId: card.id }), getOpenDismissal(ctx, { employeeId: card.id })]) : [null, null];
  const tm = await getTranslations('payroll.money');
  const where = (locationId: string | null) => (locationId ? (names.get(locationId) ?? '') : t('list.office'));
  return (
    <Screen titleKey="payroll.screen.employeeTitle" backHref={isFull ? '/a/payroll?tab=employees' : '/l/staff'}>
      <div className="space-y-4">
        <section className="space-y-3 rounded-card bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-h2">{card.fullName}</h1>
              <p className="text-small text-ink-muted">{card.position}</p>
            </div>
            <Tag tone={card.status === 'active' ? 'ok' : card.status === 'pending' ? 'warn' : 'neutral'}>{`${t(`employment.${card.employment}`)} · ${t(`status.${card.status}`)}`}</Tag>
          </div>
          <dl className="space-y-2">
            <Row label={t('card.phone')} value={card.phone ? `+${card.phone}` : null} />
            <Row label={t('card.location')} value={where(card.locationId)} />
            <Row label={t('card.hireDate')} value={card.hireDate ? formatDate(card.hireDate) : null} />
            <Row label={t('card.citizenship')} value={card.citizenship} />
            <Row label={t('card.workBasis')} value={card.workBasis} />
            <Row label={t('card.conditions')} value={card.conditions} />
            {isFull && <Row label={t('card.linked')} value={card.userId ? t('card.linkedUser') : card.workerId ? t('card.linkedWorker') : t('card.notLinked')} />}
          </dl>
        </section>
        {isFull && (
          <section className="space-y-2 rounded-card bg-white p-4" data-testid="employee-rate">
            <h2 className="text-h2">{t('card.rate')}</h2>
            <p className="text-body">{card.currentRate ? `${rateLabel(card.currentRate, t, rateOpts)} · ${t('card.since', { date: formatDate(card.currentRate.effectiveFrom) })}` : t('card.noRate')}</p>
            {card.isMixedRate && <p className="text-small text-ink-muted">{t('card.mixed')}</p>}
            <h3 className="pt-2 text-small font-semibold">{t('card.archive')}</h3>
            <ul className="space-y-1">
              {res.data.rates.filter((r) => r !== null).map((r) => (
                <li key={r.id} className="text-small text-ink-muted">{`${t('card.since', { date: formatDate(r.effectiveFrom) })}: ${rateLabel(r, t, rateOpts)}`}</li>
              ))}
            </ul>
          </section>
        )}
        <section className="space-y-2 rounded-card bg-white p-4">
          <h2 className="text-h2">{t('card.transfers')}</h2>
          <ul className="space-y-2">
            {assignments.map((a) => (
              <li key={a.id} className="space-y-2">
                <p className={`text-body ${a.cancelled ? 'text-ink-muted line-through' : ''}`}>
                  {transferLine({ fromMonth: a.fromMonth, place: where(a.locationId), cancelled: a.cancelled }, t)}
                </p>
                {isFull && !a.cancelled && a.fromMonth > today.slice(0, MONTH_LEN) && <CancelTransferButton assignmentId={a.id} />}
              </li>
            ))}
          </ul>
        </section>
        {debt?.ok && (
          <p className="rounded-card bg-white p-4 text-body" data-testid="employee-debt">{tm('debt.balance', { amount: formatMoney(debt.data.balance, { locale, symbol: settings.currencySymbol }) })}</p>
        )}
        {isFull && isActive && (
          <>
            <AdvanceForm employeeId={card.id} month={today.slice(0, MONTH_LEN)} currencySymbol={settings.currencySymbol} />
            <OpeningDebtForm employeeId={card.id} currencySymbol={settings.currencySymbol} />
            {openDismissal?.ok && openDismissal.data
              ? <DismissDecision {...openDismissal.data} canDecide={ctx.actor.role === 'admin'} />
              : <DismissForm employeeId={card.id} today={today} isOfficial={card.employment === 'official'} currencySymbol={settings.currencySymbol} />}
            <RateForm employeeId={card.id} currencySymbol={settings.currencySymbol} today={today} />
            <TransferForm employeeId={card.id} locations={locations} month={today.slice(0, MONTH_LEN)} />
          </>
        )}
        <HrSection ctx={ctx} employeeId={card.id} locale={locale} timeZone={settings.timezone} today={today} />
        {unlinked?.ok && <LinkForm employeeId={card.id} users={unlinked.data.users} workers={unlinked.data.workers} />}
      </div>
    </Screen>
  );
}
