// Условия ревью 20 для прогноза денег точки: ошибка прогноза — понятная строка статуса, а не пустота;
// «денег не хватает уже сейчас» — без повтора «не хватает» (ru) и «yetishmaydi / yetmaydi» (uz).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { err } from '@/domain/platform/result';
import { loadMessages } from '@/i18n/messages';
import { ForecastView, type ForecastText } from './PointForecastBlock';

const echo: ForecastText = (key) => `[${key}]`;

describe('прогноз денег точки: вид', () => {
  it('прогноз не получен — строка статуса с текстом forecast.unavailable', () => {
    const html = renderToStaticMarkup(createElement(ForecastView, { forecast: err('NOT_FOUND', 'founders.err.locationNotFound'), locationId: 'x', t: echo, money: String }));
    expect(html).toContain('role="status"');
    expect(html).toContain('[unavailable]');
  });

  it('у текста forecast.unavailable есть ru и uz, а shortNow говорит о нехватке один раз', async () => {
    const forecastOf = async (locale: 'ru' | 'uz') => (((await loadMessages(locale)).founders as Record<string, Record<string, Record<string, string>>>).ui.forecast);
    const ru = await forecastOf('ru');
    const uz = await forecastOf('uz');
    expect(ru.unavailable).toBeTruthy();
    expect(uz.unavailable).toBeTruthy();
    expect(ru.shortNow.match(/хват/g)).toHaveLength(1);
    expect(uz.shortNow.match(/yet(maydi|ishmaydi)/g)).toHaveLength(1);
  });
});
