// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
if (!url || !anonKey) {
  throw new Error('The Supabase address or public key is missing: run "npm run setup-env", then rebuild the web app.');
}

export const supabase = createClient(url, anonKey);

/** The signed-in person's access token, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
