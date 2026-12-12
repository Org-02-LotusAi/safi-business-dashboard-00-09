// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// DEV ONLY. A stand-in for the Standard Instantiation Interface (spec/instantiation.openapi.yaml): the four operations, nothing more.
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Authenticate } from './auth.ts';
import { canonicalJson, isGuid, sha256Hex, uuidv7 } from './canonical.ts';
import { findSecrets } from './secrets.ts';
import { Store, type Receipt, type StoredRecord } from './store.ts';

type Ctor = typeof import('ajv/dist/2020.js').default;
const Ajv2020: Ctor = (Ajv2020Module as unknown as { default?: Ctor }).default ?? (Ajv2020Module as unknown as Ctor);
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as (a: unknown) => void;

type ProblemType =
  | 'invalid-request'
  | 'template-fails-schema'
  | 'hash-mismatch'
  | 'secret-found'
  | 'not-signed-in'
  | 'not-allowed'
  | 'not-found'
  | 'internal';
interface Err {
  path: string;
  message: string;
}
class HttpProblem extends Error {
  readonly status: number;
  readonly type: ProblemType;
  readonly title: string;
  readonly errors?: Err[];
  constructor(status: number, type: ProblemType, title: string, errors?: Err[]) {
    super(title);
    this.status = status;
    this.type = type;
    this.title = title;
    this.errors = errors;
  }
}
const bad = (type: ProblemType, title: string, errors?: Err[]) => new HttpProblem(400, type, title, errors);

// Request shapes, transcribed from the components of spec/instantiation.openapi.yaml.
const GUID = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' };
const NAME = { type: 'string', minLength: 1, maxLength: 80 };
const SHA256 = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const REQUEST_SCHEMAS = {
  template: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'parent_template_guid', 'schema', 'template', 'source_uri'],
    properties: {
      name: NAME,
      parent_template_guid: { oneOf: [GUID, { type: 'null' }] },
      schema: { type: 'object' },
      template: { type: 'object' },
      source_uri: { type: ['string', 'null'], format: 'uri' },
    },
  },
  instance: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'template_guid', 'configuration', 'configuration_hash', 'location'],
    properties: {
      name: NAME,
      template_guid: GUID,
      configuration: { type: 'object' },
      configuration_hash: SHA256,
      location: { type: 'string', format: 'uri' },
    },
  },
};

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const checkTemplateRequest = ajv.compile(REQUEST_SCHEMAS.template);
const checkInstanceRequest = ajv.compile(REQUEST_SCHEMAS.instance);

function ajvErrors(errors: { instancePath: string; keyword: string; params: Record<string, unknown>; message?: string }[] | null | undefined, prefix = ''): Err[] {
  return (errors ?? []).map((e) => {
    let path = `${prefix}${e.instancePath}`;
    if (e.keyword === 'required') path += `/${String(e.params.missingProperty)}`;
    if (e.keyword === 'additionalProperties') path += `/${String(e.params.additionalProperty)}`;
    return { path: path || '/', message: e.message ?? 'invalid' };
  });
}

function checkSchemaAndTemplate(schema: object, template: object): void {
  const local = new Ajv2020({ allErrors: true, strict: false });
  addFormats(local);
  let fn;
  try {
    fn = local.compile(schema);
  } catch (e) {
    throw bad('invalid-request', 'The schema is not a valid JSON Schema.', [{ path: '/schema', message: e instanceof Error ? e.message : 'invalid schema' }]);
  }
  if (!fn(template)) throw bad('template-fails-schema', 'The Template does not pass the schema sent with it.', ajvErrors(fn.errors, '/template'));
}

function rejectSecrets(body: unknown): void {
  const found = findSecrets(body);
  if (found.length > 0) {
    throw bad('secret-found', 'The request contains something that looks like a secret.', found.map((path) => ({ path, message: 'Looks like a secret.' })));
  }
}

function receiptFor(record: Record<string, unknown>): Receipt {
  return {
    receipt_guid: uuidv7(),
    record_sha256: sha256Hex(canonicalJson(record)),
    archived_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  };
}

export interface StandInOptions {
  authenticate: Authenticate;
  /** JSON file for the records; null keeps them in memory only. */
  dataFile?: string | null;
}

