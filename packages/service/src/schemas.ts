// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Ajv (Draft 2020-12) compiled against the supplied schemas in spec/. allowUnionTypes because the supplied schemas use type unions.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { repoRoot } from './config.ts';

type Ctor = typeof import('ajv/dist/2020.js').default;
const Ajv2020: Ctor = (Ajv2020Module as unknown as { default?: Ctor }).default ?? (Ajv2020Module as unknown as Ctor);
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as (a: unknown) => void;

export interface SchemaError {
  path: string;
  message: string;
}

export type Validator = (value: unknown) => SchemaError[];

/** Compile spec/<file> into a function returning the list of errors (empty when valid). Error text never echoes the value. */
export function compileSpecSchema(file: string): Validator {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'spec', file), 'utf8')) as object;
  const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  return (value) => {
    if (validate(value)) return [];
    return (validate.errors ?? []).map((e) => {
      const extra = e.keyword === 'additionalProperties' ? `/${String((e.params as { additionalProperty?: string }).additionalProperty)}` : '';
      return { path: `${e.instancePath}${extra}` || '/', message: e.message ?? 'is invalid' };
    });
  };
}
