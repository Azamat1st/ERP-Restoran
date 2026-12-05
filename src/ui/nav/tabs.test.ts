import { describe, expect, it } from 'vitest';
import { NAV_BY_ID } from './registry';
import { activeTabId } from './tabs';

const stock = NAV_BY_ID.get('net_stock')!.tabs!;
const q = (s = '') => new URLSearchParams(s);

describe('вкладки раздела «Склады и товары»', () => {
  it('подсвечена вкладка своего адреса', () => {
    expect(activeTabId(stock, '/a/reports/balances', q())).toBe('balances');
    expect(activeTabId(stock, '/a/directory/min-stock', q())).toBe('min_stock');
  });

  it('«Отчёты» — только с group=goods: тот же адрес /a/reports без группы вкладку не занимает', () => {
    expect(activeTabId(stock, '/a/reports', q('group=goods'))).toBe('reports');
    expect(activeTabId(stock, '/a/reports', q())).toBe('balances');
  });

  it('все группы вкладок ведут на группы, которые есть в REPORT_GROUPS', () => {
    for (const tab of NAV_BY_ID.get('net_stock')!.tabs!) {
      const group = new URL(tab.href, 'http://local').searchParams.get('group');
      if (group) expect(['money', 'debts', 'payroll', 'goods', 'purchasing', 'control']).toContain(group);
    }
  });
});
