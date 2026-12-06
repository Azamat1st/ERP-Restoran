import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 33, U-45: снимки главной и пары экранов каждого пространства на 360 и 1280 px (ru, uz) для ревью глазами.
// Включается переменной REVIEW_SHOTS=<каталог>; в обычном прогоне пропускается. Заодно пишет находки по DOM: мелкий шрифт и узкие цели нажатия.
const OUT = process.env.REVIEW_SHOTS;
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 600_000 });
test.skip(!OUT, 'нужен REVIEW_SHOTS');

const SPACES = [
  { login: 'admin', name: 'network', extra: [] },
  { login: 'rest1', name: 'point', extra: ['/l/debts?tab=requests'] },
  { login: 'purchaser', name: 'purchaser', extra: ['/p/requests'] },
  { login: 'cashman', name: 'cash', extra: [] },
  { login: 'ipacc', name: 'ip', extra: ['/ip'] },
  { login: 'warehouse', name: 'warehouse', extra: [] },
  { login: 'cex', name: 'cex', extra: [] },
] as const;
let password = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  await makeWorld();
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('снимки пространств', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'один проект достаточно');
  mkdirSync(OUT!, { recursive: true });
  const findings: string[] = [];
  for (const space of SPACES) {
    for (const locale of ['ru', 'uz'] as const) {
      await signIn(page, space.login, password);
      if (locale === 'uz') await page.context().addCookies([{ name: 'locale', value: 'uz', url: 'http://localhost:3100' }]);
      await page.goto('/sections');
      const hrefs = await page.getByTestId('sections').locator('a[data-testid^="section-"]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
      const picks = ['/sections', hrefs[0], hrefs[Math.floor(hrefs.length / 2)], ...space.extra].filter(Boolean) as string[];
      const sizes = locale === 'ru' ? [{ width: 360, height: 740 }, { width: 1280, height: 800 }] : [{ width: 360, height: 740 }];
      for (const size of sizes) {
        await page.setViewportSize(size);
        for (const [i, href] of [...new Set(picks)].entries()) {
          await page.goto(href);
          await page.waitForLoadState('networkidle');
          const small = await page.evaluate(() => {
            const bad: string[] = [];
            for (const el of document.querySelectorAll('body *')) {
              const style = getComputedStyle(el as HTMLElement);
              const own = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
              const box = (el as HTMLElement).getBoundingClientRect();
              if (own && box.width > 0 && parseFloat(style.fontSize) < 12) bad.push(`шрифт ${style.fontSize}: ${(el.textContent ?? '').trim().slice(0, 25)}`);
              if (/^(A|BUTTON|SELECT|INPUT)$/.test(el.tagName) && box.width > 0 && (el as HTMLInputElement).type !== 'hidden' && box.height < 40 && own) bad.push(`цель ${Math.round(box.height)}px: ${(el.textContent ?? '').trim().slice(0, 25)}`);
            }
            return bad.slice(0, 6);
          });
          if (small.length) findings.push(`${space.name} ${locale} ${size.width} ${href}: ${small.join(' | ')}`);
          const slug = href.replace(/[^a-z0-9]+/gi, '_').slice(0, 40);
          await page.screenshot({ path: `${OUT}/${space.name}-${locale}-${size.width}-${i}-${slug}.png`, fullPage: false });
        }
      }
    }
  }
  writeFileSync(`${OUT}/findings.txt`, findings.join('\n'));
});
