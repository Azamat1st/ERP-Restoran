CREATE TABLE "payroll_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"location_id" uuid,
	"month" text NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"author_user_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "payroll_adjustments_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "payroll_payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sheet_id" uuid,
	"employee_id" uuid NOT NULL,
	"month" text NOT NULL,
	"channel" text NOT NULL,
	"amount" bigint NOT NULL,
	"legal_entity_id" uuid,
	"money_doc_id" uuid,
	"status" text NOT NULL,
	"cancel_reason" text,
	"signature_received_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_sheet_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"sheet_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"accrued" bigint NOT NULL,
	"advances" bigint NOT NULL,
	"paid" bigint NOT NULL,
	"offset" bigint NOT NULL,
	"to_pay" bigint NOT NULL,
	"debt_start" bigint NOT NULL,
	"carry" bigint NOT NULL,
	"reason" text,
	"author_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope_key" text NOT NULL,
	"location_id" uuid,
	"month" text NOT NULL,
	"status" text NOT NULL,
	"current_revision" integer NOT NULL,
	"last_reason" text,
	"checked_by_user_id" uuid,
	"checked_at" timestamp with time zone,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_sheet_id_payroll_sheets_id_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."payroll_sheets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_sheet_lines" ADD CONSTRAINT "payroll_sheet_lines_sheet_id_payroll_sheets_id_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."payroll_sheets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_sheet_lines" ADD CONSTRAINT "payroll_sheet_lines_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_sheet_lines" ADD CONSTRAINT "payroll_sheet_lines_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_sheets" ADD CONSTRAINT "payroll_sheets_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_sheets" ADD CONSTRAINT "payroll_sheets_checked_by_user_id_users_id_fk" FOREIGN KEY ("checked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_sheets" ADD CONSTRAINT "payroll_sheets_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_adjustments_month_idx" ON "payroll_adjustments" USING btree ("month","employee_id");--> statement-breakpoint
CREATE INDEX "payroll_payouts_month_idx" ON "payroll_payouts" USING btree ("month","employee_id");--> statement-breakpoint
CREATE INDEX "payroll_sheet_lines_sheet_idx" ON "payroll_sheet_lines" USING btree ("sheet_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_sheets_scope_month_uq" ON "payroll_sheets" USING btree ("scope_key","month");