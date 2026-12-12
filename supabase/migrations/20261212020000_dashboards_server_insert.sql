-- Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
-- Safi Business Dashboard (SOW 00-09). A dashboard row may only be created by the Service's create_dashboard, which checks the
-- Template, registers the Instance with the Gateway and writes the event first. It inserts with the service-role key (owner_id set
-- from the verified caller). Signed-in people (and the public anon key) can no longer insert rows themselves: they only read their own.

drop policy dashboards_owner_insert on public.dashboards;
revoke insert on public.dashboards from anon, authenticated;
