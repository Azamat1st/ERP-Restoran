'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ShiftFormData } from '@/domain/cash';
import type { ShiftKind } from '@/domain/cash/types';
import type { Id } from '@/domain/platform/types';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import { OpenShift } from './OpenShift';
import { ShiftForm } from './ShiftForm';

type Props = { data: ShiftFormData; workers: { id: Id; fullName: string }[]; links: { today: string; yesterday: string } };

/** Смена и отчёт дня точки: вкладки смен дня, а в каждой — открыть, заполнить и сдать, либо итог уже сданной. */
export function ReportScreen({ data, workers, links }: Props) {
  const t = useTranslations('cash.report');
  const firstOpen = data.shifts.find((s) => s.status === 'open')?.kind;
  const firstFree = data.requiredKinds.find((k) => !data.shifts.some((s) => s.kind === k));
  const [kind, setKind] = useState<ShiftKind>(firstOpen ?? firstFree ?? data.requiredKinds[0]);
  const shift = data.shifts.find((s) => s.kind === kind);
  const header = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body font-semibold" data-testid="report-date">{data.location.name} · {data.businessDate}</p>
        <div className="flex gap-2 text-small font-semibold">
          <Link href={`/l/report?date=${links.yesterday}`} className="underline">{t('yesterday')}</Link>
          <Link href={`/l/report?date=${links.today}`} className="underline">{t('today')}</Link>
        </div>
      </div>
      {data.requiredKinds.length > 1 && (
        <div role="tablist" className="flex gap-2">
          {data.requiredKinds.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={k === kind} onClick={() => setKind(k)}
              className={`min-h-control flex-1 rounded-control border px-4 text-body font-semibold ${k === kind ? 'border-black bg-black text-white' : 'border-line-input bg-white text-ink'}`}>
              {t(`shiftKind.${k}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
  if (!shift) return <OpenShift key={kind} data={data} kind={kind} header={header} />;
  if (shift.status === 'open') return <ShiftForm key={shift.id} data={data} shift={shift} workers={workers} header={header} onSwitchKind={setKind} />;
  return (
    <Screen titleKey="cash.report.title" backHref="/l">
      <div className="space-y-4" data-testid="shift-done">
        {header}
        <div className="space-y-2 rounded-card bg-white p-4">
          <Tag tone={shift.status === 'submitted' ? 'ok' : 'neutral'}>{shift.status === 'submitted' ? t('submittedTag') : t('notWorkedTag')}</Tag>
          {shift.notWorkedReason && <p className="text-body">{t(`reason.${shift.notWorkedReason}`)}</p>}
          {data.reportId && <Link href={`/money/report/${data.reportId}`} className="block text-body font-semibold underline">{t('openCard')}</Link>}
        </div>
      </div>
    </Screen>
  );
}
