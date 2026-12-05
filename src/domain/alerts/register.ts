// Регистрация модуля `alerts` при старте: фоновая проверка `alerts.escalate` (час, M.3.10).
// Виды тревог регистрируют владельцы причин в своих register.ts. Вызывается один раз из initDomain().
import { registerJob, withTx } from '@/domain/platform';
import { escalateAlerts } from './handover';

const MS_PER_HOUR = 3_600_000;

export function register(): void {
  registerJob('alerts.escalate', MS_PER_HOUR, (sys) => withTx((tx) => escalateAlerts(tx, sys)));
}
