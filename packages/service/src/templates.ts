// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Reads a Dashboard Template through the Gateway (get_template) with the caller's token, checks it again with checkTemplate
// (which also refuses a Template holding one of the ClickHouse passwords the Service holds).
// No cache: every create_dashboard reads the Template with the caller's own token, so the Gateway always decides who may see it.
// The checked Template is then stored as a snapshot in the dashboard row (store.ts).
import { GatewayError, type GatewayClient } from './gateway.ts';
import { HttpProblem, type ProblemType } from './problem.ts';
import { heldPasswords } from './secrets.ts';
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
    case 409:
    case 422:
      // The Service does not expect these from the Gateway for the calls it makes; say so without echoing the body.
      return new HttpProblem(502, 'upstream-failed', `The Gateway refused the request with an unexpected status (${e.status}).`);
    case 0:
      return new HttpProblem(502, 'upstream-failed', 'The Gateway could not be reached or its answer could not be understood.');
    default:
      return new HttpProblem(502, 'upstream-failed', `The Gateway failed (status ${e.status}).`);
  }
}

/** The checked Template, read with the caller's token. Throws GatewayError (Gateway refused or unreachable) or TemplateRefused (fails our checks). */
export async function readTemplate(gateway: GatewayClient, token: string, guid: string): Promise<DashboardTemplate> {
  const record = await gateway.getTemplate(token, guid);
  const checked = checkTemplate(record.template, heldPasswords());
  if (!checked.ok) {
    const t = record.template as { figures?: unknown } | null;
    throw new TemplateRefused(checked.problem, Array.isArray(t?.figures) ? t.figures.length : 0);
  }
  return checked.template;
}
