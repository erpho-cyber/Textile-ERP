/**
 * Inventory reports, part 3 - following a fabric lot from GRN to dispatch.
 *
 *   fabric-stage-wise   where every lot sits today and for how long, with
 *                       delayed lots flagged
 *   grn-audit-trail     the full life of each GRN: every stage, document,
 *                       quantity and loss, through to the dispatch
 *   dyeing-ledger       fabric sent for dyeing, GRN by GRN on each job work
 *                       order: loss, turnaround, rejection, cost and punctuality
 *   fabric-mapping      which order and container each lot went into, and
 *                       what of it is not yet mapped to any
 *
 * Registered into `REPORTS` in report.service.js. The specification is
 * docs/INVENTORY-REPORTS.md.
 *
 * ===========================================================================
 *  A LOT IS A ROLL
 * ===========================================================================
 *
 *  A GRN line brings in rolls; each roll is a batch / lot. A remnant cut from
 *  a roll belongs to its parent's GRN. Up to cutting the roll is followed in
 *  the stock ledger - which location holds its metres, and since when. Once
 *  cut, the cloth is pieces of an order and style, and the lot is where those
 *  pieces have got to: cut, issued to units and stitched, ironed, passed QC,
 *  packed, dispatched - the furthest register that has recorded them.
 *
 *  Piece figures are of the WHOLE order and style, not of this lot's share of
 *  it: a stitching record does not say which roll its pieces were cut from.
 *  The audit trail says so on every such row ("Measured on").
 * ===========================================================================
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { D } from '../utils/figures.js';
import { istIsoDate } from '../utils/dates.js';
import { LOCATION, itemShortName } from './inventory.service.js';
import { loadContainerOf } from './styleContainerSummary.service.js';
import { _internal as punctuality } from './reports.vendor.js';
import { FABRIC_STAGES } from '../domain/fabricStage.js';
import { ApiError } from '../utils/ApiError.js';
import { issueRegisterOfRolls } from './reports.fabricIssue.js';

const ZERO = D(0);
const MS_PER_DAY = 86400000;
const col = (key, label, format = 'text') => ({ key, label, format });
const q4 = (v) => D(v).toFixed(4);
const q0 = (v) => D(v).toDecimalPlaces(0).toFixed(0);
const m2 = (v) => D(v).toDecimalPlaces(2).toFixed(2);
const pctText = (r) => (r == null ? null : `${r.toDecimalPlaces(1).toFixed(1)}%`);

const day = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00.000Z`) : null);
const today = () => day(istIsoDate());
const daysSince = (date, now) => (date ? Math.max(Math.floor((now - new Date(date)) / MS_PER_DAY), 0) : null);
const maxDate = (a, b) => (!a || (b && new Date(b) > new Date(a)) ? b : a);
const minDate = (a, b) => (!a || (b && new Date(b) < new Date(a)) ? b : a);
const cleanContainer = (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null);

const STAGE = Object.fromEntries(FABRIC_STAGES.map((s) => [s.code, s]));
const STAGE_RANK = Object.fromEntries(FABRIC_STAGES.map((s, i) => [s.code, i]));

const LIVE_JOB = {
  ...notDeleted,
  status: { not: 'CANCELLED' },
  workflowState: { notIn: ['DRAFT', 'REJECTED', 'CANCELLED'] },
};
const LIVE_ISSUE = { ...notDeleted, status: { not: 'CANCELLED' }, postedAt: { not: null } };
/** Fabric issues that use the cloth up against an order, as against sending it out to be processed. */
const CONSUMING = new Set(['CUTTING', 'STITCHING', 'SAMPLING']);
const PROCESS_LABEL = { DYEING: 'Dyeing', PRINTING: 'Printing', WASHING: 'Washing', FINISHING: 'Finishing' };


// ===========================================================================
//  PURE - exported for the tests
// ===========================================================================

/**
 * The stage a roll's metres are at, from the location holding them.
 *
 * @param {string} location  ledger location
 * @param {{ stage?: string, isHeld?: boolean }} roll
 */
export function holdingStage(location, roll) {
  if (location === LOCATION.AT_DYEING_VENDOR) return 'DYEING';
  if (location === LOCATION.AT_PRINTING_VENDOR) return 'PRINTING';
  if (location === LOCATION.WITH_JOB_WORKER) {
    if (roll?.stage === 'ISSUED_FOR_DYEING') return 'DYEING';
    if (roll?.stage === 'ISSUED_FOR_PRINTING') return 'PRINTING';
    return 'JOB_WORK';
  }
  if (location === LOCATION.CUTTING_FLOOR) return 'CUTTING';
  if (roll?.isHeld || roll?.stage === 'SCRUTINY_HOLD' || roll?.stage === 'REJECTED') return 'ON_HOLD';
  if (roll?.stage === 'DYED' || roll?.stage === 'PRINTED') return 'PROCESSED';
  return 'INWARD';
}

/**
 * On Track, Delayed, On Hold or Completed.
 *
 * Delayed when the lot has sat at the stage longer than the stage allows, or
 * - at a job worker - once the date it was due back has passed.
 */
export function trackStatus(stageCode, days, dueDate, now) {
  if (stageCode === 'ON_HOLD') return 'ON_HOLD';
  if (stageCode === 'DISPATCHED') return 'COMPLETED';
  if (dueDate && new Date(now) > new Date(dueDate)) return 'DELAYED';
  const limit = STAGE[stageCode]?.limit;
  return limit != null && days != null && days > limit ? 'DELAYED' : 'ON_TRACK';
}

/** Which downstream register is furthest along. Codes in pipeline order. */
const DOWNSTREAM = [
  { key: 'cut', stage: 'CUTTING', label: 'Cut pieces received' },
  { key: 'issued', stage: 'STITCHING', label: 'Issued to stitching units' },
  { key: 'stitched', stage: 'STITCHING', label: 'Stitching' },
  { key: 'ironed', stage: 'IRONING', label: 'Ironing' },
  { key: 'qc', stage: 'QC', label: 'External QC' },
  { key: 'packed', stage: 'PACKING', label: 'Packing' },
  { key: 'dispatched', stage: 'DISPATCHED', label: 'Dispatch' },
];

/**
 * The furthest step an order and style has reached, and since when.
 *
 * @param progress  { [key]: { first, last, pcs } } for the steps recorded
 * @returns {{ key, stage, since, pcs } | null}
 */
export function furthestStep(progress) {
  for (let i = DOWNSTREAM.length - 1; i >= 0; i -= 1) {
    const step = DOWNSTREAM[i];
    const p = progress?.[step.key];
    if (p) return { key: step.key, stage: step.stage, since: p.first, pcs: p.pcs };
  }
  return null;
}

/** Loss on a job work lot as a ratio Decimal, or null while it is not all back. */
export function lossRatio(sent, received, done) {
  if (!done || !D(sent).greaterThan(0)) return null;
  return D(sent).minus(D(received)).div(D(sent)).mul(100);
}

// ===========================================================================
//  LOADERS
// ===========================================================================

const GRN_SELECT = {
  id: true,
  grnNo: true,
  grnDate: true,
  vendorId: true,
  headerId: true,
  header: { select: { grnNo: true, grnDate: true } },
  vendor: { select: { vendorName: true } },
};

const ROLL_SELECT = {
  id: true,
  rollNo: true,
  dyeLot: true,
  fabricName: true,
  colorCode: true,
  uom: true,
  receivedQty: true,
  balanceQty: true,
  stage: true,
  isHeld: true,
  location: true,
  createdAt: true,
  inventoryItemId: true,
  inventoryItem: {
    select: {
      id: true, itemCode: true, description: true, itemCategory: true, subCategory: true,
      accessoriesItem: true, colorCode: true, uom: true,
    },
  },
  vendor: { select: { vendorName: true } },
  grn: { select: GRN_SELECT },
  parentRoll: { select: { rollNo: true, grn: { select: GRN_SELECT } } },
};

/** The GRN a roll came in on - its own, or its parent's for a remnant. */
const grnOf = (roll) => roll.grn ?? roll.parentRoll?.grn ?? null;
const vendorOf = (roll) => grnOf(roll)?.vendor?.vendorName ?? roll.vendor?.vendorName ?? null;
const fabricOf = (roll) => (roll.inventoryItem ? itemShortName(roll.inventoryItem) : roll.fabricName ?? null);
const lotOf = (roll) => [roll.rollNo, roll.dyeLot ? `lot ${roll.dyeLot}` : null].filter(Boolean).join(' · ');

/**
 * The GRN a roll is reported under - the receipt, all its lines together.
 * Rolls with no GRN (opening stock) are reported together by fabric.
 */
