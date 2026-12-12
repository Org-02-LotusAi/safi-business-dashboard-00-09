-- Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
-- Safi Business Dashboard (SOW 00-09). A dashboard row keeps the exact Template it was registered with (a snapshot), so reading
-- a dashboard needs no Gateway call. The row is immutable (no update policy), so the snapshot cannot drift from the Template.
-- template_sha256 is the SHA-256 (hex) of the RFC 8785 canonical JSON of the template column's value as registered.
-- Existing rows have no snapshot and cannot get one: apply this to an empty dashboards table (local: supabase db reset).

alter table public.dashboards add column template jsonb not null;
alter table public.dashboards add column template_sha256 text not null;
