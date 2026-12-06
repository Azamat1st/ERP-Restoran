// Регистрация модуля payables (пока — подотчёт закупщиков; долги поставщикам добавляет таск 17).
import { registerAdvances } from './advances/register';
import { registerDebts } from './debts/register';

export function register(): void {
  registerAdvances();
  registerDebts();
}
