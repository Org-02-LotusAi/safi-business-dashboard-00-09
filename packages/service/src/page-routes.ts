// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// refresh_dashboard (HTTP form, test mode only, owner only), get_page_ticket, the dashboard pages at /pages/<slug>/ (only with
// the owner's page cookie) and the web app at / (packages/web/dist, with SPA fallback, when it has been built).
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from './app.ts';
import { repoRoot } from './config.ts';
import { inside } from './evidence.ts';
import { isGuid } from './ids.ts';
import { RefreshFailed } from './pages.ts';
import { HttpProblem, notFound, upstreamFailed } from './problem.ts';
import type { DashboardRow } from './store.ts';
import { SESSION_SECONDS, signTicket, TICKET_SECONDS, verifyTicket } from './ticket.ts';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.arrow': 'application/vnd.apache.arrow.stream',
  '.parquet': 'application/vnd.apache.parquet',
};

const COOKIE = 'safi_page';

/** "This dashboard is being prepared": shown until the page's first build is done; it reloads itself. */
const PREPARING = `<!doctype html>
<!-- Copyright 2026 Lotus AI Works LLC. Proprietary and confidential. -->
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="10"><title>Being prepared</title>
<style>body{font-family:system-ui,sans-serif;background:#fff;color:#333;display:grid;place-items:center;min-height:90vh;margin:0}
@media (prefers-color-scheme: dark){body{background:#111;color:#ddd}}</style></head>
<body><p>This dashboard is being prepared. It appears here by itself in a few minutes.</p></body></html>
`;

