// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { useEffect, useState } from 'react';
import { Chat } from './Chat.tsx';
import { go } from './router.ts';
import { supabase } from './supabase.ts';

interface Row {
  instance_guid: string;
  slug: string;
  name: string | null;
  business: string | null;
}

export function Home() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void supabase
      .from('dashboards')
      .select('instance_guid, slug, name, business')
      .order('created_at', { ascending: false })
      .then(({ data, error: err }) => {
        if (!live) return;
        if (err) setError(err.message);
        else setRows((data ?? []) as Row[]);
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="home">
      <section className="panel list-panel" aria-labelledby="mine">
        <h2 id="mine">My dashboards</h2>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {rows === null && !error ? <p className="muted">Loading</p> : null}
        {rows?.length === 0 ? <p className="muted">You have no dashboards yet. Describe one in the chat, or attach a template file.</p> : null}
        <ul className="dash-list" data-testid="dashboard-list">
          {rows?.map((r) => (
            <li key={r.instance_guid}>
              <a
                href={`/d/${r.slug}`}
                onClick={(e) => {
                  e.preventDefault();
                  go(`/d/${r.slug}`);
                }}
              >
                <strong>{r.name ?? 'Untitled dashboard'}</strong>
                <span className="muted">{r.business ?? ''}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel chat-panel" aria-label="Set up a dashboard">
        <Chat dashboardGuid={null} hint="Tell me about your business, or attach a template .json file, and I will set up a dashboard for you." />
      </section>
    </div>
  );
}
