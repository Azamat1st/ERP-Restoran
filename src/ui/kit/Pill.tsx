import type { ButtonHTMLAttributes } from 'react';

const VARIANTS = {
  light: 'bg-white text-ink',
  dark: 'bg-panel-pill text-on-dark on-dark',
  glass: 'border border-dark-border bg-dark-hover text-on-dark on-dark',
} as const;

/** Кнопка-выбор (`Сегодня ▾`, период, «выбрано»). `selected` — единственный вид «выбрано» на всех экранах: чёрная заливка. */
export function Pill({
  variant = 'light',
  selected = false,
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANTS; selected?: boolean }) {
  const look = selected ? 'bg-black text-white' : VARIANTS[variant];
  return (
    <button
      type={type}
      aria-pressed={selected ? true : undefined}
      className={`inline-flex min-h-tap items-center justify-center gap-1.5 rounded-pill px-4 text-small font-semibold disabled:opacity-50 ${look} ${className}`}
      {...rest}
    />
  );
}
