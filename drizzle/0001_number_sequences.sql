-- Сквозные номера (§7 «Номера»): своя последовательность на каждый вид документа и на заявки.
-- Номер только для людей; без повторов и без сброса.
CREATE SEQUENCE IF NOT EXISTS number_purchase;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_receipt;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_transfer;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_supplier_return;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_issue;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_output;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_write_off;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_inventory;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS number_request;
