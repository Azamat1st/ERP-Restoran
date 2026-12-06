-- События отчёта дня: журнал только на вставку (проверка, просьба о правке, ревизия с прежними суммами).
CREATE TRIGGER daily_report_events_append_only BEFORE UPDATE OR DELETE ON daily_report_events FOR EACH ROW EXECUTE FUNCTION erp_append_only();
