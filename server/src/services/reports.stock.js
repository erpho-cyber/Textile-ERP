/**
 * Stock details - what the company holds, and where in the process it sits.
 *
 * Three reports, registered into `REPORTS` beside the others so the catalogue,
 * the permission check, the paging and the CSV export treat them the same:
 *
 *   stock-by-stage      every holding, stage by stage: in the store (undyed,
 *                       dyed, printed), at the dyer, at the printer, with
 *                       another job worker, on hold, on the cutting floor.
 *
 *   stock-by-product    the same holdings, one row per product (item and
 *                       sub-category - "Fabric Canvas", "Accessories Zip"),
 *                       with a column per stage.
 *
 *   stock-by-sku        one row per stock item (the SKU: item code), with a
 *                       column per stage, its value and its reorder level.
 *
 * ---------------------------------------------------------------------------
 *  THE LEDGER IS THE SOURCE
 *
 *  Quantities come from the stock ledger, summed per item, roll and location -
 *  the same rule as supplier-wise stock. `stock_balances` is a cache, and a
 *  roll's own `balanceQty` reads zero once it has gone to a dyer, though the
 *  company still owns every metre of it.
 *
 *  A roll seeded from the workbook with no ledger behind it holds its balance
 *  wherever its label says, as it does on supplier-wise stock.
 *
 *  THE STAGE OF A HOLDING
 *
 *  Decided by where it sits first, and by the roll's own stage second -
 *  `stageOf()` below. "WITH JOB WORKER" is the location a job issued before
 *  the dyeing / printing locations existed went to, so the roll's stage says
 *  which of the two it really is.
 *
 *  MIXED UNITS
 *
 *  Fabric is held in metres and kilos, accessories in pieces. A product or a
 *  stage holding more than one says so in its UOM column ("Kgs + Mtrs"), and
 *  the headline tiles add value, never quantity.
 * ---------------------------------------------------------------------------
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { D } from '../utils/figures.js';
import { DEFAULT_LOCATION, LOCATION, itemShortName } from './inventory.service.js';
import { STOCK_STAGES } from '../domain/stockStage.js';

const ZERO = D(0);
const col = (key, label, format = 'text') => ({ key, label, format });
const q4 = (v) => D(v).toFixed(4);
const money = (v) => D(v).toDecimalPlaces(2).toFixed(2);

// ===========================================================================
//  STAGES
// ===========================================================================

/** See domain/stockStage.js. */
export const STAGES = STOCK_STAGES;

const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
const STAGE_BY_CODE = Object.fromEntries(STAGES.map((s) => [s.code, s.key]));

const HELD_STAGES = new Set(['SCRUTINY_HOLD', 'REJECTED']);

/**
 * Which stage a holding is at. Pure.
 *
 * @param {string|null} location  the ledger location the quantity sits at
 * @param {{ stage?: string, isHeld?: boolean }|null} roll  null for an item
 *        not tracked roll by roll (accessories, packaging)
 */
export function stageOf(location, roll = null) {
  const loc = location || DEFAULT_LOCATION;
  if (loc === LOCATION.AT_DYEING_VENDOR) return 'atDyer';
  if (loc === LOCATION.AT_PRINTING_VENDOR) return 'atPrinter';
  if (loc === LOCATION.WITH_JOB_WORKER) {
    if (roll?.stage === 'ISSUED_FOR_DYEING') return 'atDyer';
    if (roll?.stage === 'ISSUED_FOR_PRINTING') return 'atPrinter';
    return 'jobWorker';
  }
  if (loc === LOCATION.CUTTING_FLOOR) return 'cutting';
  if (roll && (roll.isHeld || HELD_STAGES.has(roll.stage))) return 'held';
  if (roll?.stage === 'DYED') return 'dyed';
  if (roll?.stage === 'PRINTED') return 'printed';
  return 'store';
}

// ===========================================================================
//  HOLDINGS - every (item, roll, location) with stock, staged and valued
// ===========================================================================

