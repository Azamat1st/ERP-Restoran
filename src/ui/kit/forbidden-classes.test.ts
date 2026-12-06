import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORBIDDEN_CLASS_EXCEPTIONS } from './forbidden-classes.exceptions';

// Шов U-1: экраны собираются из токенов D·Nur, а не из сырой палитры Tailwind. Tailwind молча не генерирует
// неизвестный класс, поэтому нарушение видно только глазами — этот тест видит его раньше.
const COLOR_NAMES =
  'gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const COLOR_UTILITIES =
  'bg|text|border|ring|fill|stroke|from|to|via|divide|outline|decoration|accent|caret|shadow|placeholder';

const RULES: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'цвет сырой палитры (gray-500, red-600…)', pattern: new RegExp(`\\b(?:${COLOR_UTILITIES})-(?:${COLOR_NAMES})-\\d{2,3}\\b`, 'g') },
  { name: 'радиус не из токенов (rounded-lg, rounded-xl…)', pattern: /\brounded(?:-[a-z]{1,2})?-(?:sm|md|lg|xl|2xl|3xl)\b/g },
  { name: 'размер шрифта не из токенов (text-sm, text-base, text-xl…)', pattern: /\btext-(?:xs|sm|base|lg|\d?xl)\b/g },
  { name: 'произвольный #hex в классе', pattern: /\b[a-z-]+-\[#[0-9a-fA-F]{3,8}\]/g },
  { name: 'произвольный размер в px (h-[48px])', pattern: /\b[a-z-]+-\[-?\d+(?:\.\d+)?px\]/g },
  { name: '#hex в style', pattern: /\b(?:color|background(?:Color)?|fill|stroke|borderColor)\s*:\s*['"]#[0-9a-fA-F]{3,8}['"]/g },
];

const SRC = path.resolve(import.meta.dirname, '../..');
// Ключи исключений — пути от корня проекта (родитель src), а не от cwd: тест не зависит от того, откуда его запустили.
const ROOT = path.dirname(SRC);

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(full);
    const isSource = /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name);
    return isSource ? [full] : [];
  });
}

// Комментарии объясняют, какие классы ушли: их не проверяем. Разбор посимвольный: `//` и `/*` внутри строк и
// шаблонов (`'https://…'`, `` `a // b` ``) комментарием не считаются, иначе хвост строки с классами пропал бы.
// Ограничение теста: классы, собранные из частей (`bg-${color}-100`), и .css-файлы он не ловит.
function stripComments(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '\'' || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== ch) j += code[j] === '\\' ? 2 : 1;
      out += code.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end === -1 ? code.length : end + 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function violationsOf(file: string): string[] {
  const code = stripComments(readFileSync(file, 'utf8'));
  return RULES.flatMap(({ name, pattern }) => {
    const hits = code.match(pattern) ?? [];
    return hits.length > 0 ? [`${name}: ${[...new Set(hits)].join(', ')}`] : [];
  });
}

const dirty = new Map<string, string[]>();
for (const file of listSources(SRC)) {
  const found = violationsOf(file);
  if (found.length > 0) dirty.set(path.relative(ROOT, file), found);
}

describe('запрещённые классы (токены D·Nur, U-1)', () => {
  it('вне списка исключений нет классов сырой палитры, радиусов и размеров не из токенов', () => {
    const offenders = [...dirty.entries()]
      .filter(([file]) => !FORBIDDEN_CLASS_EXCEPTIONS.includes(file))
      .map(([file, found]) => `${file}\n    ${found.join('\n    ')}`);
    expect(offenders, 'файлы с запрещёнными классами — перенеси на токены или (временно) добавь в исключения').toEqual([]);
  });

  it('в списке исключений нет файлов, которые уже чисты или исчезли — список только сокращается', () => {
    const stale = FORBIDDEN_CLASS_EXCEPTIONS.filter((file) => !dirty.has(file));
    expect(stale, 'удали эти файлы из forbidden-classes.exceptions.ts').toEqual([]);
  });

  it('правила действительно ловят нарушения (контроль самого теста)', () => {
    const sample = 'className="bg-gray-100 rounded-xl text-sm h-[48px] text-[#fff]"';
    const caught = RULES.filter(({ pattern }) => (sample.match(pattern) ?? []).length > 0).map((r) => r.name);
    expect(caught).toHaveLength(5);
    expect('className="bg-surface rounded-card text-body h-control text-green-text"').not.toMatch(
      new RegExp(RULES.slice(0, 5).map((r) => r.pattern.source).join('|')),
    );
  });

  it('комментарий не прячет классы: `//` внутри строки не обрезает хвост, а настоящие комментарии не проверяются', () => {
    const code = "const a = 'a // b'; const cls = 'bg-gray-100'; // text-sm тут только в комментарии\n/* rounded-xl */";
    const stripped = stripComments(code);
    expect(stripped).toContain('bg-gray-100');
    expect(stripped).not.toContain('text-sm');
    expect(stripped).not.toContain('rounded-xl');
  });
});
