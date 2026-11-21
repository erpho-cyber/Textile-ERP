/**
 * Inventory reports, part 2 - what has been packed and shipped.
 *
 *   packing-history     every packing line (a run of boxes): when, how many,
 *                       against which order, and which shipment took it
 *   shipment-details    every dispatch: its order, its boxes, when it left,
 *                       when it was due and when it was delivered
 *
 * Read from Packing and Dispatch - the same registers those screens keep, under
 * the same permissions. The specification is docs/INVENTORY-REPORTS.md.
 *
 * ---------------------------------------------------------------------------
 *  TRACKING AND DELIVERY
 *
 *  A dispatch carries one carrier reference (B/L, AWB, LR) for every box on
 *  it, so that is each package's tracking number. The dispatch has no
 *  delivered-on date of its own: the day it was marked Delivered is read from
 *  the audit trail, which records every change to a dispatch. There is no
 *  carrier feed, so "Shipment status" is worked out from the dates - due,
 *  overdue, delivered on time or late.
 * ---------------------------------------------------------------------------
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { D } from '../utils/figures.js';
import { istIsoDate } from '../utils/dates.js';

const ZERO = D(0);
const col = (key, label, format = 'text') => ({ key, label, format });
const q0 = (v) => D(v).toDecimalPlaces(0).toFixed(0);

const day = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00.000Z`) : null);
const today = () => day(istIsoDate());

function between(field, q) {
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  if (!from && !to) return {};
  return { [field]: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } };
}

function orderScope(q) {
  return {
    ...(q.orderId ? { orderId: q.orderId } : {}),
    ...(q.buyerId ? { order: { is: { buyerId: q.buyerId } } } : {}),
  };
}

// ===========================================================================
//  PURE - exported for the tests
// ===========================================================================

/** Where a packing line stands, from the dispatch it is on (if any). */
export function packageStatus(dispatch) {
  if (!dispatch || dispatch.deletedAt) return 'PACKED';
  if (dispatch.status === 'DELIVERED') return 'DELIVERED';
  if (dispatch.status === 'DISPATCHED') return 'DISPATCHED';
  return 'AWAITING_DISPATCH';
}

/**
 * A shipment's status from its dates, there being no carrier feed.
 *
 *   AWAITING_DISPATCH   still Pending
 *   IN_TRANSIT          dispatched, ETA not yet passed (or none given)
 *   OVERDUE             dispatched, ETA passed, not delivered
 *   DELIVERED           delivered on or before the ETA (or none given)
 *   DELIVERED_LATE      delivered after the ETA
 */
export function shipmentStatus({ status, eta, deliveredOn }, now) {
  if (status === 'PENDING') return 'AWAITING_DISPATCH';
  if (status === 'DELIVERED') {
    return eta && deliveredOn && new Date(deliveredOn) > new Date(eta) ? 'DELIVERED_LATE' : 'DELIVERED';
  }
  return eta && new Date(now) > new Date(eta) ? 'OVERDUE' : 'IN_TRANSIT';
}

/**
 * Box numbers as a short list: "1-20, 21-40" stays as written, duplicates
 * go, and a long list is cut with a count of the rest.
 */
