CREATE TABLE "planned_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"direction" text NOT NULL,
	"due_date" text NOT NULL,
	"amount" bigint NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"settled_bank_line_id" uuid,
	"settled_at" timestamp with time zone,
	"settled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"idempotency_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "planned_payments" ADD CONSTRAINT "planned_payments_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_payments" ADD CONSTRAINT "planned_payments_settled_bank_line_id_bank_lines_id_fk" FOREIGN KEY ("settled_bank_line_id") REFERENCES "public"."bank_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_payments" ADD CONSTRAINT "planned_payments_settled_by_users_id_fk" FOREIGN KEY ("settled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_payments" ADD CONSTRAINT "planned_payments_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_payments" ADD CONSTRAINT "planned_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "planned_payments_key_uq" ON "planned_payments" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "planned_payments_line_uq" ON "planned_payments" USING btree ("settled_bank_line_id");--> statement-breakpoint
CREATE INDEX "planned_payments_due_idx" ON "planned_payments" USING btree ("status","due_date");