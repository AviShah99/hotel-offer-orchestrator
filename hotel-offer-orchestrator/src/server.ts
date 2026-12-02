import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WorkflowFailedError } from '@temporalio/client';
import { config } from './config';
import { TASK_QUEUE, WORKFLOW_NAME } from './constants';
import { mockSuppliersRouter } from './mockSuppliers';
import { errMsg, logger } from './logger';
import { createRedis, queryHotelsByPrice } from './redis';
import { getTemporalClient } from './temporalClient';
import type { HotelOffersResult, SupplierId } from './types';

class TemporalUnavailableError extends Error {}

const app = express();
const redis = createRedis();
redis.on('error', (e) => logger.error('redis error', { error: errMsg(e) }));

app.use(express.json());
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => logger.info('http', { method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - started }));
  next();
});

// ---- Mock supplier APIs (+ admin toggle) -----------------------------------
app.use(mockSuppliersRouter());

// ---- Main endpoint -----------------------------------------------------------
/** Parse an optional non-negative number query param. Returns undefined if absent, NaN-error string if invalid. */
function parsePrice(raw: unknown, name: string): { value?: number; error?: string } {
  if (raw === undefined || raw === '') return {};
  const n = typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0) return { error: `${name} must be a non-negative number` };
  return { value: n };
}

app.get('/api/hotels', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const city = typeof req.query.city === 'string' ? req.query.city.trim().toLowerCase() : '';
    if (!city) {
      res.status(400).json({ error: 'city query parameter is required' });
      return;
    }
    const min = parsePrice(req.query.minPrice, 'minPrice');
    const max = parsePrice(req.query.maxPrice, 'maxPrice');
    const paramError = min.error ?? max.error;
    if (paramError) {
      res.status(400).json({ error: paramError });
      return;
    }
    if (min.value !== undefined && max.value !== undefined && min.value > max.value) {
      res.status(400).json({ error: 'minPrice cannot be greater than maxPrice' });
      return;
    }

    // Orchestrate: fetch both suppliers, dedupe, and persist to Redis (inside the workflow).
    const client = await getTemporalClient().catch((e) => {
      throw new TemporalUnavailableError(errMsg(e));
    });
    const result = await client.workflow.execute(WORKFLOW_NAME, {
      taskQueue: TASK_QUEUE,
      workflowId: `hotel-offers-${city}-${randomUUID()}`,
      args: [city],
      workflowExecutionTimeout: '30 seconds',
    }) as HotelOffersResult;

    if (result.failedSuppliers.length > 0) {
      res.setHeader('X-Degraded-Suppliers', result.failedSuppliers.map((s: SupplierId) => `Supplier ${s}`).join(', '));
    }

    // With a price filter, the range query runs inside Redis (ZRANGEBYSCORE on the stored list).
    const filtered = min.value !== undefined || max.value !== undefined;
    res.json(filtered ? await queryHotelsByPrice(redis, city, min.value, max.value) : result.hotels);
  } catch (err) {
    next(err);
  }
});

// ---- Health ------------------------------------------------------------------
async function checkSupplier(id: SupplierId): Promise<{ status: 'up' | 'down'; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    const url = new URL(config.suppliers[id].url);
    url.searchParams.set('city', 'delhi');
    const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { status: 'up', latencyMs: Date.now() - started };
  } catch (e) {
    return { status: 'down', latencyMs: Date.now() - started, error: errMsg(e) };
  }
}

const checkRedis = async () => {
  try {
    await redis.ping();
    return { status: 'up' as const };
  } catch (e) {
    return { status: 'down' as const, error: errMsg(e) };
  }
};

const checkTemporal = async () => {
  try {
    const client = await getTemporalClient();
    await client.connection.workflowService.getSystemInfo({});
    return { status: 'up' as const };
  } catch (e) {
    return { status: 'down' as const, error: errMsg(e) };
  }
};

app.get('/health', async (_req, res) => {
  const [supplierA, supplierB, redisStatus, temporal] = await Promise.all([
    checkSupplier('A'),
    checkSupplier('B'),
    checkRedis(),
    checkTemporal(),
  ]);
  const deps = { supplierA, supplierB, redis: redisStatus, temporal };
  const allUp = Object.values(deps).every((d) => d.status === 'up');
  const anyUp = Object.values(deps).some((d) => d.status === 'up');
  // 200 only when everything is healthy; 503 otherwise so orchestrators can react.
  res.status(allUp ? 200 : 503).json({ status: allUp ? 'ok' : anyUp ? 'degraded' : 'down', ...deps });
});

// ---- Error handling ----------------------------------------------------------
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  logger.error('request failed', { path: req.path, error: errMsg(err), cause: err instanceof Error ? errMsg(err.cause) : undefined });
  if (err instanceof TemporalUnavailableError) {
    res.status(503).json({ error: 'Orchestration service (Temporal) is unavailable, please retry shortly' });
    return;
  }
  if (err instanceof WorkflowFailedError) {
    res.status(503).json({ error: 'Hotel suppliers are unavailable, please retry shortly' });
    return;
  }
  res.status(500).json({ error: 'Internal server error' });
});

const server = app.listen(config.port, () => logger.info('api listening', { port: config.port }));

const shutdown = () => {
  logger.info('shutting down api');
  server.close(() => {
    redis.disconnect();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
