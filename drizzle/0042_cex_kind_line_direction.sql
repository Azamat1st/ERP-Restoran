ALTER TABLE "locations" ADD COLUMN "cex_kind" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "cut_from_product_id" uuid;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "yield_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "document_lines" ADD COLUMN "direction" smallint;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_cut_from_product_id_products_id_fk" FOREIGN KEY ("cut_from_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Прежние цеха — мясные (круг 3, решение A1 1.2): до CHECK, иначе он не встанет на заведённые цеха.
UPDATE "locations" SET "cex_kind" = 'meat' WHERE "type" = 'cex';--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_cex_kind_only_cex" CHECK (("locations"."type" = 'cex') = ("locations"."cex_kind" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_cex_kind_valid" CHECK ("locations"."cex_kind" IN ('meat', 'production'));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_yield_pct_range" CHECK ("products"."yield_pct" > 0 AND "products"."yield_pct" <= 100);--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_cut_pair" CHECK (("products"."cut_from_product_id" IS NULL) = ("products"."yield_pct" IS NULL));--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_direction_valid" CHECK ("document_lines"."direction" IN (-1, 1));--> statement-breakpoint
-- Сквозные номера новых видов документов товара (DOC_TYPES: cutting, production).
CREATE SEQUENCE IF NOT EXISTS number_cutting;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_production;
