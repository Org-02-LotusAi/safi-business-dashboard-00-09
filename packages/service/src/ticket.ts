// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Page tickets (docs/plan.md D6). A ticket is `<payload>.<signature>`: the payload is base64url JSON {k, sub, slug, exp} and the
// signature is base64url HMAC-SHA256 of the payload text with PAGE_TICKET_SECRET. Two kinds: a short-lived `ticket` the owner
// gets from get_page_ticket and puts in the page URL once, and the longer `session` the Service then keeps in an HttpOnly cookie.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type TicketKind = 'ticket' | 'session';

export interface TicketClaims {
  k: TicketKind;
  /** The owner's user id. */
  sub: string;
  /** The dashboard's slug (the page lives at /pages/<slug>/). */
  slug: string;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

/** How long a ticket in a URL is good for. */
export const TICKET_SECONDS = 120;
/** How long the page cookie is good for. The web view asks for a new ticket when it reloads the page after that. */
export const SESSION_SECONDS = 3600;

const b64 = (s: string | Buffer): string => Buffer.from(s).toString('base64url');
const mac = (secret: string, text: string): Buffer => createHmac('sha256', secret).update(text).digest();

export function signTicket(claims: TicketClaims, secret: string): string {
  if (secret.length < 16) throw new Error('page ticket secret is too short');
  const payload = b64(JSON.stringify({ k: claims.k, sub: claims.sub, slug: claims.slug, exp: claims.exp }));
  return `${payload}.${b64(mac(secret, payload))}`;
}

/**
 * The claims of a well-signed, unexpired ticket of the wanted kind for this slug, or null. Never throws on bad input.
 * `nowMs` is the clock in milliseconds.
 */
export function verifyTicket(ticket: string, secret: string, want: { kind: TicketKind; slug: string }, nowMs: number): TicketClaims | null {
  if (typeof ticket !== 'string' || ticket.length > 2048) return null;
  const dot = ticket.indexOf('.');
  if (dot <= 0 || dot !== ticket.lastIndexOf('.')) return null;
  const payload = ticket.slice(0, dot);
  const sig = Buffer.from(ticket.slice(dot + 1), 'base64url');
  const expect = mac(secret, payload);
  if (sig.length !== expect.length || !timingSafeEqual(sig, expect)) return null;
  let c: unknown;
  try {
    c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (c === null || typeof c !== 'object') return null;
  const t = c as Record<string, unknown>;
  if (t.k !== want.kind || t.slug !== want.slug || typeof t.sub !== 'string' || typeof t.exp !== 'number') return null;
  if (t.exp * 1000 <= nowMs) return null;
  return { k: want.kind, sub: t.sub, slug: want.slug, exp: t.exp };
}
