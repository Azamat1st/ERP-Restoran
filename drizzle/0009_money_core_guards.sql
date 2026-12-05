-- Денежное ядро (второй круг, M.3.6): журнал только на вставку. UPDATE и DELETE отклоняет база (erp_append_only из 0002).
CREATE TRIGGER money_movements_append_only BEFORE UPDATE OR DELETE ON money_movements FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER money_doc_events_append_only BEFORE UPDATE OR DELETE ON money_doc_events FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER money_doc_photos_append_only BEFORE UPDATE OR DELETE ON money_doc_photos FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER approvals_append_only BEFORE UPDATE OR DELETE ON approvals FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER closed_periods_append_only BEFORE UPDATE OR DELETE ON closed_periods FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
-- У money_docs меняются только status, current_revision (ровно +1), confirmed_at, cancelled_at; DELETE запрещён.
CREATE OR REPLACE FUNCTION erp_money_docs_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mutable constant text[] := ARRAY['status', 'current_revision', 'confirmed_at', 'cancelled_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'money_docs: DELETE запрещён' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.current_revision IS DISTINCT FROM OLD.current_revision
     AND NEW.current_revision IS DISTINCT FROM OLD.current_revision + 1 THEN
    RAISE EXCEPTION 'money_docs: current_revision меняется только ровно на +1' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'money_docs: менять можно только status, current_revision, confirmed_at, cancelled_at'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER money_docs_guard BEFORE UPDATE OR DELETE ON money_docs FOR EACH ROW EXECUTE FUNCTION erp_money_docs_guard();
