CREATE TRIGGER contract_periods_append_only BEFORE UPDATE OR DELETE ON contract_periods FOR EACH ROW EXECUTE FUNCTION erp_append_only();
