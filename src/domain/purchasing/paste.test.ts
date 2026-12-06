import { describe, expect, it } from 'vitest';
import { formPrice, pasteLine, parsePaste, type PasteProduct } from './paste';

// Ожидаемые числа разобраны вручную по решению 10 части C: «Товар | Количество | Цена [| Сумма]», рубли → копейки.
const P: Record<string, PasteProduct> = {
  rice: { id: 'rice', name: 'Рис', baseUnit: 'kg' },
  basmati: { id: 'basmati', name: 'Рис басмати', baseUnit: 'kg' },
  flour: { id: 'flour', name: 'Мука пшеничная', baseUnit: 'kg' },
  eggs: { id: 'eggs', name: 'Яйца', baseUnit: 'pcs' },
  oil: { id: 'oil', name: 'Масло подсолнечное', baseUnit: 'l' },
  butter: { id: 'butter', name: 'Масло сливочное', baseUnit: 'kg' },
  hedgehog: { id: 'hedgehog', name: 'Ёжики мясные', baseUnit: 'kg' },
};
const PRODUCTS = Object.values(P);
const parse = (text: string, room = 50, currencySymbol?: string) => parsePaste(text, PRODUCTS, { room, currencySymbol });

describe('parsePaste — таблица из буфера', () => {
  it('Excel: табуляция, заголовок пропущен, тысячи через неразрывный пробел, десятичная запятая', () => {
    const r = parse('Товар\tКол-во\tЦена\nРис\t1 250,5\t40,50\r\n');
    expect(r.headerSkipped).toBe(true);
    expect(r.rows.map((x) => x.name)).toEqual(['Рис']);
    expect(pasteLine(r.rows[0], P.rice)).toEqual({ qtyText: '1250,5', qty: 1250.5, price: 4050, pricePasted: true, errors: {} });
  });

  it('без заголовка первая строка — данные; точка тоже десятичная; пустые строки пропускаются', () => {
    const r = parse('Рис басмати\t2.5\t120\n\n  \nЯйца\t30\t12,9\n');
    expect(r.headerSkipped).toBe(false);
    expect(r.rows.map((x) => [x.line, x.name])).toEqual([[1, 'Рис басмати'], [4, 'Яйца']]);
    expect(pasteLine(r.rows[0], P.basmati)).toMatchObject({ qty: 2.5, price: 12000 });
    expect(pasteLine(r.rows[1], P.eggs)).toMatchObject({ qty: 30, price: 1290 });
  });

  it('цены нет, есть сумма: цена = round(сумма / количество) за базовую единицу', () => {
    const r = parse('Мука пшеничная\t2,5\t\t250\nЯйца\t3\t\t100\nРис\t2\t45\t1000');
    expect(pasteLine(r.rows[0], P.flour)).toMatchObject({ qty: 2.5, price: 10000 });
    expect(pasteLine(r.rows[1], P.eggs)).toMatchObject({ qty: 3, price: 3333 });
    // цена есть — сумма не пересчитывает её
    expect(pasteLine(r.rows[2], P.rice)).toMatchObject({ qty: 2, price: 4500 });
  });

  it('у «шт» только целое; ошибки количества и цены — ключи перевода, строка остаётся', () => {
    const r = parse('Яйца\t2,5\t10\nРис\tмного\t-5\nРис\t\t40');
    expect(pasteLine(r.rows[0], P.eggs)).toEqual({ qtyText: '2,5', qty: null, price: 1000, pricePasted: true, errors: { qty: 'errors.field.integer' } });
    expect(pasteLine(r.rows[1], P.rice)).toEqual({ qtyText: 'много', qty: null, price: null, pricePasted: true, errors: { qty: 'errors.field.number', price: 'errors.field.negative' } });
    expect(pasteLine(r.rows[2], P.rice)).toMatchObject({ qty: null, price: 4000, errors: { qty: 'errors.field.required' } });
  });

  it('строк не больше, чем осталось места в форме; остальные — «не поместилось»', () => {
    const r = parse('Товар\tКол-во\tЦена\nРис\t1\t40\nЯйца\t10\t12\nМука пшеничная\t5\t30\nРис басмати\t1\t90', 2);
    expect(r.rows.map((x) => x.name)).toEqual(['Рис', 'Яйца']);
    expect(r.overflow).toBe(2);
  });

  it('CSV с «;» и кавычками; CSV с запятой — число в кавычках; символ валюты у цены не мешает', () => {
    const semi = parse('Товар;Количество;Цена\n"Масло; сливочное";1,5;"650,00 ₽"', 50, '₽');
    expect(semi.rows[0].name).toBe('Масло; сливочное');
    expect(pasteLine(semi.rows[0], P.butter)).toMatchObject({ qty: 1.5, price: 65000 });
    const comma = parse('"Масло подсолнечное","2,5","140"\n"Рис ""круглый""",1,40');
    expect(comma.rows.map((x) => x.name)).toEqual(['Масло подсолнечное', 'Рис "круглый"']);
    expect(pasteLine(comma.rows[0], P.oil)).toMatchObject({ qty: 2.5, price: 14000 });
  });
});

