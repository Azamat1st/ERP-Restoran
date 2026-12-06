import Link from 'next/link';
import type { ComponentProps } from 'react';

const LOOK = 'inline-flex min-h-tap items-center bg-white px-4 text-small font-semibold text-ink aria-[current=true]:bg-black aria-[current=true]:text-white';

/**
 * Ссылка-выбор (период, горизонт прогноза): вид `Pill`, выбранная — `current` (aria-current, чёрная заливка). Единственное место этого вида для ссылок.
 * `anchorable` — экскурсия ставит на ссылку `data-tour` по подписи: `ANCHORABLE` в `ui/tour/autoAnchors.ts` берёт ссылки `rounded-full`, а не `rounded-pill`.
 */
export function PillLink({ current = false, anchorable = false, className = '', ...rest }: ComponentProps<typeof Link> & { current?: boolean; anchorable?: boolean }) {
  return <Link aria-current={current ? 'true' : undefined} className={`${LOOK} ${anchorable ? 'rounded-full' : 'rounded-pill'} ${className}`} {...rest} />;
}
