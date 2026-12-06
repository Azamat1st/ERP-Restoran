CREATE TABLE "employee_dismissals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"dismissal_date" text NOT NULL,
	"reason_code" text NOT NULL,
	"comment" text,
	"debt_decision" text NOT NULL,
	"final_lines" jsonb NOT NULL,
	"status" text NOT NULL,
	"author_user_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "employee_dismissals_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "money_docs" ADD COLUMN "employee_id" uuid;--> statement-breakpoint
ALTER TABLE "money_docs" ADD COLUMN "payroll_month" text;--> statement-breakpoint
ALTER TABLE "employee_debt_entries" ADD COLUMN "effective_month" text;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD COLUMN "signature_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD COLUMN "source" text DEFAULT 'main_cash' NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD COLUMN "author_user_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD COLUMN "cancelled_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "employee_dismissals" ADD CONSTRAINT "employee_dismissals_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_dismissals" ADD CONSTRAINT "employee_dismissals_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_dismissals" ADD CONSTRAINT "employee_dismissals_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_dismissals_employee_idx" ON "employee_dismissals" USING btree ("employee_id");--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_signature_by_user_id_users_id_fk" FOREIGN KEY ("signature_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_idempotency_key_unique" UNIQUE("idempotency_key");