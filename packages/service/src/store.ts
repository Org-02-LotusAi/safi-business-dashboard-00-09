// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The dashboard list in Supabase (docs/plan.md D5). Dashboard rows are always read and written through a client that carries the
// caller's own access token, so row-level security decides who sees what (owner only). The service-role client
// (ServiceRoleStore, SUPABASE_SERVICE_ROLE_KEY, server side only) is used by the refresh timer alone: it reads every dashboard row
// and writes dashboard_refresh.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DashboardTemplate } from './types.ts';

export interface DashboardRow {
  instance_guid: string;
  owner_id: string;
  template_guid: string;
  business: string;
  slug: string;
  name: string;
  location: string;
  refresh_seconds: number;
  /** The checked Template exactly as registered at creation (a snapshot; the row is immutable). */
  template: DashboardTemplate;
  /** SHA-256 hex of the RFC 8785 canonical JSON of `template`. */
  template_sha256: string;
  created_at: string;
}

export type NewDashboardRow = Omit<DashboardRow, 'owner_id' | 'created_at'>;

const COLUMNS = 'instance_guid, owner_id, template_guid, business, slug, name, location, refresh_seconds, template, template_sha256, created_at';

/** Supabase failed in a way that is not "no such row". */
export class StoreError extends Error {
  constructor(what: string, code?: string) {
    super(`store: ${what}${code ? ` (${code})` : ''}`);
    this.name = 'StoreError';
  }
}

/** Dashboards as one signed-in caller may see them. */
export interface CallerDashboards {
  /** Insert the row (owner_id is set by Postgres from the token). Returns the row and whether it is new (false: it already existed). */
  insertOrGet(row: NewDashboardRow): Promise<{ row: DashboardRow; created: boolean }>;
  /** The caller's own dashboard, or null (a row the caller does not own is invisible, so null as well). */
  get(instanceGuid: string): Promise<DashboardRow | null>;
  /** When the dashboard's figures were last worked out, or null if never. */
  lastRefreshedAt(instanceGuid: string): Promise<string | null>;
}

export interface DashboardStore {
  forCaller(token: string): CallerDashboards;
}

export class SupabaseDashboardStore implements DashboardStore {
  readonly #url: string;
  readonly #anonKey: string;
  constructor(url: string, anonKey: string) {
    this.#url = url;
    this.#anonKey = anonKey;
  }

  forCaller(token: string): CallerDashboards {
    const sb: SupabaseClient = createClient(this.#url, this.#anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const get = async (guid: string): Promise<DashboardRow | null> => {
      const { data, error } = await sb.from('dashboards').select(COLUMNS).eq('instance_guid', guid).maybeSingle();
      if (error) throw new StoreError('reading a dashboard failed', error.code);
      return (data as DashboardRow | null) ?? null;
    };
    return {
      get,
      async insertOrGet(row) {
        const { data, error } = await sb.from('dashboards').insert(row).select(COLUMNS).single();
        if (!error) return { row: data as DashboardRow, created: true };
        if (error.code === '23505') {
          // Already there (a repeat, or a concurrent identical request): the caller's existing row is the answer.
          const existing = await get(row.instance_guid);
          if (existing) return { row: existing, created: false };
        }
        throw new StoreError('saving a dashboard failed', error.code);
      },
      async lastRefreshedAt(guid) {
        const { data, error } = await sb.from('dashboard_refresh').select('last_refreshed_at').eq('instance_guid', guid).maybeSingle();
        if (error) throw new StoreError('reading the refresh time failed', error.code);
        return (data as { last_refreshed_at: string | null } | null)?.last_refreshed_at ?? null;
      },
    };
  }
}

/** What the refresh timer needs: every dashboard, and a place to record each refresh. Server side only. */
export interface RefreshStore {
  /** Every dashboard row (all owners). */
  listAll(): Promise<DashboardRow[]>;
  /** One dashboard row by its guid (all owners), or null. */
  get(instanceGuid: string): Promise<DashboardRow | null>;
  /** Record a refresh: `at` is the new last_refreshed_at, or null to leave it unchanged (a failed refresh). */
  recordRefresh(instanceGuid: string, at: string | null, ok: boolean): Promise<void>;
}

/** The service-role client. Bypasses row-level security, so it is never reachable from a request's own data. */
export class ServiceRoleStore implements RefreshStore {
  readonly #sb: SupabaseClient;
  constructor(url: string, serviceRoleKey: string) {
    this.#sb = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  }

  async listAll(): Promise<DashboardRow[]> {
    const rows: DashboardRow[] = [];
    const PAGE = 500;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.#sb.from('dashboards').select(COLUMNS).order('created_at').range(from, from + PAGE - 1);
      if (error) throw new StoreError('listing dashboards failed', error.code);
      rows.push(...((data ?? []) as DashboardRow[]));
      if (!data || data.length < PAGE) return rows;
    }
  }

  async get(instanceGuid: string): Promise<DashboardRow | null> {
    const { data, error } = await this.#sb.from('dashboards').select(COLUMNS).eq('instance_guid', instanceGuid).maybeSingle();
    if (error) throw new StoreError('reading a dashboard failed', error.code);
    return (data as DashboardRow | null) ?? null;
  }

  async recordRefresh(instanceGuid: string, at: string | null, ok: boolean): Promise<void> {
    const row: Record<string, unknown> = { instance_guid: instanceGuid, ok };
    if (at !== null) row.last_refreshed_at = at;
    const { error } = await this.#sb.from('dashboard_refresh').upsert(row, { onConflict: 'instance_guid' });
    if (error) throw new StoreError('recording a refresh failed', error.code);
  }
}
