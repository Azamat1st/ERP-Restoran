import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollForTour } from './poll';
import { isScreenBusy } from './targets';

const OPTS = { intervalMs: 100, maxTries: 3 };
const fakeDom = (selectors: Record<string, boolean>, online = true) => {
  vi.stubGlobal('navigator', { onLine: online });
  vi.stubGlobal('document', { querySelector: (sel: string) => (Object.entries(selectors).some(([k, v]) => v && sel.includes(k)) ? {} : null) });
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('isScreenBusy: знакомство не стартует поверх окна и ошибки (U-41)', () => {
  it('свободный экран — не занят', () => {
    fakeDom({});
    expect(isScreenBusy()).toBe(false);
  });
  it.each(['[role="dialog"]', '[role="alertdialog"]', '[role="alert"]'])('открыто %s — занят', (sel) => {
    fakeDom({ [sel]: true });
    expect(isScreenBusy()).toBe(true);
  });
  it('нет сети — занят', () => {
    fakeDom({}, false);
    expect(isScreenBusy()).toBe(true);
  });
});

describe('pollForTour: опрос не одноразовый', () => {
  it('занятый экран шаги не собирает и не стартует', () => {
    const onReady = vi.fn();
    const build = vi.fn(() => ['a']);
    pollForTour({ ...OPTS, isBusy: () => true, build, onReady });
    vi.advanceTimersByTime(10_000);
    expect(build).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
  });

  it('постоянная ошибка не тратит попытки: стартует, когда экран освободился спустя много интервалов', () => {
    let busy = true;
    const onReady = vi.fn();
    pollForTour({ ...OPTS, isBusy: () => busy, build: () => ['a'], onReady });
    vi.advanceTimersByTime(10_000);
    busy = false;
    vi.advanceTimersByTime(100);
    expect(onReady).toHaveBeenCalledWith(['a']);
  });

  it('на свободном экране без целей сдаётся после maxTries', () => {
    const build = vi.fn(() => [] as string[]);
    pollForTour({ ...OPTS, isBusy: () => false, build, onReady: vi.fn() });
    vi.advanceTimersByTime(10_000);
    expect(build).toHaveBeenCalledTimes(3);
  });

  it('отмена останавливает опрос', () => {
    const onReady = vi.fn();
    const cancel = pollForTour({ ...OPTS, isBusy: () => false, build: () => ['a'], onReady });
    cancel();
    vi.advanceTimersByTime(1000);
    expect(onReady).not.toHaveBeenCalled();
  });
});
