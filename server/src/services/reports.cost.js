/**
 * Stock and cost analysis - what do we need to buy? (Below reorder level)
 *
 * Registered into `REPORTS` in report.service.js with one spread, like every
 * other report module, so the catalogue, the permission filter, the paging and
 * the CSV export treat it exactly like the rest.
 *
 * Every figure is worked out here in Decimal and sent as a string.
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { D } from '../utils/figures.js';
import { IN_PROCESS_LOCATIONS, isBelowReorder, itemIdentity, itemShortName } from './inventory.service.js';

const ZERO = D(0);
const MS_PER_DAY = 86400000;
const col = (key, label, format = 'text') => ({ key, label, format });
const q4 = (v) => D(v).toFixed(4);
const m2 = (v) => D(v).toDecimalPlaces(2).toFixed(2);
const pct = (part, whole) =>
  whole == null || D(whole).isZero() ? null : `${D(part).div(D(whole)).mul(100).toDecimalPlaces(1).toFixed(1)}%`;

/** How far back "usual consumption" looks, for cover and reorder suggestions. */
const USAGE_WINDOW_DAYS = 90;

/** Bars on a chart - the biggest, not all of them. */
const CHART_BARS = 15;

const ITEM_SELECT = {
  id: true,
  itemCode: true,
  description: true,
  itemCategory: true,
  subCategory: true,
  accessoriesItem: true,
  accessoryType: true,
  colorCode: true,
  uom: true,
};

/** Receipts, reversals and opening stock: what the company bought in. */
const PURCHASE_DOCUMENTS = new Set(['GRN', 'GRN_REVERSAL', 'OPENING_BALANCE']);

/**
 * Nets ledger rows document by document, item by item.
 *
 * A fabric issue moves cloth from the store to the cutting floor: one OUT and
 * one IN on the same document. Counted as movements they would double both the
 * "issued" and the "received" columns with cloth that never left the company.
 * Netted, a transfer is zero and disappears, while a cutting receipt nets to
 * what was actually consumed and a dyeing receipt to the shrinkage.
 *
 * Quantity and value are netted separately, because they need not move
 * together: a dyeing receipt can lose length and gain value at once.
 *
 * Pure - exported for the tests.
 *
 * @returns Map<itemId, { purchasedQty, purchasedValue, inQty, inValue, outQty, outValue, last }>
 */
export function netMovements(rows) {
  const byDoc = new Map();
  for (const r of rows) {
    const key = `${r.documentId}|${r.itemId}`;
    const sign = r.direction === 'IN' ? 1 : -1;
    const d = byDoc.get(key) ?? {
      itemId: r.itemId,
      documentType: r.documentType,
      qty: ZERO,
      value: ZERO,
      last: r.entryDate,
    };
    d.qty = d.qty.plus(D(r.qtyIn).minus(D(r.qtyOut)));
    d.value = d.value.plus(D(r.value).mul(sign));
    if (new Date(r.entryDate) > new Date(d.last)) d.last = r.entryDate;
    byDoc.set(key, d);
  }

  const byItem = new Map();
  for (const d of byDoc.values()) {
    const s = byItem.get(d.itemId) ?? {
      purchasedQty: ZERO,
      purchasedValue: ZERO,
      inQty: ZERO,
      inValue: ZERO,
      outQty: ZERO,
      outValue: ZERO,
      last: null,
    };
    if (d.qty.isZero() && d.value.isZero()) {
      byItem.set(d.itemId, s);
      continue;
    }
    if (!s.last || new Date(d.last) > new Date(s.last)) s.last = d.last;
    if (PURCHASE_DOCUMENTS.has(d.documentType)) {
      s.purchasedQty = s.purchasedQty.plus(d.qty);
      s.purchasedValue = s.purchasedValue.plus(d.value);
    } else {
      if (d.qty.greaterThan(0)) s.inQty = s.inQty.plus(d.qty);
      else s.outQty = s.outQty.minus(d.qty);
      if (d.value.greaterThan(0)) s.inValue = s.inValue.plus(d.value);
      else s.outValue = s.outValue.minus(d.value);
    }
    byItem.set(d.itemId, s);
  }
  return byItem;
}

// ===========================================================================
//  BELOW REORDER LEVEL
// ===========================================================================

const identityKey = (source) => JSON.stringify(itemIdentity(source));

