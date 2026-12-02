const num = (v: string | undefined, d: number): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : d;
};

const port = num(process.env.PORT, 3000);
// Suppliers are mocked inside this same service by default; point these at real URLs to swap them out.
const supplierBase = process.env.SUPPLIER_BASE_URL ?? `http://localhost:${port}`;

export const config = {
  port,
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  /** How long a city's deduped list stays in Redis. */
  cacheTtlSeconds: num(process.env.CACHE_TTL_SECONDS, 600),
  temporal: {
    address: process.env.TEMPORAL_ADDRESS ?? 'localhost:7233',
    namespace: process.env.TEMPORAL_NAMESPACE ?? 'default',
  },
  suppliers: {
    A: { url: process.env.SUPPLIER_A_URL ?? `${supplierBase}/supplierA/hotels` },
    B: { url: process.env.SUPPLIER_B_URL ?? `${supplierBase}/supplierB/hotels` },
  },
  supplierTimeoutMs: num(process.env.SUPPLIER_TIMEOUT_MS, 3000),
  /** Start with a mock supplier "down" (also togglable at runtime via POST /admin/suppliers/:id). */
  mockDown: {
    A: process.env.SUPPLIER_A_DOWN === 'true',
    B: process.env.SUPPLIER_B_DOWN === 'true',
  },
};
