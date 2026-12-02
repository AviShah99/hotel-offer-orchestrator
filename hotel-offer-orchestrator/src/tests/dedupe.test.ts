import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectBestOffers } from '../dedupe';
import type { HotelOffer } from '../types';

const o = (name: string, price: number, supplier: string, commissionPct = 10): HotelOffer => ({ name, price, supplier, commissionPct });

test('picks the cheaper offer when a hotel is on both suppliers', () => {
  const r = selectBestOffers([o('Holtin', 6000, 'Supplier A', 10), o('Holtin', 5340, 'Supplier B', 20)]);
  assert.deepEqual(r, [o('Holtin', 5340, 'Supplier B', 20)]);
});

test('keeps hotels that only one supplier returns', () => {
  const r = selectBestOffers([o('Lemon Tree', 4200, 'Supplier A'), o('Park Inn', 3900, 'Supplier B')]);
  assert.deepEqual(r.map((h) => h.name), ['Park Inn', 'Lemon Tree']);
});

test('matches names case- and whitespace-insensitively', () => {
  const r = selectBestOffers([o('Hotel Sunshine', 3100, 'Supplier A'), o('HOTEL  SUNSHINE ', 3300, 'Supplier B')]);
  assert.equal(r.length, 1);
  assert.equal(r[0].supplier, 'Supplier A');
});

test('equal price: higher commission wins; full tie is deterministic', () => {
  const a = selectBestOffers([o('Taj', 100, 'Supplier A', 12), o('Taj', 100, 'Supplier B', 14)]);
  assert.equal(a[0].supplier, 'Supplier B');
  const b1 = selectBestOffers([o('X', 100, 'Supplier A'), o('X', 100, 'Supplier B')]);
  const b2 = selectBestOffers([o('X', 100, 'Supplier B'), o('X', 100, 'Supplier A')]);
  assert.deepEqual(b1, b2);
});

test('dedupes duplicates within a single supplier and sorts by price', () => {
  const r = selectBestOffers([o('B', 500, 'Supplier A'), o('B', 450, 'Supplier A'), o('A', 900, 'Supplier B')]);
  assert.deepEqual(r.map((h) => [h.name, h.price]), [['B', 450], ['A', 900]]);
});

test('empty input gives empty output', () => {
  assert.deepEqual(selectBestOffers([]), []);
});
