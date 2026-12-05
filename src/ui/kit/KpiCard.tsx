import Link from 'next/link';
import type { ReactNode } from 'react';
import { Delta } from './Delta';
import { Glow } from './Glow';

type KpiVariant = 'dark' | 'light' | 'mint';

type KpiCardProps = {
  variant?: KpiVariant;
  /** Подпись 13: «Ждут решения», «Выручка вчера». */
  label: string;
  /** Уже отформатированное главное число (`formatMoney`, `formatQty`): формат считает экран. */
  value: string;
  /** Единица у числа, мельче его: «сум», «шт». */
  unit?: string;
  delta?: { change: number; text: string; lowerIsBetter?: boolean };
  /** Число ведёт в список с тем же условием. */
  href?: string;
  /** Правая часть карточки: мини-столбцы. */
  aside?: ReactNode;
  testId?: string;
  tourId?: string;
};

const SURFACE: Record<KpiVariant, string> = {
  dark: 'relative overflow-hidden bg-panel text-on-dark on-dark',
  light: 'bg-white text-ink',
  mint: 'bg-mint text-mint-text',
};

/**
 * Карточка-число. `dark` — одна на экран (`data-kpi="dark"`): то, что ждёт сегодня; `light` — плитка-итог;
 * `mint` — «осталось», не больше одной. Порядок: подпись → число → единица → «↗ 12% к вчера».
 */
export function KpiCard({ variant = 'light', label, value, unit, delta, href, aside, testId, tourId }: KpiCardProps) {
  const dark = variant === 'dark';
  const body = (
    <>
      {dark && <Glow />}
      <div className="relative flex items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <span className={`text-small ${dark ? 'text-on-dark-muted' : variant === 'mint' ? 'text-mint-text' : 'text-ink-muted'}`}>{label}</span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-kpi tabular-nums">{value}</span>
            {unit && <span className={`text-h2 ${dark ? 'text-on-dark-muted' : 'text-ink-muted'}`}>{unit}</span>}
          </span>
          {delta && <Delta {...delta} onDark={dark} />}
        </div>
        {aside}
      </div>
    </>
  );
  const classes = `block rounded-card p-5 ${SURFACE[variant]}`;
  const attrs = { 'data-kpi': variant, 'data-testid': testId, 'data-tour': tourId };
  return href ? (
    <Link href={href} className={classes} {...attrs}>
      {body}
    </Link>
  ) : (
    <article className={classes} {...attrs}>
      {body}
    </article>
  );
}
