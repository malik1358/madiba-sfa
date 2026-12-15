import test from 'node:test';
import assert from 'node:assert/strict';

import { isBuildingMaterialItem, isExcludedCategory, loadPricePayload, overlayGoogleSheetItemNames, parsePricePayload, pickCatalogCategory } from '../app/lib/pricePayload.js';

test('isExcludedCategory hides building material from order catalogs', () => {
  assert.equal(isExcludedCategory('Building Material'), true);
  assert.equal(isExcludedCategory('Building Materials'), true);
  assert.equal(isExcludedCategory('Body Care'), false);
});

test('isBuildingMaterialItem hides unclassified boards, ladders, and fans', () => {
  assert.equal(isBuildingMaterialItem({
    item_code: 'A003622',
    item_name: 'A003622_GRADE-E2 5 MM X 1220MM X 2440MM',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A003623',
    item_name: 'A003623_MDF 7.5 MM X 1220MM X 2440MM X',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: '16',
    item_name: '16-Inch portable Ventilation Fan',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A',
    item_name: 'A Type Ladder - 5.2 Mtr',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A005425',
    item_name: 'PHOTOCOPY PAPER A4 80GSM',
    category: 'Stationery',
  }), false);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A003234',
    item_name: 'A003234_GOLDEN STAR PHOTOCOPY PAPER A4 80 GSM - 5RM/Ctn',
    category: 'Missing Category',
  }), false);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A005425',
    item_name: 'PHOTOCOPY PAPER A4 80GSM 500SHEE/PCK , 5PCK/BOX, GOLDEN STAR',
    category: 'Missing Category',
  }), false);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A004187',
    item_name: 'JUMBO TISSUE ROLL 17.3 * 300MTR 1PLY ROLL X 6 PCS (PTJTR-300)',
    category: 'Sundry',
  }), false);
  assert.equal(isBuildingMaterialItem({
    item_code: 'LP00190',
    item_name: 'Cement Board 1.22X2.44MtrX12MM',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'LP00030',
    item_name: 'Red Meranti 52 X 26 X 430',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'LP00039',
    item_name: 'Softwood 2X2"X4mtr (Austria/Germany)',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'LP00268',
    item_name: 'Steel Mesh 1X2MtrX3MM',
    category: 'Unclassified',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'LP00656',
    item_name: '3PCS PP TROLLY-2242/2243-20-24-28',
    category: 'Sundry',
  }), false);
  assert.equal(isBuildingMaterialItem({
    item_code: 'LP00318',
    item_name: 'LP00318_Latex Gloves Crinkle Orange LGC Hi-Tex, 250 Pair/ Cartoon',
    category: 'Building Material',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A004429',
    item_name: 'A004429_MADIBA LVL Board 38*225*4000mm Fushi Woods China',
    category: 'Missing Category',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A004456',
    item_name: 'A004456_Welding Rod 6013 2.5 mm x 350 L 21gm per stick, Per Carton 16kg.',
    category: 'Missing Category',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A004458',
    item_name: 'A004458- WING NUT 160 GRAM',
    category: 'Missing Category',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A004460',
    item_name: 'A004460- JUTE HESSIAN CLOTH FOR CURING, 38INCH X 5OZ',
    category: 'Missing Category',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A004601',
    item_name: 'A004601_MADIBA 6 x 16 MM MTR TIE ROD, 8 KG EACH PCS X 8 KG PCS',
    category: 'Missing Category',
  }), true);
  assert.equal(isBuildingMaterialItem({
    item_code: 'A004999',
    item_name: 'Unmapped hardware leftover',
    category: 'Missing Category',
  }), true);
});

test('parsePricePayload keeps non-building-material LP codes on the order catalog', () => {
  const { priceMap, sheetItems } = parsePricePayload([
    {
      item_code: 'LP00656',
      item_name: '3PCS PP TROLLY-2242/2243-20-24-28',
      category: 'Sundry',
      rate: 85,
    },
    {
      item_code: 'LP00190',
      item_name: 'Cement Board 1.22X2.44MtrX12MM',
      category: 'Building Material',
      rate: 40,
    },
  ]);

  assert.equal(priceMap.LP00656, 85);
  assert.equal(priceMap.LP00190, undefined);
  assert.equal(sheetItems.some((item) => item.item_code === 'LP00656'), true);
  assert.equal(sheetItems.some((item) => item.item_code === 'LP00190'), false);
});

