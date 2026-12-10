CREATE TABLE "ops_visit_reschedules" (
  "id" UUID PRIMARY KEY,
  "visit_id" UUID NOT NULL UNIQUE REFERENCES "ops_visits"("id"),
  "zone" TEXT NOT NULL,
  "sub_zone" TEXT NOT NULL DEFAULT '',
  "project" TEXT NOT NULL,
  "site_code" TEXT NOT NULL,
  "original_day" DATE NOT NULL,
  "reason" TEXT NOT NULL CHECK (length(trim("reason")) BETWEEN 3 AND 1000),
  "status" TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK ("status" IN ('PENDIENTE','REPROGRAMADO','DESCARTADO')),
  "new_day" DATE,
  "new_visit_id" UUID REFERENCES "ops_visits"("id"),
  "resolution_note" TEXT NOT NULL DEFAULT '',
  "version" INTEGER NOT NULL DEFAULT 0,
  "created_by" UUID NOT NULL REFERENCES "app_users"("id"),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_by" UUID REFERENCES "app_users"("id"),
  "resolved_at" TIMESTAMPTZ
);
CREATE TABLE "ops_visit_plans" (
  "visit_id" UUID PRIMARY KEY REFERENCES "ops_visits"("id") ON DELETE CASCADE,
  "zone" TEXT NOT NULL,
  "sub_zone" TEXT NOT NULL DEFAULT '',
  "form_link" TEXT,
  "added_during_day" BOOLEAN NOT NULL DEFAULT false,
  "rescheduled_from" UUID REFERENCES "ops_visit_reschedules"("id"),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "ops_visit_auto" (
  "visit_id" UUID PRIMARY KEY REFERENCES "ops_visits"("id") ON DELETE CASCADE,
  "status" TEXT NOT NULL CHECK ("status" IN ('REALIZADO','CON_PENDIENTES','CANCELADO')),
  "form_status" TEXT NOT NULL DEFAULT '',
  "reason" TEXT NOT NULL DEFAULT '',
  "applied_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "overridden_by" UUID REFERENCES "app_users"("id"),
  "overridden_at" TIMESTAMPTZ
);
CREATE INDEX "idx_ops_visit_reschedules_tray" ON "ops_visit_reschedules" ("status", "zone");
CREATE INDEX "idx_ops_visit_reschedules_original_day" ON "ops_visit_reschedules" ("original_day");
CREATE INDEX "idx_ops_visit_reschedules_new_day" ON "ops_visit_reschedules" ("new_day");
CREATE INDEX "idx_ops_visit_reschedules_site" ON "ops_visit_reschedules" (upper("site_code"));
CREATE INDEX "idx_ops_visit_plans_zone" ON "ops_visit_plans" ("zone", "sub_zone");
CREATE INDEX "idx_ops_visits_site" ON "ops_visits" (upper("site_code"));
CREATE INDEX "idx_sytex_supply_form_context_site" ON "sytex_supply_form_contexts" (upper("site_code"));
