import { Router } from 'express';
import { config } from './config';
import { logger } from './logger';
import type { SupplierHotel, SupplierId } from './types';

// Deliberately overlapping names between A and B (some differ only by case) to exercise dedupe:
//   Holtin      -> B cheaper          Radison   -> A cheaper
//   Taj Palace  -> equal price, tie broken by higher commission (B)
//   Hotel Sunshine / HOTEL SUNSHINE -> same hotel, different casing, A cheaper
const DATA: Record<SupplierId, SupplierHotel[]> = {
  A: [
    { hotelId: 'a1', name: 'Holtin', price: 6000, city: 'delhi', commissionPct: 10 },
    { hotelId: 'a2', name: 'Radison', price: 5900, city: 'delhi', commissionPct: 13 },
    { hotelId: 'a3', name: 'Taj Palace', price: 14500, city: 'delhi', commissionPct: 12 },
    { hotelId: 'a4', name: 'Lemon Tree', price: 4200, city: 'delhi', commissionPct: 11 },
    { hotelId: 'a5', name: 'The Leela', price: 18000, city: 'delhi', commissionPct: 15 },
    { hotelId: 'a6', name: 'Hotel Sunshine', price: 3100, city: 'delhi', commissionPct: 9 },
    { hotelId: 'a7', name: 'Sea Breeze', price: 7000, city: 'mumbai', commissionPct: 12 },
    { hotelId: 'a8', name: 'Gateway Inn', price: 9500, city: 'mumbai', commissionPct: 14 },
  ],
  B: [
    { hotelId: 'b1', name: 'Holtin', price: 5340, city: 'delhi', commissionPct: 20 },
    { hotelId: 'b2', name: 'Radison', price: 6200, city: 'delhi', commissionPct: 10 },
    { hotelId: 'b3', name: 'Taj Palace', price: 14500, city: 'delhi', commissionPct: 14 },
    { hotelId: 'b4', name: 'HOTEL SUNSHINE', price: 3300, city: 'delhi', commissionPct: 8 },
    { hotelId: 'b5', name: 'Oberoi Grand', price: 16500, city: 'delhi', commissionPct: 18 },
    { hotelId: 'b6', name: 'Park Inn', price: 3900, city: 'delhi', commissionPct: 12 },
    { hotelId: 'b7', name: 'Sea Breeze', price: 6800, city: 'mumbai', commissionPct: 11 },
    { hotelId: 'b8', name: 'Marine Drive Stay', price: 8800, city: 'mumbai', commissionPct: 16 },
  ],
};

const down: Record<SupplierId, boolean> = { ...config.mockDown };

export function mockSuppliersRouter(): Router {
  const router = Router();

  for (const id of ['A', 'B'] as const) {
    router.get(`/supplier${id}/hotels`, (req, res) => {
      if (down[id]) {
        logger.warn('mock supplier is simulated down', { supplier: id });
        res.status(503).json({ error: `Supplier ${id} is unavailable` });
        return;
      }
      const city = typeof req.query.city === 'string' ? req.query.city.trim().toLowerCase() : undefined;
      res.json(city ? DATA[id].filter((h) => h.city === city) : DATA[id]);
    });
  }

  // Test helper: flip a supplier up/down at runtime. Body: { "down": true }
  router.post('/admin/suppliers/:id', (req, res) => {
    const id = String(req.params.id).toUpperCase();
    if (id !== 'A' && id !== 'B') {
      res.status(404).json({ error: 'Unknown supplier, use A or B' });
      return;
    }
    if (typeof req.body?.down !== 'boolean') {
      res.status(400).json({ error: 'Body must be {"down": true|false}' });
      return;
    }
    down[id] = req.body.down;
    logger.info('mock supplier state changed', { supplier: id, down: down[id] });
    res.json({ supplier: id, down: down[id] });
  });

  return router;
}
