ALTER TABLE "sytex_form_states"
  ADD COLUMN IF NOT EXISTS "review_at" TIMESTAMPTZ(3);
