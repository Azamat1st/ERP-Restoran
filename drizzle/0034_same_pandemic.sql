CREATE TABLE "payment_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"status" text NOT NULL,
	"supplier_id" uuid,
	"payee_name" text NOT NULL,
	"payee_inn" text,
	"amount" bigint NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"location_id" uuid,
	"article_id" uuid,
	"purpose" text NOT NULL,
	"due_date" text NOT NULL,
	"invoice_file_id" uuid,
	"allocations" jsonb,
	"idempotency_key" text NOT NULL,
	"author_user_id" uuid NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by_user_id" uuid,
	"paid_line_id" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_article_id_expense_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."expense_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_invoice_file_id_files_id_fk" FOREIGN KEY ("invoice_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_sent_by_user_id_users_id_fk" FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_key_uq" ON "payment_requests" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_number_uq" ON "payment_requests" USING btree ("number");--> statement-breakpoint
CREATE INDEX "payment_requests_status_idx" ON "payment_requests" USING btree ("status","due_date");--> statement-breakpoint
CREATE INDEX "payment_requests_entity_idx" ON "payment_requests" USING btree ("legal_entity_id");