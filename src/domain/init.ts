import { register as platform } from './platform/register';
import { register as identity } from './identity/register';
import { register as catalog } from './catalog/register';
import { register as files } from './files/register';
import { register as ledger } from './ledger/register';
import { register as purchasing } from './purchasing/register';
import { register as receiving } from './receiving/register';
import { register as movement } from './movement/register';
import { register as alerts } from './alerts/register';
import { register as reports } from './reports/register';
import { register as feedback } from './feedback/register';
import { register as money } from './money/register';
import { register as payroll } from './payroll/register';
import { register as cash } from './cash/register';
import { register as payables } from './payables/register';
import { register as bank } from './bank/register';
import { register as sales } from './sales/register';
import { register as production } from './production/register';

const MODULES = [platform, identity, catalog, files, ledger, purchasing, receiving, movement, alerts, reports, feedback, money, payroll, cash, payables, bank, sales, production];

// Флаг на globalThis — по той же причине, что и реестр тревог (разные бандлы Next с разными копиями модулей).
const INIT_KEY = '__erpDomainInitialized';
const scope = globalThis as unknown as Record<string, boolean | undefined>;

/** Регистрирует виды тревог и фоновые проверки всех модулей. Повторный вызов ничего не делает. */
export function initDomain(): void {
  if (scope[INIT_KEY]) return;
  scope[INIT_KEY] = true;
  for (const register of MODULES) register();
}
