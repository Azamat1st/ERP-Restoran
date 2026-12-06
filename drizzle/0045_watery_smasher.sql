ALTER TABLE "purchase_tasks" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "purchase_tasks" ADD COLUMN "short_qty" numeric(14, 3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_tasks" ADD COLUMN "waived_qty" numeric(14, 3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_tasks" ADD CONSTRAINT "purchase_tasks_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;