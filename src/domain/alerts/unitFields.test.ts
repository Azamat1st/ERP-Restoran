import { describe, expect, it } from 'vitest';
import ru from '../../../messages/ru/common.json';
import { ALERT_TYPES } from './types';
import { alertTypeDef } from './registry';

// Карточка тревоги рисует поля по объявлению вида. Единица товара в данных — код (`kg`, `pcs`); показать её строкой
// «Единица: kg» нельзя — только словом словаря `common.unit.*` («кг», «шт»).
describe('поля тревог с единицей товара', () => {
  it('поле, которое служит единицей другого поля, объявлено с подписью из common.unit', () => {
    const declared = ALERT_TYPES.flatMap((type) => {
      const fields = alertTypeDef(type)?.fields ?? [];
      const unitKeys = new Set(fields.flatMap((f) => (f.unitKey ? [f.unitKey] : [])));
      return fields.filter((f) => unitKeys.has(f.key)).map((f) => ({ type, key: f.key, valueKeyPrefix: f.valueKeyPrefix ?? null }));
    });
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((f) => f.valueKeyPrefix !== 'common.unit')).toEqual([]);
    expect(Object.keys(ru.unit).sort()).toEqual(['kg', 'l', 'pcs']);
  });
});
