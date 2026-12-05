CREATE UNIQUE INDEX "money_movements_reverses_uq" ON "money_movements" USING btree ("reverses_id") WHERE "money_movements"."reverses_id" is not null;--> statement-breakpoint
-- Место денег после вставки не меняется и не удаляется: область видимости держится на legal_entity_id / location_id / user_id.
CREATE TRIGGER money_places_append_only BEFORE UPDATE OR DELETE ON money_places FOR EACH ROW EXECUTE FUNCTION erp_append_only();