export function boxList(boxNos, max = 6) {
  const unique = [...new Set(boxNos.filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  if (unique.length <= max) return unique.join(', ') || null;
  return `${unique.slice(0, max).join(', ')} +${unique.length - max} more`;
}

/**
 * The day each dispatch was first marked Delivered, from its audit trail.
 *
 * @param logs  audit rows for `dispatches`, oldest first
 * @returns Map<dispatchId, Date>
 */
export function deliveredDates(logs) {
  const out = new Map();
  for (const l of logs) {
    if (out.has(l.recordId)) continue;
    if (l.after?.status === 'DELIVERED' && l.before?.status !== 'DELIVERED') out.set(l.recordId, l.createdAt);
  }
  return out;
}

// ===========================================================================
//  PACKING HISTORY
// ===========================================================================

async function packingHistory(q) {
  const entries = await prisma.packingEntry.findMany({
    where: { ...notDeleted, ...orderScope(q), ...between('packDate', q) },
    orderBy: [{ packDate: 'desc' }, { createdAt: 'desc' }],
    take: q.limit,
    select: {
      id: true,
      packDate: true,
      boxNo: true,
      colorCode: true,
      pcsPerBox: true,
      boxesPacked: true,
      pcsPacked: true,
      order: { select: { id: true, orderNo: true, buyer: { select: { buyerName: true } } } },
      style: { select: { styleNo: true } },
      dispatch: {
        select: { id: true, dispatchNo: true, status: true, containerNo: true, carrierRef: true, deletedAt: true },
      },
    },
  });

  const rows = entries
    .map((e) => {
      const d = e.dispatch && !e.dispatch.deletedAt ? e.dispatch : null;
      return {
        id: e.id,
        route: d ? `/dispatches/${d.id}` : '/packing',
        packageNo: e.boxNo,
        date: e.packDate,
        orderNo: e.order?.orderNo ?? null,
        buyer: e.order?.buyer?.buyerName ?? null,
        styleNo: e.style?.styleNo ?? null,
        colorCode: e.colorCode,
        boxes: String(e.boxesPacked),
        pcsPerBox: String(e.pcsPerBox),
        qty: q0(e.pcsPacked),
        trackingNo: d?.carrierRef ?? null,
        shipmentNo: d?.dispatchNo ?? null,
        containerNo: d?.containerNo ?? null,
        status: packageStatus(d),
      };
    })
    .filter((r) => !q.packStatus || r.status === q.packStatus);

  const sum = (list, key) => list.reduce((a, r) => a.plus(D(r[key])), ZERO);
  const waiting = rows.filter((r) => r.status === 'PACKED' || r.status === 'AWAITING_DISPATCH');
  return {
    rows,
    totals: {
      packages: rows.length,
      boxes: q0(sum(rows, 'boxes')),
      pcs: q0(sum(rows, 'qty')),
      notShippedPcs: q0(sum(waiting, 'qty')),
    },
  };
}

// ===========================================================================
//  SHIPMENT DETAILS
// ===========================================================================

async function shipmentDetails(q) {
  const dispatches = await prisma.dispatch.findMany({
    where: {
      ...notDeleted,
      ...orderScope(q),
      ...between('dispatchDate', q),
    },
    orderBy: [{ dispatchDate: 'desc' }, { createdAt: 'desc' }],
    take: q.limit,
    select: {
      id: true,
      dispatchNo: true,
      dispatchDate: true,
      eta: true,
      status: true,
      containerNo: true,
      invoiceNo: true,
      shipMode: true,
      carrierRef: true,
      totalBoxes: true,
      totalPcs: true,
      portOfDischarge: true,
      order: { select: { orderNo: true, buyer: { select: { buyerName: true } } } },
      packingEntries: { where: notDeleted, select: { boxNo: true } },
    },
  });

  const ids = dispatches.map((d) => d.id);
  const logs = ids.length
    ? await prisma.auditLog.findMany({
        where: { tableName: 'dispatches', recordId: { in: ids } },
        orderBy: { createdAt: 'asc' },
        select: { recordId: true, before: true, after: true, createdAt: true },
      })
    : [];
  const delivered = deliveredDates(logs);
  const now = today();

  const rows = dispatches
    .map((d) => {
      const deliveredOn = d.status === 'DELIVERED' ? delivered.get(d.id) ?? null : null;
      return {
        id: d.id,
        route: `/dispatches/${d.id}`,
        shipmentNo: d.dispatchNo,
        orderNo: d.order?.orderNo ?? null,
        buyer: d.order?.buyer?.buyerName ?? null,
        packageNos: boxList(d.packingEntries.map((p) => p.boxNo)),
        boxes: String(d.totalBoxes),
        pcs: q0(d.totalPcs),
        containerNo: d.containerNo,
        shipMode: d.shipMode,
        trackingNo: d.carrierRef,
        shipmentDate: d.dispatchDate,
        expectedDelivery: d.eta,
        deliveredDate: deliveredOn ? istIsoDate(deliveredOn) : null,
        status: d.status,
        shipmentStatus: shipmentStatus({ status: d.status, eta: d.eta, deliveredOn: deliveredOn && istIsoDate(deliveredOn) }, now),
      };
    })
    .map((r) => ({ ...r, alert: { OVERDUE: 'bad', DELIVERED_LATE: 'warn' }[r.shipmentStatus] ?? null }))
    .filter((r) => !q.shipStatus || r.shipmentStatus === q.shipStatus);

  return {
    rows,
    totals: {
      shipments: rows.length,
      pcs: q0(rows.reduce((a, r) => a.plus(D(r.pcs)), ZERO)),
      inTransit: rows.filter((r) => r.shipmentStatus === 'IN_TRANSIT').length,
      overdue: rows.filter((r) => r.shipmentStatus === 'OVERDUE').length,
      delivered: rows.filter((r) => r.shipmentStatus.startsWith('DELIVERED')).length,
    },
  };
}

// ===========================================================================
//  THE REGISTRY ENTRIES
// ===========================================================================

export const FULFILMENT_REPORTS = {
  'packing-history': {
    title: 'Packing History',
    description:
      'Every packing line for a period - box numbers, quantity, the buyer order, the tracking ' +
      'number of the shipment that took it, and whether it has shipped.',
    permission: 'PACKING.VIEW',
    excelRef: '— Packing register',
    category: 'INVENTORY',
    dateLabel: 'Pack date',
    filters: ['buyerId', 'orderId', 'packStatus', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'packages', label: 'Packing lines' },
      { key: 'boxes', label: 'Boxes' },
      { key: 'pcs', label: 'Pieces packed' },
      { key: 'notShippedPcs', label: 'Pieces not shipped', alert: 'warn' },
    ],
    columns: [
      col('packageNo', 'Package #'),
      col('date', 'Date', 'date'),
      col('orderNo', 'Sales order #'),
      col('buyer', 'Buyer'),
      col('styleNo', 'Style'),
      col('colorCode', 'Color'),
      col('boxes', 'Boxes', 'qty'),
      col('qty', 'Quantity', 'qty'),
      col('trackingNo', 'Tracking number'),
      col('shipmentNo', 'Shipment #'),
      col('containerNo', 'Container'),
      col('status', 'Status'),
    ],
    run: packingHistory,
  },

  'shipment-details': {
    title: 'Shipment Details',
    description:
      'Every shipment for a period - its order and packages, when it was dispatched, when it was ' +
      'expected and when it was delivered - with overdue shipments flagged.',
    permission: 'DISPATCH.VIEW',
    excelRef: '— Dispatch register and its audit trail',
    category: 'INVENTORY',
    dateLabel: 'Shipment date',
    filters: ['buyerId', 'orderId', 'shipStatus', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'shipments', label: 'Shipments' },
      { key: 'pcs', label: 'Pieces shipped' },
      { key: 'inTransit', label: 'In transit' },
      { key: 'overdue', label: 'Overdue', alert: 'bad' },
      { key: 'delivered', label: 'Delivered' },
    ],
    columns: [
      col('shipmentNo', 'Shipment number'),
      col('orderNo', 'Sales order #'),
      col('buyer', 'Buyer'),
      col('packageNos', 'Package numbers'),
      col('boxes', 'Boxes', 'qty'),
      col('pcs', 'Pieces', 'qty'),
      col('containerNo', 'Container'),
      col('trackingNo', 'Tracking number'),
      col('shipmentDate', 'Shipment date', 'date'),
      col('expectedDelivery', 'Expected delivery date', 'date'),
      col('deliveredDate', 'Delivered date', 'date'),
      col('status', 'Status'),
      col('shipmentStatus', 'Shipment status'),
    ],
    run: shipmentDetails,
  },
};

export const _internal = { packageStatus, shipmentStatus, boxList, deliveredDates };
