-- FNET passive on-call calendar: one row per zone, sub-zone and operational day (08:00 to 08:00). Changes are audited in ops_events.
CREATE TABLE "ops_guard_days" (
  "zone" TEXT NOT NULL CHECK (length(trim("zone")) BETWEEN 1 AND 100),
  "sub_zone" TEXT NOT NULL DEFAULT '' CHECK (length("sub_zone") <= 100),
  "day" DATE NOT NULL,
  "crew" TEXT NOT NULL DEFAULT '' CHECK (length("crew") <= 100),
  "technicians" JSONB NOT NULL CHECK (jsonb_typeof("technicians") = 'array' AND jsonb_array_length("technicians") BETWEEN 1 AND 4),
  "relief" BOOLEAN NOT NULL DEFAULT FALSE,
  "replaced" JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof("replaced") = 'array' AND jsonb_array_length("replaced") <= 4),
  "note" TEXT NOT NULL DEFAULT '' CHECK (length("note") <= 500),
  "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "updated_by" UUID NOT NULL REFERENCES "app_users"("id"),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("zone", "sub_zone", "day")
);
CREATE INDEX "ops_guard_days_day_idx" ON "ops_guard_days" ("day");
