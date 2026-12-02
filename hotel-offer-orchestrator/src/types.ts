/** Shape returned by the (mock) supplier APIs. */
export interface SupplierHotel {
  hotelId: string;
  name: string;
  price: number;
  city: string;
  commissionPct: number;
}

/** Shape returned to API clients. */
export interface HotelOffer {
  name: string;
  price: number;
  supplier: string; // "Supplier A" | "Supplier B"
  commissionPct: number;
}

export type SupplierId = 'A' | 'B';

export const supplierLabel = (id: SupplierId): string => `Supplier ${id}`;

export interface HotelOffersResult {
  city: string;
  hotels: HotelOffer[];
  /** Suppliers whose calls failed after all retries (partial/degraded result). */
  failedSuppliers: SupplierId[];
}