function receiptOf(roll) {
  const grn = grnOf(roll);
  if (!grn) return { key: `open:${roll.inventoryItemId ?? roll.fabricName ?? ''}`, grnNo: null, headerId: null, date: null };
  return {
    key: `grn:${grn.headerId ?? grn.id}`,
    grnNo: grn.header?.grnNo ?? grn.grnNo,
    headerId: grn.headerId ?? null,
    date: grn.header?.grnDate ?? grn.grnDate,
  };
}

/** `["a", "b", "c", "d"]` -> "a, b, c +1 more". */
function listText(values, max = 3) {
  const list = [...new Set([...values].filter(Boolean))];
  if (list.length === 0) return null;
  return list.slice(0, max).join(', ') + (list.length > max ? ` +${list.length - max} more` : '');
}

/**
 * Rolls gathered under one GRN row: the fabrics, colours and vendors they
 * bring, and which rolls (lots) they are.
 */
function newGroup(roll, extra) {
  const r = receiptOf(roll);
  return {
    grnNo: r.grnNo,
    headerId: r.headerId,
    receivedDate: r.date ?? roll.createdAt,
    uom: roll.uom,
    fabrics: new Set(),
    colours: new Set(),
    vendors: new Set(),
    rollIds: new Set(),
    ...extra,
  };
}
function addRoll(g, roll) {
  g.fabrics.add(fabricOf(roll));
  g.colours.add(roll.colorCode);
  g.vendors.add(vendorOf(roll));
  g.rollIds.add(roll.id);
  g.receivedDate = minDate(g.receivedDate, receiptOf(roll).date ?? roll.createdAt);
}
/** The columns every GRN-wise row starts with. */
const groupHead = (g) => ({
  grnNo: g.grnNo,
  drill: g.headerId,
  receivedDate: g.receivedDate,
  fabric: listText(g.fabrics),
  colorCode: listText(g.colours),
  lots: String(g.rollIds.size),
  vendor: listText(g.vendors),
  uom: g.uom,
});

