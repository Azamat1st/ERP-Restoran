-- Справочники денег (M.3.2): ставки комиссий — только вставка (прошлые смены не меняются), системные статьи есть сразу.
CREATE TRIGGER commission_rates_append_only BEFORE UPDATE OR DELETE ON commission_rates FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
-- Системная статья не отключается, не переименовывается и не удаляется; обычные статьи не удаляются вовсе (только «Не работает»).
CREATE OR REPLACE FUNCTION erp_system_article_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '%: DELETE запрещён, статья отключается флагом', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.system_code IS NOT NULL AND (NEW.system_code IS DISTINCT FROM OLD.system_code OR NEW.name IS DISTINCT FROM OLD.name OR NEW.is_active = false) THEN
    RAISE EXCEPTION '%: системная статья % не меняется и не отключается', TG_TABLE_NAME, OLD.system_code USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER expense_articles_guard BEFORE UPDATE OR DELETE ON expense_articles FOR EACH ROW EXECUTE FUNCTION erp_system_article_guard();
--> statement-breakpoint
CREATE TRIGGER income_articles_guard BEFORE UPDATE OR DELETE ON income_articles FOR EACH ROW EXECUTE FUNCTION erp_system_article_guard();
--> statement-breakpoint
INSERT INTO expense_articles (name, system_code, created_at) VALUES
  ('Посуда', 'dishes', now()),
  ('Бой посуды', 'dish_breakage', now()),
  ('Недостача кассы', 'cash_shortage', now()),
  ('Эквайринг', 'acquiring', now()),
  ('Комиссия агрегаторов', 'aggregator_commission', now()),
  ('Банковские комиссии', 'bank_fees', now()),
  ('Налоги ИП: с ФОТ', 'tax_payroll', now()),
  ('Налоги ИП: прочие', 'tax_other', now())
ON CONFLICT (system_code) DO NOTHING;
--> statement-breakpoint
INSERT INTO income_articles (name, system_code, is_rent, recurrence, created_at) VALUES
  ('Излишки кассы', 'cash_surplus', false, 'none', now()),
  ('Аренда (доход)', 'rent_income', true, 'monthly', now())
ON CONFLICT (system_code) DO NOTHING;
