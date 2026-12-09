ALTER TABLE "fnet_fuel_reports"
  DROP CONSTRAINT IF EXISTS "fnet_fuel_reports_payment_check";
ALTER TABLE "fnet_fuel_reports"
  ADD CONSTRAINT "fnet_fuel_reports_payment_check" CHECK ("payment" IN ('YPF_RUTA', 'MENDEL', 'EFECTIVO', 'TARJETA', 'OTRO'));
ALTER TABLE "fnet_fuel_reports"
  ADD COLUMN IF NOT EXISTS "payment_note" VARCHAR(500) NOT NULL DEFAULT '';
