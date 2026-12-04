import { describe, expect, it, vi } from 'vitest';
import { registerJob, startJobs } from './jobs';

describe('registerJob / startJobs', () => {
  it('повтор имени и неположительный период отклоняются с именем проверки', () => {
    registerJob('test.once', 60_000, () => undefined);
    expect(() => registerJob('test.once', 60_000, () => undefined)).toThrow(/test\.once/);
    expect(() => registerJob('test.zero', 0, () => undefined)).toThrow(/test\.zero/);
  });

  it('в тестах фоновые проверки не запускаются', async () => {
    const run = vi.fn();
    registerJob('test.never', 1, run);
    startJobs();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(run).not.toHaveBeenCalled();
  });
});