/**
 * Items under their reorder level, with what is already on order and what
 * that still leaves to buy.
 *
 * "On hand" is the whole company's holding of the item, every location - the
 * same figure the dashboard and the stock summary judge the reorder level
 * against. It is split into what is free to issue and what is tied up in
 * process (on the cutting floor, at a dyer), because only the first can be
 * issued tomorrow.
 *
 * "On order" is the unreceived balance of approved, open purchase order lines
 * for the same item - matched on the same eight columns that make an item
 * distinct, so a PO for the same fabric in another colour is not counted.
 */
async function belowReorderReport(q) {
  const items = await prisma.inventoryItem.findMany({
    where: {
      ...notDeleted,
      isActive: true,
      reorderLevel: { gt: 0 },
      ...(q.itemCategory ? { itemCategory: q.itemCategory } : {}),
    },
    select: { ...ITEM_SELECT, gsm: true, count: true, reorderLevel: true },
  });
  if (items.length === 0) return { rows: [], charts: [], totals: emptyReorderTotals() };

  const ids = items.map((i) => i.id);
  const since = new Date(Date.now() - USAGE_WINDOW_DAYS * MS_PER_DAY);

  const [balances, usage, grns, pos] = await Promise.all([
    prisma.stockBalance.findMany({
      where: { itemId: { in: ids } },
      select: { itemId: true, location: true, qty: true, value: true },
    }),
    prisma.stockLedger.findMany({
      where: { itemId: { in: ids }, entryDate: { gte: since } },
      select: {
        itemId: true, documentId: true, documentType: true, direction: true,
        qtyIn: true, qtyOut: true, value: true, entryDate: true,
      },
    }),
    prisma.grn.findMany({
      where: { ...notDeleted, inventoryItemId: { in: ids } },
      orderBy: [{ grnDate: 'desc' }, { createdAt: 'desc' }],
      distinct: ['inventoryItemId'],
      select: { inventoryItemId: true, grnDate: true, inventoryRate: true, vendor: { select: { vendorName: true } } },
    }),
    prisma.purchaseOrder.findMany({
      where: {
        ...notDeleted,
        approvalStatus: 'APPROVED',
        status: { notIn: ['COMPLETED', 'CANCELLED'] },
      },
      select: {
        item: true, subCategory: true, accessoriesItem: true, accessoryType: true,
        colorCode: true, gsm: true, count: true, uom: true, orderQty: true, receivedQty: true,
      },
    }),
  ]);

  const held = new Map();
  for (const b of balances) {
    const h = held.get(b.itemId) ?? { store: ZERO, inProcess: ZERO, value: ZERO };
    if (IN_PROCESS_LOCATIONS.has(b.location)) h.inProcess = h.inProcess.plus(D(b.qty));
    else h.store = h.store.plus(D(b.qty));
    h.value = h.value.plus(D(b.value));
    held.set(b.itemId, h);
  }
  const used = netMovements(usage);
  const lastGrn = new Map(grns.map((g) => [g.inventoryItemId, g]));
  const onOrder = new Map();
  for (const po of pos) {
    const pending = D(po.orderQty).minus(D(po.receivedQty));
    if (!pending.greaterThan(0)) continue;
    const key = identityKey(po);
    onOrder.set(key, (onOrder.get(key) ?? ZERO).plus(pending));
  }

  const built = [];
  for (const item of items) {
    const h = held.get(item.id) ?? { store: ZERO, inProcess: ZERO, value: ZERO };
    const onHand = h.store.plus(h.inProcess);
    if (!isBelowReorder(onHand, item.reorderLevel)) continue;
    const reorder = D(item.reorderLevel);
    const ordered = onOrder.get(identityKey(item)) ?? ZERO;
    const dailyUse = (used.get(item.id)?.outQty ?? ZERO).div(USAGE_WINDOW_DAYS);
    const toOrder = reorder.minus(onHand).minus(ordered);
    const grn = lastGrn.get(item.id);
    const lastRate = grn ? D(grn.inventoryRate) : null;
    built.push({
      id: item.id,
      route: `/inventory/items/${item.id}`,
      itemCode: item.itemCode,
      item: itemShortName(item),
      itemCategory: item.itemCategory,
      colorCode: item.colorCode || null,
      uom: item.uom,
      reorderLevel: q4(reorder),
      onHandQty: q4(onHand),
      inStoreQty: q4(h.store),
      inProcessQty: q4(h.inProcess),
      shortfallQty: q4(reorder.minus(onHand)),
      shortfallPct: pct(reorder.minus(onHand), reorder),
      onOrderQty: q4(ordered),
      toOrderQty: q4(toOrder.greaterThan(0) ? toOrder : ZERO),
      monthlyUse: q4(dailyUse.mul(30)),
      coverDays: dailyUse.greaterThan(0) ? h.store.div(dailyUse).toDecimalPlaces(0).toFixed(0) : null,
      lastPurchased: grn?.grnDate ?? null,
      lastSupplier: grn?.vendor?.vendorName ?? null,
      lastRate: lastRate ? q4(lastRate) : null,
      toOrderValue: lastRate && toOrder.greaterThan(0) ? m2(toOrder.mul(lastRate)) : null,
      status: onHand.lessThanOrEqualTo(0)
        ? 'Out of stock'
        : toOrder.greaterThan(0)
          ? 'Order now'
          : 'Covered by open PO',
      _gap: reorder.minus(onHand).div(reorder),
    });
  }

  const rows = built
    .sort((a, b) => b._gap.comparedTo(a._gap) || (a.item ?? '').localeCompare(b.item ?? ''))
    .slice(0, q.limit);

  const bars = rows.slice(0, CHART_BARS).map((r) => ({
    label: `${r.item ?? r.itemCode}${r.colorCode ? ` (${r.colorCode})` : ''}`,
    value: r._gap.mul(100).toDecimalPlaces(1).toFixed(1),
    display: r.shortfallPct,
    sub: `${D(r.onHandQty).toDecimalPlaces(2).toFixed(2)} of ${D(r.reorderLevel).toDecimalPlaces(2).toFixed(2)} ${r.uom} · ${r.status}`,
  }));

  return {
    rows: rows.map(({ _gap, ...r }) => r),
    charts: [
      {
        key: 'shortfall',
        title: 'How far under the reorder level',
        note: 'Shortfall as a share of the reorder level.',
        unit: '%',
        max: 100,
        bars,
      },
    ],
    totals: {
      items: rows.length,
      outOfStock: rows.filter((r) => r.status === 'Out of stock').length,
      toOrder: rows.filter((r) => D(r.toOrderQty).greaterThan(0)).length,
      coveredByPo: rows.filter((r) => r.status === 'Covered by open PO').length,
      toOrderValue: m2(rows.reduce((a, r) => a.plus(D(r.toOrderValue)), ZERO)),
    },
  };
}