test('parsePricePayload drops building material rows from the order catalog', () => {
  const { priceMap, sheetItems } = parsePricePayload([
    {
      item_code: 'A003623',
      item_name: 'A003623_MDF 7.5 MM X 1220MM X 2440MM X',
      category: 'Unclassified',
      rate: 29,
    },
    {
      item_code: 'A005425',
      item_name: 'PHOTOCOPY PAPER A4 80GSM',
      category: 'Stationery',
      rate: 76,
    },
  ]);

  assert.equal(priceMap.A003623, undefined);
  assert.equal(priceMap.A005425, 76);
  assert.equal(sheetItems.some((item) => item.item_code === 'A003623'), false);
  assert.equal(sheetItems.some((item) => item.item_code === 'A005425'), true);
});

test('pickCatalogCategory prefers live sales or sheet over stale Cosmetics', () => {
  assert.equal(pickCatalogCategory('Cosmetics', 'Body Care'), 'Personal Care');
  assert.equal(pickCatalogCategory('Sundry', 'Cosmetics'), 'Sundry');
  assert.equal(pickCatalogCategory('Cosmetics', 'Unclassified'), '');
});

test('parsePricePayload reads wholesale price headers from pricing sheets', () => {
  const payload = [
    [
      'Date',
      'File Number',
      'Product Code',
      'Item Name',
      'Pack Size',
      'Approx Selling Price W/O Vat',
      'Mark Up',
      'Ctn/Bag',
      'Wholesale Price (Riyal)',
    ],
    [
      '',
      '',
      'A005425',
      'PHOTOCOPY PAPER A4 80GSM 500SHEE/PCK , 5PCK/BOX, GOLDEN STAR',
      '5',
      '52.83 SAR',
      '21.92%',
      '52.83 SAR',
      '52.83',
    ],
  ];

  const { priceMap } = parsePricePayload(payload);
  assert.equal(priceMap.A005425, 52.83);
});

