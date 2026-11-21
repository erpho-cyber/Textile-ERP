/**
 * Inventory reports, part 1 - what the company holds and how it moved.
 *
 *   inventory-summary       per item, as of a date: reorder level, on order,
 *                           in, out, on hand, committed, available, in transit
 *   stock-movement          every inward and outward, with source and
 *                           destination
 *   inventory-adjustments   GRN reversals and opening-balance reversals, with
 *                           what each leaves to replenish
 *
 * Registered into `REPORTS` in report.service.js with one spread, so the
 * catalogue, the permission check, the paging and the CSV export treat them
 * like every other report. The specification is docs/INVENTORY-REPORTS.md.
 *
 * ---------------------------------------------------------------------------
 *  THE LEDGER IS THE SOURCE
 *
 *  Every quantity comes from `stock_ledger`, never from `stock_balances` (a
 *  cache) or a roll's `balanceQty` (zero once the roll is at a dyer, though
 *  the company still owns every metre). Rolls loaded with no ledger behind
 *  them count as held from before any period, as on Stock Details.
 *
 *  IN AND OUT ARE NETTED DOCUMENT BY DOCUMENT
 *
 *  A fabric issue to cutting is one OUT of the store and one IN to the cutting
 *  floor on the same document. "Quantity In / Out" are the company's in and
 *  out, so a transfer nets to nothing; a dyeing receipt nets to its shrinkage
 *  and a cutting receipt to what was consumed. That is what makes
 *  Opening + In - Out = Closing hold for every item.
 * ---------------------------------------------------------------------------
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { D } from '../utils/figures.js';
import {
  IN_PROCESS_LOCATIONS,
  JOB_WORKER_LOCATIONS,
  isBelowReorder,
  itemIdentity,
  itemShortName,
} from './inventory.service.js';

const ZERO = D(0);
const col = (key, label, format = 'text') => ({ key, label, format });
const q4 = (v) => D(v).toFixed(4);
const m2 = (v) => D(v).toDecimalPlaces(2).toFixed(2);

/** A date filter as a date column holds it: midnight UTC of that day. */
const day = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00.000Z`) : null);

/** Documents that bring stock into the company or take it back out to the supplier. */
const PURCHASE_DOCUMENTS = new Set(['GRN', 'GRN_REVERSAL', 'OPENING_BALANCE']);

/** How a ledger document reads in a report. */
export const TRANSACTION_LABEL = {
  GRN: 'Goods received',
  GRN_REVERSAL: 'GRN reversal',
  OPENING_BALANCE: 'Opening stock',
  FABRIC_ISSUE: 'Fabric issue',
  DYE_ISSUE: 'Job work issue',
  DYEING_RECEIPT: 'Job work return',
  CUTTING_ISSUE: 'Cutting issue',
  CUT_PIECES_RECEIPT: 'Cut pieces receipt',
  GATE_PASS: 'Gate pass',
};

/** The screen a ledger document opens on. */
export function documentRoute(documentType, documentId, rollId) {
  switch (documentType) {
    case 'GRN':
      return `/grns/${documentId}`;
    case 'GRN_REVERSAL':
      return `/grn-reversals/${documentId}`;
    case 'FABRIC_ISSUE':
      return `/fabric-issues/${documentId}`;
    case 'DYE_ISSUE':
      return `/job-works/${documentId}`;
    case 'CUTTING_ISSUE':
      return `/cutting-issues/${documentId}`;
    case 'CUT_PIECES_RECEIPT':
      return `/cut-pieces-receipts/${documentId}`;
    default:
      return rollId ? `/inventory/rolls/${rollId}` : null;
  }
}

const ITEM_SELECT = {
  id: true,
  itemCode: true,
  description: true,
  itemCategory: true,
  subCategory: true,
  accessoriesItem: true,
 
  colorCode: true,
  gsm: true,
  count: true,
  uom: true,
  reorderLevel: true,
  isActive: true,
};

function itemScope(q) {
  return {
    ...notDeleted,
    ...(q.itemId ? { id: q.itemId } : {}),
    ...(q.itemCategory ? { itemCategory: q.itemCategory } : {}),
    ...(q.colorCode ? { colorCode: q.colorCode } : {}),
  };
}

const identityKey = (source) => JSON.stringify(itemIdentity(source));

// ===========================================================================
//  PURE ARITHMETIC - exported for the tests
// ===========================================================================

/**
 * Nets grouped ledger sums into each item's in and out.
 *
 * @param rows  `{ itemId, documentId, documentType, direction, qtyIn, qtyOut, value }`
 *              - one per document, item and direction (a Prisma groupBy)
 * @returns Map<itemId, { inQty, outQty, inValue, outValue }>
 */
export function netByDocument(rows) {
  const byDoc = new Map();
  for (const r of rows) {
    const key = `${r.documentId}|${r.itemId}`;
    const d = byDoc.get(key) ?? { itemId: r.itemId, qty: ZERO, value: ZERO };
    d.qty = d.qty.plus(D(r.qtyIn)).minus(D(r.qtyOut));
    d.value = r.direction === 'IN' ? d.value.plus(D(r.value)) : d.value.minus(D(r.value));
    byDoc.set(key, d);
  }
  const byItem = new Map();
  for (const d of byDoc.values()) {
    const s = byItem.get(d.itemId) ?? { inQty: ZERO, outQty: ZERO, inValue: ZERO, outValue: ZERO };
    if (d.qty.greaterThan(0)) s.inQty = s.inQty.plus(d.qty);
    else s.outQty = s.outQty.minus(d.qty);
    if (d.value.greaterThan(0)) s.inValue = s.inValue.plus(d.value);
    else s.outValue = s.outValue.minus(d.value);
    byItem.set(d.itemId, s);
  }
  return byItem;
}

/**
 * Stock committed to open orders, per item.
 *
 * What each approved material plan requires of an item, less what has already
 * left the store for that order. Never below zero for one order, and one
 * order's surplus does not cover another's need.
 *
 * @param required  Map<`${orderId}|${itemId}`, Decimal>
 * @param issued    Map<`${orderId}|${itemId}`, Decimal>
 * @returns Map<itemId, Decimal>
 */
export function committedByItem(required, issued) {
  const out = new Map();
  for (const [key, need] of required) {
    const itemId = key.split('|')[1];
    const left = need.minus(issued.get(key) ?? ZERO);
    if (!left.greaterThan(0)) continue;
    out.set(itemId, (out.get(itemId) ?? ZERO).plus(left));
  }
  return out;
}

// ===========================================================================
//  SHARED LOADERS
// ===========================================================================

/**
 * Every quantity the item reports need, from the ledger, in two groupBys.
 *
 * @returns {{ items, closing, byLocation, period, lastMoved }}
 */
async function itemPositions(q) {
  const scope = itemScope(q);
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  const upTo = to ? { entryDate: { lte: to } } : {};
  const where = { item: { is: scope } };

  const [items, period, atLocation, unledgered] = await Promise.all([
    prisma.inventoryItem.findMany({ where: scope, select: ITEM_SELECT }),
    prisma.stockLedger.groupBy({
      by: ['itemId', 'documentId', 'documentType', 'direction'],
      where: {
        ...where,
        ...((from || to) && {
          entryDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) },
        }),
      },
      _sum: { qtyIn: true, qtyOut: true, value: true },
    }),
    prisma.stockLedger.groupBy({
      by: ['itemId', 'location'],
      where: { ...where, ...upTo },
      _sum: { qtyIn: true, qtyOut: true },
      _max: { entryDate: true },
    }),
    // Rolls loaded from the workbook with no movement behind them.
    prisma.fabricRoll.findMany({
      where: {
        ...notDeleted,
        writtenOffAt: null,
        balanceQty: { gt: 0 },
        stockLedger: { none: {} },
        inventoryItem: { is: scope },
      },
      select: { inventoryItemId: true, location: true, balanceQty: true },
    }),
  ]);

  const closing = new Map();
  const byLocation = new Map();
  const lastMoved = new Map();
  for (const g of atLocation) {
    const d = g._max.entryDate;
    if (d && (!lastMoved.has(g.itemId) || d > lastMoved.get(g.itemId))) lastMoved.set(g.itemId, d);
  }
  const addAt = (itemId, location, qty) => {
    closing.set(itemId, (closing.get(itemId) ?? ZERO).plus(qty));
    const locs = byLocation.get(itemId) ?? new Map();
    locs.set(location, (locs.get(location) ?? ZERO).plus(qty));
    byLocation.set(itemId, locs);
  };
  for (const g of atLocation) addAt(g.itemId, g.location, D(g._sum.qtyIn).minus(D(g._sum.qtyOut)));

  for (const r of unledgered) addAt(r.inventoryItemId, r.location ?? 'MAIN STORE', D(r.balanceQty));

  return {
    items,
    closing,
    byLocation,
    period: netByDocument(
      period.map((g) => ({
        itemId: g.itemId,
        documentId: g.documentId,
        documentType: g.documentType,
        direction: g.direction,
        qtyIn: g._sum.qtyIn,
        qtyOut: g._sum.qtyOut,
        value: g._sum.value,
      })),
    ),
    lastMoved,
  };
}

/** Unreceived balance of approved, open purchase orders, by item identity. */
async function openPurchaseOrders() {
  const pos = await prisma.purchaseOrder.findMany({
    where: {
      ...notDeleted,
      approvalStatus: 'APPROVED',
      status: { notIn: ['COMPLETED', 'CANCELLED'] },
      workflowState: { notIn: ['REJECTED', 'CANCELLED'] },
    },
    select: {
      item: true, subCategory: true, accessoriesItem: true,
      colorCode: true, gsm: true, count: true, uom: true, orderQty: true, receivedQty: true,
    },
  });
  const onOrder = new Map();
  for (const po of pos) {
    const pending = D(po.orderQty).minus(D(po.receivedQty));
    if (!pending.greaterThan(0)) continue;
    const key = identityKey(po);
    onOrder.set(key, (onOrder.get(key) ?? ZERO).plus(pending));
  }
  return onOrder;
}

/**
 * Stock committed to open buyer orders, per item - see `committedByItem`.
 *
 * The plan is the latest approved material plan for each order and style; an
 * order that is shipped, completed or cancelled commits nothing.
 */
async function committedStock(items) {
  const plans = await prisma.materialPlan.findMany({
    where: {
      ...notDeleted,
      approvalStatus: 'APPROVED',
      workflowState: { notIn: ['REJECTED', 'CANCELLED'] },
      order: { is: { ...notDeleted, status: { notIn: ['COMPLETED', 'CANCELLED', 'SHIPPED'] } } },
    },
    orderBy: [{ planDate: 'desc' }, { createdAt: 'desc' }],
    select: {
      orderId: true,
      styleId: true,
      lines: {
        where: notDeleted,
        select: {
          itemCategory: true, subCategory: true, accessoriesItem: true,
          colorCode: true, gsm: true, count: true, uom: true, requiredQty: true,
        },
      },
    },
  });
  if (plans.length === 0) return new Map();

  const itemByIdentity = new Map(items.map((i) => [identityKey(i), i.id]));
  const required = new Map();
  const seen = new Set();
  for (const p of plans) {
    const planKey = `${p.orderId}|${p.styleId}`;
    if (seen.has(planKey)) continue; // an older version of the same plan
    seen.add(planKey);
    for (const l of p.lines) {
      const itemId = itemByIdentity.get(identityKey(l));
      if (!itemId) continue;
      const key = `${p.orderId}|${itemId}`;
      required.set(key, (required.get(key) ?? ZERO).plus(D(l.requiredQty)));
    }
  }

  const orderIds = [...new Set(plans.map((p) => p.orderId))];
  const moved = await prisma.stockLedger.groupBy({
    by: ['orderId', 'itemId', 'location', 'documentType'],
    where: { orderId: { in: orderIds }, itemId: { in: items.map((i) => i.id) } },
    _sum: { qtyIn: true, qtyOut: true },
  });
  const issued = new Map();
  for (const g of moved) {
    if (PURCHASE_DOCUMENTS.has(g.documentType) || IN_PROCESS_LOCATIONS.has(g.location)) continue;
    const key = `${g.orderId}|${g.itemId}`;
    issued.set(key, (issued.get(key) ?? ZERO).plus(D(g._sum.qtyOut)).minus(D(g._sum.qtyIn)));
  }
  return committedByItem(required, issued);
}

const itemRoute = (item) => `/inventory/items/${item.id}`;

/**
 * Status of an item: out of stock, below its reorder level, short of what open
 * orders need, or in stock - the first that applies.
 */
export function stockStatus(onHand, reorderLevel, available = null) {
  if (!D(onHand).greaterThan(0)) return 'OUT_OF_STOCK';
  if (isBelowReorder(onHand, reorderLevel)) return 'BELOW_REORDER';
  if (available != null && D(available).lessThan(0)) return 'SHORT_FOR_ORDERS';
  return 'IN_STOCK';
}

/** How loudly a row is flagged: red to act on now, amber to watch. */
const ALERT_OF = { OUT_OF_STOCK: 'bad', BELOW_REORDER: 'warn', SHORT_FOR_ORDERS: 'warn' };

// ===========================================================================
//  INVENTORY SUMMARY
// ===========================================================================

async function inventorySummary(q) {
  const [pos, onOrder] = await Promise.all([itemPositions(q), openPurchaseOrders()]);
  const committed = await committedStock(pos.items);

  const rows = [];
  for (const item of pos.items) {
    const moved = pos.period.get(item.id);
    const onHand = pos.closing.get(item.id) ?? ZERO;
    const ordered = onOrder.get(identityKey(item)) ?? ZERO;
    const held = committed.get(item.id) ?? ZERO;
    const reorder = D(item.reorderLevel);
    const touched = moved || pos.closing.has(item.id) || ordered.greaterThan(0) || held.greaterThan(0);
    if (!touched && !(item.isActive && reorder.greaterThan(0))) continue;

    let inTransit = ZERO;
    for (const [loc, qty] of pos.byLocation.get(item.id) ?? []) {
      if (JOB_WORKER_LOCATIONS.has(loc)) inTransit = inTransit.plus(qty);
    }

    const status = stockStatus(onHand, reorder, onHand.minus(held));
    rows.push({
      id: item.id,
      route: itemRoute(item),
      item: itemShortName(item),
      sku: item.itemCode,
      colorCode: item.colorCode || null,
      uom: item.uom,
      reorderLevel: q4(reorder),
      orderedQty: q4(ordered),
      inQty: q4(moved?.inQty ?? ZERO),
      outQty: q4(moved?.outQty ?? ZERO),
      onHandQty: q4(onHand),
      committedQty: q4(held),
      availableQty: q4(onHand.minus(held)),
      inTransitQty: q4(inTransit),
      lastMoved: pos.lastMoved.get(item.id) ?? null,
      status,
      alert: ALERT_OF[status] ?? null,
    });
  }

  rows.sort((a, b) => (a.item ?? '').localeCompare(b.item ?? '') || (a.sku ?? '').localeCompare(b.sku ?? ''));
  const capped = rows.slice(0, q.limit);
  return {
    rows: capped,
    totals: {
      items: capped.length,
      belowReorder: capped.filter((r) => r.status === 'BELOW_REORDER').length,
      outOfStock: capped.filter((r) => r.status === 'OUT_OF_STOCK').length,
      shortForOrders: capped.filter((r) => D(r.availableQty).lessThan(0)).length,
      onOrder: capped.filter((r) => D(r.orderedQty).greaterThan(0)).length,
    },
  };
}

// ===========================================================================
//  STOCK MOVEMENT
// ===========================================================================

/** Where a movement came from or went to when no other leg of its document says. */
function partyOf(row, vendorName) {
  const t = row.documentType;
  if (row.direction === 'IN') {
    if (t === 'GRN') return vendorName ?? 'Supplier';
    if (t === 'OPENING_BALANCE') return 'Opening stock';
    if (t === 'DYEING_RECEIPT') return 'Job worker';
    if (t === 'CUT_PIECES_RECEIPT' || t === 'CUTTING_ISSUE') return 'Cutting remainder';
    return TRANSACTION_LABEL[t] ?? t;
  }
  if (t === 'GRN_REVERSAL') return vendorName ? `Returned to ${vendorName}` : 'Returned to supplier';
  if (t === 'OPENING_BALANCE') return 'Opening balance reversed';
  if (t === 'DYEING_RECEIPT') return 'Process loss';
  if (t === 'CUT_PIECES_RECEIPT' || t === 'CUTTING_ISSUE') return 'Consumed in cutting';
  return TRANSACTION_LABEL[t] ?? t;
}

async function stockMovement(q) {
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  const rows = await prisma.stockLedger.findMany({
    where: {
      item: { is: itemScope(q) },
      ...(q.location ? { location: q.location } : {}),
      ...(q.movementType ? { direction: q.movementType === 'INWARD' ? 'IN' : 'OUT' } : {}),
      ...((from || to) && { entryDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }),
    },
    orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
    take: q.limit,
    select: {
      id: true,
      entryDate: true,
      itemId: true,
      rollId: true,
      location: true,
      documentType: true,
      documentId: true,
      documentNo: true,
      direction: true,
      qty: true,
      value: true,
      item: { select: ITEM_SELECT },
      roll: { select: { rollNo: true } },
      grn: { select: { vendor: { select: { vendorName: true } } } },
    },
  });

  // The other legs of each document, wherever they were - a location filter
  // must not turn a transfer into an inward from nowhere.
  const docIds = [...new Set(rows.map((r) => r.documentId))];
  const legs = docIds.length
    ? await prisma.stockLedger.findMany({
        where: { documentId: { in: docIds } },
        select: { documentId: true, itemId: true, rollId: true, direction: true, location: true },
      })
    : [];
  const legsOf = new Map();
  for (const l of legs) {
    const key = `${l.documentId}|${l.itemId}`;
    const list = legsOf.get(key) ?? [];
    list.push(l);
    legsOf.set(key, list);
  }
  const other = (r) => {
    const list = (legsOf.get(`${r.documentId}|${r.itemId}`) ?? []).filter(
      (l) => l.direction !== r.direction && l.location !== r.location,
    );
    const sameRoll = list.find((l) => l.rollId === r.rollId);
    return (sameRoll ?? list[0])?.location ?? null;
  };

  const out = rows.map((r) => {
    const counterpart = other(r);
    const party = counterpart ?? partyOf(r, r.grn?.vendor?.vendorName ?? null);
    const inward = r.direction === 'IN';
    return {
      id: r.id,
      route: documentRoute(r.documentType, r.documentId, r.rollId),
      date: r.entryDate,
      documentNo: r.documentNo,
      item: itemShortName(r.item),
      sku: r.item.itemCode,
      colorCode: r.item.colorCode || null,
      rollNo: r.roll?.rollNo ?? null,
      transaction: TRANSACTION_LABEL[r.documentType] ?? r.documentType,
      qty: q4(r.qty),
      uom: r.item.uom,
      movementType: inward ? 'INWARD' : 'OUTWARD',
      source: inward ? party : r.location,
      destination: inward ? r.location : party,
      value: m2(r.value),
    };
  });

  return {
    rows: out,
    totals: {
      movements: out.length,
      inward: out.filter((r) => r.movementType === 'INWARD').length,
      outward: out.filter((r) => r.movementType === 'OUTWARD').length,
      items: new Set(rows.map((r) => r.itemId)).size,
    },
  };
}

// ===========================================================================
//  INVENTORY ADJUSTMENT SUMMARY
// ===========================================================================

/**
 * Every correction to stock: a GRN reversal (raised, approved and posted
 * through the approval queue) and an opening balance reversed as entered in
 * error. Fabric scrutiny is not here: rejecting a roll holds it, it does not
 * take it out of stock - that is the GRN reversal that follows, which is.
 */
async function inventoryAdjustments(q) {
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  const scope = itemScope(q);
  const dates = (field) =>
    from || to ? { [field]: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {};

  const [reversals, openings] = await Promise.all([
    prisma.grnReversal.findMany({
      where: {
        ...notDeleted,
        ...dates('reversalDate'),
        ...(q.location ? { location: q.location } : {}),
        ...(q.itemId || q.itemCategory || q.colorCode ? { inventoryItem: { is: scope } } : {}),
      },
      select: {
        id: true,
        reversalNo: true,
        reversalDate: true,
        workflowState: true,
        reason: true,
        reversedQty: true,
        reversedAmount: true,
        uom: true,
        location: true,
        inventoryItemId: true,
        grn: { select: { grnNo: true, item: true } },
      },
    }),
    prisma.stockLedger.findMany({
      where: {
        documentType: 'OPENING_BALANCE',
        direction: 'OUT',
        item: { is: scope },
        ...dates('entryDate'),
        ...(q.location ? { location: q.location } : {}),
      },
      select: {
        id: true,
        entryDate: true,
        documentNo: true,
        remarks: true,
        qty: true,
        value: true,
        location: true,
        itemId: true,
        rollId: true,
      },
    }),
  ]);

  const itemIds = [
    ...new Set([...reversals.map((r) => r.inventoryItemId), ...openings.map((o) => o.itemId)].filter(Boolean)),
  ];
  const [items, ledger] = await Promise.all([
    itemIds.length ? prisma.inventoryItem.findMany({ where: { id: { in: itemIds } }, select: ITEM_SELECT }) : [],
    itemIds.length
      ? prisma.stockLedger.groupBy({
          by: ['itemId', 'location', 'entryDate'],
          where: { itemId: { in: itemIds } },
          _sum: { qtyIn: true, qtyOut: true },
        })
      : [],
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));

  // Free-to-issue stock of an item at the end of a given day.
  const issuable = ledger.filter((g) => !IN_PROCESS_LOCATIONS.has(g.location));
  const availableAt = (itemId, date) =>
    issuable
      .filter((g) => g.itemId === itemId && (!date || new Date(g.entryDate) <= new Date(date)))
      .reduce((a, g) => a.plus(D(g._sum.qtyIn)).minus(D(g._sum.qtyOut)), ZERO);

  const rowFor = (x) => {
    const item = x.itemId ? itemById.get(x.itemId) : null;
    const nowAvailable = item ? availableAt(item.id, null) : null;
    const toReplenish = item && nowAvailable ? D(item.reorderLevel).minus(nowAvailable) : null;
    return {
      id: x.id,
      route: x.route,
      refNo: x.refNo,
      date: x.date,
      status: x.status,
      reason: x.reason,
      raisedFrom: x.raisedFrom,
      adjustmentType: 'Quantity',
      item: item ? itemShortName(item) : x.itemText ?? null,
      sku: item?.itemCode ?? null,
      uom: item?.uom ?? x.uom ?? null,
      qtyIncreased: q4(ZERO),
      qtyDecreased: q4(x.qty),
      valueIncreased: m2(ZERO),
      valueDecreased: m2(x.value),
      sourceWarehouse: x.location,
      availableQty: item ? q4(availableAt(item.id, x.date)) : null,
      replenishQty: toReplenish ? q4(toReplenish.greaterThan(0) ? toReplenish : ZERO) : null,
    };
  };

  const rows = [
    ...reversals.map((r) =>
      rowFor({
        id: r.id,
        route: `/grn-reversals/${r.id}`,
        refNo: r.reversalNo,
        date: r.reversalDate,
        status: r.workflowState,
        reason: r.reason,
        raisedFrom: r.grn?.grnNo ? `GRN reversal of ${r.grn.grnNo}` : 'GRN reversal',
        itemId: r.inventoryItemId,
        itemText: r.grn?.item,
        uom: r.uom,
        qty: r.reversedQty,
        value: r.reversedAmount,
        location: r.location,
      }),
    ),
    ...openings.map((o) =>
      rowFor({
        id: o.id,
        route: o.rollId ? `/inventory/rolls/${o.rollId}` : null,
        refNo: o.documentNo,
        date: o.entryDate,
        status: 'POSTED',
        reason: (o.remarks ?? '').replace(/^Opening balance reversed - entered in error\.\s*/, '') || null,
        raisedFrom: 'Opening balance reversal',
        itemId: o.itemId,
        qty: o.qty,
        value: o.value,
        location: o.location,
      }),
    ),
  ]
    .sort((a, b) => new Date(b.date) - new Date(a.date) || (a.refNo ?? '').localeCompare(b.refNo ?? ''))
    .slice(0, q.limit);

  const posted = rows.filter((r) => r.status === 'POSTED' || r.status === 'COMPLETED');
  return {
    rows,
    totals: {
      adjustments: rows.length,
      valueDecreased: m2(posted.reduce((a, r) => a.plus(D(r.valueDecreased)), ZERO)),
      awaitingApproval: rows.filter((r) => ['DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'RESUBMITTED'].includes(r.status)).length,
      toReplenish: new Set(rows.filter((r) => D(r.replenishQty).greaterThan(0)).map((r) => r.sku)).size,
    },
  };
}

// ===========================================================================
//  THE REGISTRY ENTRIES
// ===========================================================================

const ITEM_FILTERS = ['itemCategory', 'itemId', 'colorCode'];

export const STOCK_LEDGER_REPORTS = {
  'inventory-summary': {
    title: 'Inventory Summary',
    description:
      'Every item as of a date: reorder level, quantity on order, in and out in the period, ' +
      'stock on hand, committed to open orders, available, and at job workers.',
    permission: 'INVENTORY.VIEW',
    excelRef: '— stock ledger, open purchase orders and approved material plans',
    category: 'INVENTORY',
    dateLabel: 'Period',
    filters: [...ITEM_FILTERS, 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'items', label: 'Items' },
      { key: 'outOfStock', label: 'Out of stock', alert: 'bad' },
      { key: 'belowReorder', label: 'Below reorder level', alert: 'warn' },
      { key: 'shortForOrders', label: 'Short for open orders', alert: 'warn' },
      { key: 'onOrder', label: 'On order' },
    ],
    columns: [
      col('item', 'Item name'),
      col('sku', 'SKU'),
      col('colorCode', 'Color'),
      col('uom', 'UOM'),
      col('reorderLevel', 'Reorder level', 'qty'),
      col('orderedQty', 'Quantity ordered', 'qty'),
      col('inQty', 'Quantity in', 'qty'),
      col('outQty', 'Quantity out', 'qty'),
      col('onHandQty', 'Stock on hand', 'qty'),
      col('committedQty', 'Committed stock', 'qty'),
      col('availableQty', 'Available for sale', 'qty'),
      col('inTransitQty', 'In transit', 'qty'),
      col('lastMoved', 'Last movement', 'date'),
      col('status', 'Status'),
    ],
    run: inventorySummary,
  },

  'stock-movement': {
    title: 'Stock Movement',
    description:
      'Every inward and outward movement of stock, with the document behind it, where it came from ' +
      'and where it went.',
    permission: 'INVENTORY.VIEW',
    excelRef: '— stock ledger',
    category: 'INVENTORY',
    dateLabel: 'Transaction date',
    filters: [...ITEM_FILTERS, 'location', 'movementType', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'movements', label: 'Movements' },
      { key: 'inward', label: 'Inward' },
      { key: 'outward', label: 'Outward' },
      { key: 'items', label: 'Items' },
    ],
    columns: [
      col('date', 'Transaction date', 'date'),
      col('documentNo', 'Transaction number'),
      col('item', 'Item name'),
      col('sku', 'SKU'),
      col('rollNo', 'Roll'),
      col('transaction', 'Transaction'),
      col('qty', 'Quantity', 'qty'),
      col('uom', 'UOM'),
      col('movementType', 'Movement type'),
      col('source', 'Source'),
      col('destination', 'Destination'),
    ],
    run: stockMovement,
  },

  'inventory-adjustments': {
    title: 'Inventory Adjustment Summary',
    description:
      'Every correction made to stock - GRN reversals and opening balances reversed - with the reason, ' +
      'its status, what it took out, and what is left to replenish.',
    permission: 'INVENTORY.VIEW',
    excelRef: '— GRN reversals and opening-balance reversals',
    category: 'INVENTORY',
    dateLabel: 'Adjustment date',
    filters: [...ITEM_FILTERS, 'location', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'adjustments', label: 'Adjustments' },
      { key: 'valueDecreased', label: 'Value written off', format: 'money' },
      { key: 'awaitingApproval', label: 'Awaiting approval', alert: 'warn' },
      { key: 'toReplenish', label: 'Items to replenish', alert: 'warn' },
    ],
    columns: [
      col('refNo', 'Ref number'),
      col('date', 'Date', 'date'),
      col('status', 'Status', 'state'),
      col('reason', 'Adjustment reason'),
      col('raisedFrom', 'Raised from'),
      col('adjustmentType', 'Adjustment type'),
      col('item', 'Item name'),
      col('sku', 'SKU'),
      col('uom', 'UOM'),
      col('qtyIncreased', 'Quantity increased', 'qty'),
      col('qtyDecreased', 'Quantity decreased', 'qty'),
      col('valueIncreased', 'Value increased', 'money'),
      col('valueDecreased', 'Value decreased', 'money'),
      col('sourceWarehouse', 'Source warehouse'),
      col('availableQty', 'Available at the time', 'qty'),
      col('replenishQty', 'Quantity to replenish', 'qty'),
    ],
    run: inventoryAdjustments,
  },
};

export const _internal = { netByDocument, committedByItem, partyOf, documentRoute, stockStatus };
