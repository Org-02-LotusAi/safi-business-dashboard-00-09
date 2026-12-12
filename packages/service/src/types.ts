// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Shapes shared by the Service core. They mirror spec/dashboard-template.schema.json and spec/event.schema.json.

export interface Figure {
  id: string;
  title: string;
  service: string;
  event: string;
  where: Record<string, string>;
  by: 'day' | 'week';
}

export interface DashboardTemplate {
  schema_version: '1.0.0';
  name: string;
  business: string;
  refresh_seconds: number;
  figures: Figure[];
  layout: string[][];
}

export interface Point {
  period: string;
  count: number;
}

export interface FigureSeries {
  id: string;
  title: string;
  by: 'day' | 'week';
  points: Point[];
}

export type EventOutcome = 'ok' | 'refused' | 'failed';

export interface ServiceEvent {
  event_guid: string;
  time: string;
  service: string;
  name: string;
  outcome: EventOutcome;
  template_guid: string | null;
  instance_guid: string | null;
  actor_guid: string | null;
  trace_id: string | null;
  data: Record<string, string | number | boolean | null>;
}

export type TemplateProblemType = 'template-fails-schema' | 'layout-names-nothing' | 'secret-found';

export interface TemplateProblem {
  type: TemplateProblemType;
  title: string;
  errors?: { path: string; message: string }[];
}

export interface SampleRow {
  figure_id: string;
  title: string;
  /** One count per week, oldest first, matching `weeks`. */
  counts: number[];
}

export interface SampleTable {
  business: string;
  /** Monday (YYYY-MM-DD, UTC) of each of the eight sample weeks, oldest first (W1..W8). */
  weeks: string[];
  rows: SampleRow[];
  /** Rows written, by kind, so a reader can see the uncounted events exist. */
  written: { ok: number; refused: number; failed: number; other_stage_moves: number };
}
