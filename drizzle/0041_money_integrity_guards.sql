-- Целостность денег (таск 34, ревью 08, 11, 12, 19): записи денег нельзя тихо переписать запросом к базе.
-- Пишущие функции приложения не меняются: триггеры оставляют ровно те UPDATE, которые делает домен.
-- Смена: статус идёт только open → submitted (нерабочая смена и сданная не меняют статус); ожидаемое и разница после сдачи
-- меняются только исправлением (ревизия ровно +1). Остальное держит erp_shifts_guard из 0017.
CREATE FUNCTION erp_shifts_money_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'open' AND NEW.status = 'submitted') THEN
    RAISE EXCEPTION 'shifts: статус меняется только open → submitted (было %, стало %)', OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('submitted', 'not_worked')
     AND (NEW.expected_closing IS DISTINCT FROM OLD.expected_closing OR NEW.diff IS DISTINCT FROM OLD.diff)
     AND NEW.current_revision IS DISTINCT FROM OLD.current_revision + 1 THEN
    RAISE EXCEPTION 'shifts: ожидаемое и разница после сдачи меняются только исправлением (ревизия +1)' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER shifts_money_guard BEFORE UPDATE ON shifts FOR EACH ROW EXECUTE FUNCTION erp_shifts_money_guard();
--> statement-breakpoint
-- Передача наличных: меняются только отметки второй стороны и решение по недостаче, и каждая — один раз
-- (насчитанное получателем, разница и сумма недостачи пишутся из пусто; решение — из `pending`). Всё остальное (вид, документ,
-- насчитанное отправителем, книга, остаток на сдачу, «снято по точкам») неизменно. DELETE запрещён.
CREATE FUNCTION erp_cash_transfers_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mutable constant text[] := ARRAY['counted_by_receiver', 'diff', 'shortage_amount', 'shortage_status', 'shortage_decided_by', 'shortage_decided_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cash_transfers: DELETE запрещён' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'cash_transfers: менять можно только отметки получателя и решение по недостаче' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (OLD.counted_by_receiver IS NOT NULL AND NEW.counted_by_receiver IS DISTINCT FROM OLD.counted_by_receiver)
     OR (OLD.diff IS NOT NULL AND NEW.diff IS DISTINCT FROM OLD.diff)
     OR (OLD.shortage_amount IS NOT NULL AND NEW.shortage_amount IS DISTINCT FROM OLD.shortage_amount) THEN
    RAISE EXCEPTION 'cash_transfers: пересчёт получателя, разница и недостача пишутся один раз' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.shortage_status IS DISTINCT FROM OLD.shortage_status
     AND NOT ((OLD.shortage_status IS NULL AND NEW.shortage_status = 'pending') OR (OLD.shortage_status = 'pending' AND NEW.shortage_status IN ('write_off', 'deduct'))) THEN
    RAISE EXCEPTION 'cash_transfers: решение по недостаче — pending → write_off | deduct, один раз' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cash_transfers_guard BEFORE UPDATE OR DELETE ON cash_transfers FOR EACH ROW EXECUTE FUNCTION erp_cash_transfers_guard();
--> statement-breakpoint
-- Премия, штраф, удержание: меняется только статус и только из `pending` (в `active` или `rejected`). Сумма, вид, автор, сотрудник, месяц — навсегда.
CREATE FUNCTION erp_payroll_adjustments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mutable constant text[] := ARRAY['status'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll_adjustments: DELETE запрещён' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'payroll_adjustments: менять можно только статус' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'pending' AND NEW.status IN ('active', 'rejected')) THEN
    RAISE EXCEPTION 'payroll_adjustments: статус меняется только из pending (было %, стало %)', OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payroll_adjustments_guard BEFORE UPDATE OR DELETE ON payroll_adjustments FOR EACH ROW EXECUTE FUNCTION erp_payroll_adjustments_guard();
--> statement-breakpoint
-- Выдача зарплаты: меняются только отмена (статус active → cancelled с причиной, автором и временем) и отметка подписи, обе — один раз.
-- Сумма, сотрудник, канал, денежный документ, месяц, ведомость и ИП — навсегда.
CREATE FUNCTION erp_payroll_payouts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mutable constant text[] := ARRAY['status', 'cancel_reason', 'cancelled_by_user_id', 'cancelled_at', 'signature_received_at', 'signature_by_user_id'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll_payouts: DELETE запрещён' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'payroll_payouts: сумма, сотрудник, канал и денежный документ не меняются' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'active' AND NEW.status = 'cancelled') THEN
    RAISE EXCEPTION 'payroll_payouts: статус меняется только active → cancelled' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.signature_received_at IS NOT NULL
     AND (NEW.signature_received_at IS DISTINCT FROM OLD.signature_received_at OR NEW.signature_by_user_id IS DISTINCT FROM OLD.signature_by_user_id) THEN
    RAISE EXCEPTION 'payroll_payouts: отметка подписи ставится один раз' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payroll_payouts_guard BEFORE UPDATE OR DELETE ON payroll_payouts FOR EACH ROW EXECUTE FUNCTION erp_payroll_payouts_guard();
