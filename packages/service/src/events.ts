// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The Service's own events (docs/plan.md D7): validated against spec/event.schema.json, then inserted into
// safi_dashboard.events with the writer user (INSERT and SELECT on that table only).
import { eventsWriter } from './clickhouse.ts';
import { uuidv7 } from './ids.ts';
import { compileSpecSchema } from './schemas.ts';
import type { ServiceEvent } from './types.ts';

export const SERVICE_ID = 'safi-dashboard';

const validateEvent = compileSpecSchema('event.schema.json');

export class InvalidEventError extends Error {
  readonly errors: { path: string; message: string }[];
  constructor(errors: { path: string; message: string }[]) {
    super(`event does not pass event.schema.json: ${errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
    this.name = 'InvalidEventError';
    this.errors = errors;
  }
}

export type NewEvent = Omit<ServiceEvent, 'event_guid' | 'time'> & Partial<Pick<ServiceEvent, 'event_guid' | 'time'>>;

/** Fill event_guid (UUID v7) and time (now) when absent, and check the whole event against the schema. Throws InvalidEventError. */
export function completeEvent(e: NewEvent): ServiceEvent {
  const full: ServiceEvent = { ...e, event_guid: e.event_guid ?? uuidv7(), time: e.time ?? new Date().toISOString() };
  const errors = validateEvent(full);
  if (errors.length > 0) throw new InvalidEventError(errors);
  return full;
}

/** ClickHouse DateTime64(3) text for an RFC 3339 UTC time. */
export function clickhouseTime(iso: string): string {
  return new Date(iso).toISOString().replace('T', ' ').replace('Z', '');
}

/** The row for the `events` table (data is JSON text). */
export function toRow(e: ServiceEvent): Record<string, unknown> {
  return { ...e, time: clickhouseTime(e.time), data: JSON.stringify(e.data) };
}

/** Validate and write one of the Service's own events. Throws on an invalid event or a failed insert. */
export async function writeEvent(e: NewEvent): Promise<ServiceEvent> {
  const full = completeEvent(e);
  await eventsWriter().insert({ table: 'events', values: [toRow(full)], format: 'JSONEachRow' });
  return full;
}
