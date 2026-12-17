CREATE TABLE "fnet_site_pendings" (
  "id" UUID PRIMARY KEY,
  "reporter_id" UUID NOT NULL REFERENCES "app_users"("id"),
  "zone" VARCHAR(80) NOT NULL DEFAULT '',
  "site_code" VARCHAR(40) NOT NULL CHECK (length(trim("site_code")) > 0),
  "site_name" VARCHAR(160) NOT NULL DEFAULT '',
  "form_code" VARCHAR(16),
  "description" VARCHAR(1000) NOT NULL CHECK (length(trim("description")) > 0),
  "status" VARCHAR(12) NOT NULL DEFAULT 'ABIERTO' CHECK ("status" IN ('ABIERTO', 'RESUELTO', 'DESCARTADO')),
  "resolution_note" VARCHAR(500) NOT NULL DEFAULT '',
  "resolved_by" UUID REFERENCES "app_users"("id"),
  "resolved_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "idx_fnet_site_pendings_status_site" ON "fnet_site_pendings" ("status", "site_code");
CREATE INDEX "idx_fnet_site_pendings_zone" ON "fnet_site_pendings" ("zone", "status");
