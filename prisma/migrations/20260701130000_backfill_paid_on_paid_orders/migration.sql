-- Backfill: mark items of already-Paid orders as paid, so pre-existing Paid
-- orders do not resurface as outstanding in the payment drawer (and cannot be
-- charged twice). Idempotent.
UPDATE "order_items" oi
SET "paid" = true
FROM "orders" o
WHERE oi."order_id" = o."id"
  AND o."status" = 'Paid'
  AND oi."paid" = false;