/** Rolls the filters select: by GRN date and number, vendor, item, colour. */
async function loadRolls(q) {
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  const grnWhere = {
    ...(from || to ? { grnDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    ...(q.grnNo ? { grnNo: { contains: q.grnNo.trim(), mode: 'insensitive' } } : {}),
  };
  const and = [];
  if (Object.keys(grnWhere).length) {
    and.push({ OR: [{ grn: { is: grnWhere } }, { parentRoll: { is: { grn: { is: grnWhere } } } }] });
  }
  if (q.vendorId) {
    and.push({
      OR: [
        { grn: { is: { vendorId: q.vendorId } } },
        { parentRoll: { is: { grn: { is: { vendorId: q.vendorId } } } } },
        { grnId: null, parentRollId: null, vendorId: q.vendorId },
      ],
    });
  }
  return prisma.fabricRoll.findMany({
    where: {
      ...notDeleted,
      writtenOffAt: null,
      ...(q.itemId ? { inventoryItemId: q.itemId } : {}),
      ...(q.colorCode ? { colorCode: q.colorCode } : {}),
      ...(and.length ? { AND: and } : {}),
    },
    orderBy: [{ createdAt: 'desc' }],
    select: ROLL_SELECT,
  });
}

/**
 * Everything recorded against a set of rolls: ledger positions, fabric issues
 * (with what cutting made of them), job work and its returns, scrutinies.
 */
async function loadRollDocs(rollIds) {
  if (rollIds.length === 0) {
    return { ledger: [], issues: [], jobs: [], scrutinies: [] };
  }
  const [ledger, issues, jobs, scrutinies] = await Promise.all([
    prisma.stockLedger.groupBy({
      by: ['rollId', 'documentId', 'documentType', 'orderId', 'location'],
      where: { rollId: { in: rollIds } },
      _sum: { qtyIn: true, qtyOut: true },
      _max: { entryDate: true },
    }),
    prisma.fabricIssue.findMany({
      where: { ...LIVE_ISSUE, rollId: { in: rollIds } },
      orderBy: { issueDate: 'asc' },
      select: {
        id: true,
        issueNo: true,
        issueDate: true,
        purpose: true,
        rollId: true,
        fabricQtyIssued: true,
        uom: true,
        orderId: true,
        styleId: true,
        jobWorkId: true,
        issuedToName: true,
        order: { select: { orderNo: true } },
        style: { select: { styleNo: true } },
        cuttingChallanLine: { select: { challan: { select: { challanNo: true, containerNo: true } } } },
        cutPiecesReceipts: {
          where: notDeleted,
          select: { receiptNo: true, receiptDate: true, wastageQty: true, fabricDamageQty: true },
        },
        cutPiecesReceiptRolls: {
          select: {
            wastageQty: true,
            fabricDamageQty: true,
            receipt: { select: { receiptNo: true, receiptDate: true, deletedAt: true } },
          },
        },
        cuttingIssues: {
          where: notDeleted,
          select: { challanNo: true, issueDate: true, wastageQty: true, fabricDamageQty: true },
        },
      },
    }),
    prisma.dyeIssue.findMany({
      where: {
        ...LIVE_JOB,
        OR: [{ rollId: { in: rollIds } }, { rolls: { some: { rollId: { in: rollIds }, deletedAt: null } } }],
      },
      select: JOB_SELECT,
    }),
    prisma.fabricScrutiny.findMany({
      where: { ...notDeleted, rollId: { in: rollIds } },
      orderBy: { scrutinyDate: 'asc' },
      select: {
        id: true, scrutinyNo: true, scrutinyDate: true, decision: true, decidedAt: true,
        qtyAffected: true, uom: true, defectType: true, rollId: true, workflowState: true,
      },
    }),
  ]);
  return { ledger, issues, jobs, scrutinies };
}

const JOB_SELECT = {
  id: true,
  dyeIssueNo: true,
  issueDate: true,
  deliveryDate: true,
  process: true,
  status: true,
  workflowState: true,
  rollId: true,
  qty: true,
  issuedQty: true,
  receivedQty: true,
  expectedReturnQty: true,
  shrinkageTolerancePct: true,
  rate: true,
  uom: true,
  colourCode: true,
  vendorId: true,
  vendor: { select: { vendorName: true } },
  roll: { select: { id: true, rollNo: true, dyeLot: true, grn: { select: GRN_SELECT }, parentRoll: { select: { grn: { select: GRN_SELECT } } } } },
  rolls: {
    where: notDeleted,
    select: {
      rollId: true,
      qty: true,
      issuedQty: true,
      receivedQty: true,
      expectedReturnQty: true,
      roll: { select: { id: true, rollNo: true, dyeLot: true, grn: { select: GRN_SELECT }, parentRoll: { select: { grn: { select: GRN_SELECT } } } } },
    },
  },
  receipts: {
    where: notDeleted,
    select: {
      receiptNo: true,
      receiptDate: true,
      rollId: true,
      qtyReceived: true,
      scrutiny: { select: { id: true, decision: true, qtyAffected: true, deletedAt: true } },
    },
  },
};

const jobDone = (j) => j.status === 'COMPLETED' || j.workflowState === 'COMPLETED';

/**
 * A job work order as one line per roll it took: what went, what came back,
 * when, and what scrutiny rejected of it.
 */
export function jobLines(job) {
  const lines = job.rolls.length
    ? job.rolls.map((r) => ({
        roll: r.roll,
        rollId: r.rollId,
        sent: D(r.issuedQty).greaterThan(0) ? D(r.issuedQty) : D(r.qty),
        expected: D(r.expectedReturnQty),
      }))
    : [
        {
          roll: job.roll,
          rollId: job.rollId,
          sent: D(job.issuedQty).greaterThan(0) ? D(job.issuedQty) : D(job.qty),
          expected: D(job.expectedReturnQty),
        },
      ];
  const single = lines.length === 1;
  return lines.map((l) => {
    const receipts = job.receipts.filter((r) => single || r.rollId === l.rollId);
    const received = receipts.reduce((a, r) => a.plus(D(r.qtyReceived)), ZERO);
    const lastBack = receipts.reduce((a, r) => maxDate(a, r.receiptDate), null);
    const rejected = new Map();
    for (const r of receipts) {
      const s = r.scrutiny;
      if (s && !s.deletedAt && s.decision === 'REJECT') rejected.set(s.id, D(s.qtyAffected));
    }
    const done = jobDone(job) || (l.expected.greaterThan(0) && received.greaterThanOrEqualTo(l.expected));
    return {
      ...l,
      received,
      lastBack,
      receiptNos: receipts.map((r) => r.receiptNo),
      rejected: [...rejected.values()].reduce((a, v) => a.plus(v), ZERO),
      done,
    };
  });
}

/**
 * A job work order's rolls gathered by the GRN they came in on - one line per
 * GRN. The GRN's lot is all back only when every roll of it on the job is.
 */
export function jobGrnLines(job) {
  const groups = new Map();
  for (const l of jobLines(job)) {
    const r = l.roll ? receiptOf(l.roll) : { key: 'none', grnNo: null, headerId: null, date: null };
    const g = groups.get(r.key) ?? {
      key: r.key,
      grnNo: r.grnNo,
      grnDate: r.date,
      rolls: [],
      sent: ZERO,
      received: ZERO,
      rejected: ZERO,
      lastBack: null,
      done: true,
    };
    if (l.roll) g.rolls.push(l.roll);
    g.sent = g.sent.plus(l.sent);
    g.received = g.received.plus(l.received);
    g.rejected = g.rejected.plus(l.rejected);
    g.lastBack = maxDate(g.lastBack, l.lastBack);
    g.done = g.done && l.done;
    groups.set(r.key, g);
  }
  return [...groups.values()];
}

/**
 * How far each order and style has got downstream of cutting.
 *
 * @param pairs  `${orderId}|${styleId}` keys
 * @returns Map<pair, { [stepKey]: { first, last, pcs, rejected, docs: string[] } }>
 */
async function orderProgress(pairs) {
  const keys = [...new Set(pairs.filter((p) => p && !p.endsWith('|')))];
  if (keys.length === 0) return new Map();
  const orderIds = [...new Set(keys.map((k) => k.split('|')[0]))];
  const scope = { ...notDeleted, orderId: { in: orderIds } };

  const [cut, issued, stitched, ironed, qc, packed, dispatched] = await Promise.all([
    prisma.cutPiecesReceipt.findMany({
      where: scope,
      select: { orderId: true, styleId: true, receiptDate: true, pcsReceived: true, pcsRejected: true, receiptNo: true },
    }),
    prisma.cuttingIssue.findMany({
      where: { ...scope, status: { not: 'CANCELLED' }, postedAt: { not: null } },
      select: { orderId: true, styleId: true, issueDate: true, cuttingPcsIssued: true, cuttingPcsDamaged: true, challanNo: true },
    }),
    prisma.stitchingRecord.findMany({
      where: scope,
      select: { orderId: true, styleId: true, recordDate: true, actualStitched: true, unit: true },
    }),
    prisma.ironingEntry.findMany({
      where: scope,
      select: { orderId: true, styleId: true, entryDate: true, pcsIroned: true, pcsRejected: true },
    }),
    prisma.externalQcEntry.findMany({
      where: scope,
      select: { orderId: true, styleId: true, entryDate: true, pcsOffered: true, pcsRejected: true },
    }),
    prisma.packingEntry.findMany({
      where: scope,
      select: { orderId: true, styleId: true, packDate: true, pcsPacked: true, boxNo: true },
    }),
    prisma.dispatchLine.findMany({
      where: { orderId: { in: orderIds }, dispatch: { is: { ...notDeleted, status: { in: ['DISPATCHED', 'DELIVERED'] } } } },
      select: {
        orderId: true,
        styleId: true,
        pcs: true,
        dispatch: { select: { id: true, dispatchNo: true, dispatchDate: true, containerNo: true } },
      },
    }),
  ]);

  const out = new Map();
  const add = (step, r, date, pcs, rejected, doc) => {
    const key = `${r.orderId}|${r.styleId}`;
    if (!keys.includes(key)) return;
    const p = out.get(key) ?? {};
    const s = p[step] ?? { first: null, last: null, pcs: ZERO, rejected: ZERO, docs: [] };
    s.first = minDate(s.first, date);
    s.last = maxDate(s.last, date);
    s.pcs = s.pcs.plus(D(pcs));
    s.rejected = s.rejected.plus(D(rejected));
    if (doc && !s.docs.includes(doc)) s.docs.push(doc);
    p[step] = s;
    out.set(key, p);
  };
  for (const r of cut) add('cut', r, r.receiptDate, r.pcsReceived, r.pcsRejected, r.receiptNo);
  for (const r of issued) add('issued', r, r.issueDate, r.cuttingPcsIssued, r.cuttingPcsDamaged, r.challanNo);
  for (const r of stitched) add('stitched', r, r.recordDate, r.actualStitched, 0, r.unit);
  for (const r of ironed) add('ironed', r, r.entryDate, r.pcsIroned, r.pcsRejected, null);
  for (const r of qc) add('qc', r, r.entryDate, r.pcsOffered, r.pcsRejected, null);
  for (const r of packed) add('packed', r, r.packDate, r.pcsPacked, 0, r.boxNo ? `Box ${r.boxNo}` : null);
  for (const r of dispatched) {
    add('dispatched', r, r.dispatch.dispatchDate, r.pcs, 0, r.dispatch.dispatchNo);
  }
  return out;
}

/** Ledger groups of one roll, indexed for the questions the reports ask. */
function rollPositions(roll, ledger) {
  const mine = ledger.filter((g) => g.rollId === roll.id);
  if (mine.length === 0) {
    // Loaded from the workbook with no ledger: its balance, where it says it is.
    const qty = D(roll.balanceQty);
    return {
      holdings: qty.greaterThan(0)
        ? [{ location: roll.location ?? LOCATION.MAIN_STORE, qty, since: roll.createdAt }]
        : [],
      consumedByOrder: new Map(),
    };
  }

  const byLocation = new Map();
  for (const g of mine) {
    const h = byLocation.get(g.location) ?? { location: g.location, qty: ZERO, since: null };
    h.qty = h.qty.plus(D(g._sum.qtyIn)).minus(D(g._sum.qtyOut));
    if (D(g._sum.qtyIn).greaterThan(0)) h.since = maxDate(h.since, g._max.entryDate);
    byLocation.set(g.location, h);
  }

  // Consumption: a cutting document's net for this roll, by the order it was for.
  const byDoc = new Map();
  for (const g of mine) {
    if (g.documentType !== 'CUT_PIECES_RECEIPT' && g.documentType !== 'CUTTING_ISSUE') continue;
    const d = byDoc.get(g.documentId) ?? { net: ZERO, orderId: null, date: null };
    d.net = d.net.plus(D(g._sum.qtyIn)).minus(D(g._sum.qtyOut));
    d.orderId = d.orderId ?? g.orderId;
    d.date = maxDate(d.date, g._max.entryDate);
    byDoc.set(g.documentId, d);
  }
  const consumedByOrder = new Map();
  for (const d of byDoc.values()) {
    if (!d.net.lessThan(0)) continue;
    const c = consumedByOrder.get(d.orderId ?? '') ?? { qty: ZERO, date: null };
    c.qty = c.qty.minus(d.net);
    c.date = maxDate(c.date, d.date);
    consumedByOrder.set(d.orderId ?? '', c);
  }

  return {
    holdings: [...byLocation.values()].filter((h) => h.qty.greaterThan(0)),
    consumedByOrder,
  };
}

// ===========================================================================
//  FABRIC STAGE-WISE
// ===========================================================================

async function fabricStageWise(q) {
  const rolls = await loadRolls(q);
  const docs = await loadRollDocs(rolls.map((r) => r.id));
  const now = today();

  // The open job work each roll is out on, for its due date.
  const openJobOf = new Map();
  for (const j of docs.jobs) {
    for (const l of jobLines(j)) {
      if (l.done || !l.rollId) continue;
      const prev = openJobOf.get(l.rollId);
      if (!prev || new Date(j.issueDate) > new Date(prev.issueDate)) openJobOf.set(l.rollId, j);
    }
  }
  const lastScrutinyOf = new Map();
  for (const s of docs.scrutinies) lastScrutinyOf.set(s.rollId, s);

  // The style each roll was cut for, per order.
  const styleOf = new Map();
  for (const fi of docs.issues) {
    if (CONSUMING.has(fi.purpose)) styleOf.set(`${fi.rollId}|${fi.orderId}`, fi);
  }

  const positions = new Map(rolls.map((r) => [r.id, rollPositions(r, docs.ledger)]));
  const pairs = [];
  for (const r of rolls) {
    for (const orderId of positions.get(r.id).consumedByOrder.keys()) {
      const fi = styleOf.get(`${r.id}|${orderId}`);
      if (fi) pairs.push(`${orderId}|${fi.styleId}`);
    }
  }
  const progress = await orderProgress(pairs);

  // Where each lot is, lot by lot - then gathered GRN by GRN.
  const lots = [];
  for (const roll of rolls) {
    const pos = positions.get(roll.id);

    for (const h of pos.holdings) {
      const stage = holdingStage(h.location, roll);
      let since = h.since;
      let due = null;
      if (stage === 'DYEING' || stage === 'PRINTING' || stage === 'JOB_WORK') {
        const job = openJobOf.get(roll.id);
        if (job) {
          since = job.issueDate;
          due = job.deliveryDate;
        }
      }
      if (stage === 'ON_HOLD') since = lastScrutinyOf.get(roll.id)?.scrutinyDate ?? since;
      const days = daysSince(since, now);
      lots.push({
        roll,
        orderNo: null,
        stage,
        qty: D(h.qty),
        pcs: null,
        since,
        days,
        dueDate: due,
        status: trackStatus(stage, days, due, now),
      });
    }

    for (const [orderId, c] of pos.consumedByOrder) {
      const fi = styleOf.get(`${roll.id}|${orderId}`);
      const step = fi ? furthestStep(progress.get(`${orderId}|${fi.styleId}`)) : null;
      const stage = step?.stage ?? 'CUTTING';
      const since = step?.since ?? c.date;
      const days = daysSince(since, now);
      lots.push({
        roll,
        orderNo: [fi?.order?.orderNo, fi?.style?.styleNo].filter(Boolean).join(' / ') || null,
        stage,
        qty: D(c.qty),
        pcs: step ? D(step.pcs) : null,
        since,
        days,
        dueDate: null,
        status: trackStatus(stage, days, null, now),
      });
    }
  }

  const matching = lots.filter(
    (l) => (!q.fabricStage || l.stage === q.fabricStage) && (!q.trackStatus || l.status === q.trackStatus),
  );

  // One row per GRN, stage and order: the oldest lot sets the days, the
  // worst lot the status.
  const WORST = ['DELAYED', 'ON_HOLD', 'ON_TRACK', 'COMPLETED'];
  const groups = new Map();
  for (const l of matching) {
    const key = `${receiptOf(l.roll).key}|${l.stage}|${l.orderNo ?? ''}`;
    const g =
      groups.get(key) ??
      newGroup(l.roll, {
        id: key, orderNo: l.orderNo, stage: l.stage, qty: ZERO, pcs: null,
        since: null, days: null, dueDate: null, status: 'COMPLETED', delayed: new Set(),
      });
    addRoll(g, l.roll);
    g.qty = g.qty.plus(l.qty);
    // Pieces are the whole order and style's, the same for every lot of it.
    if (l.pcs) g.pcs = g.pcs && g.pcs.greaterThan(l.pcs) ? g.pcs : l.pcs;
    g.since = minDate(g.since, l.since);
    if (l.days != null) g.days = Math.max(g.days ?? 0, l.days);
    g.dueDate = minDate(g.dueDate, l.dueDate);
    if (WORST.indexOf(l.status) < WORST.indexOf(g.status)) g.status = l.status;
    if (l.status === 'DELAYED') g.delayed.add(l.roll.id);
    groups.set(key, g);
  }

  const rows = [...groups.values()]
    .sort(
      (a, b) =>
        STAGE_RANK[a.stage] - STAGE_RANK[b.stage] ||
        (b.days ?? 0) - (a.days ?? 0) ||
        (a.grnNo ?? '').localeCompare(b.grnNo ?? ''),
    )
    .slice(0, q.limit)
    .map((g) => ({
      ...groupHead(g),
      id: g.id,
      route: g.headerId ? null : `/inventory/rolls/${[...g.rollIds][0]}`,
      orderNo: g.orderNo,
      stageCode: g.stage,
      stageLabel: STAGE[g.stage].label,
      qty: q4(g.qty),
      pcs: g.pcs ? q0(g.pcs) : null,
      since: g.since,
      days: g.days == null ? null : String(g.days),
      delayedLots: g.delayed.size ? String(g.delayed.size) : null,
      dueDate: g.dueDate,
      nextStage: STAGE[g.stage].next,
      status: g.status,
      alert: g.status === 'DELAYED' ? 'bad' : g.status === 'ON_HOLD' ? 'warn' : null,
    }));

  const lotCount = (list) => new Set(list.map((l) => l.roll.id)).size;
  const perStage = FABRIC_STAGES.map((s) => ({ s, list: matching.filter((l) => l.stage === s.code) })).filter(
    (x) => x.list.length > 0,
  );
  return {
    rows,
    charts: [
      {
        key: 'pipeline',
        title: 'Lots at each stage',
        unit: 'lots',
        bars: perStage.map(({ s, list }) => {
          const delayed = lotCount(list.filter((l) => l.status === 'DELAYED'));
          return {
            label: s.label,
            value: String(lotCount(list)),
            display: String(lotCount(list)),
            sub: delayed ? `${delayed} delayed` : undefined,
            tone: delayed ? 'bad' : undefined,
          };
        }),
      },
    ],
    totals: {
      grns: new Set(matching.map((l) => receiptOf(l.roll).key)).size,
      lots: lotCount(matching),
      delayed: lotCount(matching.filter((l) => l.status === 'DELAYED')),
      onHold: lotCount(matching.filter((l) => l.status === 'ON_HOLD')),
      atJobWorker: lotCount(matching.filter((l) => ['DYEING', 'PRINTING', 'JOB_WORK'].includes(l.stage))),
      dispatched: lotCount(matching.filter((l) => l.stage === 'DISPATCHED')),
    },
  };
}

// ===========================================================================
//  GRN AUDIT TRAIL
// ===========================================================================
//
//  One row per GRN (the receipt, all its fabric lines together). Opening a
//  row - `grnTrail(headerId)` - shows what came in on it and its trail in
//  short: one step per stage, with the dates, quantity and loss.

/** The most GRN lines one run follows. */
const MAX_GRNS = 300;

const TRAIL_LINE_SELECT = {
  id: true,
  headerId: true,
  lineNo: true,
  grnNo: true,
  grnDate: true,
  billNo: true,
  invoiceNo: true,
  item: true,
  uom: true,
  receivingQty: true,
  category: true,
  header: {
    select: {
      id: true, grnNo: true, grnDate: true, billNo: true, billDate: true, invoiceNo: true, location: true,
      vendor: { select: { vendorName: true } },
    },
  },
  vendor: { select: { vendorName: true } },
  inventoryItem: { select: { itemCategory: true, subCategory: true, accessoriesItem: true, description: true } },
  rolls: {
    select: { id: true, rollNo: true, dyeLot: true, colorCode: true, receivedQty: true, balanceQty: true, uom: true },
  },
  reversals: {
    where: notDeleted,
    select: { id: true, reversalNo: true, reversalDate: true, reversedQty: true, workflowState: true },
  },
};

const lineFabric = (g) => (g.inventoryItem ? itemShortName(g.inventoryItem) : g.item);

/**
 * Every stage event of each GRN, by GRN header.
 *
 * @param lines  GRN lines (TRAIL_LINE_SELECT)
 * @returns Map<headerId, { entries, orders, dispatchedOn, dispatchNos }>
 */
async function traceGrns(lines) {
  const headerOfRoll = new Map();
  for (const g of lines) for (const r of g.rolls) headerOfRoll.set(r.id, g.headerId);
  const direct = [...headerOfRoll.keys()];
  const remnants = direct.length
    ? await prisma.fabricRoll.findMany({ where: { parentRollId: { in: direct } }, select: { id: true, parentRollId: true } })
    : [];
  for (const r of remnants) headerOfRoll.set(r.id, headerOfRoll.get(r.parentRollId));

  const docs = await loadRollDocs([...headerOfRoll.keys()]);
  const pairs = docs.issues.filter((fi) => CONSUMING.has(fi.purpose)).map((fi) => `${fi.orderId}|${fi.styleId}`);
  const progress = await orderProgress(pairs);

  const byHeader = new Map();
  for (const g of lines) byHeader.set(g.headerId, [...(byHeader.get(g.headerId) ?? []), g]);

  const out = new Map();
  for (const [headerId, group] of byHeader) {
    const rollIds = new Set([...headerOfRoll.entries()].filter(([, id]) => id === headerId).map(([rid]) => rid));
    out.set(headerId, { ...trailOf(group, rollIds, docs, progress), rollIds: [...rollIds] });
  }
  return out;
}

/** One GRN's stage events - received, reversals, job work, scrutiny, cutting, then the pieces. */
function trailOf(lines, rollIds, docs, progress) {
  const issues = docs.issues.filter((fi) => rollIds.has(fi.rollId));
  const jobs = docs.jobs
    .map((j) => ({ job: j, lines: jobLines(j).filter((l) => rollIds.has(l.rollId)) }))
    .filter((x) => x.lines.length > 0);
  const scrutinies = docs.scrutinies.filter((s) => rollIds.has(s.rollId));

  // The orders and styles this GRN's cloth was cut for, and how far each got.
  const cutFor = new Map();
  for (const fi of issues) {
    if (!CONSUMING.has(fi.purpose)) continue;
    const orderNo = fi.order?.orderNo ?? '-';
    const styleNo = fi.style?.styleNo ?? '-';
    cutFor.set(`${fi.orderId}|${fi.styleId}`, { orderNo, styleNo, label: `${orderNo} / ${styleNo}` });
  }
  let dispatchedOn = null;
  const dispatchNos = new Set();
  for (const key of cutFor.keys()) {
    const d = progress.get(key)?.dispatched;
    if (!d) continue;
    dispatchedOn = maxDate(dispatchedOn, d.last);
    d.docs.forEach((n) => dispatchNos.add(n));
  }

  const entries = [];
  const firstOut = jobs.reduce((a, x) => minDate(a, x.job.issueDate), issues.reduce((a, fi) => minDate(a, fi.issueDate), null));

  for (const g of lines) {
    entries.push({
      seq: 0,
      stage: 'Received',
      entryDate: g.grnDate,
      exitDate: firstOut,
      qty: D(g.receivingQty),
      loss: null,
      uom: g.uom,
      doc: g.grnNo,
    });
    for (const r of g.reversals) {
      entries.push({
        seq: 1,
        stage: 'GRN reversal',
        entryDate: r.reversalDate,
        exitDate: r.reversalDate,
        qty: D(r.reversedQty),
        loss: D(r.reversedQty),
        uom: g.uom,
        doc: r.reversalNo,
      });
    }
  }

  for (const { job, lines: jl } of jobs) {
    const sent = jl.reduce((a, l) => a.plus(l.sent), ZERO);
    const back = jl.reduce((a, l) => a.plus(l.received), ZERO);
    const done = jl.every((l) => l.done);
    entries.push({
      seq: 2,
      stage: PROCESS_LABEL[job.process] ?? job.process,
      // Job by job: each job work is its own step, not merged by process.
      job: job.dyeIssueNo,
      entryDate: job.issueDate,
      exitDate: done ? jl.reduce((a, l) => maxDate(a, l.lastBack), null) : null,
      qty: sent,
      loss: done ? sent.minus(back) : null,
      uom: job.uom,
      doc: job.dyeIssueNo,
    });
  }

  for (const s of scrutinies) {
    entries.push({
      seq: 3,
      stage: 'Fabric scrutiny',
      entryDate: s.scrutinyDate,
      exitDate: s.decidedAt ? istIsoDate(s.decidedAt) : null,
      qty: D(s.qtyAffected),
      loss: s.decision === 'REJECT' ? D(s.qtyAffected) : null,
      uom: s.uom,
      doc: s.scrutinyNo,
    });
  }

  for (const fi of issues) {
    if (fi.jobWorkId) continue; // the job work entry above is this issue
    const receipts = [
      ...fi.cutPiecesReceipts,
      ...fi.cutPiecesReceiptRolls.filter((r) => !r.receipt.deletedAt).map((r) => ({ ...r, ...r.receipt })),
    ];
    const fromReceipts = receipts.length > 0;
    const measured = fromReceipts ? receipts : fi.cuttingIssues;
    const waste = measured.reduce((a, r) => a.plus(D(r.wastageQty)).plus(D(r.fabricDamageQty)), ZERO);
    const exit = (fromReceipts ? receipts.map((r) => r.receiptDate) : fi.cuttingIssues.map((c) => c.issueDate)).reduce(
      (a, d) => maxDate(a, d),
      null,
    );
    const cutting = fi.purpose === 'CUTTING';
    entries.push({
      // From cutting on, the cloth belongs to one order and style.
      pair: CONSUMING.has(fi.purpose) ? `${fi.orderId}|${fi.styleId}` : null,
      seq: cutting ? 4 : 2,
      stage: cutting ? 'Cutting' : `Issued for ${String(fi.purpose).toLowerCase()}`,
      entryDate: fi.issueDate,
      exitDate: exit,
      qty: D(fi.fabricQtyIssued),
      loss: cutting && measured.length ? waste : null,
      uom: fi.uom,
      doc: fi.issueNo,
    });
  }

  // After cutting: the order and style's pieces, step by step.
  for (const key of cutFor.keys()) {
    const p = progress.get(key) ?? {};
    const reached = DOWNSTREAM.filter((s) => s.key !== 'cut' && p[s.key]);
    reached.forEach((s, i) => {
      const step = p[s.key];
      const later = i < reached.length - 1;
      entries.push({
        pair: key,
        seq: 5 + DOWNSTREAM.indexOf(s),
        stage: s.label,
        entryDate: step.first,
        exitDate: later || s.key === 'dispatched' ? step.last : null,
        qty: step.pcs,
        loss: step.rejected.greaterThan(0) ? step.rejected : null,
        uom: 'Pcs',
        doc: step.docs[0] ?? null,
      });
    });
  }

  return {
    entries,
    orders: [...cutFor.values()].map((o) => o.label),
    styles: [...cutFor.entries()].map(([key, o]) => ({ key, ...o })),
    dispatchedOn,
    dispatchNos: [...dispatchNos],
  };
}

/**
 * The trail in short: one step per stage (and unit), in pipeline order - the
 * first date in, the last date out (none while any of it is still there), the
 * quantity, the loss, and how many documents make it up.
 */
export function shortTrail(entries) {
  const steps = new Map();
  for (const e of entries) {
    const key = `${e.stage}|${e.uom}|${e.job ?? ''}`;
    const s = steps.get(key) ?? {
      seq: e.seq, stage: e.stage, job: e.job ?? null, uom: e.uom, from: null, to: null, open: false,
      qty: ZERO, loss: null, docs: [],
    };
    s.seq = Math.min(s.seq, e.seq);
    s.from = minDate(s.from, e.entryDate);
    if (e.exitDate) s.to = maxDate(s.to, e.exitDate);
    else s.open = true;
    s.qty = s.qty.plus(D(e.qty ?? 0));
    if (e.loss != null) s.loss = (s.loss ?? ZERO).plus(D(e.loss));
    if (e.doc && !s.docs.includes(e.doc)) s.docs.push(e.doc);
    steps.set(key, s);
  }
  return [...steps.values()]
    .sort((a, b) => a.seq - b.seq || new Date(a.from) - new Date(b.from))
    .map((s) => {
      const fmt = s.uom === 'Pcs' ? q0 : q4;
      return {
        stage: s.stage,
        job: s.job,
        from: s.from,
        to: s.open ? null : s.to,
        qty: fmt(s.qty),
        loss: s.loss && s.loss.greaterThan(0) ? fmt(s.loss) : null,
        uom: s.uom,
        documents: s.docs.length,
        reference: s.docs.length ? s.docs[0] + (s.docs.length > 1 ? ` +${s.docs.length - 1}` : '') : null,
      };
    });
}

/** What a GRN's short trail adds up to, for its one row on the report. */
function summarise(steps) {
  const fabric = steps.filter((s) => s.uom !== 'Pcs' && s.loss != null);
  const pieces = steps.filter((s) => s.uom === 'Pcs' && s.loss != null);
  const sum = (list) => list.reduce((a, s) => a.plus(D(s.loss)), ZERO);
  return {
    currentStage: steps.at(-1)?.stage ?? null,
    lastMovement: steps.reduce((a, s) => maxDate(a, s.to ?? s.from), null),
    fabricLoss: fabric.length ? q4(sum(fabric)) : null,
    pcsRejected: pieces.length ? q0(sum(pieces)) : null,
  };
}

/** The GRN headers a GRN number filter names: exactly, when one is typed in full. */
async function headersNamed(wanted) {
  const by = (m) => ({ ...notDeleted, OR: [{ grnNo: m }, { header: { is: { grnNo: m } } }] });
  const exact = { equals: wanted, mode: 'insensitive' };
  const hits = await prisma.grn.findMany({ where: by(exact), select: { headerId: true } });
  const found = hits.length
    ? hits
    : await prisma.grn.findMany({ where: by({ contains: wanted, mode: 'insensitive' }), select: { headerId: true } });
  return [...new Set(found.map((h) => h.headerId))];
}

async function grnAuditTrail(q) {
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  // A GRN number typed in full - or clicked on another report - is that GRN,
  // not every GRN containing it (GRN-036 is not GRN-036/2). Part of one searches.
  const wanted = q.grnNo?.trim();
  const headerIds = wanted ? await headersNamed(wanted) : null;

  const lines = await prisma.grn.findMany({
    where: {
      ...notDeleted,
      category: 'FABRIC',
      ...(headerIds ? { headerId: { in: headerIds } } : {}),
      // Receipts are tracked by the vendor's invoice number: part of one finds it.
      ...(q.invoiceNo?.trim()
        ? { invoiceNo: { contains: q.invoiceNo.trim(), mode: 'insensitive' } }
        : {}),
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      ...(q.itemId ? { inventoryItemId: q.itemId } : {}),
      ...(from || to ? { grnDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    },
    orderBy: [{ grnDate: 'desc' }, { grnNo: 'desc' }],
    take: MAX_GRNS,
    select: TRAIL_LINE_SELECT,
  });
  const traced = await traceGrns(lines);

  const byHeader = new Map();
  for (const g of lines) byHeader.set(g.headerId, [...(byHeader.get(g.headerId) ?? []), g]);

  const rows = [];
  for (const [headerId, group] of byHeader) {
    const t = traced.get(headerId);
    const steps = shortTrail(t.entries);
    const head = group[0].header;
    const uoms = new Set(group.map((g) => g.uom));
    rows.push({
      id: headerId,
      drill: headerId,
      grnNo: head?.grnNo ?? group[0].grnNo,
      invoiceNo: head?.invoiceNo ?? group[0].invoiceNo ?? null,
      receivedDate: head?.grnDate ?? group[0].grnDate,
      vendor: head?.vendor?.vendorName ?? group[0].vendor?.vendorName ?? null,
      fabric: listText(group.map(lineFabric)),
      rolls: String(group.reduce((n, g) => n + g.rolls.length, 0)),
      qtyReceived: uoms.size === 1 ? q4(group.reduce((a, g) => a.plus(D(g.receivingQty)), ZERO)) : null,
      uom: uoms.size === 1 ? [...uoms][0] : 'Mixed',
      ...summarise(steps),
      orders: listText(t.orders),
      dispatchedDate: t.dispatchedOn,
      dispatchNos: listText(t.dispatchNos),
    });
  }

  const capped = rows.slice(0, q.limit);
  return {
    rows: capped,
    totals: {
      grns: capped.length,
      rolls: capped.reduce((n, r) => n + Number(r.rolls), 0),
      withLoss: capped.filter((r) => D(r.fabricLoss ?? 0).greaterThan(0) || D(r.pcsRejected ?? 0).greaterThan(0)).length,
      dispatched: capped.filter((r) => r.dispatchedDate).length,
    },
  };
}

/**
 * One GRN, opened from its row: what came in on it - each line, and its rolls
 * by colour and lot - and the trail in short.
 *
 * @param {string} headerId
 * @param {{ withIssues?: boolean }} [opts]  withIssues: also the Fabric Issue
 *   Register rows for this GRN's rolls - only for a caller who may view it.
 */
export async function grnTrail(headerId, { withIssues = false } = {}) {
  const lines = await prisma.grn.findMany({
    where: { ...notDeleted, headerId },
    orderBy: { lineNo: 'asc' },
    select: TRAIL_LINE_SELECT,
  });
  if (lines.length === 0) throw ApiError.notFound('GRN');
  // Every line came in; the trail follows the fabric.
  const fabric = lines.filter((g) => g.category === 'FABRIC' || g.rolls.length > 0);
  const t = fabric.length
    ? (await traceGrns(fabric)).get(headerId)
    : { entries: [], orders: [], styles: [], dispatchedOn: null, dispatchNos: [], rollIds: [] };
  const issueRegister = withIssues ? await issueRegisterOfRolls(t.rollIds) : null;
  const head = lines[0].header;

  const received = [];
  for (const g of lines) {
    const lots = new Map();
    for (const r of g.rolls) {
      const key = `${r.colorCode ?? ''}|${r.dyeLot ?? ''}|${r.uom}`;
      const l = lots.get(key) ?? { colour: r.colorCode, lot: r.dyeLot, uom: r.uom, rolls: 0, qty: ZERO, balance: ZERO };
      l.rolls += 1;
      l.qty = l.qty.plus(D(r.receivedQty));
      l.balance = l.balance.plus(D(r.balanceQty));
      lots.set(key, l);
    }
    received.push({
      id: g.id,
      grnNo: g.grnNo,
      item: lineFabric(g),
      qty: q4(g.receivingQty),
      uom: g.uom,
      rolls: g.rolls.length,
      lots: [...lots.values()].map((l) => ({ ...l, qty: q4(l.qty), balance: q4(l.balance) })),
    });
  }

  return {
    grn: {
      id: headerId,
      lineId: lines[0].id,
      grnNo: head?.grnNo ?? lines[0].grnNo,
      grnDate: head?.grnDate ?? lines[0].grnDate,
      vendor: head?.vendor?.vendorName ?? lines[0].vendor?.vendorName ?? null,
      billNo: head?.billNo ?? lines[0].billNo,
      billDate: head?.billDate ?? null,
      invoiceNo: head?.invoiceNo ?? lines[0].invoiceNo ?? null,
      location: head?.location ?? null,
    },
    received,
    trail: shortTrail(t.entries),
    /** Before cutting: the cloth as a whole - received, job work, scrutiny. */
    fabricTrail: shortTrail(t.entries.filter((e) => !e.pair)),
    /** From cutting on, style by style (and the order it was cut for). */
    styleTrails: t.styles
      .map((st) => ({
        orderNo: st.orderNo,
        styleNo: st.styleNo,
        trail: shortTrail(t.entries.filter((e) => e.pair === st.key)),
      }))
      .sort((a, b) => a.styleNo.localeCompare(b.styleNo) || a.orderNo.localeCompare(b.orderNo)),
    orders: t.orders,
    dispatchedDate: t.dispatchedOn,
    dispatchNos: t.dispatchNos,
    /** Fabric Issue Register rows for this GRN's rolls; null when not allowed. */
    issueRegister: issueRegister?.rows ?? null,
  };
}

// ===========================================================================
//  DYEING LEDGER - VENDOR-WISE
// ===========================================================================

async function dyeingLedger(q) {
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  const jobs = await prisma.dyeIssue.findMany({
    where: {
      ...LIVE_JOB,
      workflowState: { notIn: ['DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'RECTIFICATION', 'RESUBMITTED', 'REJECTED', 'CANCELLED'] },
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      ...(q.process ? { process: q.process } : {}),
      ...(q.colorCode ? { colourCode: q.colorCode } : {}),
      ...(from || to ? { issueDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    },
    orderBy: [{ issueDate: 'desc' }, { dyeIssueNo: 'desc' }],
    select: JOB_SELECT,
  });

  const now = today();
  const { judge, newPunctuality, punctualityFigures, daysBetween } = punctuality;
  const wantGrn = q.grnNo?.trim().toUpperCase() || null;

  // Vendor-level figures first: they sit on every one of the vendor's rows.
  // One line per GRN on each job work order.
  const vendors = new Map();
  const lines = [];
  for (const j of jobs) {
    const gl = jobGrnLines(j).filter((g) => !wantGrn || (g.grnNo ?? '').toUpperCase().includes(wantGrn));
    if (gl.length === 0) continue;
    const v = vendors.get(j.vendorId) ?? {
      name: j.vendor?.vendorName ?? '-',
      punctuality: newPunctuality(),
      turnaround: [],
      sent: ZERO,
      back: ZERO,
      cost: ZERO,
      lots: 0,
    };
    const lastBack = gl.reduce((a, g) => maxDate(a, g.lastBack), null);
    const done = jobDone(j);
    if (!done || lastBack) judge(v.punctuality, j.deliveryDate, done ? lastBack : null, now);
    for (const g of gl) {
      const turnaround = g.done && g.lastBack ? daysBetween(j.issueDate, g.lastBack) : null;
      if (turnaround != null) v.turnaround.push(turnaround);
      if (g.done) {
        v.sent = v.sent.plus(g.sent);
        v.back = v.back.plus(g.received);
      }
      v.cost = v.cost.plus(g.sent.mul(D(j.rate)));
      v.lots += g.rolls.length;
      lines.push({ job: j, line: g, turnaround });
    }
    vendors.set(j.vendorId, v);
  }
  // GRN by GRN, newest first; a GRN's job work orders together.
  const time = (d) => (d ? new Date(d).getTime() : -Infinity);
  lines.sort(
    (a, b) =>
      time(b.line.grnDate) - time(a.line.grnDate) ||
      (b.line.grnNo ?? '').localeCompare(a.line.grnNo ?? '') ||
      time(b.job.issueDate) - time(a.job.issueDate),
  );
  for (const v of vendors.values()) {
    v.figures = punctualityFigures(v.punctuality);
    v.avgTurnaround = v.turnaround.length
      ? (v.turnaround.reduce((a, n) => a + n, 0) / v.turnaround.length).toFixed(1)
      : null;
    v.loss = lossRatio(v.sent, v.back, true);
  }

  const rows = lines.slice(0, q.limit).map(({ job: j, line: l, turnaround }) => {
    const v = vendors.get(j.vendorId);
    const loss = lossRatio(l.sent, l.received, l.done);
    const allowed = D(j.shrinkageTolerancePct).mul(100);
    let status = 'PENDING';
    if (j.deliveryDate) {
      if (l.done && l.lastBack) status = daysBetween(j.deliveryDate, l.lastBack) <= 0 ? 'ON_TIME' : 'LATE';
      else if (now > new Date(j.deliveryDate)) status = 'OVERDUE';
    } else if (l.done) status = 'COMPLETED';
    return {
      id: `${j.id}|${l.key}`,
      route: `/job-works/${j.id}`,
      grnNo: l.grnNo,
      grnDate: l.grnDate,
      vendor: v.name,
      process: PROCESS_LABEL[j.process] ?? j.process,
      jobNo: j.dyeIssueNo,
      lots: String(l.rolls.length),
      lot: listText(l.rolls.map(lotOf)),
      colorCode: j.colourCode,
      sentQty: q4(l.sent),
      receivedQty: q4(l.received),
      uom: j.uom,
      lossPct: pctText(loss),
      allowedPct: pctText(allowed),
      lossFlag: loss != null && loss.greaterThan(allowed) ? 'OVER_ALLOWANCE' : null,
      dateSent: j.issueDate,
      dueDate: j.deliveryDate,
      dateReceived: l.lastBack,
      turnaroundDays: turnaround == null ? null : String(turnaround),
      vendorAvgTurnaround: v.avgTurnaround,
      rate: q4(j.rate),
      cost: m2(l.sent.mul(D(j.rate))),
      rejectedQty: l.rejected.greaterThan(0) ? q4(l.rejected) : null,
      vendorOnTimePct: v.figures.onTimePct,
      status,
      alert:
        status === 'OVERDUE' ? 'bad' : status === 'LATE' || (loss != null && loss.greaterThan(allowed)) ? 'warn' : null,
    };
  });

  const ranked = [...vendors.values()];
  const charts = [
    {
      key: 'loss',
      title: 'Loss by vendor',
      unit: '%',
      bars: ranked
        .filter((v) => v.loss != null)
        .sort((a, b) => b.loss.comparedTo(a.loss))
        .slice(0, 15)
        .map((v) => ({
          label: v.name,
          value: v.loss.toDecimalPlaces(1).toFixed(1),
          display: pctText(v.loss),
          sub: `${v.lots} lot(s)${v.avgTurnaround ? ` · ${v.avgTurnaround} days on average` : ''}`,
        })),
    },
    {
      key: 'on-time',
      title: 'On time by vendor',
      unit: '%',
      max: 100,
      bars: ranked
        .filter((v) => v.figures.onTimeRatio != null)
        .sort((a, b) => a.figures.onTimeRatio.comparedTo(b.figures.onTimeRatio))
        .slice(0, 15)
        .map((v) => ({
          label: v.name,
          value: v.figures.onTimeRatio.toDecimalPlaces(1).toFixed(1),
          display: v.figures.onTimePct,
          sub: `${v.figures.onTimeCount} of ${v.figures.dueCount} jobs on time`,
          tone: v.figures.onTimeRatio.lessThan(80) ? 'bad' : undefined,
        })),
    },
  ];

  const all = newPunctuality();
  for (const v of vendors.values()) {
    for (const k of Object.keys(all)) {
      all[k] = k === 'worstDaysLate' ? Math.max(all[k], v.punctuality[k]) : all[k] + v.punctuality[k];
    }
  }
  const sent = ranked.reduce((a, v) => a.plus(v.sent), ZERO);
  const back = ranked.reduce((a, v) => a.plus(v.back), ZERO);
  return {
    rows,
    charts,
    totals: {
      grns: new Set(lines.map((x) => x.line.key)).size,
      lots: lines.reduce((a, x) => a + x.line.rolls.length, 0),
      vendors: vendors.size,
      lossPct: pctText(lossRatio(sent, back, true)) ?? '-',
      onTimePct: punctualityFigures(all).onTimePct ?? '-',
      overdue: rows.filter((r) => r.status === 'OVERDUE').length,
      cost: m2(ranked.reduce((a, v) => a.plus(v.cost), ZERO)),
    },
  };
}

// ===========================================================================
//  FABRIC MAPPING - CONTAINER & ORDER-WISE
// ===========================================================================

async function fabricMapping(q) {
  const rolls = await loadRolls(q);
  const docs = await loadRollDocs(rolls.map((r) => r.id));
  const containerOf = await loadContainerOf();

  const pairs = docs.issues.filter((fi) => CONSUMING.has(fi.purpose)).map((fi) => `${fi.orderId}|${fi.styleId}`);
  const orderIds = [...new Set(pairs.map((p) => p.split('|')[0]))];
  const lines = orderIds.length
    ? await prisma.dispatchLine.findMany({
        where: { orderId: { in: orderIds }, dispatch: { is: notDeleted } },
        select: {
          orderId: true,
          styleId: true,
          pcs: true,
          dispatch: { select: { id: true, dispatchNo: true, dispatchDate: true, status: true, containerNo: true } },
        },
      })
    : [];

  // Lot by lot first - what each roll was cut for, and what of it is unmapped.
  const lots = [];
  for (const roll of rolls) {
    // What this roll was cut for, by order and style.
    const allocations = new Map();
    for (const fi of docs.issues) {
      if (fi.rollId !== roll.id || !CONSUMING.has(fi.purpose)) continue;
      const key = `${fi.orderId}|${fi.styleId}`;
      const a = allocations.get(key) ?? {
        orderId: fi.orderId,
        styleId: fi.styleId,
        label: `${fi.order?.orderNo ?? '-'} / ${fi.style?.styleNo ?? '-'}`,
        qty: ZERO,
        own: null,
      };
      a.qty = a.qty.plus(D(fi.fabricQtyIssued));
      a.own = a.own ?? fi.cuttingChallanLine?.challan?.containerNo ?? null;
      allocations.set(key, a);
    }

    // Not mapped to any order: whatever of it is held anywhere but the cutting floor.
    const pending = rollPositions(roll, docs.ledger)
      .holdings.filter((h) => h.location !== LOCATION.CUTTING_FLOOR)
      .reduce((a, h) => a.plus(h.qty), ZERO);

    for (const a of allocations.values()) {
      const container = containerOf(a.own, a.orderId, a.styleId);
      const containers = new Set(container.split(' + ').map(cleanContainer));
      const mine = lines.filter(
        (l) =>
          l.orderId === a.orderId &&
          l.styleId === a.styleId &&
          (!cleanContainer(l.dispatch.containerNo) || containers.has(cleanContainer(l.dispatch.containerNo))),
      );
      const shipped = mine.filter((l) => l.dispatch.status !== 'PENDING');
      let status = pending.greaterThan(0) ? 'PARTIALLY_ALLOCATED' : 'ALLOCATED';
      if (mine.length) status = shipped.length ? 'DISPATCHED' : 'LOADED';
      lots.push({ roll, key: `${a.orderId}|${a.styleId}`, orderId: a.orderId, a, container, mine, shipped, status });
    }

    if (pending.greaterThan(0)) {
      lots.push({ roll, key: 'unallocated', orderId: null, pending, container: null, status: 'UNALLOCATED' });
    }
  }

  const wantContainer = cleanContainer(q.containerNo);
  const matching = lots.filter(
    (l) =>
      (!q.orderId || l.orderId === q.orderId) &&
      (!wantContainer || (l.container ?? '').toUpperCase().includes(wantContainer)) &&
      (!q.mapStatus || l.status === q.mapStatus),
  );

  // Then one row per GRN and order / style - and one for what of the GRN is
  // not mapped yet. The least advanced lot sets the status.
  const PROGRESS = ['UNALLOCATED', 'PARTIALLY_ALLOCATED', 'ALLOCATED', 'LOADED', 'DISPATCHED'];
  const groups = new Map();
  for (const l of matching) {
    const key = `${receiptOf(l.roll).key}|${l.key}`;
    const g =
      groups.get(key) ??
      newGroup(l.roll, {
        id: key, orderNo: l.a?.label ?? null, allocated: null, pending: null,
        containers: new Set(), dispatch: new Map(), shipped: new Map(), status: l.status,
      });
    addRoll(g, l.roll);
    if (l.a) g.allocated = (g.allocated ?? ZERO).plus(l.a.qty);
    if (l.pending) g.pending = (g.pending ?? ZERO).plus(l.pending);
    if (l.container) l.container.split(' + ').forEach((c) => g.containers.add(c));
    // A dispatch line is the order and style's, not the lot's: counted once.
    for (const d of l.mine ?? []) g.dispatch.set(d, d);
    for (const d of l.shipped ?? []) g.shipped.set(d, d);
    if (PROGRESS.indexOf(l.status) < PROGRESS.indexOf(g.status)) g.status = l.status;
    groups.set(key, g);
  }

  const all = [...groups.values()];
  const rows = all.slice(0, q.limit).map((g) => {
    const mine = [...g.dispatch.values()];
    const shipped = [...g.shipped.values()];
    return {
      ...groupHead(g),
      id: g.id,
      route: g.headerId ? null : `/inventory/rolls/${[...g.rollIds][0]}`,
      orderNo: g.orderNo,
      allocatedQty: g.allocated ? q4(g.allocated) : null,
      containerNo: listText(g.containers),
      loadDate: mine.reduce((acc, l) => maxDate(acc, l.dispatch.dispatchDate), null),
      loadedPcs: mine.length ? q0(mine.reduce((acc, l) => acc.plus(D(l.pcs)), ZERO)) : null,
      pendingQty: g.pending ? q4(g.pending) : null,
      dispatchNos: listText(shipped.map((l) => l.dispatch.dispatchNo)),
      dispatchedDate: shipped.reduce((acc, l) => maxDate(acc, l.dispatch.dispatchDate), null),
      status: g.status,
    };
  });

  const lotCount = (list) => new Set(list.map((l) => l.roll.id)).size;
  return {
    rows,
    totals: {
      grns: new Set(matching.map((l) => receiptOf(l.roll).key)).size,
      lots: lotCount(matching),
      orders: new Set(matching.filter((l) => l.a).map((l) => l.a.label)).size,
      containers: new Set(matching.filter((l) => l.container && l.container !== 'No container').map((l) => l.container)).size,
      unallocated: lotCount(matching.filter((l) => l.status === 'UNALLOCATED')),
      dispatched: lotCount(matching.filter((l) => l.status === 'DISPATCHED')),
    },
  };
}

// ===========================================================================
//  THE REGISTRY ENTRIES
// ===========================================================================

export const FABRIC_TRAIL_REPORTS = {
  'fabric-stage-wise': {
    title: 'Fabric Stage-wise Report',
    description:
      'Where every fabric lot is today - in store, at a dyer, cutting, stitching, ironing, QC, ' +
      'packing or dispatched - how long it has been there, and which lots are delayed.',
    permission: 'INVENTORY.VIEW',
    excelRef: '— fabric rolls, stock ledger, job work, cutting and the production registers',
    category: 'INVENTORY',
    dateLabel: 'GRN date',
    // Heavy over a long history: the screen opens on the last 30 days.
    defaultDays: 30,
    filters: ['fabricStage', 'trackStatus', 'vendorId', 'itemId', 'colorCode', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'grns', label: 'GRNs' },
      { key: 'lots', label: 'Lots' },
      { key: 'delayed', label: 'Delayed lots', alert: 'bad' },
      { key: 'onHold', label: 'Lots on hold', alert: 'warn' },
      { key: 'atJobWorker', label: 'Lots at job workers' },
      { key: 'dispatched', label: 'Lots dispatched' },
    ],
    columns: [
      col('grnNo', 'GRN number'),
      col('receivedDate', 'Received date', 'date'),
      col('vendor', 'Vendor'),
      col('fabric', 'Fabric / item'),
      col('colorCode', 'Color'),
      col('lots', 'Lots', 'qty'),
      col('stageLabel', 'Current stage'),
      col('orderNo', 'Order / style'),
      col('qty', 'Quantity at stage', 'qty'),
      col('uom', 'UOM'),
      col('pcs', 'Pieces', 'qty'),
      col('days', 'Days in stage', 'qty'),
      col('delayedLots', 'Lots delayed', 'qty'),
      col('dueDate', 'Due back', 'date'),
      col('nextStage', 'Next stage'),
      col('status', 'Status'),
    ],
    run: fabricStageWise,
  },

  'grn-audit-trail': {
    title: 'GRN Audit Trail',
    description:
      'Each fabric GRN on one line - what came in, how far it has got and what was lost on the way. ' +
      'Open a GRN for what came in on it and its trail, stage by stage.',
    permission: 'INVENTORY.VIEW',
    excelRef: '— GRN, fabric issues, job work, scrutiny, cutting and the production registers',
    category: 'INVENTORY',
    dateLabel: 'GRN date',
    // Heavy over a long history: the screen opens on the last 30 days.
    defaultDays: 30,
    filters: ['grnNo', 'invoiceNo', 'vendorId', 'itemId', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'grns', label: 'GRNs' },
      { key: 'rolls', label: 'Rolls' },
      { key: 'withLoss', label: 'With wastage or rejection', alert: 'warn' },
      { key: 'dispatched', label: 'Reached dispatch' },
    ],
    columns: [
      col('grnNo', 'GRN number'),
      col('invoiceNo', 'Invoice No'),
      col('receivedDate', 'Received date', 'date'),
      col('vendor', 'Vendor'),
      col('fabric', 'Fabric / item'),
      col('rolls', 'Rolls', 'qty'),
      col('qtyReceived', 'Quantity received', 'qty'),
      col('uom', 'UOM'),
      col('currentStage', 'Furthest stage'),
      col('lastMovement', 'Last movement', 'date'),
      col('orders', 'Order / style'),
      col('fabricLoss', 'Fabric wastage / rejection', 'qty'),
      col('pcsRejected', 'Pieces rejected', 'qty'),
      col('dispatchedDate', 'Dispatched date', 'date'),
      col('dispatchNos', 'Dispatch #'),
    ],
    run: grnAuditTrail,
  },

  'dyeing-ledger': {
    title: 'Dyeing Ledger - GRN-wise',
    description:
      'Fabric sent out for dyeing or printing, GRN by GRN - quantity sent and back, loss ' +
      'against the allowance, turnaround, rejections, cost, and each vendor’s on-time record.',
    permission: 'DYE_ISSUE.VIEW',
    excelRef: '— Job Work register, its returns and Fabric Scrutiny',
    category: 'INVENTORY',
    dateLabel: 'Date sent',
    filters: ['grnNo', 'vendorId', 'process', 'colorCode', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'grns', label: 'GRNs' },
      { key: 'lots', label: 'Lots' },
      { key: 'vendors', label: 'Vendors' },
      { key: 'lossPct', label: 'Loss on returned lots', format: 'text' },
      { key: 'onTimePct', label: 'On time', format: 'text' },
      { key: 'overdue', label: 'Overdue', alert: 'bad' },
      { key: 'cost', label: 'Total cost', format: 'money' },
    ],
    columns: [
      col('grnNo', 'GRN number'),
      col('grnDate', 'GRN date', 'date'),
      col('vendor', 'Dyeing vendor'),
      col('process', 'Process'),
      col('jobNo', 'Job work #'),
      col('lots', 'Lots', 'qty'),
      col('lot', 'Batch / lot'),
      col('colorCode', 'Color / shade'),
      col('sentQty', 'Fabric sent', 'qty'),
      col('receivedQty', 'Received back', 'qty'),
      col('uom', 'UOM'),
      col('lossPct', 'Loss %'),
      col('allowedPct', 'Allowed %'),
      col('lossFlag', 'Loss check'),
      col('dateSent', 'Date sent', 'date'),
      col('dueDate', 'Due back', 'date'),
      col('dateReceived', 'Date received', 'date'),
      col('turnaroundDays', 'Turnaround (days)', 'qty'),
      col('vendorAvgTurnaround', 'Vendor avg turnaround', 'qty'),
      col('rate', 'Rate per unit', 'money'),
      col('cost', 'Total cost', 'money'),
      col('rejectedQty', 'Rejection qty', 'qty'),
      col('vendorOnTimePct', 'Vendor on-time %'),
      col('status', 'Status'),
    ],
    run: dyeingLedger,
  },

  'fabric-mapping': {
    title: 'Fabric Mapping - Container & Order-wise',
    description:
      'Which buyer order and container each fabric lot went into, when it was loaded and dispatched, ' +
      'and what of each lot is not yet mapped to any order.',
    permission: 'INVENTORY.VIEW',
    excelRef: '— fabric rolls, fabric issues, cutting challans and dispatches',
    category: 'INVENTORY',
    dateLabel: 'GRN date',
    // Heavy over a long history: the screen opens on the last 30 days.
    defaultDays: 30,
    filters: ['orderId', 'vendorId', 'itemId', 'containerNo', 'mapStatus', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'grns', label: 'GRNs' },
      { key: 'lots', label: 'Lots' },
      { key: 'orders', label: 'Orders' },
      { key: 'containers', label: 'Containers' },
      { key: 'unallocated', label: 'Lots not mapped', alert: 'warn' },
      { key: 'dispatched', label: 'Lots dispatched' },
    ],
    columns: [
      col('grnNo', 'GRN number'),
      col('vendor', 'Vendor'),
      col('fabric', 'Fabric / item'),
      col('colorCode', 'Color'),
      col('lots', 'Lots', 'qty'),
      col('orderNo', 'Sales order / style'),
      col('allocatedQty', 'Allocated to order', 'qty'),
      col('uom', 'UOM'),
      col('containerNo', 'Container'),
      col('loadDate', 'Container load date', 'date'),
      col('loadedPcs', 'Pieces loaded', 'qty'),
      col('pendingQty', 'Pending allocation', 'qty'),
      col('dispatchNos', 'Dispatch #'),
      col('dispatchedDate', 'Dispatched date', 'date'),
      col('status', 'Status'),
    ],
    run: fabricMapping,
  },
};

export const _internal = { holdingStage, trackStatus, furthestStep, lossRatio, jobLines, jobGrnLines, shortTrail };
