-- Train class belongs to the shared journey (common to the group), not to each passenger row.
-- This is intentionally nullable because the final approved workbook does not contain class values.
alter table public.travel_journeys
  add column if not exists train_class text;