describe('parsePaste — сопоставление с товарами', () => {
  const matchOf = (name: string) => parse(`${name}\t1\t1`).rows[0].match;

  it('точное имя (регистр, «ё», лишние пробелы) — «найдено»', () => {
    expect(matchOf('  рис ')).toEqual({ status: 'found', productId: 'rice' });
    expect(matchOf('ежики  МЯСНЫЕ')).toEqual({ status: 'found', productId: 'hedgehog' });
  });

  it('единственное вхождение — «проверьте»: часть названия или название внутри длинной строки накладной', () => {
    expect(matchOf('басмати')).toEqual({ status: 'check', productId: 'basmati' });
    expect(matchOf('Мука пшеничная высший сорт 2 кг')).toEqual({ status: 'check', productId: 'flour' });
  });

  it('несколько — «выберите», не больше 5 кандидатов; ничего — «не найдено»', () => {
    expect(matchOf('Масло')).toEqual({ status: 'choose', candidates: ['oil', 'butter'] });
    const many = Array.from({ length: 7 }, (_, i): PasteProduct => ({ id: `s${i}`, name: `Соус ${i}`, baseUnit: 'l' }));
    expect(parsePaste('Соус\t1\t1', many, { room: 50 }).rows[0].match).toEqual({ status: 'choose', candidates: ['s0', 's1', 's2', 's3', 's4'] });
    expect(matchOf('Кинза')).toEqual({ status: 'notFound' });
  });
});

describe('formPrice — какую цену дать строке в форме', () => {
  const PREVIOUS = 3900;
  const lineOf = (text: string) => { const r = parse(text); return pasteLine(r.rows[0], P.rice); };

  it('ошибка цены во вставке («12,345») — цена пустая, прошлая цена поставщика не подставляется', () => {
    const line = lineOf('Рис\t10\t12,345');
    expect(line.errors.price).toBe('errors.field.number');
    expect(formPrice(line, PREVIOUS)).toBeNull();
  });

  it('ошибка суммы при пустой цене — тоже пусто', () => {
    expect(formPrice(lineOf('Рис\t10\t\tабв'), PREVIOUS)).toBeNull();
  });

  it('цена или сумма во вставке — она; цены во вставке не было совсем — прошлая', () => {
    expect(formPrice(lineOf('Рис\t10\t40,50'), PREVIOUS)).toBe(4050);
    expect(formPrice(lineOf('Рис\t10\t\t500'), PREVIOUS)).toBe(5000);
    expect(formPrice(lineOf('Рис\t10'), PREVIOUS)).toBe(PREVIOUS);
    expect(formPrice(lineOf('Рис\t10'), null)).toBeNull();
  });
});
