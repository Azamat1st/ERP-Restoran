// Регистрация учредительской части денег: тревоги `founder_payout` и `closed_period_edit` (владелец — этот модуль).
import { alertActionLabelKey, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { fail } from '@/domain/ledger/failure';
import { registerFounderPayoutAlert } from './payouts';
import { decideClosedEditInternal } from '../closedEdit';

const field = (key: string, format: AlertFieldDef['format']): AlertFieldDef => ({ key, labelKey: `founders.alert.field.${key}`, format });
const awaitingDecision = (alert: { data: Record<string, unknown> }): boolean => alert.data.selfApproved !== true;

export function registerFounders(): void {
  registerFounderPayoutAlert();
  registerAlertType({ type: 'closed_period_edit',
    // «Разрешить / Отказать» — для просьбы; «Принято» — когда учредитель правил сам и тревога только сообщает
    actions: [{ id: 'allow', labelKey: alertActionLabelKey('allow'), availableWhen: awaitingDecision }, { id: 'deny', labelKey: alertActionLabelKey('deny'), availableWhen: awaitingDecision },
      { id: 'accepted', labelKey: alertActionLabelKey('accepted'), availableWhen: (alert) => !awaitingDecision(alert) }],
    fields: [{ ...field('kind', 'text'), valueKeyPrefix: 'founders.periodKind' }, field('scope', 'text'), field('period', 'text'),
      { ...field('docType', 'text'), valueKeyPrefix: 'common.docType' }, field('docNumber', 'number'), field('reason', 'text'), field('selfApproved', 'text')],
    onAction: async (tx, ctx, alert, actionId, input) => {
      if (actionId === 'accepted') return;
      const requestId = alert.data.requestId as string | undefined;
      if (!requestId) fail('VALIDATION', 'founders.err.alertNoDoc');
      await decideClosedEditInternal(tx, ctx, { requestId, decision: actionId === 'allow' ? 'approved' : 'rejected', comment: input.comment });
    } });
}
