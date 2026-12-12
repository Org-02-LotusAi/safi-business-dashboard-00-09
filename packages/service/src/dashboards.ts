// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// create_dashboard, get_dashboard, get_figures (docs/plan.md D4). Routes are registered on a Fastify instance by registerDashboardRoutes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from './app.ts';
import { canonicalJson, sha256Hex } from './canonical.ts';
import { businessConfig, getConfig, repoRoot, UnknownBusinessError } from './config.ts';
import { DateRangeError, getFigures, parseDay } from './counting.ts';
import { writeEvent } from './events.ts';
import { GatewayError } from './gateway.ts';
import { isGuid } from './ids.ts';
import { HttpProblem, invalid, notFound, upstreamFailed } from './problem.ts';
import type { DashboardRow } from './store.ts';
import { gatewayProblem, readTemplate, TemplateRefused } from './templates.ts';
import type { DashboardTemplate } from './types.ts';

const ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export interface DashboardView {
  guid: string;
  name: string;
  template_guid: string;
  business: string;
  location: string;
  refresh_seconds: number;
  last_refreshed_at: string | null;
  figures: { id: string; title: string; by: 'day' | 'week' }[];
  layout: string[][];
}

/** The Dashboard as the stored row says it: name, location and figures come from the row and its Template snapshot, never from a request. */
export function toDashboard(row: DashboardRow, lastRefreshedAt: string | null): DashboardView {
  const t = row.template;
  return {
    guid: row.instance_guid,
    name: row.name,
    template_guid: row.template_guid,
    business: row.business,
    location: row.location,
    refresh_seconds: row.refresh_seconds,
    last_refreshed_at: lastRefreshedAt,
    figures: t.figures.map((f) => ({ id: f.id, title: f.title, by: f.by })),
    layout: t.layout,
  };
}

const businessNames = new Map<string, string>();
/** The business's own name (from its description file) for naming a dashboard made for a business other than the Template's. */
function businessName(id: string): string {
  let n = businessNames.get(id);
  if (n === undefined) {
    const file = resolve(repoRoot, businessConfig(id).descriptionFile);
    const doc = JSON.parse(readFileSync(file, 'utf8')) as { name?: unknown };
    n = typeof doc.name === 'string' && doc.name !== '' ? doc.name : id;
    businessNames.set(id, n);
  }
  return n;
}

/** The Instance name: the Template's name, plus " — <business name>" when the dashboard is for another business. At most 80 characters. */
export function instanceName(t: DashboardTemplate, business: string): string {
  const name = business === t.business ? t.name : `${t.name} — ${businessName(business)}`;
  return name.length <= 80 ? name : `${name.slice(0, 79)}…`;
}

function parseCreateBody(body: unknown): { template_guid: string; business?: string } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('The request body must be a JSON object.');
  const b = body as Record<string, unknown>;
  const errors: { path: string; message: string }[] = [];
  for (const k of Object.keys(b)) if (k !== 'template_guid' && k !== 'business') errors.push({ path: `/${k}`, message: 'is not allowed' });
  if (!isGuid(b.template_guid)) errors.push({ path: '/template_guid', message: 'must be a GUID' });
  if (b.business !== undefined && !(typeof b.business === 'string' && b.business.length <= 63 && ID_RE.test(b.business))) {
    errors.push({ path: '/business', message: 'must be an ID of lower-case words joined by hyphens' });
  }
  if (errors.length > 0) throw invalid('The request does not match its schema.', errors);
  return { template_guid: b.template_guid as string, ...(b.business !== undefined ? { business: b.business as string } : {}) };
}

