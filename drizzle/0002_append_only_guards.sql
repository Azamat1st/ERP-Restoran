-- История 80, §7 «Неизменяемость»: журнал нельзя переписать задним числом.
-- Таблицы ⊘ — только вставка: UPDATE и DELETE отклоняет база. TRUNCATE (очистка тестовой базы) не затрагивается.
CREATE OR REPLACE FUNCTION erp_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'таблица % — только вставка: % запрещён', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation', HINT = 'Исправление — новая версия документа с причиной';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER auth_attempts_append_only BEFORE UPDATE OR DELETE ON auth_attempts FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER change_log_append_only BEFORE UPDATE OR DELETE ON change_log FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER document_lines_append_only BEFORE UPDATE OR DELETE ON document_lines FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER document_photos_append_only BEFORE UPDATE OR DELETE ON document_photos FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER document_events_append_only BEFORE UPDATE OR DELETE ON document_events FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER receipt_invoices_append_only BEFORE UPDATE OR DELETE ON receipt_invoices FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER receipt_invoice_lines_append_only BEFORE UPDATE OR DELETE ON receipt_invoice_lines FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER discrepancy_lines_append_only BEFORE UPDATE OR DELETE ON discrepancy_lines FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER alert_events_append_only BEFORE UPDATE OR DELETE ON alert_events FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
-- У documents меняются только status, current_revision, accepted_at, cancelled_at; DELETE запрещён.
CREATE OR REPLACE FUNCTION erp_documents_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mutable constant text[] := ARRAY['status', 'current_revision', 'accepted_at', 'cancelled_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'documents: DELETE запрещён' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'documents: менять можно только status, current_revision, accepted_at, cancelled_at'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER documents_guard BEFORE UPDATE OR DELETE ON documents FOR EACH ROW EXECUTE FUNCTION erp_documents_guard();
