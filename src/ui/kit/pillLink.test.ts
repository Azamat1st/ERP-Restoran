// Условие ревью 20: вид пилюли-ссылки живёт в ките в одном месте (`PillLink`), экраны его импортируют, а не копируют класс.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src');
const SIGNATURE = 'aria-[current=true]:bg-black';
const HOME = 'ui/kit/PillLink.tsx';

const filesUnder = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? filesUnder(path) : /\.tsx?$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
});

describe('PillLink — единственное место вида ссылки-выбора', () => {
  it('класс выбранной пилюли-ссылки объявлен только в ките, экраны прогноза, показателей и периода берут PillLink', () => {
    const owners = filesUnder(ROOT).filter((f) => readFileSync(f, 'utf8').includes(SIGNATURE)).map((f) => relative(ROOT, f));
    expect(owners).toEqual([HOME]);
    for (const screen of ['app/a/money/flow/PointForecastBlock.tsx', 'app/a/indicators/page.tsx', 'ui/table/PeriodPresetLinks.tsx']) {
      expect(readFileSync(join(ROOT, screen), 'utf8'), screen).toContain("from '@/ui/kit/PillLink'");
    }
  });
});
