-- 063: the Greenhouse cost center becomes a requisition dimension
--
-- Business unit (job custom field) says which unit a role belongs to;
-- the cost center (job custom field, e.g. "Engineering - BETA", "Finance")
-- says which team pays for it. A Finance role funded by BETA is BETA by
-- business unit and Finance by cost center, and the user needs both cuts.
-- The Greenhouse department is already the requisition's function.
ALTER TABLE public.requisitions ADD COLUMN IF NOT EXISTS cost_center text;
COMMENT ON COLUMN public.requisitions.cost_center IS 'Greenhouse job custom field cost_center; a master-filter dimension.';
