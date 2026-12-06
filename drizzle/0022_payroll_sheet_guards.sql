-- Ведомость (M.3.4): снимки строк — только вставка; у ведомости меняются статус, ревизия (ровно +1), причина и отметки
-- проверки и утверждения; DELETE запрещён; точка, месяц и ключ области неизменны.
CREATE TRIGGER payroll_sheet_lines_append_only BEFORE UPDATE OR DELETE ON payroll_sheet_lines FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE FUNCTION erp_payroll_sheets_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payroll_sheets: DELETE запрещён'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.scope_key IS DISTINCT FROM OLD.scope_key OR NEW.location_id IS DISTINCT FROM OLD.location_id
     OR NEW.month IS DISTINCT FROM OLD.month OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'payroll_sheets: область, месяц и дата создания не меняются';
  END IF;
  IF NEW.current_revision <> OLD.current_revision AND NEW.current_revision <> OLD.current_revision + 1 THEN
    RAISE EXCEPTION 'payroll_sheets: ревизия растёт ровно на 1';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payroll_sheets_guard BEFORE UPDATE OR DELETE ON payroll_sheets FOR EACH ROW EXECUTE FUNCTION erp_payroll_sheets_guard();
