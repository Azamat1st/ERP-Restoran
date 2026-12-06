// Регистрация модуля payables (пока — подотчёт закупщиков; долги поставщикам добавляет таск 17).
import { registerAdvances } from './advances/register';
import { registerDebts } from './debts/register';
import { registerRequests } from './requests/register';

export function register(): void {
  registerAdvances();
  registerDebts();
  registerRequests();
}
