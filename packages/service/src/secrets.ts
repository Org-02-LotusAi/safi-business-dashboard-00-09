// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Secret detection for Templates. Returns the JSON-pointer path of every value that looks like a secret (never the value).
// A value is a secret when its key looks secret, when it matches a vendor pattern, or when it equals or contains one of the
// passwords the Service itself holds (`held`, see heldPasswords).
import { getConfig } from './config.ts';

const KEY_RE = /password|secret|token|api[_-]?key|private[_-]?key/i;
const VALUE_RES: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/, // provider keys such as sk-... / sk-ant-...
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // PEM private key
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{30,}/, // GitHub token
];
const escape = (k: string): string => k.replace(/~/g, '~0').replace(/\//g, '~1');

/** The ClickHouse passwords the Service holds (read, write and sample-writer users), from the environment. Empty ones are left out. */
export function heldPasswords(): string[] {
  const cfg = getConfig();
  const names = [...Object.values(cfg.businesses).map((b) => b.readPasswordEnv), cfg.serviceEvents.writePasswordEnv, cfg.sampleWriter.passwordEnv];
  return [...new Set(names.map((n) => process.env[n]).filter((v): v is string => v !== undefined && v !== ''))];
}

export function findSecrets(value: unknown, path = '', held: readonly string[] = []): string[] {
  if (typeof value === 'string') return VALUE_RES.some((re) => re.test(value)) || held.some((h) => h !== '' && value.includes(h)) ? [path || '/'] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => findSecrets(v, `${path}/${i}`, held));
  if (value !== null && typeof value === 'object') {
    const out: string[] = [];
    for (const [k, v] of Object.entries(value)) {
      const p = `${path}/${escape(k)}`;
      if ((KEY_RE.test(k) && typeof v === 'string' && v.trim() !== '') || held.some((h) => h !== '' && k.includes(h))) out.push(p);
      else out.push(...findSecrets(v, p, held));
    }
    return out;
  }
  return [];
}
