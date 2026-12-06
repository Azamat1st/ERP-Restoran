CREATE TABLE "customer_debt_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_delta" bigint NOT NULL,
	"sale_document_id" uuid,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"business_date" text NOT NULL,
	"due_date" text,
	"reason" text,
	"dedupe_key" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "customer_debt_entries_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "customer_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"price" bigint,
	"valid_from" text NOT NULL,
	"batch_key" text NOT NULL,
	"approved_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_norm" text NOT NULL,
	"inn" text,
	"phone" text,
	"note" text,
	"payment_days" integer DEFAULT 7 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "customers_name_norm_unique" UNIQUE("name_norm"),
	CONSTRAINT "customers_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "customers_payment_days_check" CHECK ("customers"."payment_days" BETWEEN 0 AND 365)
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_debt_entries" ADD CONSTRAINT "customer_debt_entries_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_debt_entries" ADD CONSTRAINT "customer_debt_entries_sale_document_id_documents_id_fk" FOREIGN KEY ("sale_document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_debt_entries" ADD CONSTRAINT "customer_debt_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_prices" ADD CONSTRAINT "customer_prices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_prices" ADD CONSTRAINT "customer_prices_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_prices" ADD CONSTRAINT "customer_prices_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_debt_entries_customer_idx" ON "customer_debt_entries" USING btree ("customer_id","business_date");--> statement-breakpoint
CREATE INDEX "customer_debt_entries_sale_idx" ON "customer_debt_entries" USING btree ("sale_document_id");--> statement-breakpoint
CREATE INDEX "customer_prices_at_idx" ON "customer_prices" USING btree ("customer_id","product_id","valid_from" DESC NULLS LAST,"created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "customer_prices_batch_idx" ON "customer_prices" USING btree ("batch_key");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_inn_uq" ON "customers" USING btree ("inn") WHERE "customers"."inn" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Серия номеров отгрузки покупателю (вид `sale`, круг 3): NUMBER_SERIES берёт DOC_TYPES.
CREATE SEQUENCE IF NOT EXISTS number_sale;
--> statement-breakpoint
-- Цены покупателю и книга долга покупателя — только на вставку: исправление новой строкой.
CREATE TRIGGER customer_prices_append_only BEFORE UPDATE OR DELETE ON customer_prices FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
CREATE TRIGGER customer_debt_entries_append_only BEFORE UPDATE OR DELETE ON customer_debt_entries FOR EACH ROW EXECUTE FUNCTION erp_append_only();
