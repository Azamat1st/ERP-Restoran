CREATE TABLE "official_pay_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"month" text NOT NULL,
	"sha256" text NOT NULL,
	"file_name" text,
	"rows_total" integer NOT NULL,
	"author_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "official_pay_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"month" text NOT NULL,
	"row_no" integer NOT NULL,
	"full_name" text NOT NULL,
	"employee_inn" text,
	"card_amount" bigint NOT NULL,
	"ndfl" bigint NOT NULL,
	"contributions" bigint NOT NULL,
	"employee_id" uuid,
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_week_closures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"week_start" text NOT NULL,
	"legal_entity_id" uuid,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bank_week_closures_uq" UNIQUE NULLS NOT DISTINCT("week_start","legal_entity_id")
);
--> statement-breakpoint
CREATE TABLE "card_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_key" text NOT NULL,
	"kind" text NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"location_id" uuid,
	"week_start" text NOT NULL,
	"revision" integer NOT NULL,
	"expected_gross" bigint NOT NULL,
	"commission" bigint NOT NULL,
	"received" bigint NOT NULL,
	"diff" bigint NOT NULL,
	"within_tolerance" integer NOT NULL,
	"line_ids" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "official_pay_files" ADD CONSTRAINT "official_pay_files_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "official_pay_files" ADD CONSTRAINT "official_pay_files_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "official_pay_rows" ADD CONSTRAINT "official_pay_rows_file_id_official_pay_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."official_pay_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "official_pay_rows" ADD CONSTRAINT "official_pay_rows_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "official_pay_rows" ADD CONSTRAINT "official_pay_rows_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "official_pay_rows" ADD CONSTRAINT "official_pay_rows_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_week_closures" ADD CONSTRAINT "bank_week_closures_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_week_closures" ADD CONSTRAINT "bank_week_closures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_reconciliations" ADD CONSTRAINT "card_reconciliations_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_reconciliations" ADD CONSTRAINT "card_reconciliations_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_reconciliations" ADD CONSTRAINT "card_reconciliations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "official_pay_files_sha_uq" ON "official_pay_files" USING btree ("legal_entity_id","month","sha256");--> statement-breakpoint
CREATE INDEX "official_pay_files_month_idx" ON "official_pay_files" USING btree ("legal_entity_id","month");--> statement-breakpoint
CREATE INDEX "official_pay_rows_file_idx" ON "official_pay_rows" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "official_pay_rows_emp_idx" ON "official_pay_rows" USING btree ("month","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "card_reconciliations_rev_uq" ON "card_reconciliations" USING btree ("subject_key","week_start","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "card_reconciliations_key_uq" ON "card_reconciliations" USING btree ("created_by","idempotency_key");--> statement-breakpoint
CREATE INDEX "card_reconciliations_week_idx" ON "card_reconciliations" USING btree ("week_start","legal_entity_id");