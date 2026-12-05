/** Полоса занятости (`.progress`) на тёмной поверхности: зелёная заливка со свечением. `value` — 0…100. */
export function Progress({ value, label }: { value: number; label: string }) {
  const percent = Math.min(100, Math.max(0, Math.round(value)));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 rounded-full bg-dark-hover">
      <div className="h-full rounded-full bg-green shadow-progress" style={{ width: `${percent}%` }} />
    </div>
  );
}
