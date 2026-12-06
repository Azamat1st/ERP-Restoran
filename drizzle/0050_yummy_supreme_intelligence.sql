CREATE TABLE "founder_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"set_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"share_bp" integer NOT NULL,
	"from_month" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"idempotency_key" text NOT NULL,
	CONSTRAINT "founder_shares_bp_check" CHECK ("founder_shares"."share_bp" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "money_docs" ADD COLUMN "profit_month" text;--> statement-breakpoint
ALTER TABLE "founder_shares" ADD CONSTRAINT "founder_shares_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_shares" ADD CONSTRAINT "founder_shares_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "founder_shares_key_uq" ON "founder_shares" USING btree ("idempotency_key","user_id");--> statement-breakpoint
CREATE INDEX "founder_shares_month_idx" ON "founder_shares" USING btree ("from_month","created_at");--> statement-breakpoint
-- Доли учредителей — только на вставку: новая установка пишется новыми строками, прошлые месяцы считаются по своим.
CREATE TRIGGER founder_shares_append_only BEFORE UPDATE OR DELETE ON founder_shares FOR EACH ROW EXECUTE FUNCTION erp_append_only();