const ITEM_SELECT = {
  id: true,
  itemCode: true,
  description: true,
  itemCategory: true,
  subCategory: true,
  accessoriesItem: true,
 
  colorCode: true,
  uom: true,
  reorderLevel: true,
  isRollTracked: true,
};

function itemScope(q) {
  return {
    ...notDeleted,
    ...(q.itemId ? { id: q.itemId } : {}),
    ...(q.itemCategory ? { itemCategory: q.itemCategory } : {}),
    ...(q.colorCode ? { colorCode: q.colorCode } : {}),
  };
}

/** The product a stock item belongs to: its item and sub-category. */
export function productOf(item) {
  if (!item) return 'Unassigned fabric';
  const detail = item.subCategory || item.accessoriesItem || '';
  return [item.itemCategory, detail].filter(Boolean).join(' ') || item.description;
}

/**
 * Every holding the filters match.
 *
 * @returns {Promise<Array<{ item, itemKey, rollId, location, stage, qty: Decimal, rate: Decimal }>>}
 */
async function holdings(q) {
  const scope = itemScope(q);
  const filtered = Boolean(q.itemId || q.itemCategory || q.colorCode);

  const [groups, unledgered] = await Promise.all([
    prisma.stockLedger.groupBy({
      by: ['itemId', 'rollId', 'location'],
      where: { item: { is: scope }, ...(q.location ? { location: q.location } : {}) },
      _sum: { qtyIn: true, qtyOut: true },
    }),
    // Rolls seeded from the workbook with no movement behind them.
    prisma.fabricRoll.findMany({
      where: {
        ...notDeleted,
        writtenOffAt: null,
        balanceQty: { gt: 0 },
        stockLedger: { none: {} },
        ...(filtered ? { inventoryItem: { is: scope } } : {}),
      },
      select: {
        id: true,
        stage: true,
        isHeld: true,
        location: true,
        balanceQty: true,
        uom: true,
        rate: true,
        fabricName: true,
        colorCode: true,
        inventoryItemId: true,
      },
    }),
  ]);

  const live = groups
    .map((g) => ({ ...g, qty: D(g._sum.qtyIn).minus(D(g._sum.qtyOut)) }))
    .filter((g) => !g.qty.isZero());

  const itemIds = [
    ...new Set([...live.map((g) => g.itemId), ...unledgered.map((r) => r.inventoryItemId).filter(Boolean)]),
  ];
  const rollIds = [...new Set(live.map((g) => g.rollId).filter(Boolean))];

  const [items, rolls, balances] = await Promise.all([
    itemIds.length
      ? prisma.inventoryItem.findMany({ where: { id: { in: itemIds } }, select: ITEM_SELECT })
      : [],
    rollIds.length
      ? prisma.fabricRoll.findMany({ where: { id: { in: rollIds } }, select: { id: true, stage: true, isHeld: true } })
      : [],
    itemIds.length
      ? prisma.stockBalance.groupBy({
          by: ['itemId'],
          where: { itemId: { in: itemIds }, qty: { gt: 0 } },
          _sum: { qty: true, value: true },
        })
      : [],
  ]);

  const itemById = new Map(items.map((i) => [i.id, i]));
  const rollById = new Map(rolls.map((r) => [r.id, r]));
  // One rate per item: the weighted average across every location it is held.
  const rateOf = new Map(
    balances.map((b) => [
      b.itemId,
      D(b._sum.qty).greaterThan(0) ? D(b._sum.value).div(D(b._sum.qty)) : ZERO,
    ]),
  );

  const out = live
    .filter((g) => itemById.has(g.itemId))
    .map((g) => ({
      item: itemById.get(g.itemId),
      itemKey: g.itemId,
      rollId: g.rollId,
      location: g.location,
      stage: stageOf(g.location, g.rollId ? rollById.get(g.rollId) ?? null : null),
      qty: g.qty,
      rate: rateOf.get(g.itemId) ?? ZERO,
    }));

  for (const r of unledgered) {
    // A roll with no location on its label sits in the default store.
    if (q.location && (r.location || DEFAULT_LOCATION) !== q.location) continue;
    const item = r.inventoryItemId ? itemById.get(r.inventoryItemId) ?? null : null;
    if (!item && q.colorCode && r.colorCode !== q.colorCode) continue;
    out.push({
      item: item ?? {
        id: null,
        itemCode: null,
        description: r.fabricName ?? 'Unnamed fabric',
        itemCategory: 'Fabric',
        subCategory: '',
        colorCode: r.colorCode ?? '',
        uom: r.uom,
        reorderLevel: 0,
        isRollTracked: true,
      },
      itemKey: r.inventoryItemId ?? `roll-name:${r.fabricName ?? ''}|${r.colorCode ?? ''}|${r.uom}`,
      rollId: r.id,
      location: r.location,
      stage: stageOf(r.location, r),
      qty: D(r.balanceQty),
      rate: r.rate != null ? D(r.rate) : rateOf.get(r.inventoryItemId) ?? ZERO,
    });
  }

  return out;
}

