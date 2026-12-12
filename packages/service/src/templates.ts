// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Reads a Dashboard Template through the Gateway (get_template) with the caller's token, checks it again with checkTemplate,
// and keeps the checked Template in memory by GUID. A Template is immutable (a changed Template is a new GUID), so the cache never goes stale.
import { GatewayError, type GatewayClient } from './gateway.ts';
import { HttpProblem, type ProblemType } from './problem.ts';
import { checkTemplate } from './template.ts';
import type { DashboardTemplate, TemplateProblem } from './types.ts';

/** The Template was read but does not pass our own checks. Carries what create_dashboard needs to refuse and to write its event. */
export class TemplateRefused extends Error {
  readonly problem: TemplateProblem;
  /** How many figures the Template (as stored) claims, for the refusal event. */
  readonly figures: number;
  constructor(problem: TemplateProblem, figures: number) {
    super(`template refused: ${problem.type}`);
    this.name = 'TemplateRefused';
    this.problem = problem;
    this.figures = figures;
  }
}

/** Turn a Gateway failure into the Service's own refusal: its 4xx answers pass through, anything else is upstream-failed (502). */
export function gatewayProblem(e: unknown): HttpProblem {
  if (!(e instanceof GatewayError)) return new HttpProblem(500, 'internal', 'The Service failed.');
  const fallback = (type: ProblemType): ProblemType => e.problemType ?? type;
  switch (e.status) {
    case 400:
      return new HttpProblem(400, fallback('invalid-request'), e.title, e.errors);
    case 401:
      return new HttpProblem(401, 'not-signed-in', 'The sign-in token is missing or no longer valid.');
    case 403:
      return new HttpProblem(403, 'not-allowed', e.title);
    case 404:
      return new HttpProblem(404, 'not-found', e.title);
    default:
      return new HttpProblem(502, 'upstream-failed', 'The Gateway failed or could not be reached.');
  }
}

export class TemplateSource {
  readonly #gateway: GatewayClient;
  readonly #cache = new Map<string, DashboardTemplate>();
  constructor(gateway: GatewayClient) {
    this.#gateway = gateway;
  }

  /** The checked Template. Throws GatewayError (Gateway refused or unreachable) or TemplateRefused (fails our checks). */
  async get(token: string, guid: string): Promise<DashboardTemplate> {
    const hit = this.#cache.get(guid);
    if (hit) return hit;
    const record = await this.#gateway.getTemplate(token, guid);
    const checked = checkTemplate(record.template);
    if (!checked.ok) {
      const t = record.template as { figures?: unknown } | null;
      throw new TemplateRefused(checked.problem, Array.isArray(t?.figures) ? t.figures.length : 0);
    }
    this.#cache.set(guid, checked.template);
    return checked.template;
  }
}
