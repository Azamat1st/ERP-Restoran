CREATE TABLE "cash_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"money_doc_id" uuid NOT NULL,
	"place_id" uuid NOT NULL,
	"counted" bigint NOT NULL,
	"book" bigint NOT NULL,
	"diff" bigint NOT NULL,
	"witness_user_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "cash_audits_money_doc_id_unique" UNIQUE("money_doc_id")
);
--> statement-breakpoint
CREATE TABLE "cash_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"money_doc_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"counted_by_sender" bigint,
	"expected_book" bigint,
	"diff" bigint,
	"counted_by_receiver" bigint,
	"left_for_change" bigint,
	"per_location" jsonb,
	"shortage_amount" bigint,
	"shortage_status" text,
	"shortage_decided_by" uuid,
	"shortage_decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cash_transfers_money_doc_id_unique" UNIQUE("money_doc_id")
);
--> statement-breakpoint
ALTER TABLE "cash_audits" ADD CONSTRAINT "cash_audits_money_doc_id_money_docs_id_fk" FOREIGN KEY ("money_doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_audits" ADD CONSTRAINT "cash_audits_place_id_money_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."money_places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_audits" ADD CONSTRAINT "cash_audits_witness_user_id_users_id_fk" FOREIGN KEY ("witness_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_money_doc_id_money_docs_id_fk" FOREIGN KEY ("money_doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_shortage_decided_by_users_id_fk" FOREIGN KEY ("shortage_decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_transfers_kind_idx" ON "cash_transfers" USING btree ("kind");