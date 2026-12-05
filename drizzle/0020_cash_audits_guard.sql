CREATE TRIGGER cash_audits_append_only BEFORE UPDATE OR DELETE ON cash_audits FOR EACH ROW EXECUTE FUNCTION erp_append_only();
