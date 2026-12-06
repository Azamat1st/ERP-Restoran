// Регистрация модуля production при старте: вид тревоги cutting_over_waste («Принято», «Спросить»).
import { alertActionLabelKey, registerAlertType } from '@/domain/alerts';
import { CUTTING_ALERT_FIELDS } from './alert';

export function register(): void {
  registerAlertType({ type: 'cutting_over_waste',
    actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }, { id: 'ask', labelKey: alertActionLabelKey('ask'), isAsk: true }],
    fields: CUTTING_ALERT_FIELDS });
}
