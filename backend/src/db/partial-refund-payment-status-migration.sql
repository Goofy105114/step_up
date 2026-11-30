-- Permit partial refunds in the order payment lifecycle.
-- The base schema originally allowed only pending/paid/failed/refunded.
-- This additive migration is safe for databases that already ran earlier migrations.
BEGIN;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_payment_status_check;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS stepup_orders_payment_status_check;

ALTER TABLE public.orders
  ADD CONSTRAINT stepup_orders_payment_status_check
  CHECK (payment_status IN ('pending','paid','partially_refunded','failed','refunded'));

COMMIT;
