// Подписи кнопок экранов, найденные по коду (U-47): тест «каждая кнопка объяснена» берёт их отсюда. Разбор — через
// компилятор TypeScript: кнопкой считается JSX-элемент `button`, любой `*Button` и подписи листов подтверждения
// (`confirmLabel`, `cancelLabel`); подпись — вызов `t('ключ')` внутри него, где `t` связан с `useTranslations`/`getTranslations`.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/** Текст по полному ключу `<файл>.<путь>`: имя файла в messages/<locale>/ — первый сегмент. */
export function messageAt(locale: string, fullKey: string): string | undefined {
  const [file, ...path] = fullKey.split('.');
  try {
    const tree = JSON.parse(readFileSync(join('messages', locale, `${file}.json`), 'utf8')) as unknown;
    const value = path.reduce<unknown>((n, p) => (n && typeof n === 'object' ? (n as Record<string, unknown>)[p] : undefined), tree);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

export type ButtonCaption = { file: string; ns: string; key: string; fullKey: string };

const CAPTION_PROPS = new Set(['confirmLabel', 'cancelLabel']);
/** Пропсы с полным ключом подписи (`ActionButton labelKey`, `EntityForm submitLabelKey`). */
const KEY_PROPS = new Set(['labelKey', 'submitLabelKey']);
const isButtonTag = (name: string) => name === 'button' || /Button$/.test(name);

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walkFiles(path, out);
    else if (path.endsWith('.tsx') && !path.endsWith('.test.tsx')) out.push(path);
  }
  return out;
}

/** Строковые значения выражения: литерал или обе ветки `a ? 'x' : 'y'`. */
const literalsOf = (expr: ts.Expression | undefined): string[] => {
  if (!expr) return [];
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text];
  if (ts.isConditionalExpression(expr)) return [...literalsOf(expr.whenTrue), ...literalsOf(expr.whenFalse)];
  if (ts.isParenthesizedExpression(expr)) return literalsOf(expr.expression);
  return [];
};
const stringArg = (call: ts.CallExpression): string | undefined => literalsOf(call.arguments[0])[0];
const stringArgs = (call: ts.CallExpression): string[] => literalsOf(call.arguments[0]);

/** `const t = useTranslations('ns')` / `await getTranslations('ns')` → имя → пространства. */
function translatorsOf(source: ts.SourceFile): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      let init: ts.Expression = node.initializer;
      if (ts.isAwaitExpression(init)) init = init.expression;
      if (ts.isCallExpression(init) && ts.isIdentifier(init.expression) && /^(useTranslations|getTranslations)$/.test(init.expression.text)) {
        const ns = stringArg(init) ?? '';
        found.set(node.name.text, [...(found.get(node.name.text) ?? []), ns]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const tagName = (node: ts.JsxOpeningLikeElement) => node.tagName.getText();

/** Подписи кнопок всех экранов под `roots`. */
export function collectButtonCaptions(roots: readonly string[], skipDirs: readonly string[] = []): ButtonCaption[] {
  const result: ButtonCaption[] = [];
  for (const file of roots.flatMap((r) => walkFiles(r)).filter((f) => !skipDirs.some((d) => f.startsWith(`${d}/`)))) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const translators = translatorsOf(source);
    if (translators.size === 0) continue;
    const grab = (node: ts.Node) => {
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && translators.has(n.expression.text)) {
          for (const key of stringArgs(n)) for (const ns of translators.get(n.expression.text) ?? []) result.push({ file, ns, key, fullKey: ns ? `${ns}.${key}` : key });
        }
        ts.forEachChild(n, visit);
      };
      visit(node);
    };
    const walk = (node: ts.Node) => {
      if (ts.isJsxElement(node) && isButtonTag(tagName(node.openingElement))) {
        node.children.forEach(grab);
        node.openingElement.attributes.properties.forEach((p) => {
          if (ts.isJsxAttribute(p) && p.initializer && /^(label|title|children)$/.test(p.name.getText())) grab(p.initializer);
        });
      }
      if (ts.isJsxSelfClosingElement(node) && isButtonTag(tagName(node))) {
        node.attributes.properties.forEach((p) => { if (ts.isJsxAttribute(p) && p.initializer && /^(label|title)$/.test(p.name.getText())) grab(p.initializer); });
      }
      if (ts.isJsxAttribute(node) && node.initializer && CAPTION_PROPS.has(node.name.getText())) grab(node.initializer);
      if (ts.isJsxAttribute(node) && node.initializer && KEY_PROPS.has(node.name.getText())) {
        const expr = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
        for (const key of literalsOf(expr as ts.Expression | undefined)) result.push({ file, ns: '', key, fullKey: key });
      }
      ts.forEachChild(node, walk);
    };
    walk(source);
  }
  const seen = new Set<string>();
  return result.filter((c) => !seen.has(`${c.file}|${c.fullKey}`) && !!seen.add(`${c.file}|${c.fullKey}`));
}
