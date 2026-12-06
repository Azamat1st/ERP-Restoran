// Пояс бизнеса — одно правило (§3, таск 12): граница суток в Ташкенте (UTC+5) при сессии базы в UTC.
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { localDateIn, localDateTimeIn, localDaysInterval, previousMonth, previousWeek } from './businessDay';
import { dayEndSql, dayStartSql, inLocalDaysSql, localDaySql, localDayTextSql } from './businessDaySql';
import { withTx } from './db';

const TZ = 'Asia/Tashkent';
const LAST_SECOND = new Date('2026-12-04T18:59:59Z'); // 4 декабря, 23:59:59 в Ташкенте
const MIDNIGHT = new Date('2026-12-04T19:00:00Z');    // 5 декабря, 00:00:00 в Ташкенте

describe('день в поясе бизнеса — в коде', () => {
  it('«сегодня» и настенное время меняются в местную полночь, а не в UTC', () => {
    expect([localDateIn(LAST_SECOND, TZ), localDateIn(MIDNIGHT, TZ)]).toEqual(['2026-12-04', '2026-12-05']);
    expect(localDateTimeIn(MIDNIGHT, TZ)).toBe('2026-12-05T00:00:00');
  });

  it('интервал ссылки на дни — с 00:00 первого по 23:59 последнего', () => {
    expect(localDaysInterval({ from: '2026-12-01', to: '2026-12-04' })).toEqual({ from: '2026-12-01T00:00', to: '2026-12-04T23:59' });
  });
});

describe('день в поясе бизнеса — в SQL при сессии базы в UTC', () => {
  it('местная дата, границы суток и «момент в днях периода»', async () => {
    const row = await withTx(async (tx) => {
      await tx.execute(sql`SET LOCAL TIME ZONE 'UTC'`);
      const at = (d: Date) => sql`${d.toISOString()}::timestamptz`;
      const day = { from: '2026-12-04', to: '2026-12-04' };
      const res = await tx.execute(sql`SELECT ${localDayTextSql(at(LAST_SECOND), TZ)} AS last_day, ${localDaySql(at(MIDNIGHT), TZ)}::text AS next_day,
          ${dayStartSql('2026-12-04', TZ)} = ${at(new Date('2026-12-03T19:00:00Z'))} AS start_ok, ${dayEndSql('2026-12-04', TZ)} = ${at(MIDNIGHT)} AS end_ok,
          ${inLocalDaysSql(at(LAST_SECOND), day, TZ)} AS last_in, ${inLocalDaysSql(at(MIDNIGHT), day, TZ)} AS midnight_in,
          ${inLocalDaysSql(at(MIDNIGHT), { from: '2026-12-05' }, TZ)} AS open_to, ${inLocalDaysSql(at(MIDNIGHT), {}, TZ)} AS no_bounds`);
      return res.rows[0];
    });
    expect(row).toEqual({ last_day: '2026-12-04', next_day: '2026-12-05', start_ok: true, end_ok: true, last_in: true, midnight_in: false,
      open_to: true, no_bounds: true });
  });
});

describe('«Прошлая неделя» и «Прошлый месяц» (R44, история D5)', () => {
  it('неделя — полные пн–вс перед текущей; в воскресенье текущая ещё не полная', () => {
    expect(previousWeek('2026-12-06')).toEqual({ from: '2026-11-23', to: '2026-11-29' }); // воскресенье
    expect(previousWeek('2026-12-07')).toEqual({ from: '2026-11-30', to: '2026-12-06' }); // понедельник
    expect(previousWeek('2026-12-09')).toEqual({ from: '2026-11-30', to: '2026-12-06' }); // среда
    expect(previousWeek('2027-01-03')).toEqual({ from: '2026-12-21', to: '2026-12-27' }); // воскресенье через Новый год
  });

  it('месяц — календарный: в декабре ноябрь, в январе декабрь прошлого года, февраль високосного 2028', () => {
    expect(previousMonth('2026-12-07')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(previousMonth('2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(previousMonth('2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(previousMonth('2027-03-15')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('«сегодня» берётся в поясе бизнеса: 23:30 воскресенья по Москве — ещё воскресенье', () => {
    const sundayLate = new Date('2026-12-06T20:30:00Z'); // 23:30 по Москве, в UTC — тоже воскресенье, в Ташкенте — уже понедельник
    expect(previousWeek(localDateIn(sundayLate, 'Europe/Moscow'))).toEqual({ from: '2026-11-23', to: '2026-11-29' });
    expect(previousWeek(localDateIn(sundayLate, 'Asia/Tashkent'))).toEqual({ from: '2026-11-30', to: '2026-12-06' });
  });
});
