// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Dashboard pages and their refresh (docs/plan.md D6, SOW refresh_dashboard, Open point 3).
//
// Build once, refresh data. Each dashboard's Evidence site is built once (a 4+ minute `evidence build`), by one background
// build queue (one build at a time) in packages/pages-base, the single installed Evidence project. A refresh never builds:
// it counts every figure, writes figure_<n>.csv into var/pages/<slug>/sources/figures/, runs `evidence sources` with
// var/pages/<slug> as the project folder (the CLI is pages-base's, so nothing is installed per dashboard) writing parquet into
// var/pages/<slug>/staging/, then copies that into var/pages/<slug>/data/ (manifest last). The page reads its data from
// /pages/<slug>/data/, served from that folder, so a refresh shows up on the next page load with no rebuild. Because the
// builder (pages-base) and each dashboard's sourcing folder are different folders, a build in progress never blocks or
// shares files with any dashboard's refresh.
//
// Which dashboards get pages. Every dashboard is counted on its own timer. Only "wanted" dashboards (marker file
// var/pages/<slug>/wanted) run Evidence: one created through this Service while SAFI_EAGER_BUILD is not "0", or one whose page
// ticket was asked for. On start, every wanted dashboard with no built site is queued for a build. So throwaway dashboards made
// by tests (in-process apps with no PageService) cost a few counting queries per refresh and never a build.
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { repoRoot } from './config.ts';
import { countFigure } from './counting.ts';
import { CliEvidenceRunner, copySite, EvidenceError, syncData, withFileLock, writeFileAtomic, type EvidenceRunner } from './evidence.ts';
import { writeEvent as defaultWriteEvent, type NewEvent } from './events.ts';
import { CONNECTION_YAML, evidenceConfig, figureCsv, figureFile, pageMarkdown, SETTINGS_JSON } from './page-gen.ts';
import { nextDelayMs, overran, pageWindow } from './schedule.ts';
import type { DashboardRow, RefreshStore } from './store.ts';
import type { Figure, Point } from './types.ts';

export interface Log {
  info(o: object, msg: string): void;
  warn(o: object, msg: string): void;
  error(o: object, msg: string): void;
}

export interface PagesOptions {
  store: RefreshStore;
  /** Where each dashboard's folder lives (default var/pages). */
  root?: string;
  /** The installed Evidence project used to build (default packages/pages-base). */
  pagesBase?: string;
  /** Build a dashboard's page as soon as it is created (default: SAFI_EAGER_BUILD !== '0'). */
  eagerBuild?: boolean;
  now?: () => Date;
  log: Log;
  evidence?: EvidenceRunner;
  count?: (business: string, figure: Figure, from: string, to: string) => Promise<Point[]>;
  writeEvent?: (e: NewEvent) => Promise<unknown>;
  /** Longest an `evidence build` may take (default 20 minutes). */
  buildTimeoutMs?: number;
  /** Delay of each dashboard's first refresh after start(), at most (default 15 s, spread at random). */
  startSpreadMs?: number;
}

export interface RefreshResult {
  dashboard_guid: string;
  figures: number;
  ms: number;
  last_refreshed_at: string;
}

export class RefreshFailed extends Error {
  /** True when the cycle ran to the end but took longer than refresh_seconds (recorded as failed). */
  readonly late: boolean;
  constructor(what: string, late = false) {
    super(`refresh: ${what}`);
    this.name = 'RefreshFailed';
    this.late = late;
  }
}

interface Tracked {
  /**
   * A snapshot of the dashboard. It is valid for the life of the Service because Templates and dashboards are immutable
   * (name, Template, refresh_seconds and owner never change after creation); only last_refreshed_at changes, and it is not read here.
   */
  row: DashboardRow;
  /** The cycle waiting for the one running, if any. Requests that arrive meanwhile join it instead of queuing another. */
  pending: Promise<RefreshResult> | null;
  dir: string;
  /** The cycles of this dashboard, one after another (never overlapping). */
  chain: Promise<unknown>;
  timer: NodeJS.Timeout | null;
  lastStartMs: number;
  lastDurationMs: number;
  prepared: boolean;
}

const errName = (e: unknown): string => (e instanceof Error ? e.name : typeof e);

