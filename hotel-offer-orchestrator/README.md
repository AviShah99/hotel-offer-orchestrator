# Hotel Offer Orchestrator

Aggregates overlapping hotel offers from two mock suppliers, dedupes by hotel name, keeps the cheapest offer per hotel, stores the result in Redis and supports price-range filtering.

**Stack:** Node.js (TypeScript) · Express · Temporal · Redis · Docker Compose

## How it works

```
GET /api/hotels?city=delhi[&minPrice=&maxPrice=]
        │
        ▼
   Express API ──start workflow──▶ Temporal ──▶ Worker
                                                 │  hotelOffersWorkflow(city)
                                                 │   ├─ activity fetchSupplierOffers(A) ┐ parallel,
                                                 │   ├─ activity fetchSupplierOffers(B) ┘ retried (3x, backoff)
                                                 │   ├─ dedupe by name, cheapest wins
                                                 │   └─ activity saveOffersToRedis(city, list)
        ◀──────────── result ────────────────────┘
        │
        └─ if minPrice/maxPrice given: ZRANGEBYSCORE in Redis → response
```

- **Mock suppliers** live in the same service: `GET /supplierA/hotels`, `GET /supplierB/hotels` (optional `?city=`). Data is static and deliberately overlaps (see below).
- **Dedupe rules** (`src/dedupe.ts`): names match case/whitespace-insensitively; lowest price wins; on an equal price the higher `commissionPct` wins; a full tie is broken deterministically by supplier name. A hotel returned by only one supplier is kept as-is. The list is sorted by price ascending.
- **Redis layout** (per city): `hotels:<city>:prices` is a sorted set (member = normalized name, score = price) and `hotels:<city>:data` is a hash of the offer JSON. A price filter is a Redis-side `ZRANGEBYSCORE` (inclusive bounds; either bound optional). Keys are replaced atomically (`MULTI`) on every run and expire after `CACHE_TTL_SECONDS` (default 600).
- **Resilience:** each supplier call has a 3s timeout and Temporal retries it up to 3 times with backoff (4xx/malformed responses are not retried). If **one** supplier is down the other's data is served and the response carries an `X-Degraded-Suppliers` header. If **both** are down the API returns `503`.
- **Fresh data:** every request runs the workflow (so Redis is refreshed), then filtering is served from Redis.

## Run with Docker (recommended)

Requires Docker with Compose v2.

```bash
docker compose up --build
```

This starts Redis, Postgres + Temporal, the Temporal UI, the API and the worker. First start takes a minute while Temporal initialises its schema; the API and worker retry the Temporal connection until it's ready.

| Service     | URL                          |
|-------------|------------------------------|
| API         | http://localhost:3000        |
| Temporal UI | http://localhost:8080 (inspect workflow runs, retries) |

```bash
curl 'http://localhost:3000/api/hotels?city=delhi'
curl 'http://localhost:3000/api/hotels?city=delhi&minPrice=4000&maxPrice=6000'
curl  http://localhost:3000/health
```

Stop with `docker compose down` (add `-v` to wipe Temporal's database).

## Run locally (without building the images)

Requires Node 20+, Redis and a Temporal dev server:

```bash
redis-server &                       # or: docker run -p 6379:6379 redis:7-alpine
temporal server start-dev &          # Temporal CLI: https://docs.temporal.io/cli
npm install
npm run dev:worker &                 # terminal 1
npm run dev:api                      # terminal 2
```

Config comes from environment variables, see `.env.example`.

## API

### `GET /api/hotels?city=<city>[&minPrice=<n>][&maxPrice=<n>]`

- `city` is required (case-insensitive). `minPrice` / `maxPrice` are optional, inclusive, non-negative numbers; `minPrice > maxPrice` is a `400`.
- `200` → array (empty if the city has no hotels):

```json
[
  { "name": "Holtin",  "price": 5340, "supplier": "Supplier B", "commissionPct": 20 },
  { "name": "Radison", "price": 5900, "supplier": "Supplier A", "commissionPct": 13 }
]
```

- `400` invalid params · `503` both suppliers down or Temporal unavailable.

### `GET /health`

Checks both suppliers (with latency), Redis and Temporal. Returns `200 {"status":"ok"}` when everything is up, otherwise `503` with `"degraded"` / `"down"` and the per-dependency error:

```json
{ "status": "ok",
  "supplierA": { "status": "up", "latencyMs": 12 }, "supplierB": { "status": "up", "latencyMs": 9 },
  "redis": { "status": "up" }, "temporal": { "status": "up" } }
```

### Mock suppliers & failure simulation

- `GET /supplierA/hotels?city=delhi`, `GET /supplierB/hotels?city=delhi`
- `POST /admin/suppliers/A` with body `{"down": true}` makes a mock supplier return `503` (use `false` to restore). Or start with `SUPPLIER_A_DOWN=true` / `SUPPLIER_B_DOWN=true`.

### Mock data for `city=delhi`

| Hotel | Supplier A | Supplier B | Winner |
|---|---|---|---|
| Holtin | 6000 (10%) | 5340 (20%) | B |
| Radison | 5900 (13%) | 6200 (10%) | A |
| Taj Palace | 14500 (12%) | 14500 (14%) | B (tie → higher commission) |
| Hotel Sunshine | 3100 (9%) | 3300 (8%) as `HOTEL SUNSHINE` | A (case-insensitive match) |
| Lemon Tree, The Leela | A only | – | A |
| Oberoi Grand, Park Inn | – | B only | B |

`mumbai` is also available; any other city returns `[]`.

## Postman

Import `postman/hotel-offer-orchestrator.postman_collection.json` (variable `baseUrl` defaults to `http://localhost:3000`). Every request has assertions, so you can run the whole collection with the Collection Runner (or `newman run postman/hotel-offer-orchestrator.postman_collection.json`). It covers: overlapping Delhi results, price-range filters, a city with no results, validation errors, one supplier down, both suppliers down, and `/health`. The "Supplier down" folder restores both suppliers at its end.

## Logging & error handling

- Structured JSON logs from the API (per request), activities (supplier call, attempt number, latency, result counts, failures) and the workflow (via Temporal's workflow logger).
- Activity errors are classified: network/5xx are retryable, 4xx/malformed payloads are non-retryable. Malformed individual hotel entries are skipped and counted.
- Workflow failures map to HTTP `503`; unexpected errors to `500` with the detail only in logs.

## Tests

```bash
npm test     # builds, then runs unit tests for the dedupe/selection logic
```

## Project layout

```
src/server.ts        Express API, /health, error handling
src/mockSuppliers.ts mock supplier endpoints + admin toggle
src/workflows.ts     Temporal workflow (parallel fetch → dedupe → save)
src/activities.ts    supplier fetch + Redis save activities
src/worker.ts        Temporal worker
src/dedupe.ts        pure selection logic (workflow-safe)
src/redis.ts         Redis sorted-set storage and price-range query
```

## Notes / assumptions

- Supplier B's `HOTEL SUNSHINE` shows names are matched case-insensitively; the returned name is the winning offer's own spelling.
- Redis stores one deduped list per city; concurrent requests for the same city overwrite each other atomically (last writer wins), which is fine because the data is identical for the same inputs.
- Docker image tags for Temporal (`auto-setup:1.25.1`, `ui:2.31.2`) are pinned; bump them if you need newer versions.
