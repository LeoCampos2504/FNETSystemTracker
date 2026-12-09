CREATE TABLE "fnet_fuel_technicians" (
  "user_id" UUID PRIMARY KEY REFERENCES "app_users"("id"),
  "zone" VARCHAR(80) NOT NULL CHECK (length(trim("zone")) > 0),
  "created_by" UUID NOT NULL REFERENCES "app_users"("id"),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "fnet_fuel_reports" (
  "id" UUID PRIMARY KEY,
  "request_id" UUID NOT NULL UNIQUE,
  "request_hash" VARCHAR(64) NOT NULL,
  "reporter_id" UUID NOT NULL REFERENCES "app_users"("id"),
  "zone" VARCHAR(80) NOT NULL CHECK (length(trim("zone")) > 0),
  "loaded_at" TIMESTAMPTZ NOT NULL,
  "station" VARCHAR(160) NOT NULL CHECK (length(trim("station")) > 0),
  "fuel" VARCHAR(24) NOT NULL CHECK ("fuel" IN ('DIESEL_500', 'INFINIA_DIESEL', 'NAFTA_SUPER', 'NAFTA_INFINIA', 'OTRO')),
  "liters" NUMERIC(10, 2) NOT NULL CHECK ("liters" > 0 AND "liters" <= 5000),
  "operation" VARCHAR(16) NOT NULL CHECK ("operation" IN ('GENERADOR', 'VEHICULO', 'BIDON')),
  "site_code" VARCHAR(40),
  "site_name" VARCHAR(160),
  "vehicle_plate" VARCHAR(10),
  "odometer_km" INTEGER CHECK ("odometer_km" IS NULL OR ("odometer_km" >= 0 AND "odometer_km" <= 3000000)),
  "payment" VARCHAR(16) NOT NULL CHECK ("payment" IN ('YPF_RUTA', 'EFECTIVO', 'TARJETA', 'OTRO')),
  "ticket_number" VARCHAR(40),
  "ticket_key" VARCHAR(40),
  "sytex_form" VARCHAR(16),
  "notes" VARCHAR(1000) NOT NULL DEFAULT '',
  "status" VARCHAR(16) NOT NULL DEFAULT 'PENDIENTE' CHECK ("status" IN ('PENDIENTE', 'OK', 'OBSERVADA', 'ANULADA')),
  "review_comment" VARCHAR(1000) NOT NULL DEFAULT '',
  "reviewed_by" UUID REFERENCES "app_users"("id"),
  "reviewed_at" TIMESTAMPTZ,
  "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("operation" <> 'GENERADOR' OR "site_code" IS NOT NULL),
  CHECK ("operation" <> 'VEHICULO' OR ("vehicle_plate" IS NOT NULL AND "odometer_km" IS NOT NULL))
);

CREATE TABLE "fnet_fuel_report_files" (
  "id" UUID PRIMARY KEY,
  "report_id" UUID NOT NULL REFERENCES "fnet_fuel_reports"("id"),
  "kind" VARCHAR(8) NOT NULL CHECK ("kind" IN ('TICKET', 'EXTRA')),
  "position" INTEGER NOT NULL CHECK ("position" >= 0 AND "position" < 10),
  "file_name" VARCHAR(180) NOT NULL,
  "mime_type" VARCHAR(40) NOT NULL,
  "byte_count" INTEGER NOT NULL CHECK ("byte_count" > 0 AND "byte_count" <= 8388608),
  "file_hash" VARCHAR(64) NOT NULL,
  "content" BYTEA NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("report_id", "position")
);

CREATE TABLE "fnet_fuel_report_events" (
  "id" UUID PRIMARY KEY,
  "report_id" UUID NOT NULL REFERENCES "fnet_fuel_reports"("id"),
  "type" VARCHAR(16) NOT NULL CHECK ("type" IN ('CREATED', 'OK', 'OBSERVADA', 'ANULADA', 'PENDIENTE')),
  "comment" VARCHAR(1000) NOT NULL DEFAULT '',
  "actor_id" UUID NOT NULL REFERENCES "app_users"("id"),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "fnet_fuel_reports_loaded_idx" ON "fnet_fuel_reports" ("loaded_at" DESC);
CREATE INDEX "fnet_fuel_reports_reporter_idx" ON "fnet_fuel_reports" ("reporter_id", "loaded_at" DESC);
CREATE INDEX "fnet_fuel_reports_status_idx" ON "fnet_fuel_reports" ("status", "zone");
CREATE INDEX "fnet_fuel_reports_plate_idx" ON "fnet_fuel_reports" ("vehicle_plate", "loaded_at" DESC);
CREATE UNIQUE INDEX "fnet_fuel_reports_ticket_uq" ON "fnet_fuel_reports" ("ticket_key") WHERE "status" <> 'ANULADA' AND "ticket_key" IS NOT NULL;
CREATE INDEX "fnet_fuel_report_files_hash_idx" ON "fnet_fuel_report_files" ("file_hash");
CREATE INDEX "fnet_fuel_report_events_report_idx" ON "fnet_fuel_report_events" ("report_id", "created_at");
