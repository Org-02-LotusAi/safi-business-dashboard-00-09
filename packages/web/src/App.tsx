// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { DashboardView } from './DashboardView.tsx';
import { Home } from './Home.tsx';
import { go, usePath } from './router.ts';
import { SignIn } from './SignIn.tsx';
import { supabase } from './supabase.ts';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const path = usePath();

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <p className="muted pad">Loading</p>;
  if (!session) return <SignIn />;

  const m = /^\/d\/([0-9a-f-]{36})\/?$/i.exec(path);
  return (
    <>
      <header className="top">
        <a className="brand" href="/" onClick={(e) => { e.preventDefault(); go('/'); }}>
          Safi dashboards
        </a>
        <span className="who">{session.user.email}</span>
        <button className="btn btn-quiet" onClick={() => void supabase.auth.signOut()}>
          Sign out
        </button>
      </header>
      <main>{m ? <DashboardView key={m[1]} slug={m[1]!} /> : <Home />}</main>
    </>
  );
}
