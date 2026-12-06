ALTER TABLE "shifts" ADD COLUMN "entry_mode" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_entry_mode_check" CHECK ("shifts"."entry_mode" in ('full','day_total'));--> statement-breakpoint
-- Итог дня Маркета (R17): режим ввода смены пишется при вставке и не меняется — `entry_mode` добавлен к неизменяемым erp_shifts_guard (0017).
CREATE OR REPLACE FUNCTION erp_shifts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'shifts: DELETE запрещён'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.report_id IS DISTINCT FROM OLD.report_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
     OR NEW.entry_mode IS DISTINCT FROM OLD.entry_mode THEN
    RAISE EXCEPTION 'shifts: ключ, отчёт, вид смены и режим ввода не меняются';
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
