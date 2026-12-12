// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The Service's HTTP app (spec/safi-dashboard.openapi.yaml). buildApp(deps) returns a Fastify instance with the API under /v1.
// With a PageService it also refreshes and draws pages (refresh_dashboard, get_page_ticket, /pages/<slug>/); it serves the web app at /.
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import type { Authenticate } from './auth.ts';
import { UnknownBusinessError, getConfig, isTestMode } from './config.ts';
import { registerAskRoutes } from './ask.ts';
import { registerDashboardRoutes } from './dashboards.ts';
import { registerPageRoutes } from './page-routes.ts';
import type { PageService } from './pages.ts';
import type { GatewayClient } from './gateway.ts';
import { HttpProblem, invalid } from './problem.ts';
import { loadSampleEvents, TestModeOnlyError } from './sample.ts';
import type { DashboardStore } from './store.ts';

export interface AppDeps {
  authenticate: Authenticate;
  gateway: GatewayClient;
  store: DashboardStore;
  /** SERVICE_PUBLIC_URL, no trailing slash: the origin dashboards' `location` is built on. */
  publicUrl: string;
  /** True when sample events may be loaded. Default: SAFI_TEST_MODE=1. */
  testMode?: () => boolean;
  /** The clock (default: now). */
  now?: () => Date;
  /** Refresh timers and pages. Without it nothing is refreshed or built (in-process tests of the other operations). */
  pages?: PageService;
  /** HMAC secret for page tickets. Default: PAGE_TICKET_SECRET. */
  pageTicketSecret?: string;
  /** The built web app served at / (default packages/web/dist). */
  webDist?: string;
  /** Fastify logger options, or false for none. Default: info-level JSON with secrets redacted. */
  logger?: FastifyServerOptions['logger'];
}

export interface ResolvedDeps extends AppDeps {
  testMode: () => boolean;
  now: () => Date;
}

/** What every route module gets. */
export interface AppContext {
  deps: ResolvedDeps;
  /** The signed-in caller: their bearer token (forwarded unchanged to the Gateway and Supabase) and user id. Throws 401. */
  requireUser(req: FastifyRequest): Promise<{ token: string; userId: string }>;
}

const SECRET_KEY = /pass(word)?|secret|token|key|authorization|cookie/i;

/** Deep copy with the value of every secret-looking key replaced. Used on every structured log line. */
export function redact(v: unknown, depth = 0): unknown {
  if (depth > 6 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(x, depth + 1);
  return out;
}

export const defaultLogger: FastifyServerOptions['logger'] = {
  level: process.env.LOG_LEVEL ?? 'info',
  // req and res are left to their serializers below (method, path, id, status only); everything else is redacted.
  formatters: { log: ({ req, res, ...rest }) => ({ ...(redact(rest) as Record<string, unknown>), req, res }) },
  serializers: {
    res: (r: { statusCode?: number }) => ({ statusCode: r.statusCode }),
    // Method, path (no query) and request id only: never headers, never a token.
    req: (r: { method?: string; url?: string; id?: string }) => ({ method: r.method, url: (r.url ?? '').split('?')[0], id: r.id }),
  },
};

export function buildApp(deps: AppDeps): { app: FastifyInstance; ctx: AppContext } {
  const resolved: ResolvedDeps = { ...deps, testMode: deps.testMode ?? isTestMode, now: deps.now ?? (() => new Date()) };
  const app = Fastify({ logger: deps.logger === undefined ? defaultLogger : deps.logger, bodyLimit: 1_000_000 });

  const send = (reply: FastifyReply, p: HttpProblem): FastifyReply => reply.code(p.status).type('application/problem+json').send(p.body());

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpProblem) return send(reply, err);
    const status = (err as { statusCode?: number }).statusCode;
    if (status !== undefined && status >= 400 && status < 500) return send(reply, invalid('The request could not be read.'));
    req.log.error({ err: err instanceof Error ? err.name : typeof err }, 'unexpected error');
    return send(reply, new HttpProblem(500, 'internal', 'The Service failed.'));
  });
  app.setNotFoundHandler((_req, reply) => send(reply, new HttpProblem(404, 'not-found', 'No such route.')));

  const ctx: AppContext = {
    deps: resolved,
    async requireUser(req) {
      const auth = req.headers.authorization;
      const token = typeof auth === 'string' ? /^Bearer\s+(\S+)$/i.exec(auth)?.[1] : undefined;
      let userId: string | null = null;
      if (token) {
        try {
          userId = await resolved.authenticate(token);
        } catch (e) {
          req.log.error({ err: e instanceof Error ? e.name : typeof e }, 'sign-in service failed');
          throw new HttpProblem(502, 'upstream-failed', 'The sign-in service failed or could not be reached.');
        }
      }
      if (!token || !userId) throw new HttpProblem(401, 'not-signed-in', 'The sign-in token is missing or no longer valid.');
      return { token, userId };
    },
  };

  registerDashboardRoutes(app, ctx);
  registerAskRoutes(app, ctx);
  registerPageRoutes(app, ctx);

  // ---- load_sample_events: test mode only ----
  app.post('/v1/test/sample-events', async (req, reply) => {
    if (!resolved.testMode()) throw new HttpProblem(404, 'test-mode-only', 'Sample events can only be loaded when the Service runs in test mode.');
    await ctx.requireUser(req);
    const b = req.body;
    const business = b !== null && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>).business : undefined;
    const extra = b !== null && typeof b === 'object' ? Object.keys(b).filter((k) => k !== 'business') : [];
    if (typeof business !== 'string' || extra.length > 0) {
      throw invalid('The request does not match its schema.', [{ path: '/business', message: 'is required and must be the only field' }]);
    }
    if (!Object.hasOwn(getConfig().businesses, business)) {
      throw invalid('The business is not one this Service is configured for.', [{ path: '/business', message: 'is not a configured business' }]);
    }
    try {
      const t = await loadSampleEvents(business, resolved.now());
      return reply.code(200).send({ business: t.business, weeks: t.weeks, figures: t.rows.map((r) => ({ id: r.figure_id, counts: r.counts })) });
    } catch (e) {
      if (e instanceof TestModeOnlyError) throw new HttpProblem(404, 'test-mode-only', 'Sample events can only be loaded when the Service runs in test mode.');
      if (e instanceof UnknownBusinessError) throw invalid('The business is not one this Service is configured for.');
      req.log.error({ err: e instanceof Error ? e.name : typeof e }, 'loading sample events failed');
      throw new HttpProblem(502, 'upstream-failed', 'The events database failed or could not be reached.');
    }
  });

  return { app, ctx };
}
