// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Checks a Dashboard Template before the Service accepts it: no secret in it, it passes spec/dashboard-template.schema.json,
// and its layout names only figures it has. Problem text never contains a value from the Template, only paths.
import { compileSpecSchema } from './schemas.ts';
import { findSecrets } from './secrets.ts';
import type { DashboardTemplate, TemplateProblem } from './types.ts';

const validateSchema = compileSpecSchema('dashboard-template.schema.json');

export type TemplateCheck = { ok: true; template: DashboardTemplate } | { ok: false; problem: TemplateProblem };

/** `held`: the passwords the Service holds (heldPasswords()); a Template that has one anywhere in it is refused as secret-found. */
export function checkTemplate(t: unknown, held: readonly string[] = []): TemplateCheck {
  // Secrets first: a Template that carries one is refused for that reason whatever else is wrong with it.
  const secrets = findSecrets(t, '', held);
  if (secrets.length > 0) {
    return {
      ok: false,
      problem: {
        type: 'secret-found',
        title: 'The Template contains something that looks like a secret',
        errors: secrets.map((path) => ({ path, message: 'looks like a secret and must not be in a Template' })),
      },
    };
  }

  const errors = validateSchema(t);
  if (errors.length > 0) {
    return { ok: false, problem: { type: 'template-fails-schema', title: 'The Template does not pass the Template schema', errors } };
  }

  const template = t as DashboardTemplate;
  const ids = new Set<string>();
  const dup: { path: string; message: string }[] = [];
  template.figures.forEach((f, i) => {
    if (ids.has(f.id)) dup.push({ path: `/figures/${i}/id`, message: 'repeats the ID of an earlier figure' });
    ids.add(f.id);
  });
  if (dup.length > 0) {
    return { ok: false, problem: { type: 'template-fails-schema', title: 'The Template does not pass the Template schema', errors: dup } };
  }

  const missing: { path: string; message: string }[] = [];
  template.layout.forEach((row, r) =>
    row.forEach((id, c) => {
      if (!ids.has(id)) missing.push({ path: `/layout/${r}/${c}`, message: 'names a figure that is not in figures' });
    }),
  );
  if (missing.length > 0) {
    return { ok: false, problem: { type: 'layout-names-nothing', title: 'The layout names a figure that does not exist', errors: missing } };
  }

  return { ok: true, template };
}
