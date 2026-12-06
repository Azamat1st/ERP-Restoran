CREATE TABLE "debt_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_entry_id" uuid NOT NULL,
	"invoice_entry_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inter_entity_debts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payer_legal_entity_id" uuid NOT NULL,
	"debtor_legal_entity_id" uuid NOT NULL,
	"amount_delta" bigint NOT NULL,
	"source_entry_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_debt_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"legal_entity_id" uuid,
	"location_id" uuid,
	"kind" text NOT NULL,
	"amount_delta" bigint NOT NULL,
	"document_id" uuid,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"invoice_entry_id" uuid,
	"invoice_number" text,
	"due_date" text,
	"business_date" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "debt_allocations" ADD CONSTRAINT "debt_allocations_payment_entry_id_supplier_debt_entries_id_fk" FOREIGN KEY ("payment_entry_id") REFERENCES "public"."supplier_debt_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_allocations" ADD CONSTRAINT "debt_allocations_invoice_entry_id_supplier_debt_entries_id_fk" FOREIGN KEY ("invoice_entry_id") REFERENCES "public"."supplier_debt_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inter_entity_debts" ADD CONSTRAINT "inter_entity_debts_payer_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("payer_legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inter_entity_debts" ADD CONSTRAINT "inter_entity_debts_debtor_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("debtor_legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inter_entity_debts" ADD CONSTRAINT "inter_entity_debts_source_entry_id_supplier_debt_entries_id_fk" FOREIGN KEY ("source_entry_id") REFERENCES "public"."supplier_debt_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_debt_entries" ADD CONSTRAINT "supplier_debt_entries_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_debt_entries" ADD CONSTRAINT "supplier_debt_entries_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_debt_entries" ADD CONSTRAINT "supplier_debt_entries_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_debt_entries" ADD CONSTRAINT "supplier_debt_entries_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_debt_entries" ADD CONSTRAINT "supplier_debt_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "debt_allocations_invoice_idx" ON "debt_allocations" USING btree ("invoice_entry_id");--> statement-breakpoint
CREATE INDEX "debt_allocations_payment_idx" ON "debt_allocations" USING btree ("payment_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_debt_entries_dedupe_uq" ON "supplier_debt_entries" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "supplier_debt_entries_supplier_idx" ON "supplier_debt_entries" USING btree ("supplier_id","created_at");--> statement-breakpoint
CREATE INDEX "supplier_debt_entries_document_idx" ON "supplier_debt_entries" USING btree ("document_id");