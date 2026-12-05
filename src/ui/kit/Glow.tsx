type Spot = { blob: 'green' | 'lime' | 'teal'; style: Record<string, string | number> };

// Места пятен — как в образце D·Nur (components.html). Размеры и сдвиги — геометрия рисунка, не токены.
const SPOTS: Record<'panel' | 'card', readonly Spot[]> = {
  panel: [
    { blob: 'green', style: { left: -200, top: -200, width: 620, height: 400, transform: 'rotate(-14deg)' } },
    { blob: 'lime', style: { left: 40, top: -120, width: 420, height: 260, transform: 'rotate(10deg)' } },
    { blob: 'teal', style: { left: -160, bottom: -180, width: 520, height: 320 } },
  ],
  card: [
    { blob: 'green', style: { right: -120, top: 20, width: 420, height: 240, transform: 'rotate(-18deg)', opacity: 0.8 } },
    { blob: 'teal', style: { left: -100, bottom: -80, width: 340, height: 220 } },
  ],
};

/** «Нур» — неподвижное мягкое свечение. Родитель: `relative overflow-hidden`; контент поверх — `relative`. */
export function Glow({ variant = 'card' }: { variant?: 'panel' | 'card' }) {
  return (
    <div className="glow" aria-hidden="true">
      {SPOTS[variant].map((spot) => (
        <div key={spot.blob} className={`glow__blob glow__blob--${spot.blob}`} style={spot.style} />
      ))}
    </div>
  );
}
