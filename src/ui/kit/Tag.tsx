import type { ReactNode } from 'react';
import { TONE_CLASSES, type Tone } from './tone';

/** Тег D·Nur: статус с текстом. Цвет — только из `tone.ts`; красный текст — «просрочено», «не хватает». */
export function Tag({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex min-h-7 items-center rounded-tag border px-3 text-small font-semibold ${TONE_CLASSES[tone]}`}>
      {children}
    </span>
  );
}
