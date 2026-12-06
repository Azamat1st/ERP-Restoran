-- Шапка документа расширена до 10 полей (таск 14): payment_method и payment_legal_entity_id меняются только вместе с current_revision + 1.
CREATE OR REPLACE FUNCTION erp_documents_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mutable constant text[] := ARRAY['status', 'current_revision', 'accepted_at', 'cancelled_at', 'photo_flag'];
  header constant text[] := ARRAY['supplier_id', 'to_location_id', 'invoice_number', 'receipt_total', 'no_receipt',
    'total_mismatch_reason', 'delivery_date', 'delivery_note', 'payment_method', 'payment_legal_entity_id'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'documents: DELETE запрещён' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.current_revision IS DISTINCT FROM OLD.current_revision
     AND NEW.current_revision IS DISTINCT FROM OLD.current_revision + 1 THEN
    RAISE EXCEPTION 'documents: current_revision меняется только ровно на +1' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.photo_flag IS NOT NULL AND NEW.photo_flag IS DISTINCT FROM OLD.photo_flag THEN
    RAISE EXCEPTION 'documents: photo_flag ставится только из null в значение' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable - header) IS DISTINCT FROM (to_jsonb(OLD) - mutable - header) THEN
    RAISE EXCEPTION 'documents: менять можно только status, current_revision, accepted_at, cancelled_at, photo_flag и шапку новой версией'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable)
     AND NEW.current_revision IS DISTINCT FROM OLD.current_revision + 1 THEN
    RAISE EXCEPTION 'documents: шапка меняется только вместе с current_revision + 1' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
