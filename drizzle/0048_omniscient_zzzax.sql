CREATE TABLE "delivery_delays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"previous_date" date NOT NULL,
	"promised_date" date,
	"reason_code" text NOT NULL,
	"reason_text" text,
	"author_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"idempotency_key" text NOT NULL,
	CONSTRAINT "delivery_delays_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "needed_by" date;--> statement-breakpoint
ALTER TABLE "delivery_delays" ADD CONSTRAINT "delivery_delays_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_delays" ADD CONSTRAINT "delivery_delays_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_delays_document_idx" ON "delivery_delays" USING btree ("document_id","created_at");--> statement-breakpoint
-- delivery_delays — только вставка (R27): перенос срока — новая строка.
CREATE TRIGGER delivery_delays_append_only BEFORE UPDATE OR DELETE ON delivery_delays FOR EACH ROW EXECUTE FUNCTION erp_append_only();
