CREATE TRIGGER supplier_debt_entries_append_only BEFORE UPDATE OR DELETE ON supplier_debt_entries FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER debt_allocations_append_only BEFORE UPDATE OR DELETE ON debt_allocations FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER inter_entity_debts_append_only BEFORE UPDATE OR DELETE ON inter_entity_debts FOR EACH ROW EXECUTE FUNCTION erp_append_only();
