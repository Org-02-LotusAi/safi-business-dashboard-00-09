// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { useEffect, useRef, useState } from 'react';
import { getDashboard, getPageTicket } from './api.ts';
import { Chat } from './Chat.tsx';
import { go } from './router.ts';
import { supabase } from './supabase.ts';

const POLL_MS = 5000;

export function DashboardView({ slug }: { slug: string }) {
  const [guid, setGuid] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [src, setSrc] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const lastSeen = useRef<string | null | undefined>(undefined);

  // Find this dashboard (row-level security only returns the signed-in person's own).
  useEffect(() => {
    let live = true;
    void supabase
      .from('dashboards')
      .select('instance_guid, name')
      .eq('slug', slug)
      .maybeSingle()
      .then(({ data, error: err }) => {
        if (!live) return;
        if (err) setError(err.message);
        else if (!data) setError('This dashboard was not found among yours.');
        else {
          setGuid(data.instance_guid as string);
          setName((data.name as string | null) ?? 'Dashboard');
        }
      });
    return () => {
      live = false;
    };
  }, [slug]);

  // The page ticket: the Service sets the page cookie when the iframe opens the ticket address.
  useEffect(() => {
    if (!guid) return;
    let live = true;
    getPageTicket(guid)
      .then((t) => live && setSrc(t.page_url))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [guid]);

  // Reload the page when the figures were worked out again.
  useEffect(() => {
    if (!guid) return;
    let live = true;
    const tick = async () => {
      try {
        const d = await getDashboard(guid);
        if (!live) return;
        if (lastSeen.current !== undefined && lastSeen.current !== d.last_refreshed_at) setVersion((v) => v + 1);
        lastSeen.current = d.last_refreshed_at;
      } catch {
        // A failed poll is retried on the next tick; the page stays as it is.
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [guid]);

  return (
    <div className="dash">
      <div className="dash-head">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            go('/');
          }}
        >
          My dashboards
        </a>
        <h2>{name}</h2>
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dash-body">
        <section className="panel page-panel" aria-label="Dashboard page">
          {src ? (
            <iframe key={version} title="Dashboard page" src={src} data-testid="page-frame" data-version={version} />
          ) : error ? null : (
            <p className="muted pad">Opening the dashboard</p>
          )}
        </section>
        <section className="panel chat-panel" aria-label="Ask about this dashboard">
          {guid ? <Chat key={guid} dashboardGuid={guid} hint="Ask about the numbers on this dashboard, for example how this week compares with last week." /> : null}
        </section>
      </div>
    </div>
  );
}
