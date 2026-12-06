// Тексты одним проходом (U-33, U-34, U-35, M-96): стоп-слова, апострофы и длины uz, ICU, подписи кнопок, ключи денежных словарей.
import { readdirSync, readFileSync } from 'node:fs';
import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';
import { collectButtonCaptions, messageAt } from '@/ui/tour/buttonCaptions';
import { normalizeSearch } from './search';

type Entry = { file: string; key: string; text: string };
const LOCALES = ['ru', 'uz'] as const;

function flat(value: unknown, prefix = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[prefix, value]];
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => flat(v, prefix ? `${prefix}.${k}` : k));
}
const filesOf = (locale: string) => readdirSync(`messages/${locale}`).filter((f) => f.endsWith('.json')).sort();
function entries(locale: string, skipFiles: readonly string[] = []): Entry[] {
  return filesOf(locale)
    .filter((f) => !skipFiles.includes(f))
    .flatMap((f) => flat(JSON.parse(readFileSync(`messages/${locale}/${f}`, 'utf8'))).map(([key, text]) => ({ file: f.replace('.json', ''), key: `${f.replace('.json', '')}.${key}`, text })));
}
/** Подстановки и ICU-ветки не считаются словами и знаками текста. */
const plain = (text: string) => text.replace(/\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, '').replace(/\s+/g, ' ').trim();
const wordsOf = (text: string) => plain(text).split(' ').filter((w) => /[\p{L}\d]/u.test(w)).length;

/** identity.json правит пользователь отдельно (незакоммиченные правки) — его тексты в проход не входят. */
const USER_FILES = ['identity.json'];

describe('стоп-слова словарей (U-33, U.3.8)', () => {
  const RU_STOP = /вслепую|ключ отправки|заготовк|фото не с камеры|часы телефона|работать за точку|отправить админу|работник|менеджер точки/i;
  const UZ_STOP = /koʻr-koʻrona|yuborish kaliti|ishchi|adminga joʻnatish/i;
  it.each([['ru', RU_STOP], ['uz', UZ_STOP]] as const)('%s: ни одного стоп-слова', (locale, stop) => {
    const hits = entries(locale, USER_FILES).filter((e) => stop.test(plain(e.text)));
    expect(hits.map((e) => `${e.key} = ${e.text}`)).toEqual([]);
  });

  it('нет сырых кодов, ISO-дат и «count»/«spoiled» в тексте для людей', () => {
    for (const locale of LOCALES) {
      const hits = entries(locale, USER_FILES).filter((e) => /\b(count|spoiled|pcs|invoice)\b/i.test(plain(e.text)) || /\d{4}-\d{2}-\d{2}/.test(plain(e.text)));
      expect(hits.map((e) => `${locale}: ${e.key} = ${e.text}`)).toEqual([]);
    }
  });
});