/** An empty accumulator: one quantity per stage, rolls, value, units. */
function bucket() {
  return {
    byStage: Object.fromEntries(STAGES.map((s) => [s.key, ZERO])),
    total: ZERO,
    value: ZERO,
    rolls: new Set(),
    uoms: new Set(),
  };
}

function add(b, h) {
  b.byStage[h.stage] = b.byStage[h.stage].plus(h.qty);
  b.total = b.total.plus(h.qty);
  b.value = b.value.plus(h.qty.mul(h.rate));
  if (h.rollId && h.qty.greaterThan(0)) b.rolls.add(h.rollId);
  if (h.item.uom) b.uoms.add(h.item.uom);
}

/** The per-stage columns as report fields. */
const stageFields = (b) => Object.fromEntries(STAGES.map((s) => [`${s.key}Qty`, q4(b.byStage[s.key])]));
const stageColumns = () => STAGES.map((s) => col(`${s.key}Qty`, s.label, 'qty'));
const uomText = (set) => [...set].sort().join(' + ');

/** Headline figures every stock view shares. */
function stockTotals(holdingsList) {
  const all = bucket();
  for (const h of holdingsList) add(all, h);
  const valueAt = (keys) =>
    money(holdingsList.filter((h) => keys.includes(h.stage)).reduce((a, h) => a.plus(h.qty.mul(h.rate)), ZERO));
  return {
    skus: new Set(holdingsList.map((h) => h.itemKey)).size,
    rolls: all.rolls.size,
    value: money(all.value),
    storeValue: valueAt(['store', 'dyed', 'printed']),
    atDyerValue: valueAt(['atDyer']),
    atJobWorkerValue: valueAt(['atDyer', 'atPrinter', 'jobWorker']),
    heldValue: valueAt(['held']),
    cuttingValue: valueAt(['cutting']),
  };
}

/** A bar per stage, by value - the one figure that adds across units. */
function stageChart(holdingsList) {
  const value = Object.fromEntries(STAGES.map((s) => [s.key, ZERO]));
  for (const h of holdingsList) value[h.stage] = value[h.stage].plus(h.qty.mul(h.rate));
  return {
    key: 'stage-value',
    title: 'Stock value by stage',
    unit: '₹',
    bars: STAGES.map((s) => ({
      label: s.label,
      value: value[s.key].toDecimalPlaces(2).toString(),
      display: `₹ ${Number(value[s.key].toDecimalPlaces(0)).toLocaleString('en-IN')}`,
    })).filter((b) => Number(b.value) > 0),
  };
}

const itemRoute = (item) => (item.id ? `/inventory/items/${item.id}` : null);

// ===========================================================================
//  STAGE-WISE
// ===========================================================================

