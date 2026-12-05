CREATE TABLE "cash_shortages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"status" text NOT NULL,
	"employee_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"comment" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cash_shortages_shift_id_unique" UNIQUE("shift_id")
);
--> statement-breakpoint
CREATE TABLE "daily_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"checked_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "daily_reports_point_day" UNIQUE("location_id","business_date")
);
--> statement-breakpoint
CREATE TABLE "shift_drafts" (
	"shift_id" uuid PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"cash_register_id" uuid,
	"terminal_id" uuid,
	"aggregator_id" uuid,
	"amount" bigint NOT NULL,
	"commission" bigint DEFAULT 0 NOT NULL,
	"article_id" uuid,
	"payee" text,
	"supplier_id" uuid,
	"paid_by" text,
	"refund_method" text,
	"reason" text,
	"employee_id" uuid,
	"payroll_month" text,
	"move_kind" text,
	"pin_confirmed" boolean DEFAULT false NOT NULL,
	"over_limit_ack" boolean DEFAULT false NOT NULL,
	"photo_file_id" uuid,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_pin_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"current_revision" integer DEFAULT 1 NOT NULL,
	"opened_count" bigint,
	"handed_over" bigint,
	"opened_by" uuid NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"closing_count" bigint,
	"closing_counted_at" timestamp with time zone,
	"expected_closing" bigint,
	"diff" bigint,
	"diff_comment" text,
	"second_signer_worker_id" uuid,
	"second_signer_user_id" uuid,
	"not_worked_reason" text,
	"client_submitted_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"submit_key" text,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "shifts_submit_key_unique" UNIQUE("submit_key"),
	CONSTRAINT "shifts_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "shifts_report_kind" UNIQUE("report_id","kind"),
	CONSTRAINT "shifts_kind_check" CHECK ("shifts"."kind" in ('day','night','single'))
);
--> statement-breakpoint
CREATE TABLE "z_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"cash_register_id" uuid NOT NULL,
	"z_number" integer,
	"checks_count" integer,
	"cumulative_total" bigint,
	"photo_file_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "z_reports_shift_register_rev" UNIQUE("shift_id","revision","cash_register_id")
);
--> statement-breakpoint
ALTER TABLE "cash_shortages" ADD CONSTRAINT "cash_shortages_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shortages" ADD CONSTRAINT "cash_shortages_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shortages" ADD CONSTRAINT "cash_shortages_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_drafts" ADD CONSTRAINT "shift_drafts_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_lines" ADD CONSTRAINT "shift_lines_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_lines" ADD CONSTRAINT "shift_lines_cash_register_id_cash_registers_id_fk" FOREIGN KEY ("cash_register_id") REFERENCES "public"."cash_registers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_lines" ADD CONSTRAINT "shift_lines_terminal_id_card_terminals_id_fk" FOREIGN KEY ("terminal_id") REFERENCES "public"."card_terminals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_lines" ADD CONSTRAINT "shift_lines_aggregator_id_delivery_aggregators_id_fk" FOREIGN KEY ("aggregator_id") REFERENCES "public"."delivery_aggregators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_lines" ADD CONSTRAINT "shift_lines_article_id_expense_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."expense_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_lines" ADD CONSTRAINT "shift_lines_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_pin_confirmations" ADD CONSTRAINT "shift_pin_confirmations_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_pin_confirmations" ADD CONSTRAINT "shift_pin_confirmations_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_report_id_daily_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."daily_reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_second_signer_user_id_users_id_fk" FOREIGN KEY ("second_signer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "z_reports" ADD CONSTRAINT "z_reports_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "z_reports" ADD CONSTRAINT "z_reports_cash_register_id_cash_registers_id_fk" FOREIGN KEY ("cash_register_id") REFERENCES "public"."cash_registers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shift_lines_shift_idx" ON "shift_lines" USING btree ("shift_id","revision");--> statement-breakpoint
CREATE INDEX "shift_pin_confirmations_idx" ON "shift_pin_confirmations" USING btree ("shift_id","employee_id");