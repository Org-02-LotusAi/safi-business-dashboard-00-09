// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The stand-in's records: one JSON file, written whole and swapped in atomically. Records are never changed or removed.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Receipt {
  receipt_guid: string;
  record_sha256: string;
  archived_at: string;
}
export interface StoredRecord {
  guid: string;
  owner_guid: string;
  receipt: Receipt;
  [k: string]: unknown;
}
export interface StoreData {
  templates: Record<string, StoredRecord>;
  instances: Record<string, StoredRecord>;
  /** `${kind}:${owner}:${idempotencyKey}` -> guid */
  keys: Record<string, string>;
}

export class Store {
  readonly data: StoreData;
  private readonly file: string | null;
  constructor(file: string | null) {
    this.file = file;
    this.data = file && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as StoreData) : { templates: {}, instances: {}, keys: {} };
  }

  save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }
}
