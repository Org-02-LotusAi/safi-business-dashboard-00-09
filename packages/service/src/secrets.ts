// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Secret detection for Templates. Returns the JSON-pointer path of every value that looks like a secret (never the value).
const KEY_RE = /password|secret|token|api[_-]?key|private[_-]?key/i;
const VALUE_RES: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/, // provider keys such as sk-... / sk-ant-...
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // PEM private key
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{30,}/, // GitHub token
];
const escape = (k: string): string => k.replace(/~/g, '~0').replace(/\//g, '~1');

export function findSecrets(value: unknown, path = ''): string[] {
  if (typeof value === 'string') return VALUE_RES.some((re) => re.test(value)) ? [path || '/'] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => findSecrets(v, `${path}/${i}`));
  if (value !== null && typeof value === 'object') {
    const out: string[] = [];
    for (const [k, v] of Object.entries(value)) {
      const p = `${path}/${escape(k)}`;
      if (KEY_RE.test(k) && typeof v === 'string' && v.trim() !== '') out.push(p);
      else out.push(...findSecrets(v, p));
    }
    return out;
  }
  return [];
}