export function registerDashboardRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { deps } = ctx;

  /** Look up the caller's dashboard or refuse with 404 (also for a malformed GUID and for someone else's dashboard). */
  async function ownDashboard(token: string, guid: string): Promise<DashboardRow> {
    if (!isGuid(guid)) throw notFound('No such dashboard.');
    let row: DashboardRow | null;
    try {
      row = await deps.store.forCaller(token).get(guid);
    } catch (e) {
      logFailure(e);
      throw upstreamFailed('The dashboard list could not be read.');
    }
    if (!row) throw notFound('No such dashboard.');
    return row;
  }

  function logFailure(e: unknown): void {
    // Name and code only: a message can carry a request value or a secret.
    const code = (e as { code?: unknown } | null)?.code;
    app.log.error({ err: e instanceof Error ? e.name : typeof e, ...(typeof code === 'string' ? { code } : {}) }, 'dependency failed');
  }

  // ---- create_dashboard ----
  app.post('/v1/dashboards', async (req, reply) => {
    const { token, userId } = await ctx.requireUser(req);
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !isGuid(key)) {
      throw invalid('The Idempotency-Key header must be a GUID.', [{ path: '/headers/Idempotency-Key', message: 'Missing or not a GUID.' }]);
    }
    const body = parseCreateBody(req.body);

    // A refusal after the Template is known is also an event: dashboard.created, outcome refused, data {figures, reason}.
    const refuse = async (problem: HttpProblem, figures: number): Promise<never> => {
      try {
        await writeEvent({
          service: 'safi-dashboard',
          name: 'dashboard.created',
          outcome: 'refused',
          template_guid: body.template_guid,
          instance_guid: null,
          actor_guid: userId,
          trace_id: null,
          data: { figures, reason: problem.type },
        });
      } catch (e) {
        logFailure(e);
      }
      throw problem;
    };

    let template: DashboardTemplate;
    try {
      template = await readTemplate(deps.gateway, token, body.template_guid);
    } catch (e) {
      if (e instanceof TemplateRefused) {
        const p = e.problem;
        return refuse(new HttpProblem(400, p.type, p.title, p.errors), e.figures);
      }
      if (e instanceof GatewayError) throw gatewayProblem(e);
      throw e;
    }

    const business = body.business ?? template.business;
    if (!Object.hasOwn(getConfig().businesses, business)) {
      return refuse(new HttpProblem(404, 'not-found', 'The business is not one this Service is configured for.'), template.figures.length);
    }

    const configuration = { business, template_guid: body.template_guid, refresh_seconds: template.refresh_seconds };
    let registered;
    try {
      registered = await deps.gateway.registerInstance(token, key, {
        name: instanceName(template, business),
        template_guid: body.template_guid,
        configuration,
        configuration_hash: sha256Hex(canonicalJson(configuration)),
        location: `${deps.publicUrl}/d/${key}`,
      });
    } catch (e) {
      if (e instanceof GatewayError) throw gatewayProblem(e);
      throw e;
    }
    const inst = registered.record;

    let saved: { row: DashboardRow; created: boolean };
    try {
      saved = await deps.store.forCaller(token).insertOrGet({
        instance_guid: inst.guid,
        template_guid: body.template_guid,
        business,
        slug: key, // the address given to people is /d/<key>, and the web app finds the dashboard by its slug
        name: inst.name,
        location: inst.location,
        refresh_seconds: template.refresh_seconds,
        template,
        template_sha256: sha256Hex(canonicalJson(template)),
      }, userId);
    } catch (e) {
      logFailure(e);
      throw upstreamFailed('The dashboard could not be saved.');
    }

    // The event is written once, when the dashboard is first stored. A repeat of the same request writes nothing.
    if (saved.created) {
      try {
        await writeEvent({
          service: 'safi-dashboard',
          name: 'dashboard.created',
          outcome: 'ok',
          template_guid: body.template_guid,
          instance_guid: saved.row.instance_guid,
          actor_guid: userId,
          trace_id: null,
          data: { figures: template.figures.length },
        });
      } catch (e) {
        // The dashboard exists; losing its audit event must be loud, not silent, but must not undo it.
        app.log.error({ err: e instanceof Error ? e.name : typeof e }, 'dashboard.created event could not be written');
      }
    }
    // Start refreshing the new dashboard (and, unless SAFI_EAGER_BUILD=0, building its page) in the background.
    if (saved.created && deps.pages) {
      deps.pages.dashboardCreated(saved.row).catch((e) => app.log.error({ err: e instanceof Error ? e.name : typeof e }, 'starting the dashboard refresh failed'));
    }

    const view = toDashboard(saved.row, saved.created ? null : await lastRefreshed(token, saved.row));
    return reply.code(registered.status === 201 && saved.created ? 201 : 200).send(view);
  });

  async function lastRefreshed(token: string, row: DashboardRow): Promise<string | null> {
    try {
      return await deps.store.forCaller(token).lastRefreshedAt(row.instance_guid);
    } catch (e) {
      logFailure(e);
      throw upstreamFailed('The dashboard list could not be read.');
    }
  }

  // ---- get_dashboard ----
  app.get('/v1/dashboards/:dashboard_guid', async (req, reply) => {
    const { token } = await ctx.requireUser(req);
    const row = await ownDashboard(token, (req.params as { dashboard_guid: string }).dashboard_guid);
    return reply.code(200).send(toDashboard(row, await lastRefreshed(token, row)));
  });

  // ---- get_figures ----
  app.get('/v1/dashboards/:dashboard_guid/figures', async (req, reply) => {
    const { token } = await ctx.requireUser(req);
    const row = await ownDashboard(token, (req.params as { dashboard_guid: string }).dashboard_guid);
    const template = row.template;
    const q = req.query as Record<string, string | string[] | undefined>;

    const errors: { path: string; message: string }[] = [];
    const one = (name: string): string | undefined => {
      const v = q[name];
      if (Array.isArray(v)) {
        errors.push({ path: `/${name}`, message: 'must be given once' });
        return undefined;
      }
      return v;
    };

    let wanted = template.figures;
    const rawFigures = one('figures');
    if (rawFigures !== undefined) {
      const ids = rawFigures.split(',');
      const bad = ids.findIndex((id) => !ID_RE.test(id) || id.length > 63);
      if (bad >= 0) throw invalid('The figures parameter must be comma-separated figure IDs.', [{ path: `/figures/${bad}`, message: 'is not a figure ID' }]);
      const byId = new Map(template.figures.map((f) => [f.id, f]));
      const missing = ids.flatMap((id, i) => (byId.has(id) ? [] : [{ path: `/figures/${i}`, message: `No figure on this dashboard has the ID "${id}".` }]));
      if (missing.length > 0) throw new HttpProblem(400, 'not-on-dashboard', 'A figure is not on this dashboard.', missing);
      wanted = [...new Set(ids)].map((id) => byId.get(id)!);
    }

    const from = one('from');
    const to = one('to');
    if (from === undefined) errors.push({ path: '/from', message: 'is required' });
    if (to === undefined) errors.push({ path: '/to', message: 'is required' });
    if (errors.length > 0) throw invalid('The request does not match its schema.', errors);
    try {
      if (parseDay(to!) <= parseDay(from!)) throw new DateRangeError('"to" must be after "from"');
    } catch (e) {
      if (e instanceof DateRangeError) throw invalid(e.message, [{ path: '/from', message: e.message }]);
      throw e;
    }

    try {
      const figures = await getFigures(row.business, wanted, from!, to!);
      return reply.code(200).send({ dashboard_guid: row.instance_guid, from, to, figures });
    } catch (e) {
      if (e instanceof DateRangeError) throw invalid(e.message, [{ path: '/from', message: e.message }]);
      if (e instanceof UnknownBusinessError) throw new HttpProblem(500, 'internal', 'The dashboard’s business is no longer configured.');
      logFailure(e);
      throw upstreamFailed('The events database failed or could not be reached.');
    }
  });
}

