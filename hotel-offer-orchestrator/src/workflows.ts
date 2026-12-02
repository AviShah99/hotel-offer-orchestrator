import { ApplicationFailure, log, proxyActivities } from '@temporalio/workflow';
import type { Activities } from './activities';
import { selectBestOffers } from './dedupe';
import type { HotelOffer, HotelOffersResult, SupplierId } from './types';

const { fetchSupplierOffers, saveOffersToRedis } = proxyActivities<Activities>({
  startToCloseTimeout: '10 seconds',
  retry: {
    initialInterval: '500 milliseconds',
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: ['BadSupplierResponse'],
  },
});

export const ALL_SUPPLIERS_FAILED = 'AllSuppliersFailed';

/**
 * 1. Call Supplier A and B in parallel (each activity has its own retry policy).
 * 2. Tolerate one supplier being down: use the other's data and report it as degraded.
 * 3. Dedupe by hotel name, keeping the cheapest offer.
 * 4. Persist the deduped list in Redis (enables price-range queries) and return it.
 */
export async function hotelOffersWorkflow(city: string): Promise<HotelOffersResult> {
  const suppliers: SupplierId[] = ['A', 'B'];
  const settled = await Promise.allSettled(suppliers.map((s) => fetchSupplierOffers(s, city)));

  const offers: HotelOffer[] = [];
  const failedSuppliers: SupplierId[] = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      offers.push(...r.value);
    } else {
      failedSuppliers.push(suppliers[i]);
      log.error('Supplier failed after retries', { supplier: suppliers[i], city, error: String(r.reason?.cause?.message ?? r.reason) });
    }
  });

  if (failedSuppliers.length === suppliers.length) {
    throw ApplicationFailure.nonRetryable('All suppliers failed', ALL_SUPPLIERS_FAILED);
  }

  const hotels = selectBestOffers(offers);
  await saveOffersToRedis(city, hotels);
  log.info('Hotel offers aggregated', { city, count: hotels.length, failedSuppliers });

  return { city, hotels, failedSuppliers };
}
