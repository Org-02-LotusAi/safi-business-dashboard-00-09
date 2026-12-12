// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The one shape every refusal takes (RFC 9457), as in spec/safi-dashboard.openapi.yaml components/Problem.

export type ProblemType =
  | 'invalid-request'
  | 'template-fails-schema'
  | 'hash-mismatch'
  | 'secret-found'
  | 'not-signed-in'
  | 'not-allowed'
  | 'not-found'
  | 'internal'
  | 'layout-names-nothing'
  | 'not-on-dashboard'
  | 'test-mode-only'
  | 'upstream-failed';

export const PROBLEM_TYPES: ReadonlySet<string> = new Set<ProblemType>([
  'invalid-request',
  'template-fails-schema',
  'hash-mismatch',
  'secret-found',
  'not-signed-in',
  'not-allowed',
  'not-found',
  'internal',
  'layout-names-nothing',
  'not-on-dashboard',
  'test-mode-only',
  'upstream-failed',
]);

export interface ProblemError {
  path: string;
  message: string;
}

export interface ProblemBody {
  type: ProblemType;
  title: string;
  status: number;
  errors?: ProblemError[];
}

/** A refusal. Thrown anywhere in a handler; the error handler turns it into application/problem+json. */
export class HttpProblem extends Error {
  readonly status: number;
  readonly type: ProblemType;
  readonly title: string;
  readonly errors?: ProblemError[];
  constructor(status: number, type: ProblemType, title: string, errors?: ProblemError[]) {
    super(title);
    this.name = 'HttpProblem';
    this.status = status;
    this.type = type;
    this.title = title;
    if (errors && errors.length > 0) this.errors = errors;
  }
  body(): ProblemBody {
    const b: ProblemBody = { type: this.type, title: this.title, status: this.status };
    if (this.errors) b.errors = this.errors;
    return b;
  }
}

export const invalid = (title: string, errors?: ProblemError[]): HttpProblem => new HttpProblem(400, 'invalid-request', title, errors);
export const notFound = (title: string): HttpProblem => new HttpProblem(404, 'not-found', title);
export const upstreamFailed = (title: string): HttpProblem => new HttpProblem(502, 'upstream-failed', title);
