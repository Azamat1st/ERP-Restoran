CREATE TABLE "advance_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"advance_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"linked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "advance_links_kind_ref_uq" UNIQUE("kind","ref_id")
);
--> statement-breakpoint
ALTER TABLE "advance_links" ADD CONSTRAINT "advance_links_advance_id_advances_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."advances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "advance_links_advance_idx" ON "advance_links" USING btree ("advance_id","kind");--> statement-breakpoint
-- Связи подотчёта с выдачей — только на вставку: исправление закупки оставляет первую связь.
CREATE TRIGGER advance_links_append_only BEFORE UPDATE OR DELETE ON advance_links FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint
-- advance_links: заполнение задним числом (решение 6 части C). Старые закупки из подотчёта, оплаты поставщику из подотчёта и возвраты
-- привязываются по тому же окну, по которому считал прежний отчёт: выдача закупщика с issued_at <= t < issued_at его следующей выдачи;
-- t — время первого движения источника по месту «подотчёт» (движений нет — время создания). Сводка по старым выдачам не меняется.
WITH adv AS (
  SELECT a.id, a.purchaser_user_id, a.issued_at,
    (SELECT min(n.issued_at) FROM advances n WHERE n.purchaser_user_id = a.purchaser_user_id AND n.issued_at > a.issued_at) AS next_at
  FROM advances a
), refs AS (
  SELECT 'purchase'::text AS kind, d.id AS ref_id, d.author_user_id AS user_id,
    coalesce((SELECT min(m.at) FROM money_movements m JOIN money_places p ON p.id = m.place_id AND p.kind = 'advance'
      WHERE m.source_kind = 'doc' AND m.source_id = d.id), d.created_at) AS t
  FROM documents d WHERE d.type = 'purchase' AND d.payment_method = 'advance'
  UNION ALL
  SELECT CASE WHEN md.type = 'advance_return' THEN 'return' ELSE 'supplier_payment' END, md.id, p.user_id,
    coalesce((SELECT min(m.at) FROM money_movements m WHERE m.source_kind = 'doc' AND m.source_id = md.id AND m.place_id = p.id), md.created_at)
  FROM money_docs md JOIN money_places p ON p.id = md.from_place_id AND p.kind = 'advance'
  WHERE md.type = 'advance_return' OR md.flow = 'debt_payment'
)
INSERT INTO advance_links (advance_id, kind, ref_id, linked_at)
SELECT adv.id, refs.kind, refs.ref_id, refs.t
FROM refs JOIN adv ON adv.purchaser_user_id = refs.user_id AND adv.issued_at <= refs.t AND (adv.next_at IS NULL OR refs.t < adv.next_at)
ON CONFLICT DO NOTHING;
