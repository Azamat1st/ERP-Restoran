'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ShiftFormData } from '@/domain/cash';
import type { ShiftGap } from '@/domain/cash/types';
import type { Id, Money } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { Tag } from '@/ui/kit/Tag';
import { useViewer } from '@/ui/kit/viewer';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { Anchor, Section, SelectField, TextField } from './fields';

export type Counted = { closingCount: Money; expected: Money; diff: Money };
type Worker = { id: Id; fullName: string };

type Props = {
  data: ShiftFormData; workers: Worker[]; closing: Money | null; signerId: Id | null; counted: Counted | null; diffComment: string; diffCommentError: string | null;
  onClosing: (value: Money | null) => void; onSigner: (id: Id | null) => void; onComment: (value: string) => void; onCount: () => void;
};

/**
 * Закрытие вдвоём (M-17): вслепую пересчитать кассу, второй подтверждает PIN; только после записи показываются «ожидалось» и разница.
 * Недостача — с обязательным комментарием.
 */
export function Closing({ data, workers, closing, signerId, counted, diffComment, diffCommentError, onClosing, onSigner, onComment, onCount }: Props) {
  const t = useTranslations('cash.report');
  const locale = resolveLocale(useLocale());
  const viewer = useViewer();
  const money = (v: Money) => formatMoney(v, { locale, symbol: data.currencySymbol });
  return (
    <Section title={t('closingTitle')} hint={counted ? undefined : t('closingHint')}>
      {counted ? (
        <div className="space-y-2" data-testid="closing-result">
          <p className="text-body">{t('closingCounted', { amount: money(counted.closingCount) })}</p>
          <p className="text-body">{t('closingExpected', { amount: money(counted.expected) })}</p>
          <p className="flex items-center gap-2 text-body font-semibold">
            {t('closingDiff')}
            <Tag tone={counted.diff === 0 ? 'ok' : counted.diff > 0 ? 'warn' : 'bad'}>{counted.diff > 0 ? '+' : ''}{money(counted.diff)}</Tag>
          </p>
          {counted.diff < 0 && (
            <TextField name="diffComment" label={diffCommentError ? `${t('diffComment')} — ${t('diffCommentRequired')}` : t('diffComment')} value={diffComment} maxLength={500} onChange={onComment} />
          )}
        </div>
      ) : (
        <>
          <Anchor id="gap-closing">
            <MoneyInput name="closing" label={t('closingCount')} value={closing} currencySymbol={data.currencySymbol} onChange={onClosing} />
          </Anchor>
          {workers.length === 0 && (
            <div className="space-y-1 rounded-control bg-surface p-3 text-body" data-testid="no-signer-hint">
              <p>{t('noSigner', { location: data.location.name })}</p>
              {viewer?.role === 'admin' && <Link href="/a/directory/workers" className="font-semibold underline">{t('noSignerLink')}</Link>}
            </div>
          )}
          <Anchor id="gap-signer">
            <SelectField name="signer" label={t('signer')} placeholder={t('choose')} value={signerId} onChange={onSigner} options={workers.map((w) => ({ id: w.id, label: w.fullName }))} />
          </Anchor>
          <button type="button" disabled={closing === null || !signerId} onClick={onCount} className={PRIMARY_BUTTON}>{t('confirmCount')}</button>
        </>
      )}
    </Section>
  );
}

/** «Что осталось заполнить»: каждая строка ведёт к полю, табель — на его экран, соседняя смена — на её вкладку. */
export function GapList({ gaps, data, onJump }: { gaps: ShiftGap[]; data: ShiftFormData; onJump: (gap: ShiftGap) => void }) {
  const t = useTranslations('cash.report');
  if (gaps.length === 0) return <p role="status" className="rounded-card bg-mint p-4 text-body font-semibold text-mint-text">{t('gapsNone')}</p>;
  const label = (g: ShiftGap): string => {
    switch (g.field) {
      case 'z': return t('gap.z', { name: data.refs.registers.find((r) => r.id === g.ref)?.name ?? '' });
      case 'card': return t('gap.card', { name: data.refs.terminals.find((r) => r.id === g.ref)?.label ?? '' });
      case 'delivery': return t('gap.delivery', { name: data.refs.aggregators.find((r) => r.id === g.ref)?.name ?? '' });
      case 'shift': return t('gap.shift', { kind: t(`shiftKind.${g.ref ?? 'day'}`) });
      default: return t(`gap.${g.field}`);
    }
  };
  return (
    <section className="space-y-2 rounded-card bg-white p-4" data-testid="gaps">
      <h2 className="text-h2">{t('gapsTitle', { count: gaps.length })}</h2>
      <ul className="space-y-2">
        {gaps.map((g) => (
          <li key={g.key}>
            <button type="button" onClick={() => onJump(g)} className="flex min-h-control w-full items-center justify-between gap-3 rounded-control bg-peach px-4 text-left text-body font-semibold text-peach-text">
              <span>{label(g)}</span>
              <span aria-hidden>→</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
