import { describe, expect, it } from 'vitest';
import { journalHref, journalPeriodHref } from './links';

// «Показать в журнале» и плитки панели (§3, §12, история 84): поля «с / по» журнала — настенное время пояса бизнеса до минуты.
const TZ = 'Asia/Tashkent';
const params = (href: string) => new URL(href, 'http://x').searchParams;

describe('ссылки в журнал', () => {
  it('«Показать в журнале»: ±15 минут вокруг момента — местное время пояса бизнеса без смещения', () => {
    const q = params(journalHref('loc-1', '2026-12-05T06:40:27.000Z', TZ));
    expect(q.get('location')).toBe('loc-1');
    expect(q.get('interval_from')).toBe('2026-12-05T11:25');
    expect(q.get('interval_to')).toBe('2026-12-05T11:55');
  });

  it('журнал за период панели: с начала первого дня по последнюю минуту последнего', () => {
    const q = params(journalPeriodHref({ from: '2026-12-01', to: '2026-12-04', locationId: null, productId: null }, TZ, { flag: 'byAdmin' }));
    expect(q.get('interval_from')).toBe('2026-12-01T00:00');
    expect(q.get('interval_to')).toBe('2026-12-04T23:59');
    expect(q.get('flag')).toBe('byAdmin');
  });
});
