// Регистрация заявок на оплату: источник «Задач» `payables.pay` — «Ждут решения» (гл. бухгалтер, учредитель) и «К оплате» (бух. по ИП).
import { registerTaskSource, type TaskRow } from '@/domain/reports';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { waitingRequests } from './read';

async function rows(ctx: Ctx): Promise<TaskRow[]> {
  const { decide, pay } = await withTx((tx) => waitingRequests(tx, ctx));
  const at = (r: { createdAt: string }) => r.createdAt;
  return [
    ...decide.map((r): TaskRow => ({ id: `payables.pay:decide:${r.id}`, titleKey: r.nextStep === 'check' ? 'payRequests.task.check' : 'payRequests.task.approve',
      titleValues: { number: r.number, payee: r.payeeName, amount: r.amount }, href: ctx.actor.role === 'admin' || ctx.actor.role === 'chief_accountant' ? '/a/money/requests' : '/ip/requests', at: at(r), dueAt: r.dueDate, group: 'decide' })),
    ...pay.map((r): TaskRow => ({ id: `payables.pay:pay:${r.id}`, titleKey: 'payRequests.task.pay', titleValues: { number: r.number, payee: r.payeeName, amount: r.amount, due: r.dueDate },
      href: ctx.actor.role === 'ip_accountant' ? '/ip/requests' : '/a/money/requests', at: at(r), dueAt: r.dueDate, overdue: r.overdue, group: 'do' })),
  ];
}

export function registerRequests(): void {
  registerTaskSource({ id: 'payables.pay', workspaces: ['accounting', 'network', 'ip_bank'], group: 'decide', perRowGroup: true, list: rows, count: async (ctx) => (await rows(ctx)).length });
}
