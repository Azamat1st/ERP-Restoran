-- Смена и отчёт дня (M.3.6): журнал только на вставку. Строки смены, Z-отчёты и подтверждения PIN — UPDATE/DELETE отклоняет база.
CREATE TRIGGER shift_lines_append_only BEFORE UPDATE OR DELETE ON shift_lines FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER z_reports_append_only BEFORE UPDATE OR DELETE ON z_reports FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER shift_pin_confirmations_append_only BEFORE UPDATE OR DELETE ON shift_pin_confirmations FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
-- Смена: DELETE запрещён; счёт открытия и пересчёт закрытия пишутся один раз (после показа ожидаемой пересчёт не меняется);
-- ревизия растёт ровно на 1; ключи и привязка к отчёту неизменны.
CREATE FUNCTION erp_shifts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'shifts: DELETE запрещён'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.report_id IS DISTINCT FROM OLD.report_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.opened_by IS DISTINCT FROM OLD.opened_by THEN
    RAISE EXCEPTION 'shifts: ключ, отчёт и вид смены не меняются';
  END IF;
  IF OLD.opened_count IS NOT NULL AND NEW.opened_count IS DISTINCT FROM OLD.opened_count THEN
    RAISE EXCEPTION 'shifts: счёт открытия не меняется';
  END IF;
  IF OLD.closing_count IS NOT NULL AND NEW.closing_count IS DISTINCT FROM OLD.closing_count THEN
    RAISE EXCEPTION 'shifts: пересчёт закрытия не меняется';
  END IF;
  IF NEW.current_revision <> OLD.current_revision AND NEW.current_revision <> OLD.current_revision + 1 THEN
    RAISE EXCEPTION 'shifts: ревизия растёт ровно на 1';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER shifts_guard BEFORE UPDATE OR DELETE ON shifts FOR EACH ROW EXECUTE FUNCTION erp_shifts_guard();
