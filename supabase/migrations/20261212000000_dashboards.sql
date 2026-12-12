-- Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
-- Safi Business Dashboard (SOW 00-09), decision D5. Row-level security is on for every table.
-- A dashboard row is written once by its owner and never changed or deleted (no update or delete policy).

create table public.dashboards (
  instance_guid   uuid primary key,
  owner_id        uuid not null default auth.uid(),
  template_guid   uuid,
  business        text,
  slug            uuid unique,
  name            text,
  location        text,
  refresh_seconds int,
  created_at      timestamptz default now()
);

create table public.dashboard_refresh (
  instance_guid     uuid primary key,
  last_refreshed_at timestamptz,
  ok                boolean
);

alter table public.dashboards enable row level security;
alter table public.dashboard_refresh enable row level security;

create policy dashboards_owner_select on public.dashboards
  for select to authenticated using (owner_id = auth.uid());
create policy dashboards_owner_insert on public.dashboards
  for insert to authenticated with check (owner_id = auth.uid());

-- Written only by the service with the service-role key (which bypasses row-level security); the owner may read it.
create policy dashboard_refresh_owner_select on public.dashboard_refresh
  for select to authenticated using (
    exists (
      select 1 from public.dashboards d
      where d.instance_guid = dashboard_refresh.instance_guid and d.owner_id = auth.uid()
    )
  );

revoke all on public.dashboards from anon, authenticated;
revoke all on public.dashboard_refresh from anon, authenticated;
grant select, insert on public.dashboards to authenticated;
grant select on public.dashboard_refresh to authenticated;
grant all on public.dashboards to service_role;
grant all on public.dashboard_refresh to service_role;