export function buildApp(opts: StandInOptions): { app: FastifyInstance; store: Store } {
  const store = new Store(opts.dataFile ?? null);
  const app = Fastify({ logger: false, bodyLimit: 4_000_000 });

  function sendProblem(reply: FastifyReply, p: HttpProblem): FastifyReply {
    const out: Record<string, unknown> = { type: p.type, title: p.title, status: p.status };
    if (p.errors && p.errors.length > 0) out.errors = p.errors;
    return reply.code(p.status).type('application/problem+json').send(out);
  }

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpProblem) return sendProblem(reply, err);
    const status = (err as { statusCode?: number }).statusCode;
    if (status !== undefined && status >= 400 && status < 500) {
      return sendProblem(reply, bad('invalid-request', 'The request could not be read as JSON.'));
    }
    console.error('gateway-standin: unexpected error', err instanceof Error ? err.name : typeof err);
    return sendProblem(reply, new HttpProblem(500, 'internal', 'The stand-in failed.'));
  });
  app.setNotFoundHandler((_req, reply) => sendProblem(reply, new HttpProblem(404, 'not-found', 'No such route.')));

  async function signedIn(req: FastifyRequest): Promise<string> {
    const auth = req.headers.authorization;
    const bearer = typeof auth === 'string' ? /^Bearer\s+(\S+)$/i.exec(auth)?.[1] : undefined;
    const owner = bearer ? await opts.authenticate(bearer) : null;
    if (!owner) throw new HttpProblem(401, 'not-signed-in', 'The sign-in token is missing or no longer valid.');
    return owner;
  }

  function idempotencyKey(req: FastifyRequest): string {
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || !isGuid(k)) {
      throw bad('invalid-request', 'The Idempotency-Key header must be a GUID.', [{ path: '/headers/Idempotency-Key', message: 'Missing or not a GUID.' }]);
    }
    return k;
  }

  const keyId = (kind: string, owner: string, key: string) => `${kind}:${owner}:${key}`;
  function stored(kind: 'templates' | 'instances', owner: string, key: string): StoredRecord | undefined {
    const guid = store.data.keys[keyId(kind, owner, key)];
    return guid ? store.data[kind][guid] : undefined;
  }
  function keep(kind: 'templates' | 'instances', owner: string, key: string, body: Record<string, unknown>): StoredRecord {
    const record = { ...body, receipt: receiptFor(body) } as StoredRecord;
    store.data[kind][record.guid] = record;
    store.data.keys[keyId(kind, owner, key)] = record.guid;
    store.save();
    return record;
  }

  const readGuid = (raw: string): string => {
    if (!isGuid(raw)) throw bad('invalid-request', 'The GUID is not valid.', [{ path: '/path', message: 'Not a GUID.' }]);
    return raw;
  };

  app.post('/v1/templates', async (req, reply) => {
    const owner = await signedIn(req);
    const key = idempotencyKey(req);
    const repeat = stored('templates', owner, key);
    if (repeat) return reply.code(200).send(repeat);
    const body = req.body as Record<string, unknown> | undefined;
    if (!checkTemplateRequest(body)) throw bad('invalid-request', 'The request does not match its schema.', ajvErrors(checkTemplateRequest.errors));
    rejectSecrets(body);
    const parent = body.parent_template_guid as string | null;
    if (parent !== null && !store.data.templates[parent]) throw new HttpProblem(404, 'not-found', 'The parent Template is not registered.');
    checkSchemaAndTemplate(body.schema as object, body.template as object);
    const record = keep('templates', owner, key, {
      guid: uuidv7(),
      name: body.name,
      parent_template_guid: parent,
      schema: body.schema,
      template: body.template,
      source_uri: body.source_uri,
      owner_guid: owner,
      status: 'registered',
    });
    return reply.code(201).send(record);
  });

  app.get<{ Params: { guid: string } }>('/v1/templates/:guid', async (req, reply) => {
    await signedIn(req);
    const rec = store.data.templates[readGuid(req.params.guid)];
    // Templates are readable by any signed-in caller.
    if (!rec) throw new HttpProblem(404, 'not-found', 'No such Template.');
    return reply.code(200).send(rec);
  });

  app.post('/v1/instances', async (req, reply) => {
    const owner = await signedIn(req);
    const key = idempotencyKey(req);
    const repeat = stored('instances', owner, key);
    if (repeat) return reply.code(200).send(repeat);
    const body = req.body as Record<string, unknown> | undefined;
    if (!checkInstanceRequest(body)) throw bad('invalid-request', 'The request does not match its schema.', ajvErrors(checkInstanceRequest.errors));
    rejectSecrets(body);
    if (!store.data.templates[body.template_guid as string]) throw new HttpProblem(404, 'not-found', 'The Template is not registered.');
    if (sha256Hex(canonicalJson(body.configuration)) !== body.configuration_hash) {
      throw bad('hash-mismatch', 'The configuration_hash does not match the configuration.', [{ path: '/configuration_hash', message: 'Does not match.' }]);
    }
    const record = keep('instances', owner, key, {
      guid: uuidv7(),
      name: body.name,
      template_guid: body.template_guid,
      configuration: body.configuration,
      configuration_hash: body.configuration_hash,
      location: body.location,
      owner_guid: owner,
      status: 'registered',
    });
    return reply.code(201).send(record);
  });

  app.get<{ Params: { guid: string } }>('/v1/instances/:guid', async (req, reply) => {
    const owner = await signedIn(req);
    const rec = store.data.instances[readGuid(req.params.guid)];
    // Instances are the owner's only; anyone else is told it does not exist.
    if (!rec || rec.owner_guid !== owner) throw new HttpProblem(404, 'not-found', 'No such Instance.');
    return reply.code(200).send(rec);
  });

  return { app, store };
}
