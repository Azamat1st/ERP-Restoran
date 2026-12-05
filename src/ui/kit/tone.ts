// Цвета смысла (D·Nur, U.3.1): зелёный — сошлось и «лучше», красный — ТОЛЬКО «хуже» и отказ.
// Жёлтого и янтарного больше нет: предупреждение — персиковый тег, «в пути» и нейтральное — серый.
// Этот файл — единственный способ сказать «ок / предупреждение / плохо» и «рост / падение / без изменений»:
// экраны не подбирают цвет сами.
import type { IconName } from './Icon';

export type Tone = 'bad' | 'warn' | 'ok' | 'transit' | 'neutral';

export const TONE_CLASSES: Record<Tone, string> = {
  bad: 'border-line bg-white text-red-text',
  warn: 'border-transparent bg-peach text-peach-text',
  ok: 'border-transparent bg-mint text-mint-text',
  transit: 'border-transparent bg-grey-tag text-grey-tag-text',
  neutral: 'border-transparent bg-grey-tag text-grey-tag-text',
};

/** Куда пошло число. Для показателей, где «меньше — лучше» (потери, долги), вызывающий передаёт `lowerIsBetter`. */
export type Delta = 'up' | 'down' | 'flat';

/** Рост зелёный, падение красное, без изменений серое. Красный — только «хуже» (правило D·Nur). */
export const DELTA_TEXT_CLASSES: Record<Delta, string> = {
  up: 'text-green-text',
  down: 'text-red-text',
  flat: 'text-ink-muted',
};

/** На тёмной карточке зелёный светлее (контраст ≥ 4,5:1). */
export const DELTA_TEXT_CLASSES_ON_DARK: Record<Delta, string> = {
  up: 'text-green-on-dark',
  down: 'text-red',
  flat: 'text-on-dark-muted',
};

/** Иконка стрелки для `Icon` — всегда вместе с цветом: цвет один не читается (дальтонизм, солнце). */
export const DELTA_ICON: Record<Delta, IconName> = {
  up: 'arrow-up-right',
  down: 'arrow-down-right',
  flat: 'minus',
};

/**
 * «Лучше» или «хуже»: `change` — разница (новое − прежнее), 0 или не число — без изменений.
 * `lowerIsBetter`: рост показателя — плохо (долг, брак), тогда он красный, а падение зелёное.
 */
export function deltaTone(change: number, options: { lowerIsBetter?: boolean } = {}): Delta {
  if (!Number.isFinite(change) || change === 0) return 'flat';
  const isUp = change > 0;
  return isUp === !options.lowerIsBetter ? 'up' : 'down';
}

/** Главная кнопка — чёрная, одна на экран; высота 46 (`control`). Зелёная — только «Принять», её строит кит. */
export const PRIMARY_BUTTON =
  'flex min-h-control w-full items-center justify-center rounded-control bg-black px-4 text-body font-semibold text-white disabled:opacity-50';
export const SECONDARY_BUTTON =
  'flex min-h-control items-center justify-center rounded-control border border-line-input bg-white px-4 text-body font-semibold text-ink disabled:opacity-50';
export const INPUT =
  'min-h-control w-full rounded-control border border-line-input bg-white px-3 text-input outline-none focus:border-black focus:ring-2 focus:ring-black aria-[invalid=true]:border-red-text';
