// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { accessToken } from './supabase.ts';

export interface DashboardInfo {
  guid: string;
  name: string;
  last_refreshed_at: string | null;
  refresh_seconds: number;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Turn a failed response (a Problem from the Service) into one readable sentence. */
export async function problemMessage(res: Response): Promise<string> {
  try {
    const p = (await res.json()) as { title?: string; detail?: string };
    return [p.title, p.detail].filter(Boolean).join(': ') || `The request failed (${res.status}).`;
  } catch {
    return `The request failed (${res.status}).`;
  }
}

async function get<T>(path: string): Promise<T> {
  const token = await accessToken();
  if (!token) throw new ApiError('You are signed out. Sign in again.', 401);
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new ApiError(await problemMessage(res), res.status);
  return (await res.json()) as T;
}

export const getDashboard = (guid: string) => get<DashboardInfo>(`/v1/dashboards/${guid}`);
/** page_url is relative to the Service, for example /pages/<slug>/?ticket=... */
export const getPageTicket = (guid: string) => get<{ ticket: string; page_url: string; expires_at: string }>(`/v1/dashboards/${guid}/page-ticket`);
