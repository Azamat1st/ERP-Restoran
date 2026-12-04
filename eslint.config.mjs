import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// Веб-слой целиком: страницы, кит, словари, proxy и старт сервера.
const WEB_FILES = ['src/app/**/*.{ts,tsx}', 'src/ui/**/*.{ts,tsx}', 'src/i18n/**/*.{ts,tsx}', 'src/proxy.ts', 'src/instrumentation.ts'];
const DOMAIN_FILES = ['src/domain/**/*.ts'];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**', 'node_modules/**', 'coverage/**', 'playwright-report/**', 'test-results/**',
    '.autopilot/**', '.data/**', '.playwright-mcp/**', 'drizzle/**', 'next-env.d.ts',
  ]),
  {
    // Правило границ 5: веб-слой не знает о базе.
    files: WEB_FILES,
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(drizzle-orm|pg)(/|$)|^(@/db|(\\.\\./)+db)(/|$)',
          message: 'Веб-слой не знает о базе: зовите функции модулей домена (правило границ 5).',
        }],
      }],
    },
  },
  {
    // Правило границ 5 и 6: домен не знает о вебе и берёт время только из ctx.now / clock.
    files: DOMAIN_FILES,
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(@/(app|ui)|(\\.\\./)+(app|ui))(/|$)|^(react|react-dom|next)(/|$)',
          message: 'Домен не импортирует веб-слой, React и Next (правило границ 5).',
        }],
      }],
      'no-restricted-syntax': ['error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Время в домене — только ctx.now или clock.now() (правило границ 6).',
        },
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'Время в домене — только ctx.now или clock.now() (правило границ 6).',
        },
      ],
    },
  },
  {
    files: ['src/domain/platform/clock.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
]);
