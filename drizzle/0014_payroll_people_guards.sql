-- Зарплатный проект, люди и табель (M.3.6): журнал только на вставку. UPDATE и DELETE отклоняет база (erp_append_only из 0002).
CREATE TRIGGER employee_assignments_append_only BEFORE UPDATE OR DELETE ON employee_assignments FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER employee_rates_append_only BEFORE UPDATE OR DELETE ON employee_rates FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER timesheet_entries_append_only BEFORE UPDATE OR DELETE ON timesheet_entries FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER employee_debt_entries_append_only BEFORE UPDATE OR DELETE ON employee_debt_entries FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER view_log_append_only BEFORE UPDATE OR DELETE ON view_log FOR EACH ROW EXECUTE FUNCTION erp_append_only();
