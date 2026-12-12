// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Sign-in: the bearer token is a Supabase access token, checked with auth.getUser. The user's id is the actor (and the owner).
import { createClient } from '@supabase/supabase-js';
import { isGuid } from './ids.ts';

/** Resolves a bearer token to the signed-in user's id, null if the token is not valid. Throws if the sign-in service itself fails. */
export type Authenticate = (bearer: string) => Promise<string | null>;

export function supabaseAuthenticator(supabaseUrl: string, anonKey: string): Authenticate {
  const client = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return async (bearer) => {
    const { data, error } = await client.auth.getUser(bearer);
    if (error) {
      const status = (error as { status?: number }).status;
      if (status !== undefined && status >= 400 && status < 500) return null;
      if (error.name === 'AuthSessionMissingError' || error.name === 'AuthInvalidJwtError') return null;
      throw new Error(`sign-in service failed: ${error.name}`);
    }
    return isGuid(data.user?.id) ? data.user.id : null;
  };
}