async function stockByStage(q) {
  const only = q.stockStage ? STAGE_BY_CODE[q.stockStage] : null;
  const list = (await holdings(q)).filter((h) => !only || h.stage === only);

  const groups = new Map();
  for (const h of list) {
    const key = `${h.stage}|${h.itemKey}`;
    const g = groups.get(key) ?? { stage: h.stage, item: h.item, b: bucket() };
    add(g.b, h);
    groups.set(key, g);
  }

  const order = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));
  const rows = [...groups.values()]
    .filter((g) => !g.b.total.isZero())
    .sort(
      (a, b) =>
        order[a.stage] - order[b.stage] ||
        productOf(a.item).localeCompare(productOf(b.item)) ||
        b.b.total.comparedTo(a.b.total),
    )
    .slice(0, q.limit)
    .map((g) => ({
      id: `${g.stage}|${g.item.id ?? g.item.description}`,
      route: itemRoute(g.item),
      stage: STAGE_LABEL[g.stage],
      product: productOf(g.item),
      itemCode: g.item.itemCode,
      itemName: itemShortName(g.item) ?? g.item.description,
      colorCode: g.item.colorCode || null,
      rolls: g.b.rolls.size,
      qty: q4(g.b.total),
      uom: uomText(g.b.uoms),
      value: money(g.b.value),
    }));

  return { rows, totals: stockTotals(list), charts: [stageChart(list)] };
}

// ===========================================================================
//  PRODUCT-WISE
// ===========================================================================

async function stockByProduct(q) {
  const list = await holdings(q);

  const groups = new Map();
  for (const h of list) {
    const product = productOf(h.item);
    // A product held in two units is two rows: metres and kilos do not add.
    const key = `${product}|${h.item.uom}`;
    const g = groups.get(key) ?? { product, category: h.item.itemCategory, skus: new Set(), b: bucket() };
    g.skus.add(h.itemKey);
    add(g.b, h);
    groups.set(key, g);
  }

  const rows = [...groups.values()]
    .filter((g) => !g.b.total.isZero())
    .sort((a, b) => a.product.localeCompare(b.product))
    .slice(0, q.limit)
    .map((g) => ({
      id: `${g.product}|${uomText(g.b.uoms)}`,
      product: g.product,
      category: g.category,
      skus: g.skus.size,
      rolls: g.b.rolls.size,
      ...stageFields(g.b),
      totalQty: q4(g.b.total),
      uom: uomText(g.b.uoms),
      value: money(g.b.value),
    }));

  const byValue = [...groups.values()].sort((a, b) => b.b.value.comparedTo(a.b.value)).slice(0, 15);
  return {
    rows,
    totals: { ...stockTotals(list), products: new Set(rows.map((r) => r.product)).size },
    charts: [
      {
        key: 'product-value',
        title: 'Stock value by product',
        unit: '₹',
        bars: byValue
          .filter((g) => g.b.value.greaterThan(0))
          .map((g) => ({
            label: `${g.product} (${uomText(g.b.uoms)})`,
            value: g.b.value.toDecimalPlaces(2).toString(),
            display: `₹ ${Number(g.b.value.toDecimalPlaces(0)).toLocaleString('en-IN')}`,
          })),
      },
    ],
  };
}

// ===========================================================================
//  SKU-WISE
// ===========================================================================

