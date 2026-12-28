CREATE TABLE "fnet_fuel_discharges" (
  "id" UUID PRIMARY KEY,
  "report_id" UUID NOT NULL REFERENCES "fnet_fuel_reports"("id"),
  "site_code" VARCHAR(40) NOT NULL CHECK (length(trim("site_code")) > 0),
  "site_name" VARCHAR(160),
  "sytex_form" VARCHAR(16) NOT NULL,
  "created_by" UUID NOT NULL REFERENCES "app_users"("id"),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "removed_by" UUID REFERENCES "app_users"("id"),
  "removed_at" TIMESTAMPTZ
);

CREATE UNIQUE INDEX "fnet_fuel_discharges_uq" ON "fnet_fuel_discharges" ("report_id", "sytex_form", "site_code") WHERE "removed_at" IS NULL;
