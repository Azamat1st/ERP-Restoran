// Регистрация модуля `movement` при старте: вид тревоги transfer_without_request («Принято», «Спросить отправителя»).
import { alertActionLabelKey, registerAlertType, type AlertFieldDef } from '@/domain/alerts';

const field = (key: string, format: AlertFieldDef['format']): AlertFieldDef => ({ key, labelKey: `movement.alert.field.${key}`, format });

export function register(): void {
  registerAlertType({ type: 'transfer_without_request',
    actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }, { id: 'ask', labelKey: alertActionLabelKey('ask'), isAsk: true }],
    fields: [field('from', 'text'), field('to', 'text'), field('lineCount', 'number'), field('reason', 'text')] });
  registerAlertType({ type: 'inventory_shortage', actions: INVENTORY_SHORTAGE_ACTIONS, fields: INVENTORY_SHORTAGE_FIELDS, onAction: onInventoryShortageAction });
}
// Инвентаризация (исполнитель 10b): тревога inventory_shortage с обработчиком кнопок.
import { INVENTORY_SHORTAGE_ACTIONS, INVENTORY_SHORTAGE_FIELDS, onInventoryShortageAction } from './inventory-alert';