/** A relative page path that is plainly a file inside the page (no "..", no backslash, no NUL), or null. */
export function safeRest(rest: string): string | null {
  let p: string;
  try {
    p = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (p.includes('\\') || p.includes('\0') || p.startsWith('/')) return null;
  if (p.split('/').some((s) => s === '..' || s === '.')) return null;
  return p;
}

function cookieValues(req: FastifyRequest, name: string): string[] {
  const raw = req.headers.cookie;
  if (typeof raw !== 'string') return [];
  return raw.split(';').flatMap((part) => {
    const i = part.indexOf('=');
    return i > 0 && part.slice(0, i).trim() === name ? [part.slice(i + 1).trim()] : [];
  });
}

async function fileOrNull(p: string | null): Promise<string | null> {
  if (!p) return null;
  try {
    return (await stat(p)).isFile() ? p : null;
  } catch {
    return null;
  }
}

function sendFile(reply: FastifyReply, file: string, cache: string): FastifyReply {
  return reply
    .code(200)
    .header('content-type', MIME[extname(file).toLowerCase()] ?? 'application/octet-stream')
    .header('cache-control', cache)
    .header('x-content-type-options', 'nosniff')
    .send(createReadStream(file));
}

export function registerPageRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { deps } = ctx;
  const secure = deps.publicUrl.startsWith('https:');
  const ticketSecret = (): string => {
    const s = deps.pageTicketSecret ?? process.env.PAGE_TICKET_SECRET;
    if (!s) {
      app.log.error({}, 'PAGE_TICKET_SECRET is not set (see .env, scripts/setup-env.ts)');
      throw new HttpProblem(500, 'internal', 'The Service cannot show pages.');
    }
    return s;
  };

  async function ownDashboard(token: string, guid: string): Promise<DashboardRow> {
    if (!isGuid(guid)) throw notFound('No such dashboard.');
    let row: DashboardRow | null;
    try {
      row = await deps.store.forCaller(token).get(guid);
    } catch (e) {
      app.log.error({ err: e instanceof Error ? e.name : typeof e }, 'dependency failed');
      throw upstreamFailed('The dashboard list could not be read.');
    }
    if (!row) throw notFound('No such dashboard.');
    return row;
  }

  // ---- refresh_dashboard (HTTP form: test mode, owner only) ----
  app.post('/v1/dashboards/:dashboard_guid/refresh', async (req, reply) => {
    if (!deps.testMode()) throw new HttpProblem(404, 'test-mode-only', 'A refresh can only be asked for when the Service runs in test mode.');
    const { token, userId } = await ctx.requireUser(req);
    const row = await ownDashboard(token, (req.params as { dashboard_guid: string }).dashboard_guid);
    const pages = deps.pages;
    if (!pages) throw new HttpProblem(500, 'internal', 'The Service is not refreshing dashboards.');
    pages.track(row, row.refresh_seconds * 1000);
    try {
      return reply.code(200).send(await pages.refreshNow(row.instance_guid, userId));
    } catch (e) {
      if (e instanceof RefreshFailed) {
        if (e.late) throw new HttpProblem(500, 'internal', 'The refresh took longer than refresh_seconds.');
        throw upstreamFailed('The refresh failed. It was recorded as failed.');
      }
      throw e;
    }
  });

  // ---- get_page_ticket (helper of get_dashboard) ----
  app.get('/v1/dashboards/:dashboard_guid/page-ticket', async (req, reply) => {
    const { token, userId } = await ctx.requireUser(req);
    const row = await ownDashboard(token, (req.params as { dashboard_guid: string }).dashboard_guid);
    const secret = ticketSecret();
    const pages = deps.pages;
    if (pages) {
      pages.track(row, 0);
      pages.requestPage(row.slug).catch((e) => app.log.error({ err: e instanceof Error ? e.name : typeof e }, 'asking for a page build failed'));
    }
    const exp = Math.floor(deps.now().getTime() / 1000) + TICKET_SECONDS;
    const ticket = signTicket({ k: 'ticket', sub: userId, slug: row.slug, exp }, secret);
    return reply
      .code(200)
      .header('cache-control', 'no-store')
      .send({ ticket, page_url: `/pages/${row.slug}/?ticket=${ticket}`, expires_at: new Date(exp * 1000).toISOString() });
  });

  // ---- the pages ----
  app.get('/pages/:slug', async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const q = req.url.indexOf('?');
    return reply.redirect(`/pages/${encodeURIComponent(slug)}/${q >= 0 ? req.url.slice(q) : ''}`, 308);
  });

  app.get('/pages/:slug/*', async (req, reply) => {
    const { slug } = req.params as { slug: string; '*': string };
    const pages = deps.pages;
    const row = isGuid(slug) && pages ? pages.dashboardBySlug(slug) : null;
    if (!pages || !row) throw notFound('No such page.');
    const now = deps.now().getTime();
    const secret = ticketSecret();
    const path = `/pages/${slug}/`;

    const ticket = (req.query as Record<string, unknown>).ticket;
    if (typeof ticket === 'string') {
      const c = verifyTicket(ticket, secret, { kind: 'ticket', slug }, now);
      if (!c || c.sub !== row.owner_id) throw new HttpProblem(401, 'not-signed-in', 'The page ticket is not valid or has expired.');
      const session = signTicket({ k: 'session', sub: c.sub, slug, exp: Math.floor(now / 1000) + SESSION_SECONDS }, secret);
      const cookie = `${COOKIE}=${session}; Path=${path}; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
      // Drop the ticket from the address so it is not kept in history or sent on. The target is rebuilt from validated,
      // re-encoded segments; the raw request path is never echoed.
      const checked = safeRest((req.params as Record<string, string>)['*'] ?? '');
      if (checked === null) throw notFound('No such page.');
      const target = checked.split('/').map(encodeURIComponent).join('/');
      return reply.code(303).header('set-cookie', cookie).header('cache-control', 'no-store').redirect(`${path}${target}`, 303);
    }
    const ok = cookieValues(req, COOKIE).some((v) => {
      const c = verifyTicket(v, secret, { kind: 'session', slug }, now);
      return c !== null && c.sub === row.owner_id;
    });
    if (!ok) throw new HttpProblem(401, 'not-signed-in', 'Open this page from your dashboard.');

    const rest = safeRest((req.params as Record<string, string>)['*'] ?? '');
    if (rest === null) throw notFound('No such page.');

    if (rest.startsWith('data/')) {
      const file = await fileOrNull(inside(pages.dataDir(slug), rest.slice('data/'.length)));
      if (!file) throw notFound('No such file.');
      return sendFile(reply, file, 'no-store');
    }

    const site = await pages.siteDir(slug);
    if (!site) {
      if (extname(rest) !== '' && extname(rest) !== '.html') throw notFound('No such file.');
      return reply.code(200).type('text/html; charset=utf-8').header('cache-control', 'no-store').send(PREPARING);
    }
    const candidates = rest === '' || rest.endsWith('/') ? [`${rest}index.html`] : extname(rest) === '' ? [rest, `${rest}.html`, `${rest}/index.html`] : [rest];
    for (const c of candidates) {
      const file = await fileOrNull(inside(site, c));
      if (file) return sendFile(reply, file, rest.startsWith('_app/immutable/') ? 'private, max-age=31536000, immutable' : 'no-store');
    }
    throw notFound('No such file.');
  });

  // ---- the web app (packages/web/dist) with SPA fallback ----
  const dist = deps.webDist ?? join(repoRoot, 'packages', 'web', 'dist');
  app.get('/*', async (req, reply) => {
    const urlPath = req.url.split('?')[0] ?? '/';
    if (urlPath.startsWith('/v1/') || urlPath === '/v1' || urlPath.startsWith('/pages/')) throw notFound('No such route.');
    const index = await fileOrNull(join(dist, 'index.html'));
    if (!index) throw notFound('No such route.');
    const rest = safeRest(urlPath.slice(1));
    if (rest === null) throw notFound('No such route.');
    const file = rest === '' ? null : await fileOrNull(inside(dist, rest));
    if (file) return sendFile(reply, file, rest.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (extname(rest) !== '' && extname(rest) !== '.html') throw notFound('No such file.');
    return sendFile(reply, index, 'no-cache');
  });
}
