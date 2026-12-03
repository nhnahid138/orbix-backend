import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Guest orders are tracked with a bearer token that is shown to the customer
 * exactly once at checkout. Only its SHA-256 hash is stored on the order.
 */
export function hashGuestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function guestTokenMatches(token: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashGuestToken(token), 'utf8');
  const stored = Buffer.from(storedHash, 'utf8');
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}
