// catchFailure: отказ домена становится Result и тогда, когда его бросила другая копия модуля (Next даёт instrumentation и
// обработчикам запросов разные копии: обработчик тревоги из реестра на globalThis бросает «чужой» DomainFailure).
import { describe, expect, it } from 'vitest';
import { catchFailure } from './failure';

class DomainFailure extends Error {
  constructor(readonly error: { code: string; messageKey: string }) {
    super(`${error.code}: ${error.messageKey}`);
    this.name = 'DomainFailure';
  }
}

describe('catchFailure', () => {
  it('turns a DomainFailure of another module copy into Result, other errors still throw', async () => {
    const r = await catchFailure(async () => { throw new DomainFailure({ code: 'VALIDATION', messageKey: 'receiving.err.reasonsMissing' }); });
    expect(r).toEqual({ ok: false, error: { code: 'VALIDATION', messageKey: 'receiving.err.reasonsMissing' } });
    await expect(catchFailure(async () => { throw new Error('поломка'); })).rejects.toThrow('поломка');
  });
});