test('parsePricePayload does not invent catalogue prices from PRICE_CODE_ALIASES', () => {
  const payload = {
    A004555: 51.3,
    A000057: 71.74,
    // Replacement gloves priced; old 100-pcs codes have no numeric sheet rate.
    A006297: 60,
    A006298: 60,
    A006299: 60,
    A006300: 60,
  };

  const { priceMap, regionPriceMaps, retailRegionPriceMaps } = parsePricePayload(payload);
  assert.equal(priceMap.A004555, 51.3);
  assert.equal(priceMap.A000057, 71.74);
  assert.equal(Object.prototype.hasOwnProperty.call(priceMap, 'A005425'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(priceMap, 'A003234'), false);
  assert.equal(priceMap.A006297, 60);
  assert.equal(Object.prototype.hasOwnProperty.call(priceMap, 'A003946'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(priceMap, 'A003947'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(priceMap, 'A003948'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(priceMap, 'A003949'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(regionPriceMaps.riyadh, 'A003946'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(retailRegionPriceMaps.riyadh || {}, 'A003946'), false);
});

test('parsePricePayload keeps stock-out glove codes unpriced when Apps Script omits rates', () => {
  const payload = {
    success: true,
    priceMap: { A006297: 60, A006298: 60 },
    regionPriceMaps: {
      riyadh: { A006297: 60, A006298: 60 },
      dammam: { A006297: 61, A006298: 61 },
      jeddah: { A006297: 62, A006298: 62 },
    },
    sheetItems: [
      { item_code: 'A003946', item_name: 'Gloves, clear vinyl, S 100 pcs', source: 'GOOGLE_SHEET' },
      { item_code: 'A006297', item_name: 'MADIBA VINYL GLOVES SIZE SMALL', source: 'GOOGLE_SHEET' },
      { item_code: 'A006298', item_name: 'MADIBA VINYL GLOVES SIZE MEDIUM', source: 'GOOGLE_SHEET' },
    ],
  };

  const { priceMap, sheetItems } = parsePricePayload(payload);
  assert.equal(priceMap.A006297, 60);
  assert.equal(priceMap.A003946, undefined);
  assert.equal(Number(priceMap.A003946 || 0) > 0, false);
  assert.equal(sheetItems.some((item) => item.item_code === 'A003946'), true);
});

test('parsePricePayload reads nested priceMap objects from source payload', () => {
  const payload = {
    success: true,
    generatedAt: '2026-08-16T10:24:08.496Z',
    priceMap: {
      A005425: 76,
      A000057: 71.74,
    },
    sheetItems: [
      {
        item_code: 'A005425',
        item_name: 'PHOTOCOPY PAPER A4',
        category: 'Stationery',
      },
    ],
  };

  const { priceMap } = parsePricePayload(payload);
  assert.equal(priceMap.A005425, 76);
  assert.equal(priceMap.A000057, 71.74);
});

test('parsePricePayload reads regional wholesale prices and scheme discounts', () => {
  const header = [];
  const data = [];
  header[1] = 'Product Code';
  header[2] = 'Item Name';
  header[79] = 'Wholesale Price Without VAT (Riyadh)';
  header[83] = 'Wholesale Price Without VAT (Dammam)';
  header[87] = 'Jeddah - Wholesale Price Without VAT';
  header[91] = 'Sales Value > 5000 SAR';
  header[93] = 'Cash Discount';

  data[1] = 'A006061';
  data[2] = 'PHOTOCOPY PAPER A3 80GSM';
  data[79] = '114.33 SAR';
  data[83] = '115.33 SAR';
  data[87] = '122.33 SAR';
  data[91] = '3.00%';
  data[93] = '2.00%';

  const parsed = parsePricePayload([header, data]);

  assert.equal(parsed.priceMap.A006061, 114.33);
  assert.equal(parsed.regionPriceMaps.riyadh.A006061, 114.33);
  assert.equal(parsed.regionPriceMaps.dammam.A006061, 115.33);
  assert.equal(parsed.regionPriceMaps.jeddah.A006061, 122.33);
  assert.equal(parsed.cashDiscountMap.A006061, 0.02);
  assert.deepEqual(parsed.valueDiscountMap.A006061, { "5000": 0.03 });
});

test('parsePricePayload prefers current Product Category and reads A004409 schemes', () => {
  const header = [];
  const data = [];
  header[1] = 'Product Code';
  header[2] = 'Item Name';
  header[79] = 'Wholesale Price Without VAT (Riyad)';
  header[83] = 'Wholesale Price Without VAT (Dammam)';
  header[87] = 'Jeddah - Wholesale Price Without VAT';
  header[91] = 'Sales Value > 5000 SAR';
  header[93] = 'Cash Discount';
  header[94] = 'Prev-Product Category';
  header[95] = 'Product Category';

  data[1] = 'A004409';
  data[2] = 'MADIBA RAZOR TWIN BLADE, BLUE';
  data[79] = '244.00 SAR';
  data[83] = '244.00 SAR';
  data[87] = '261.08 SAR';
  data[91] = '5.00%';
  data[93] = '5.00%';
  data[94] = 'China Sundry';
  data[95] = 'Sundry';

  const parsed = parsePricePayload([header, data]);
  const item = parsed.sheetItems.find((entry) => entry.item_code === 'A004409');

  assert.equal(parsed.cashDiscountMap.A004409, 0.05);
  assert.deepEqual(parsed.valueDiscountMap.A004409, { "5000": 0.05 });
  assert.equal(item?.category, 'Sundry');
});

test('parsePricePayload reads the three value slabs and the fixed city price columns', () => {
  const header = [];
  const data = [];
  header[1] = 'Product Code';
  header[2] = 'Item Name';
  header[10] = 'Wholesale Price Without VAT (Riyadh)';
  header[79] = 'Riyadh wholesale';
  header[81] = 'Riyadh retail';
  header[83] = 'Dammam wholesale';
  header[85] = 'Dammam retail';
  header[87] = 'Jeddah wholesale';
  header[89] = 'Jeddah retail';
  header[90] = 'Sales Value > 2000 SAR';
  header[91] = 'Sales Value > 5000 SAR';
  header[92] = 'Sales Value > 10000 SAR';
  header[93] = 'Cash Discount';

  data[1] = 'A006061';
  data[2] = 'PHOTOCOPY PAPER A3 80GSM';
  data[10] = '1';
  data[79] = '114.33';
  data[81] = '130';
  data[83] = '115.33';
  data[85] = '140';
  data[87] = '122.33';
  data[89] = '155';
  data[90] = '2%';
  data[91] = '4%';
  data[92] = '6%';
  data[93] = '8%';

  const parsed = parsePricePayload([header, data]);

  assert.equal(parsed.regionPriceMaps.riyadh.A006061, 114.33);
  assert.equal(parsed.regionPriceMaps.dammam.A006061, 115.33);
  assert.equal(parsed.regionPriceMaps.jeddah.A006061, 122.33);
  assert.equal(parsed.retailRegionPriceMaps.riyadh.A006061, 130);
  assert.equal(parsed.retailRegionPriceMaps.dammam.A006061, 140);
  assert.equal(parsed.retailRegionPriceMaps.jeddah.A006061, 155);
  assert.equal(parsed.cashDiscountMap.A006061, 0.08);
  assert.deepEqual(parsed.valueDiscountMap.A006061, { "2000": 0.02, "5000": 0.04, "10000": 0.06 });
});

test('loadPricePayload clears stale browser cache before loading fresh prices', async () => {
  const cacheKey = 'madiba.pricePayload.v5';
  const storage = new Map();
  let cleared = false;

  globalThis.window = {
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => {
        if (key === cacheKey) cleared = true;
        storage.delete(key);
      },
    },
  };

  storage.set(cacheKey, JSON.stringify({ priceMap: { A000057: 9.99 }, sheetItems: [] }));

  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ priceMap: { A000057: 71.74 }, sheetItems: [] }),
  });

  const result = await loadPricePayload('/api/pricing/cache', cacheKey);

  assert.equal(cleared, true);
  assert.equal(result.priceMap.A000057, 71.74);

  delete globalThis.window;
  delete globalThis.fetch;
});

test('overlayGoogleSheetItemNames prefers live Google Sheet names over do-not-use cache names', () => {
  const merged = overlayGoogleSheetItemNames(
    [{
      item_code: 'A004187',
      item_name: 'A004187_PAPER JUMBO ROLL DO NOT USEE',
      category: 'Sundry',
      source: 'ENRICHED_CACHE',
    }],
    [{
      item_code: 'A004187',
      item_name: 'JUMBO TISSUE ROLL 17.3 * 300MTR 1PLY ROLL X 6 PCS (PTJTR-300)',
      category: 'Sundry',
      source: 'GOOGLE_SHEET',
    }],
  );

  assert.equal(merged.length, 1);
  assert.equal(merged[0].item_code, 'A004187');
  assert.match(merged[0].item_name, /JUMBO TISSUE ROLL/i);
  assert.equal(merged[0].source, 'GOOGLE_SHEET');
});

test('parsePricePayload keeps jumbo tissue sheet rows for ordering', () => {
  const { sheetItems } = parsePricePayload({
    priceMap: { A004187: 42 },
    sheetItems: [{
      item_code: 'A004187',
      item_name: 'JUMBO TISSUE ROLL 17.3 * 300MTR 1PLY ROLL X 6 PCS (PTJTR-300)',
      category: 'Sundry',
      source: 'GOOGLE_SHEET',
    }],
  });

  const item = sheetItems.find((entry) => entry.item_code === 'A004187');
  assert.ok(item);
  assert.match(item.item_name, /JUMBO TISSUE ROLL/i);
});

test('parsePricePayload reads CBM/Ctn into cbmPerCtnMap from the matching header', () => {
  const parsed = parsePricePayload([
    ['', 'Item Code', 'Item Name', 'Wholesale Price Riyadh', 'CBM/Ctn'],
    ['', 'A004801', 'Gloves carton', '10', '0.0425'],
    ['', 'A004802', 'Tape carton', '12', '1,250'],
    ['', 'A004803', 'No cbm carton', '14', ''],
    ['', 'A004804', 'Zero cbm carton', '15', '0'],
  ]);

  assert.deepEqual(parsed.cbmPerCtnMap, { A004801: 0.0425, A004802: 1250 });
  assert.equal(parsed.priceMap.A004803, 14);
});

test('parsePricePayload falls back to costing-sheet column F for CBM/Ctn', () => {
  // Saudi Costing Sheet: CBM/Ctn is column F (index 5) even when the header label differs.
  const parsed = parsePricePayload([
    ['', 'Item Code', 'Item Name', 'Wholesale Price Riyadh', 'Other', 'CBM'],
    ['', 'A004811', 'Gloves carton', '10', '3', '0.042'],
    ['', 'A004812', 'No cbm', '11', '1', ''],
  ]);

  assert.deepEqual(parsed.cbmPerCtnMap, { A004811: 0.042 });
});

test('parsePricePayload keeps cbmPerCtnMap through object payloads and excludes building materials', () => {
  const parsed = parsePricePayload({
    priceMap: { A004821: 5, LP00190: 9 },
    cbmPerCtnMap: { a004821: '0.2', LP00190: 3, A004822: -1 },
    sheetItems: [
      { item_code: 'A004821', item_name: 'Office pens', category: 'Sundry' },
      { item_code: 'LP00190', item_name: 'Cement Board 1.22X2.44MtrX12MM', category: 'Building Material' },
    ],
  });

  assert.equal(parsed.priceMap.A004821, 5);
  assert.equal(parsed.priceMap.LP00190, undefined);
  assert.deepEqual(parsed.cbmPerCtnMap, { A004821: 0.2 });
});