export class PageService {
  readonly root: string;
  readonly pagesBase: string;
  readonly #o: PagesOptions;
  readonly #evidence: EvidenceRunner;
  readonly #count: NonNullable<PagesOptions['count']>;
  readonly #writeEvent: NonNullable<PagesOptions['writeEvent']>;
  readonly #now: () => Date;
  readonly #eager: boolean;
  readonly #byGuid = new Map<string, Tracked>();
  readonly #bySlug = new Map<string, Tracked>();
  readonly #wanted = new Set<string>();
  readonly #sites = new Map<string, string>();
  readonly #buildQueue: string[] = [];
  #building: string | null = null;
  #buildLoop: Promise<void> = Promise.resolve();
  #stopped = false;

  constructor(o: PagesOptions) {
    this.#o = o;
    this.root = resolve(o.root ?? join(repoRoot, 'var', 'pages'));
    this.pagesBase = resolve(o.pagesBase ?? join(repoRoot, 'packages', 'pages-base'));
    this.#evidence = o.evidence ?? new CliEvidenceRunner(this.pagesBase);
    this.#count = o.count ?? countFigure;
    this.#writeEvent = o.writeEvent ?? defaultWriteEvent;
    this.#now = o.now ?? (() => new Date());
    this.#eager = o.eagerBuild ?? process.env.SAFI_EAGER_BUILD !== '0';
  }

  /** Load every dashboard (service-role read), schedule its refresh, and queue a build for each wanted one with no site. */
  async start(): Promise<void> {
    if (this.#evidence instanceof CliEvidenceRunner && !this.#evidence.installed()) {
      this.#o.log.error({ pagesBase: this.pagesBase }, 'Evidence is not installed: pages cannot be drawn (run: npm run pages:install)');
    }
    const rows = await this.#o.store.listAll();
    const spread = this.#o.startSpreadMs ?? 15_000;
    for (const row of rows) {
      const t = this.track(row, Math.floor(Math.random() * spread));
      if (existsSync(join(t.dir, 'wanted'))) {
        this.#wanted.add(row.slug);
        if (!(await this.siteDir(row.slug))) this.#enqueueBuild(row.slug);
      }
    }
    this.#o.log.info({ dashboards: rows.length, wanted: this.#wanted.size }, 'page refresh scheduled');
  }

