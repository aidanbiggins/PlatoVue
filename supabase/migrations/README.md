# Supabase Migrations

## Policy: Do Not Edit Historical Migrations

Once a migration has been applied to any environment (dev, staging, production),
it must never be modified. Supabase tracks migrations by filename and assumes
their content is immutable.

If a prior migration created incorrect state:

1. **Add a new forward-only migration** that corrects it (e.g., `DROP VIEW IF EXISTS` + `CREATE OR REPLACE FUNCTION`).
2. **Never rewrite** the original migration file, even if the current content looks wrong.

### Current Example

- `020_pilot_analytics_view.sql` — Contains the function form (was committed this way; never actually a VIEW in git history).
- `022_reconcile_pilot_analytics.sql` — Forward-only reconciliation added as a safety net.
- `023_enforce_pilot_analytics.sql` — **Source of truth.** Idempotent enforcement guaranteeing the correct `get_pilot_metrics` function exists regardless of prior state.

All three are applied in order. 023 is the authoritative final state.

## New databases (public release)

PlatoVue's own database started from an early schema file and got a few
objects by hand, so this copy adds what a new, empty Supabase project needs:

- `000_baseline.sql` creates the four tables `001` expects to find.
- The end of `014` and of `119` re-creates the access policies that `014`'s
  `DROP FUNCTION ... CASCADE` removed and nothing later restored (organization
  and member reads, organization settings, organization AI keys). Each is
  created only when missing, so this changes nothing on an existing database.

Apply every file here in order, one at a time (for example with `psql -f`):
`087` drops indexes `CONCURRENTLY`, which cannot run inside a transaction.
Do not apply `../migrations_dev_only/`.
