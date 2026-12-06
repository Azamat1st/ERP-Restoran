CREATE TABLE "daily_report_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"shift_id" uuid,
	"kind" text NOT NULL,
	"revision" integer,
	"reason" text,
	"data" jsonb,
	"actor_user_id" uuid NOT NULL,
	"idempotency_key" text,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "daily_report_events_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "daily_report_events" ADD CONSTRAINT "daily_report_events_report_id_daily_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."daily_reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_report_events" ADD CONSTRAINT "daily_report_events_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_report_events" ADD CONSTRAINT "daily_report_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "daily_report_events_report_idx" ON "daily_report_events" USING btree ("report_id","at");