function emptyReorderTotals() {
  return { items: 0, outOfStock: 0, toOrder: 0, coveredByPo: 0, toOrderValue: '0.00' };
}

// ===========================================================================
//  THE REGISTRY ENTRIES
// ===========================================================================

export const COST_REPORTS = {
  'below-reorder': {
    title: 'Below reorder level',
    description:
      'Items under their reorder level: what is on hand and free to issue, what is already on order, ' +
      'and what is left to buy at the last purchase rate.',
    permission: 'INVENTORY.VIEW',
    excelRef: '— derived from stock balances, purchase orders and GRNs',
    category: 'INVENTORY',
    filters: ['itemCategory'],
    columns: [
      col('itemCode', 'Code'),
      col('item', 'Item'),
      col('colorCode', 'Color'),
      col('uom', 'UOM'),
      col('status', 'Status'),
      col('reorderLevel', 'Reorder level', 'qty'),
      col('onHandQty', 'On hand', 'qty'),
      col('inStoreQty', 'Free to issue', 'qty'),
      col('inProcessQty', 'In process', 'qty'),
      col('shortfallQty', 'Short by', 'qty'),
      col('shortfallPct', 'Short %'),
      col('onOrderQty', 'On order', 'qty'),
      col('toOrderQty', 'To order', 'qty'),
      col('monthlyUse', 'Use / month', 'qty'),
      col('coverDays', 'Cover (days)', 'qty'),
      col('lastPurchased', 'Last purchased', 'date'),
      col('lastSupplier', 'Last supplier'),
      col('lastRate', 'Last rate', 'money'),
      col('toOrderValue', 'To order value', 'money'),
    ],
    run: belowReorderReport,
  },
};

export const _internal = { netMovements };