  /** A dashboard was just created through this Service: refresh it now and, if eager, build its page. */
  async dashboardCreated(row: DashboardRow): Promise<void> {
    this.track(row, 0);
    if (this.#eager) await this.requestPage(row.slug);
  }

  /** Start refreshing a dashboard on its own timer (first cycle after `firstDelayMs`). Idempotent. */
  track(row: DashboardRow, firstDelayMs = 0): Tracked {
    const have = this.#byGuid.get(row.instance_guid);
    if (have) return have;
    const t: Tracked = { row, dir: join(this.root, row.slug), chain: Promise.resolve(), pending: null, timer: null, lastStartMs: 0, lastDurationMs: 0, prepared: false };
    this.#byGuid.set(row.instance_guid, t);
    this.#bySlug.set(row.slug, t);
    if (!this.#stopped) this.#arm(t, firstDelayMs);
    return t;
  }

  dashboardBySlug(slug: string): DashboardRow | null {
    return this.#bySlug.get(slug)?.row ?? null;
  }

  /** The page is wanted (its ticket was asked for, or it was just created): keep its data drawn and build it if needed. */
  async requestPage(slug: string): Promise<void> {
    const t = this.#bySlug.get(slug);
    if (!t) return;
    if (!this.#wanted.has(slug)) {
      this.#wanted.add(slug);
      await this.#prepare(t);
      await writeFileAtomic(join(t.dir, 'wanted'), 'wanted\n');
    }
    if (!(await this.siteDir(slug))) this.#enqueueBuild(slug);
  }

  /** The folder of the built site now being served, or null while it is being prepared. */
  async siteDir(slug: string): Promise<string | null> {
    const cached = this.#sites.get(slug);
    if (cached) return cached;
    try {
      const p = JSON.parse(await readFile(join(this.root, slug, 'site.json'), 'utf8')) as { dir?: unknown };
      if (typeof p.dir !== 'string' || !/^site-[0-9a-z-]+$/.test(p.dir)) return null;
      const dir = join(this.root, slug, p.dir);
      if (!existsSync(join(dir, 'index.html'))) return null;
      this.#sites.set(slug, dir);
      return dir;
    } catch {
      return null;
    }
  }

  dataDir(slug: string): string {
    return join(this.root, slug, 'data');
  }

  /** True while the slug is queued or building. */
  building(slug: string): boolean {
    return this.#building === slug || this.#buildQueue.includes(slug);
  }

  /** refresh_dashboard: run one cycle now (after any running one; concurrent requests share one waiting cycle) and return its result. Throws RefreshFailed. */
  refreshNow(instanceGuid: string, actorGuid: string | null): Promise<RefreshResult> {
    const t = this.#byGuid.get(instanceGuid);
    if (!t) return Promise.reject(new RefreshFailed('dashboard is not tracked'));
    return this.#queueCycle(t, actorGuid);
  }

  /** Stop every timer and any Evidence run (shutdown, tests). Waits for the build loop to settle. */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const t of this.#byGuid.values()) if (t.timer) clearTimeout(t.timer);
    this.#buildQueue.length = 0;
    this.#evidence.killAll();
    await this.#buildLoop.catch(() => undefined);
    await Promise.all([...this.#byGuid.values()].map((t) => t.chain.catch(() => undefined)));
  }

  // ---- refresh cycles ----

  #arm(t: Tracked, delayMs: number): void {
    if (this.#stopped) return;
    if (t.timer) clearTimeout(t.timer);
    t.timer = setTimeout(() => {
      t.timer = null;
      this.#queueCycle(t, null).catch(() => undefined); // already logged and recorded
    }, delayMs);
    t.timer.unref();
  }

  #queueCycle(t: Tracked, actor: string | null): Promise<RefreshResult> {
    // A cycle already waiting to start will count after this request was made, so this request joins it.
    if (t.pending) return t.pending;
    const run: Promise<RefreshResult> = t.chain.catch(() => undefined).then(() => {
      t.pending = null;
      return this.#cycle(t, actor);
    });
    t.pending = run;
    t.chain = run.catch(() => undefined);
    return run;
  }

  async #prepare(t: Tracked): Promise<void> {
    if (t.prepared) return;
    await writeFileAtomic(join(t.dir, 'evidence.config.yaml'), evidenceConfig(t.row.slug));
    await writeFileAtomic(join(t.dir, 'evidence.settings.json'), SETTINGS_JSON);
    await writeFileAtomic(join(t.dir, 'sources', 'figures', 'connection.yaml'), CONNECTION_YAML);
    t.prepared = true;
  }

  async #cycle(t: Tracked, actor: string | null): Promise<RefreshResult> {
    const { row } = t;
    const figures = row.template.figures;
    const startMs = Date.now();
    const started = this.#now();
    try {
      await this.#prepare(t);
      const series = await Promise.all(
        figures.map((f) => {
          const w = pageWindow(f.by, started);
          return this.#count(row.business, f, w.from, w.to);
        }),
      );
      for (let i = 0; i < figures.length; i++) {
        await writeFileAtomic(join(t.dir, 'sources', 'figures', figureFile(i + 1)), figureCsv(series[i]!));
      }
      if (this.#wanted.has(row.slug)) {
        await withFileLock(join(t.dir, '.cycle.lock'), async () => {
          await this.#evidence.run({
            cwd: t.dir,
            args: ['sources', '--strict'],
            env: { EVIDENCE_DATA_DIR: join(t.dir, 'staging'), EVIDENCE_DATA_URL_PREFIX: 'static/data' },
            timeoutMs: Math.max(60_000, row.refresh_seconds * 1000),
          });
          await syncData(join(t.dir, 'staging'), this.dataDir(row.slug), figures.length);
        });
      }
      const ms = Date.now() - startMs;
      const at = this.#now().toISOString();
      const late = overran(ms, row.refresh_seconds);
      t.lastStartMs = startMs;
      t.lastDurationMs = ms;
      // A cycle that overran is a failed cycle everywhere: the store (ok=false, the data are new so last_refreshed_at moves), the
      // event, and the caller of refresh_dashboard.
      await this.#o.store.recordRefresh(row.instance_guid, at, !late);
      if (late) {
        this.#o.log.warn(
          { dashboard: row.instance_guid, ms, refresh_seconds: row.refresh_seconds },
          'refresh took longer than refresh_seconds; the Template needs a longer refresh (Open point 3)',
        );
        await this.#event(row, 'failed', figures.length, ms, actor);
        throw new RefreshFailed('took longer than refresh_seconds', true);
      }
      await this.#event(row, 'ok', figures.length, ms, actor);
      return { dashboard_guid: row.instance_guid, figures: figures.length, ms, last_refreshed_at: at };
    } catch (e) {
      if (e instanceof RefreshFailed && e.late) throw e; // already recorded
      const ms = Date.now() - startMs;
      t.lastStartMs = startMs;
      t.lastDurationMs = ms;
      this.#o.log.error(
        { dashboard: row.instance_guid, err: errName(e), ms, ...(e instanceof EvidenceError && e.tail ? { evidence: e.tail } : {}) },
        'refresh failed',
      );
      try {
        await this.#o.store.recordRefresh(row.instance_guid, null, false);
      } catch (e2) {
        this.#o.log.error({ dashboard: row.instance_guid, err: errName(e2) }, 'recording a failed refresh failed');
      }
      await this.#event(row, 'failed', figures.length, ms, actor);
      throw new RefreshFailed(errName(e));
    } finally {
      this.#arm(t, nextDelayMs(t.lastStartMs, t.lastDurationMs, row.refresh_seconds, Date.now()));
    }
  }

  async #event(row: DashboardRow, outcome: 'ok' | 'failed', figures: number, ms: number, actor: string | null): Promise<void> {
    try {
      await this.#writeEvent({
        service: 'safi-dashboard',
        name: 'dashboard.refreshed',
        outcome,
        template_guid: row.template_guid,
        instance_guid: row.instance_guid,
        actor_guid: actor,
        trace_id: null,
        data: { figures, ms },
      });
    } catch (e) {
      this.#o.log.error({ dashboard: row.instance_guid, err: errName(e) }, 'dashboard.refreshed event could not be written');
    }
  }

  // ---- builds ----

  #enqueueBuild(slug: string): void {
    if (this.#stopped || this.building(slug)) return;
    this.#buildQueue.push(slug);
    if (this.#building === null) this.#buildLoop = this.#drain();
  }

  async #drain(): Promise<void> {
    while (!this.#stopped && this.#buildQueue.length > 0) {
      const slug = this.#buildQueue.shift()!;
      this.#building = slug;
      try {
        await withFileLock(join(this.pagesBase, '.build.lock'), () => this.#build(slug), 5000);
      } catch (e) {
        this.#o.log.error(
          { slug, err: errName(e), ...(e instanceof EvidenceError && e.tail ? { evidence: e.tail } : {}) },
          'page build failed (asking for the page again retries it)',
        );
      } finally {
        this.#building = null;
      }
    }
  }

  async #build(slug: string): Promise<void> {
    const t = this.#bySlug.get(slug);
    if (!t || (await this.siteDir(slug))) return;
    const startMs = Date.now();
    this.#o.log.info({ slug }, 'page build started');
    await this.#prepare(t);
    const csvDir = join(t.dir, 'sources', 'figures');
    const n = t.row.template.figures.length;
    if (!Array.from({ length: n }, (_, i) => existsSync(join(csvDir, figureFile(i + 1)))).every(Boolean)) {
      await this.#queueCycle(t, null).catch(() => undefined);
    }

    // The builder's working files are generated here each time (all gitignored): config, page, the figure source.
    const base = this.pagesBase;
    await rm(join(base, 'pages'), { recursive: true, force: true });
    await rm(join(base, 'sources'), { recursive: true, force: true });
    await rm(join(base, 'build'), { recursive: true, force: true });
    await writeFileAtomic(join(base, 'evidence.config.yaml'), evidenceConfig(slug));
    await writeFileAtomic(join(base, 'evidence.settings.json'), SETTINGS_JSON);
    await writeFileAtomic(join(base, 'pages', 'index.md'), pageMarkdown(t.row.name, t.row.template));
    await writeFileAtomic(join(base, 'sources', 'figures', 'connection.yaml'), CONNECTION_YAML);
    for (let i = 1; i <= n; i++) {
      const csv = join(csvDir, figureFile(i));
      await writeFileAtomic(join(base, 'sources', 'figures', figureFile(i)), existsSync(csv) ? await readFile(csv) : 'period,count\n');
    }
    const timeoutMs = this.#o.buildTimeoutMs ?? 20 * 60_000;
    await this.#evidence.run({ cwd: base, args: ['sources', '--strict'], timeoutMs });
    await this.#evidence.run({ cwd: base, args: ['build'], timeoutMs });
    if (!existsSync(join(base, 'build', 'index.html'))) throw new EvidenceError('build wrote no index.html', '');

    const name = `site-${Date.now().toString(36)}`;
    await copySite(join(base, 'build'), join(t.dir, name));
    await writeFileAtomic(join(t.dir, 'site.json'), `${JSON.stringify({ dir: name })}\n`);
    this.#sites.set(slug, join(t.dir, name));
    for (const e of await readdir(t.dir)) {
      if (e.startsWith('site-') && e !== name) await rm(join(t.dir, e), { recursive: true, force: true }).catch(() => undefined);
    }
    await mkdir(this.dataDir(slug), { recursive: true });
    this.#o.log.info({ slug, ms: Date.now() - startMs }, 'page build finished');
  }
}