describe('апострофы uz (U-35)', () => {
  const uz = entries('uz');
  it('нет ASCII «\'», U+2018, U+2019, «`» и «´» — только U+02BB и U+02BC', () => {
    expect(uz.filter((e) => /['‘’`´]/.test(e.text)).map((e) => e.key)).toEqual([]);
  });
  it('oʻ, gʻ — U+02BB после o/g; тутук-белгиси U+02BC — после любой другой буквы', () => {
    expect(uz.filter((e) => /[^oOgG]ʻ|[oOgG]ʼ/.test(e.text)).map((e) => `${e.key} = ${e.text}`)).toEqual([]);
  });
  it('поиск приводит все варианты к одному (matchesSearch)', () => {
    const variants = ["Oʻzbek g'alla", 'Oʻzbek gʻalla', 'O’zbek g‘alla', 'Oʼzbek gʼalla', 'O`zbek g´alla'];
    expect(new Set(variants.map(normalizeSearch)).size).toBe(1);
  });
});

describe('длины по uz (U-35)', () => {
  const uz = new Map(entries('uz').map((e) => [e.key, e.text]));
  const by = (re: RegExp) => [...uz].filter(([k]) => re.test(k));
  const tooLong = (list: Array<[string, string]>, limit: number, count: (t: string) => number) =>
    list.filter(([, t]) => count(t) > limit).map(([k, t]) => `${k} (${count(t)}) = ${t}`);
  it('плитка — не больше 2 слов', () => {
    expect(tooLong(by(/^(tour\.title\.tile-|nav\.home\.card)/), 2, wordsOf)).toEqual([]);
  });
  it('пункт меню — не больше 24 знаков', () => {
    expect(tooLong(by(/^nav\.([a-zA-Z]+|overview\.[a-zA-Z]+|tab\.[a-zA-Z]+|group\.[a-zA-Z]+)$/), 24, (t) => plain(t).length)).toEqual([]);
  });
  it('объяснение шага экскурсии — не больше 200 знаков', () => {
    expect(tooLong(by(/^tour\.(common|network|accounting|ip_bank|cash|restaurant|market|warehouse|cex|purchasing|items)\./), 200, (t) => t.length)).toEqual([]);
  });
  it('призыв — не больше 60 знаков', () => {
    expect(tooLong(by(/^(tour\.call|nav\.action\.)/), 60, (t) => t.length)).toEqual([]);
  });
});

describe('кнопки (U-34)', () => {
  const captions = collectButtonCaptions(['src/app', 'src/ui'], ['src/ui/tour']);
  it.each(LOCALES)('%s: подпись кнопки — не больше 3 слов', (locale) => {
    const bad = new Set<string>();
    for (const c of captions) {
      const text = messageAt(locale, c.fullKey);
      if (text && wordsOf(text) > 3) bad.add(`${c.fullKey} (${wordsOf(text)}) = ${text}`);
    }
    expect([...bad].sort()).toEqual([]);
  });
});

describe('ICU (U-35, M-96)', () => {
  it.each(LOCALES)('%s: каждый текст разбирается, plural полон (ru — one/few/many/other, uz — one/other)', (locale) => {
    const need = locale === 'ru' ? ['one', 'few', 'many', 'other'] : ['one', 'other'];
    const bad: string[] = [];
    for (const e of entries(locale)) {
      try {
        new IntlMessageFormat(e.text, locale);
      } catch {
        bad.push(`${e.key}: не разбирается`);
        continue;
      }
      for (const m of e.text.matchAll(/\{\w+,\s*plural,\s*((?:[^{}]|\{[^{}]*\})*)\}/g)) {
        const forms = [...m[1].matchAll(/(?:^|\s)(zero|one|two|few|many|other)\s*\{/g)].map((x) => x[1]);
        if (!need.every((f) => forms.includes(f))) bad.push(`${e.key}: plural без ${need.filter((f) => !forms.includes(f)).join('/')}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('денежные словари (M-96)', () => {
  const MONEY = ['money', 'cash', 'cashctl', 'bank', 'transfers', 'payRequests', 'payroll', 'advances', 'debts', 'incomes', 'founders', 'foundersBoard', 'hr'];
  it.each(MONEY)('%s: ключи ru и uz совпадают, строки не пустые', (ns) => {
    const read = (l: string) => flat(JSON.parse(readFileSync(`messages/${l}/${ns}.json`, 'utf8')));
    const [ru, uz] = [read('ru'), read('uz')];
    expect(uz.map(([k]) => k).sort()).toEqual(ru.map(([k]) => k).sort());
    expect([...ru, ...uz].filter(([, t]) => !/\S/.test(t))).toEqual([]);
  });
});

describe('переименования прохода', () => {
  it('ФОТ % за месяц и «Начальные остатки товара»', () => {
    expect(messageAt('ru', 'reports.col.fotPct')).toBe('ФОТ % за месяц');
    expect(messageAt('ru', 'common.docKind.opening')).toBe('Начальные остатки товара');
    expect(messageAt('uz', 'common.docKind.opening')).toBe('Tovar boshlangʻich qoldiqlari');
  });
});
