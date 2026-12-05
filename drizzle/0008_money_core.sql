CREATE TABLE "approvals" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"plan" text[],
	"step" text,
	"decision" text,
	"actor_user_id" uuid NOT NULL,
	"comment" text,
	"role_vacant" boolean DEFAULT false NOT NULL,
	"data" jsonb,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "closed_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"scope_key" text NOT NULL,
	"period_key" text NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"closed_by_user_id" uuid,
	CONSTRAINT "closed_periods_uq" UNIQUE("kind","scope_key","period_key")
);
--> statement-breakpoint
CREATE TABLE "money_doc_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"doc_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"actor_user_id" uuid,
	"kind" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"reason" text,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "money_doc_photos" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"doc_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"file_id" uuid NOT NULL,
	"role" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "money_docs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"number" integer NOT NULL,
	"status" text NOT NULL,
	"current_revision" integer DEFAULT 1 NOT NULL,
	"flow" text,
	"location_id" uuid,
	"legal_entity_id" uuid,
	"from_place_id" uuid,
	"to_place_id" uuid,
	"amount" bigint NOT NULL,
	"article_id" uuid,
	"counterparty" text,
	"reason" text,
	"business_date" date,
	"author_user_id" uuid NOT NULL,
	"counterparty_user_id" uuid,
	"session_id" uuid NOT NULL,
	"device_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"corrects_doc_id" uuid,
	"idempotency_key" text NOT NULL,
	CONSTRAINT "money_docs_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "money_docs_type_number_uq" UNIQUE("type","number")
);
--> statement-breakpoint
CREATE TABLE "money_movements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"place_id" uuid,
	"amount_delta" bigint NOT NULL,
	"flow" text NOT NULL,
	"article_id" uuid,
	"location_id" uuid,
	"legal_entity_id" uuid,
	"employee_id" uuid,
	"payroll_month" text,
	"supplier_id" uuid,
	"business_date" date,
	"reverses_id" bigint,
	"closed_edit_id" uuid,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "money_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"ref_key" text NOT NULL,
	"location_id" uuid,
	"user_id" uuid,
	"ref_id" uuid,
	"legal_entity_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "money_places_ref_key_unique" UNIQUE("ref_key")
);
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closed_periods" ADD CONSTRAINT "closed_periods_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_doc_events" ADD CONSTRAINT "money_doc_events_doc_id_money_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_doc_events" ADD CONSTRAINT "money_doc_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_doc_photos" ADD CONSTRAINT "money_doc_photos_doc_id_money_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_doc_photos" ADD CONSTRAINT "money_doc_photos_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_docs" ADD CONSTRAINT "money_docs_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_docs" ADD CONSTRAINT "money_docs_from_place_id_money_places_id_fk" FOREIGN KEY ("from_place_id") REFERENCES "public"."money_places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_docs" ADD CONSTRAINT "money_docs_to_place_id_money_places_id_fk" FOREIGN KEY ("to_place_id") REFERENCES "public"."money_places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_docs" ADD CONSTRAINT "money_docs_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_docs" ADD CONSTRAINT "money_docs_counterparty_user_id_users_id_fk" FOREIGN KEY ("counterparty_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_docs" ADD CONSTRAINT "money_docs_corrects_doc_id_money_docs_id_fk" FOREIGN KEY ("corrects_doc_id") REFERENCES "public"."money_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movements" ADD CONSTRAINT "money_movements_place_id_money_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."money_places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movements" ADD CONSTRAINT "money_movements_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movements" ADD CONSTRAINT "money_movements_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_places" ADD CONSTRAINT "money_places_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_places" ADD CONSTRAINT "money_places_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_subject_idx" ON "approvals" USING btree ("subject","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_step_uq" ON "approvals" USING btree ("subject","subject_id","step") WHERE "approvals"."kind" = 'step';--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_request_uq" ON "approvals" USING btree ("subject","subject_id") WHERE "approvals"."kind" = 'request';--> statement-breakpoint
CREATE INDEX "money_doc_events_doc_idx" ON "money_doc_events" USING btree ("doc_id");--> statement-breakpoint
CREATE INDEX "money_doc_photos_doc_idx" ON "money_doc_photos" USING btree ("doc_id","revision");--> statement-breakpoint
CREATE INDEX "money_docs_status_idx" ON "money_docs" USING btree ("type","status");--> statement-breakpoint
CREATE UNIQUE INDEX "money_docs_opening_place_uq" ON "money_docs" USING btree ("to_place_id") WHERE "money_docs"."type" = 'opening_balance' and "money_docs"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "money_movements_place_at_idx" ON "money_movements" USING btree ("place_id","at");--> statement-breakpoint
CREATE INDEX "money_movements_source_idx" ON "money_movements" USING btree ("source_kind","source_id","revision");--> statement-breakpoint
CREATE INDEX "money_movements_location_date_idx" ON "money_movements" USING btree ("location_id","business_date");--> statement-breakpoint
CREATE INDEX "money_movements_closed_edit_idx" ON "money_movements" USING btree ("closed_edit_id");--> statement-breakpoint
CREATE INDEX "money_places_kind_idx" ON "money_places" USING btree ("kind");