import { describe, expect, it } from 'vitest';
import ru from '../../../messages/ru/payroll.json';
import { transferLine } from './transferLine';

const card = ru.screen.card as Record<string, string>;
const t = (key: string, values: Record<string, string> = {}) =>
  card[key.replace(/^card\./, '')].replace(/\{(\w+)\}/g, (_, name: string) => values[name]);

describe('строка перевода в карточке сотрудника', () => {
  it('месяц перевода — датой 1-го числа, без «2026-12»', () => {
    expect(transferLine({ fromMonth: '2026-12', place: 'Ресторан 1', cancelled: false }, t)).toBe('с 01.12.2026 · Ресторан 1');
    expect(transferLine({ fromMonth: '2027-01', place: 'Маркет', cancelled: true }, t)).toBe(`с 01.01.2027 · Маркет · ${card.cancelled}`);
  });
});
