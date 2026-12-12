// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { createClient } from '@supabase/supabase-js';
import { isGuid } from './canonical.ts';

/** Resolves a bearer token to the signed-in user's id, null if the token is not valid. Throws if the sign-in service is unreachable. */
export type Authenticate = (bearer: string) => Promise<string | null>;

/** The bearer is a Supabase access token; Supabase's auth.getUser says who it belongs to. */
export function supabaseAuthenticator(supabaseUrl: string, anonKey: string): Authenticate {
  const client = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return async (bearer) => {
    const { data, error } = await client.auth.getUser(bearer);
    if (error) {
      const status = (error as { status?: number }).status;
      // 4xx from Supabase = the token is bad or expired. Anything else = the service itself failed.
      if (status !== undefined && status >= 400 && status < 500) return null;
      if (error.name === 'AuthSessionMissingError' || error.name === 'AuthInvalidJwtError') return null;
      throw new Error(`sign-in service failed: ${error.name}`);
    }
    return isGuid(data.user?.id) ? data.user.id : null;
  };
}