async function stockBySku(q) {
  const list = await holdings(q);

  const groups = new Map();
  for (const h of list) {
    const g = groups.get(h.itemKey) ?? { item: h.item, b: bucket() };
    add(g.b, h);
    groups.set(h.itemKey, g);
  }

  const rows = [...groups.values()]
    .filter((g) => !g.b.total.isZero())
    .sort(
      (a, b) =>
        productOf(a.item).localeCompare(productOf(b.item)) ||
        (a.item.itemCode ?? '').localeCompare(b.item.itemCode ?? ''),
    )
    .slice(0, q.limit)
    .map((g) => {
      const available = g.b.byStage.store.plus(g.b.byStage.dyed).plus(g.b.byStage.printed);
      const reorder = D(g.item.reorderLevel);
      return {
        id: g.item.id ?? g.item.description,
        route: itemRoute(g.item),
        itemCode: g.item.itemCode,
        product: productOf(g.item),
        itemName: g.item.description,
        colorCode: g.item.colorCode || null,
        rolls: g.b.rolls.size,
        ...stageFields(g.b),
        totalQty: q4(g.b.total),
        uom: g.item.uom,
        avgRate: g.b.total.isZero() ? null : q4(g.b.value.div(g.b.total)),
        value: money(g.b.value),
        reorderLevel: reorder.greaterThan(0) ? q4(reorder) : null,
        belowReorder: reorder.greaterThan(0) && available.lessThan(reorder) ? 'Yes' : '',
      };
    });

  return {
    rows,
    totals: { ...stockTotals(list), belowReorder: rows.filter((r) => r.belowReorder).length },
    charts: [stageChart(list)],
  };
}

// ===========================================================================
//  THE REGISTRY ENTRIES
// ===========================================================================

const STOCK_FILTERS = ['itemCategory', 'itemId', 'colorCode', 'location'];

export const STOCK_DETAIL_REPORTS = {
  'stock-by-stage': {
    title: 'Stock - stage-wise',
    description:
      'Everything held, stage by stage: in the store (undyed, dyed, printed), at the dyer, at ' +
      'the printer, with another job worker, on hold, and on the cutting floor - item by item ' +
      'within each stage.',
    permission: 'INVENTORY.VIEW',
    excelRef: '- derived from the stock ledger and fabric roll stages',
    category: 'INVENTORY',
    filters: ['stockStage', ...STOCK_FILTERS],
    columns: [
      col('stage', 'Stage'),
      col('product', 'Product'),
      col('itemCode', 'Item code'),
      col('itemName', 'Item'),
      col('colorCode', 'Color'),
      col('rolls', 'Rolls', 'qty'),
      col('qty', 'Qty', 'qty'),
      col('uom', 'UOM'),
      col('value', 'Value', 'money'),
    ],
    run: stockByStage,
  },

  'stock-by-product': {
    title: 'Stock - product-wise',
    description:
      'Stock held per product (item and sub-category), with how much of it is at each stage. A ' +
      'product held in two units has a row for each.',
    permission: 'INVENTORY.VIEW',
    excelRef: '- derived from the stock ledger and fabric roll stages',
    category: 'INVENTORY',
    filters: STOCK_FILTERS,
    columns: [
      col('product', 'Product'),
      col('skus', 'SKUs', 'qty'),
      col('rolls', 'Rolls', 'qty'),
      ...stageColumns(),
      col('totalQty', 'Total', 'qty'),
      col('uom', 'UOM'),
      col('value', 'Value', 'money'),
    ],
    run: stockByProduct,
  },

  'stock-by-sku': {
    title: 'Stock - SKU-wise',
    description:
      'Stock held per stock item (SKU), with how much of it is at each stage, its value, and ' +
      'whether what is in the store has fallen below its reorder level.',
    permission: 'INVENTORY.VIEW',
    excelRef: '- derived from the stock ledger and fabric roll stages',
    category: 'INVENTORY',
    filters: STOCK_FILTERS,
    columns: [
      col('itemCode', 'Item code'),
      col('product', 'Product'),
      col('itemName', 'Description'),
      col('colorCode', 'Color'),
      col('rolls', 'Rolls', 'qty'),
      ...stageColumns(),
      col('totalQty', 'Total', 'qty'),
      col('uom', 'UOM'),
      col('avgRate', 'Avg rate', 'qty'),
      col('value', 'Value', 'money'),
      col('reorderLevel', 'Reorder level', 'qty'),
      col('belowReorder', 'Below reorder'),
    ],
    run: stockBySku,
  },
};

export const _internal = { stageOf, productOf, STAGES };
