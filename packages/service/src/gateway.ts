// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Client for the Standard Instantiation Interface (spec/instantiation.openapi.yaml). The Service talks to the Gateway only
// through this module, always forwarding the caller's own bearer token (constraint 8). The token is never logged.
import { PROBLEM_TYPES, type ProblemError, type ProblemType } from './problem.ts';

export interface TemplateRecord {
  guid: string;
  name: string;
  parent_template_guid: string | null;
  schema: Record<string, unknown>;
  /** The stored Template. Not trusted: the caller re-validates it. */
  template: unknown;
  source_uri: string | null;
  owner_guid?: string;
}

export interface InstanceRecord {
  guid: string;
  name: string;
  template_guid: string;
  configuration: Record<string, unknown>;
  configuration_hash: string;
  location: string;
  owner_guid?: string;
}

export interface RegisterInstanceRequest {
  name: string;
  template_guid: string;
  configuration: Record<string, unknown>;
  configuration_hash: string;
  location: string;
}

export interface RegisterTemplateRequest {
  name: string;
  parent_template_guid: string | null;
  schema: Record<string, unknown>;
  template: Record<string, unknown>;
  source_uri: string | null;
}

/** The Gateway refused (a Problem came back) or could not be reached or understood (status 0). */
export class GatewayError extends Error {
  readonly status: number;
  readonly problemType: ProblemType | null;
  readonly title: string;
  readonly errors: ProblemError[];
  constructor(status: number, problemType: ProblemType | null, title: string, errors: ProblemError[] = []) {
    super(`gateway: ${status} ${problemType ?? 'no-problem'} ${title}`);
    this.name = 'GatewayError';
    this.status = status;
    this.problemType = problemType;
    this.title = title;
    this.errors = errors;
  }
}

/** What the Service needs from the Gateway. Tests and part B may substitute it. */
export interface GatewayClient {
  getTemplate(token: string, guid: string): Promise<TemplateRecord>;
  registerTemplate(token: string, idempotencyKey: string, body: RegisterTemplateRequest): Promise<{ status: number; record: TemplateRecord }>;
  registerInstance(token: string, idempotencyKey: string, body: RegisterInstanceRequest): Promise<{ status: number; record: InstanceRecord }>;
  getInstance(token: string, guid: string): Promise<InstanceRecord>;
}

export class HttpGatewayClient implements GatewayClient {
  readonly #base: string;
  readonly #timeoutMs: number;
  constructor(baseUrl: string, timeoutMs = 10_000) {
    this.#base = baseUrl.replace(/\/+$/, '');
    this.#timeoutMs = timeoutMs;
  }

  async #call<T>(method: 'GET' | 'POST', path: string, token: string, body?: unknown, idempotencyKey?: string): Promise<{ status: number; json: T }> {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    let res: Response;
    try {
      res = await fetch(`${this.#base}/v1${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (e) {
      throw new GatewayError(0, null, `the Gateway could not be reached (${e instanceof Error ? e.name : 'error'})`);
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new GatewayError(res.status === 200 || res.status === 201 ? 0 : res.status, null, 'the Gateway answered with something that is not JSON');
    }
    if (res.status === 200 || res.status === 201) return { status: res.status, json: json as T };
    const p = json as { type?: unknown; title?: unknown; errors?: unknown };
    const type = typeof p.type === 'string' && PROBLEM_TYPES.has(p.type) ? (p.type as ProblemType) : null;
    const errors = Array.isArray(p.errors) ? (p.errors as ProblemError[]) : [];
    throw new GatewayError(res.status, type, typeof p.title === 'string' ? p.title : 'the Gateway refused the request', errors);
  }

  async getTemplate(token: string, guid: string): Promise<TemplateRecord> {
    return (await this.#call<TemplateRecord>('GET', `/templates/${guid}`, token)).json;
  }
  async registerTemplate(token: string, key: string, body: RegisterTemplateRequest): Promise<{ status: number; record: TemplateRecord }> {
    const r = await this.#call<TemplateRecord>('POST', '/templates', token, body, key);
    return { status: r.status, record: r.json };
  }
  async registerInstance(token: string, key: string, body: RegisterInstanceRequest): Promise<{ status: number; record: InstanceRecord }> {
    const r = await this.#call<InstanceRecord>('POST', '/instances', token, body, key);
    return { status: r.status, record: r.json };
  }
  async getInstance(token: string, guid: string): Promise<InstanceRecord> {
    return (await this.#call<InstanceRecord>('GET', `/instances/${guid}`, token)).json;
  }
}
