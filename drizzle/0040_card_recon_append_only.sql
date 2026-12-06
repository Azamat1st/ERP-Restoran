CREATE TRIGGER card_reconciliations_append_only BEFORE UPDATE OR DELETE ON card_reconciliations FOR EACH ROW EXECUTE FUNCTION erp_append_only();--> statement-breakpoint
CREATE TRIGGER bank_week_closures_append_only BEFORE UPDATE OR DELETE ON bank_week_closures FOR EACH ROW EXECUTE FUNCTION erp_append_only();
