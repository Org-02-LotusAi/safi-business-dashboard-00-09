// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Creates (or updates) the two test sign-ins in local Supabase through the admin API (docs/plan.md decision D5).
// Prints GUIDs and emails only, never passwords. This is the only script that uses the service-role key besides the Service.
// Run: node --env-file=.env scripts/seed-users.ts   (Node 22)
import { createClient } from '@supabase/supabase-js';

function need(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`seed-users: ${name} is not set (run scripts/setup-env.ts)`);
  return v;
}

const admin = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { autoRefreshToken: false, persistSession: false },
});

const wanted = [
  { email: need('TESTER_EMAIL'), password: need('TESTER_PASSWORD') },
  { email: need('SECOND_EMAIL'), password: need('SECOND_PASSWORD') },
];

const existing = new Map<string, string>();
for (let page = 1; ; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw new Error(`seed-users: listing users failed: ${error.message}`);
  for (const u of data.users) if (u.email) existing.set(u.email.toLowerCase(), u.id);
  if (data.users.length < 200) break;
}

for (const w of wanted) {
  const id = existing.get(w.email.toLowerCase());
  const attrs = { email: w.email, password: w.password, email_confirm: true };
  const { data, error } = id ? await admin.auth.admin.updateUserById(id, attrs) : await admin.auth.admin.createUser(attrs);
  if (error || !data.user) throw new Error(`seed-users: ${id ? 'updating' : 'creating'} ${w.email} failed: ${error?.message ?? 'no user returned'}`);
  console.log(`${id ? 'updated' : 'created'} ${data.user.id} ${w.email}`);
}
