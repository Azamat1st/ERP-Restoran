CREATE TRIGGER bank_statements_append_only BEFORE UPDATE OR DELETE ON bank_statements FOR EACH ROW EXECUTE FUNCTION erp_append_only();--> statement-breakpoint
CREATE TRIGGER bank_lines_append_only BEFORE UPDATE OR DELETE ON bank_lines FOR EACH ROW EXECUTE FUNCTION erp_append_only();--> statement-breakpoint
CREATE TRIGGER bank_line_decisions_append_only BEFORE UPDATE OR DELETE ON bank_line_decisions FOR EACH ROW EXECUTE FUNCTION erp_append_only();
