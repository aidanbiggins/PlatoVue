-- Add target_start_date column to requisitions
-- Uses DATE (not TIMESTAMPTZ) to prevent timezone drift
ALTER TABLE public.requisitions ADD COLUMN IF NOT EXISTS target_start_date DATE;
