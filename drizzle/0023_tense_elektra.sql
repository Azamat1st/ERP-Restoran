CREATE TABLE "advance_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchaser_user_id" uuid NOT NULL,
	"limit" bigint NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "advances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchaser_user_id" uuid NOT NULL,
	"money_doc_id" uuid NOT NULL,
	"return_doc_id" uuid,
	"compensation_doc_id" uuid,
	"amount" bigint NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone,
	"reported_at" timestamp with time zone,
	"checked_by" uuid,
	"checked_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	CONSTRAINT "advances_money_doc_id_unique" UNIQUE("money_doc_id")
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "payment_method" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "payment_legal_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "advance_limits" ADD CONSTRAINT "advance_limits_purchaser_user_id_users_id_fk" FOREIGN KEY ("purchaser_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_limits" ADD CONSTRAINT "advance_limits_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advances" ADD CONSTRAINT "advances_purchaser_user_id_users_id_fk" FOREIGN KEY ("purchaser_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advances" ADD CONSTRAINT "advances_money_doc_id_money_docs_id_fk" FOREIGN KEY ("money_doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advances" ADD CONSTRAINT "advances_return_doc_id_money_docs_id_fk" FOREIGN KEY ("return_doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advances" ADD CONSTRAINT "advances_compensation_doc_id_money_docs_id_fk" FOREIGN KEY ("compensation_doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advances" ADD CONSTRAINT "advances_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "advance_limits_purchaser_idx" ON "advance_limits" USING btree ("purchaser_user_id","set_at");--> statement-breakpoint
CREATE INDEX "advances_purchaser_idx" ON "advances" USING btree ("purchaser_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "advances_one_open_uq" ON "advances" USING btree ("purchaser_user_id") WHERE status <> 'closed';