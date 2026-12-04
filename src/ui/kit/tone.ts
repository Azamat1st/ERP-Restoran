// Цвета смысла (§13): красный — расхождение и ошибка, жёлтый — предупреждение, зелёный — сошлось, серый — в пути.
export type Tone = 'bad' | 'warn' | 'ok' | 'transit' | 'neutral';

export const TONE_CLASSES: Record<Tone, string> = {
  bad: 'border-red-300 bg-red-50 text-red-800',
  warn: 'border-yellow-300 bg-yellow-50 text-yellow-900',
  ok: 'border-green-300 bg-green-50 text-green-800',
  transit: 'border-gray-300 bg-gray-100 text-gray-700',
  neutral: 'border-gray-200 bg-white text-gray-600',
};

/** Широкая главная кнопка: не ниже 48 px, шрифт от 16 px. */
export const PRIMARY_BUTTON =
  'flex min-h-12 w-full items-center justify-center rounded-xl bg-gray-900 px-4 text-base font-semibold text-white disabled:opacity-50';
export const SECONDARY_BUTTON =
  'flex min-h-12 items-center justify-center rounded-xl border border-gray-300 bg-white px-4 text-base font-medium text-gray-900 disabled:opacity-50';
export const INPUT =
  'min-h-12 w-full rounded-xl border border-gray-300 bg-white px-3 text-base outline-none focus:border-gray-900 aria-[invalid=true]:border-red-600';
