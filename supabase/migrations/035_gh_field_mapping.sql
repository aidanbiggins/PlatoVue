-- Migration: per-tenant Greenhouse field mapping for Function and Region.
--
-- Greenhouse jobs carry departments[], offices[] and custom_fields{}; which of
-- those means "Function" or "Region" differs by company, and the raw names
-- rarely match PlatoVue's canonical values. Shape:
--   {
--     "function": { "source": "department" | "office" | "custom:<key>" | "none",
--                   "values": { "<greenhouse value>": "<Function or ''>" } },
--     "region":   { "source": "office" | "custom:<key>" | "none",
--                   "values": { "<greenhouse value>": "AMER" | "EMEA" | "APAC" | "LATAM" } }
--   }
-- Missing keys mean: function from department, values passed through as-is;
-- region unmapped (falls back to AMER as before). '' as a value means ignore.

ALTER TABLE gh_integrations
  ADD COLUMN IF NOT EXISTS field_mapping JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN gh_integrations.field_mapping IS
  'Per-tenant mapping of Greenhouse job fields/values to PlatoVue Function and Region. See migration 035.';
