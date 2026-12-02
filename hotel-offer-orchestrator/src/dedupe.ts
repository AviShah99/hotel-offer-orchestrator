// Pure, dependency-free logic. Safe to import from Temporal workflow code (deterministic sandbox).
import type { HotelOffer } from './types';

/** Case/whitespace-insensitive key so "Taj Palace" and "taj  palace" are the same hotel. */
export const normalizeName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Is `a` a better offer than `b`?
 * 1. lower price wins
 * 2. on equal price, higher commission wins (better margin for us)
 * 3. on a full tie, supplier label (alphabetical) keeps the result deterministic
 */
function isBetter(a: HotelOffer, b: HotelOffer): boolean {
  if (a.price !== b.price) return a.price < b.price;
  if (a.commissionPct !== b.commissionPct) return a.commissionPct > b.commissionPct;
  return a.supplier < b.supplier;
}

/** Keep the single best offer per hotel name. Result is sorted by price ascending, then name. */
export function selectBestOffers(offers: HotelOffer[]): HotelOffer[] {
  const best = new Map<string, HotelOffer>();
  for (const offer of offers) {
    const key = normalizeName(offer.name);
    const current = best.get(key);
    if (!current || isBetter(offer, current)) best.set(key, offer);
  }
  return [...best.values()].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
}
