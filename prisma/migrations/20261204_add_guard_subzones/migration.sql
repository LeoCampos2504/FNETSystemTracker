ALTER TABLE "ops_guard_crews"
  ADD COLUMN "sub_zone" TEXT NOT NULL DEFAULT ''
  CHECK (length(trim("sub_zone")) <= 100);
