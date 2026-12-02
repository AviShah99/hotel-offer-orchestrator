import Redis from 'ioredis';
import { config } from './config';
import { normalizeName } from './dedupe';
import type { HotelOffer } from './types';

export const createRedis = (): Redis => new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });

/**
 * Redis layout per city:
 *   hotels:<city>:prices  ZSET  member = normalized hotel name, score = price
 *   hotels:<city>:data    HASH  field  = normalized hotel name, value = JSON HotelOffer
 *
 * The ZSET makes price-range filtering a Redis-side ZRANGEBYSCORE (O(log N + M)),
 * and results come back already ordered by price.
 */
const pricesKey = (city: string) => `hotels:${city}:prices`;
const dataKey = (city: string) => `hotels:${city}:data`;

/** Atomically replace the stored list for a city. */
export async function saveHotels(redis: Redis, city: string, offers: HotelOffer[], ttlSeconds: number): Promise<void> {
  const tx = redis.multi().del(pricesKey(city), dataKey(city));
  if (offers.length > 0) {
    const zaddArgs: (string | number)[] = [];
    const hash: Record<string, string> = {};
    for (const o of offers) {
      const key = normalizeName(o.name);
      zaddArgs.push(o.price, key);
      hash[key] = JSON.stringify(o);
    }
    tx.zadd(pricesKey(city), ...zaddArgs)
      .hset(dataKey(city), hash)
      .expire(pricesKey(city), ttlSeconds)
      .expire(dataKey(city), ttlSeconds);
  }
  await tx.exec();
}

/** Price-range query executed inside Redis. Bounds are inclusive; omit a bound for open-ended. */
export async function queryHotelsByPrice(
  redis: Redis,
  city: string,
  minPrice?: number,
  maxPrice?: number,
): Promise<HotelOffer[]> {
  const names = await redis.zrangebyscore(pricesKey(city), minPrice ?? '-inf', maxPrice ?? '+inf');
  if (names.length === 0) return [];
  const rows = await redis.hmget(dataKey(city), ...names);
  return rows.filter((r): r is string => r !== null).map((r) => JSON.parse(r) as HotelOffer);
}
