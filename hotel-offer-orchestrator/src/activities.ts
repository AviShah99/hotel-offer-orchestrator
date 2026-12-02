import { ApplicationFailure, Context } from '@temporalio/activity';
import type Redis from 'ioredis';
import { config } from './config';
import { errMsg, logger } from './logger';
import { saveHotels } from './redis';
import { supplierLabel, type HotelOffer, type SupplierHotel, type SupplierId } from './types';

/** Error type for responses we should not retry (bad request / malformed payload). */
export const BAD_SUPPLIER_RESPONSE = 'BadSupplierResponse';

/** Activities are built from a factory so the Redis client is injected once by the worker. */
export function createActivities(redis: Redis) {
  return {
    /** Call one supplier and map its payload to our offer shape. Retried by Temporal on transient failure. */
    async fetchSupplierOffers(supplier: SupplierId, city: string): Promise<HotelOffer[]> {
      const attempt = Context.current().info.attempt;
      const url = new URL(config.suppliers[supplier].url);
      url.searchParams.set('city', city);
      const started = Date.now();

      let res: Response;
      try {
        res = await fetch(url, { signal: AbortSignal.timeout(config.supplierTimeoutMs) });
      } catch (e) {
        logger.warn('supplier request failed', { supplier, city, attempt, error: errMsg(e) });
        throw e; // network error / timeout -> retryable
      }

      if (!res.ok) {
        const msg = `${supplierLabel(supplier)} responded ${res.status}`;
        logger.warn('supplier returned error status', { supplier, city, attempt, status: res.status });
        // 4xx will not fix itself on retry; 5xx might.
        if (res.status >= 400 && res.status < 500) throw ApplicationFailure.nonRetryable(msg, BAD_SUPPLIER_RESPONSE);
        throw ApplicationFailure.retryable(msg, "SupplierUnavailable");
      }

      const body: unknown = await res.json().catch(() => undefined);
      if (!Array.isArray(body)) {
        throw ApplicationFailure.nonRetryable(`${supplierLabel(supplier)} returned a non-array body`, BAD_SUPPLIER_RESPONSE);
      }

      const offers: HotelOffer[] = [];
      let skipped = 0;
      for (const h of body as Partial<SupplierHotel>[]) {
        if (typeof h?.name === 'string' && h.name.trim() && Number.isFinite(h.price) && Number.isFinite(h.commissionPct)) {
          offers.push({
            name: h.name.trim(),
            price: h.price as number,
            supplier: supplierLabel(supplier),
            commissionPct: h.commissionPct as number,
          });
        } else {
          skipped++;
        }
      }
      logger.info('supplier fetched', { supplier, city, attempt, count: offers.length, skipped, ms: Date.now() - started });
      return offers;
    },

    /** Persist the deduped list to Redis (replaces whatever was stored for the city). */
    async saveOffersToRedis(city: string, offers: HotelOffer[]): Promise<void> {
      await saveHotels(redis, city, offers, config.cacheTtlSeconds);
      logger.info('saved offers to redis', { city, count: offers.length, ttlSeconds: config.cacheTtlSeconds });
    },
  };
}

export type Activities = ReturnType<typeof createActivities>;
