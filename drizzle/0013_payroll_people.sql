CREATE TABLE "employee_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"location_id" uuid,
	"from_month" text NOT NULL,
	"cancels_id" uuid,
	"author_user_id" uuid NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "employee_assignments_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "employee_debt_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_delta" bigint NOT NULL,
	"shift_id" uuid,
	"discrepancy_id" uuid,
	"sheet_id" uuid,
	"comment" text,
	"dedupe_key" text,
	"idempotency_key" text,
	"author_user_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "employee_debt_entries_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "employee_debt_entries_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "employee_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint,
	"percent" numeric(6, 2),
	"percent_base" text,
	"norm_days" integer,
	"effective_from" date NOT NULL,
	"approved_by_user_id" uuid,
	"request_id" uuid,
	"author_user_id" uuid NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "employee_rates_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "employee_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"author_user_id" uuid NOT NULL,
	"checked_by_user_id" uuid,
	"checked_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"comment" text,
	"role_vacant" boolean DEFAULT false NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "employee_requests_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"full_name" text NOT NULL,
	"phone_norm" text,
	"position" text NOT NULL,
	"employment" text NOT NULL,
	"employer_legal_entity_id" uuid,
	"citizenship" text,
	"work_basis" text,
	"conditions" text,
	"card_hash" text,
	"passport_hash" text,
	"inn" text,
	"hire_date" date,
	"status" text NOT NULL,
	"user_id" uuid,
	"worker_id" uuid,
	"dismissed_at" timestamp with time zone,
	"dismissal_reason" text,
	"mvd_notified_on" date,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "employees_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "employees_worker_id_unique" UNIQUE("worker_id")
);
--> statement-breakpoint
CREATE TABLE "timesheet_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"location_id" uuid,
	"work_date" date NOT NULL,
	"shifts" integer NOT NULL,
	"hours" numeric(5, 2) NOT NULL,
	"pieces" integer DEFAULT 0 NOT NULL,
	"reason" text,
	"closed_edit" boolean DEFAULT false NOT NULL,
	"author_user_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "view_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_cancels_id_employee_assignments_id_fk" FOREIGN KEY ("cancels_id") REFERENCES "public"."employee_assignments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_debt_entries" ADD CONSTRAINT "employee_debt_entries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_debt_entries" ADD CONSTRAINT "employee_debt_entries_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_rates" ADD CONSTRAINT "employee_rates_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_rates" ADD CONSTRAINT "employee_rates_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_rates" ADD CONSTRAINT "employee_rates_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_requests" ADD CONSTRAINT "employee_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_requests" ADD CONSTRAINT "employee_requests_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_requests" ADD CONSTRAINT "employee_requests_checked_by_user_id_users_id_fk" FOREIGN KEY ("checked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_requests" ADD CONSTRAINT "employee_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_worker_id_workers_id_fk" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view_log" ADD CONSTRAINT "view_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_assignments_emp_idx" ON "employee_assignments" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_assignments_cancels_uq" ON "employee_assignments" USING btree ("cancels_id");--> statement-breakpoint
CREATE INDEX "employee_debt_emp_idx" ON "employee_debt_entries" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employee_rates_emp_idx" ON "employee_rates" USING btree ("employee_id","effective_from");--> statement-breakpoint
CREATE INDEX "employee_requests_status_idx" ON "employee_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "employees_phone_idx" ON "employees" USING btree ("phone_norm");--> statement-breakpoint
CREATE INDEX "employees_card_idx" ON "employees" USING btree ("card_hash");--> statement-breakpoint
CREATE INDEX "employees_passport_idx" ON "employees" USING btree ("passport_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "timesheet_entries_key_uq" ON "timesheet_entries" USING btree ("idempotency_key","employee_id","work_date");--> statement-breakpoint
CREATE INDEX "timesheet_entries_loc_idx" ON "timesheet_entries" USING btree ("location_id","work_date");--> statement-breakpoint
CREATE INDEX "timesheet_entries_emp_idx" ON "timesheet_entries" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE INDEX "view_log_entity_idx" ON "view_log" USING btree ("entity","entity_id");