/** Круг с инициалами (`.avatar`): мятный фон, `mint-text`. */
export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span aria-hidden="true" className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-mint text-small font-bold text-mint-text">
      {initials}
    </span>
  );
}
