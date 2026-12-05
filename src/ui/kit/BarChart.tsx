'use client';

import { useState } from 'react';

export type BarKind = 'past' | 'now' | 'forecast';
export type Bar = { label: string; value: number; display: string; kind?: BarKind };

const BAR_COLOR: Record<BarKind, string> = { past: 'bg-green', now: 'bg-black', forecast: 'bg-bar-forecast' };

type BarChartProps = {
  bars: readonly Bar[];
  /** Строка вывода под графиком: «Выше среднего на 12%». Она же подпись для диктора. */
  summary: string;
  /** Среднее — пунктир на своём уровне. */
  average?: number;
};

/**
 * Столбики D·Nur: прошлое зелёное, «сейчас» чёрное, прогноз серый; ось от нуля. Значение — по нажатию на столбец
 * (каждый столбец — кнопка, не жест). Меньше четырёх точек — не график, а число: рисует экран.
 */
export function BarChart({ bars, summary, average }: BarChartProps) {
  const [picked, setPicked] = useState<number | null>(null);
  const top = Math.max(1, ...bars.map((b) => b.value), average ?? 0);
  const percent = (value: number) => Math.max(1, Math.round((Math.max(0, value) / top) * 100));
  return (
    <figure aria-label={summary} className="flex flex-col gap-2">
      <div className="relative flex h-48 items-end gap-1 border-b border-line-divider pt-9">
        {average !== undefined && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t-2 border-dotted border-line-input" style={{ bottom: `${percent(average)}%` }} />
        )}
        {bars.map((bar, index) => (
          <button
            key={`${bar.label}-${index}`}
            type="button"
            aria-label={`${bar.label}: ${bar.display}`}
            aria-pressed={picked === index}
            onClick={() => setPicked(picked === index ? null : index)}
            className="relative flex h-full min-w-0 flex-1 items-end"
          >
            <span className={`w-full rounded-bar ${BAR_COLOR[bar.kind ?? 'past']}`} style={{ height: `${percent(bar.value)}%` }} />
            {picked === index && (
              <span className="absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-control bg-black px-2.5 py-1.5 text-small font-semibold text-white">
                {bar.display}
              </span>
            )}
          </button>
        ))}
      </div>
      <figcaption className="text-small text-ink-muted">{summary}</figcaption>
    </figure>
  );
}
