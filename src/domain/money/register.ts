// Регистрация денежного модуля при старте (initDomain): резолвер ИП для identity. Виды тревог и фоновые задачи денег добавляют
// таски-владельцы причин в свои register.ts.
import { registerAccountantResolver } from '@/domain/identity/actorScope';
import { registerFounders } from './founders/register';
import { registerIncomeExpense } from './incomeExpense';
import { ipAccountantResolver } from './refs/resolver';

export function register(): void {
  registerAccountantResolver(ipAccountantResolver);
  registerIncomeExpense();
  registerFounders();
}
