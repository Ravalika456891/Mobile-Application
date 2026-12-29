'use strict';

const Module = require('module');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const snapPath = path.resolve(__dirname, '../prisma/data/catalogSnapshot.json');
const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));

// Simulate Azure partial import state: 140 already imported, 359 remaining, live stock = 77
const existingIds = new Set(snap.products.slice(0, 140).map((p) => String(p.id)));
const db = {
  products: new Map([...existingIds].map((id) => [id, { id, isActive: id !== '101' }])),
  variants: new Map(),
  inventory: new Map([
    ['wh1::existing-var', { warehouseId: 'wh1', variantId: 'existing-var', stockAvailable: 77, stockReserved: 2 }],
  ]),
  queries: 0,
  retried: false,
};

class MockPrisma {
  constructor() {
    this.role = { createMany: async ({ data }) => { db.queries++; return { count: data.length }; } };
    this.permission = { createMany: async ({ data }) => { db.queries++; return { count: data.length }; } };
    this.warehouse = {
      createMany: async ({ data }) => { db.queries++; return { count: data.length }; },
      findMany: async () => { db.queries++; return [{ id: 'wh1', code: 'WH-BLR-01' }, { id: 'wh2', code: 'WH-HYD-02' }]; },
    };
    this.coupon = { createMany: async ({ data }) => { db.queries++; return { count: data.length }; } };
    this.category = {
      createMany: async ({ data }) => { db.queries++; return { count: data.length }; },
      count: async () => snap.categories.length,
    };
    this.subcategory = { createMany: async ({ data }) => { db.queries++; return { count: data.length }; } };
    this.product = {
      findMany: async () => { db.queries++; return [...db.products.values()].map((x) => ({ id: x.id })); },
      createMany: async ({ data, skipDuplicates }) => {
        db.queries++;
        if (!db.retried) {
          db.retried = true;
          const e = new Error('Transient network drop');
          e.code = 'P1001';
          throw e;
        }
        let c = 0;
        for (const r of data) {
          if (skipDuplicates && db.products.has(r.id)) continue;
          db.products.set(r.id, r);
          c++;
        }
        return { count: c };
      },
      updateMany: async ({ where, data }) => {
        db.queries++;
        const p = db.products.get(where.id);
        if (p && p.isActive) Object.assign(p, data);
        return { count: p ? 1 : 0 };
      },
      count: async ({ where }) => [...db.products.values()].filter((p) => p.isActive === where.isActive).length,
    };
    this.productVariant = {
      createMany: async ({ data, skipDuplicates }) => {
        db.queries++;
        let c = 0;
        for (const r of data) {
          if (skipDuplicates && db.variants.has(r.sku)) continue;
          db.variants.set(r.sku, { id: 'v_' + r.sku, ...r });
          c++;
        }
        return { count: c };
      },
      findMany: async () => { db.queries++; return [...db.variants.values()].map((v) => ({ id: v.id, sku: v.sku })); },
      count: async () => db.variants.size,
    };
    this.inventory = {
      createMany: async ({ data, skipDuplicates }) => {
        db.queries++;
        let c = 0;
        for (const r of data) {
          const k = r.warehouseId + '::' + r.variantId;
          if (skipDuplicates && db.inventory.has(k)) continue;
          db.inventory.set(k, r);
          c++;
        }
        return { count: c };
      },
      count: async () => db.inventory.size,
    };
  }
  async $disconnect() {}
}

const origLoad = Module._load;
Module._load = function (req, ...args) {
  if (req === '@prisma/client') return { PrismaClient: MockPrisma };
  return origLoad.call(this, req, ...args);
};

require('../dist/prisma/seed.js');

setTimeout(() => {
  assert.strictEqual(db.products.size, 499, 'Expected 499 total products after resuming from 140');
  assert.strictEqual(db.retried, true, 'Expected transient P1001 retry');
  assert.strictEqual(db.inventory.get('wh1::existing-var').stockAvailable, 77, 'Live stock MUST NOT be overwritten');
  assert.strictEqual(db.inventory.get('wh1::existing-var').stockReserved, 2, 'Reserved stock MUST NOT be overwritten');
  assert.ok(db.queries < 40, `Expected < 40 batched DB calls, got ${db.queries}`);
  console.log(
    'MOCK_RESUME_TEST_PASS:',
    JSON.stringify({
      totalBatchedQueries: db.queries,
      totalProducts: db.products.size,
      totalVariants: db.variants.size,
      existingStockPreserved: db.inventory.get('wh1::existing-var').stockAvailable,
      retriedTransientP1001: db.retried,
    })
  );
}, 1500);
