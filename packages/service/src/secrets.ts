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

/** Held values shorter than this are skipped: a short password (even "a") would otherwise be found in, and refuse, every Template. */
const MIN_HELD_LENGTH = 8;

const looksSecretText = (text: string, held: readonly string[]): boolean =>
  VALUE_RES.some((re) => re.test(text)) || held.some((h) => h.length >= MIN_HELD_LENGTH && text.includes(h));

/**
 * Paths are JSON pointers. A key that is itself secret-looking (a held password or a vendor-pattern match) is never written into a
 * path, because the Service returns paths in the 400 body: it appears as the literal segment `<key>` instead.
 */
export function findSecrets(value: unknown, path = '', held: readonly string[] = []): string[] {
  if (typeof value === 'string') return looksSecretText(value, held) ? [path || '/'] : [];
  if (typeof value === 'number' || typeof value === 'boolean') return looksSecretText(String(value), held) ? [path || '/'] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => findSecrets(v, `${path}/${i}`, held));
  if (value !== null && typeof value === 'object') {
    const out: string[] = [];
    for (const [k, v] of Object.entries(value)) {
      if (looksSecretText(k, held)) {
        out.push(`${path}/<key>`);
        continue;
      }
      const p = `${path}/${escape(k)}`;
      if (KEY_RE.test(k) && typeof v === 'string' && v.trim() !== '') out.push(p);
      else out.push(...findSecrets(v, p, held));
    }
    return out;
  }
  return [];
}
