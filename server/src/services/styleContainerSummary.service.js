/**
 * Style & Container Summary - every stage of an order, one row per style or
 * one row per container, with a single click from any figure to the
 * documents behind it.
 *
 * ===========================================================================
 *  THE STAGES
 * ===========================================================================
 *
 *  Fabric (metres / kilos, per unit of measure):
 *
 *    Purchased              fabric purchase orders, approved and not cancelled
 *    Received               GRNs against them, less posted GRN reversals
 *    Pending from supplier  Purchased - Received                     (derived)
 *    Sent to dyeing         fabric issues for dyeing or printing
 *    Back from dyeing       dyeing / printing receipts
 *    Not back yet           Sent - Back (includes shrinkage)          (derived)
 *    Issued to cutting      fabric issues for cutting
 *    In store               the balance on the purchase's rolls today
 *
 *  Pieces:
 *
 *    Ordered                buyer order lines
 *    Cut                    cut pieces receipts
 *    Issued to units        cutting issues, posted and not cancelled
 *    Stitched               stitching records
 *    QC passed              External QC, approved
 *    Packed                 packing entries
 *    Dispatched             dispatches marked Dispatched or Delivered
 *    To dispatch            Ordered - Dispatched                      (derived)
 *
 *  Every stage is shown only to a person who may view the register it comes
 *  from - the same `<MODULE>.VIEW` that guards that screen.
 *
 * ===========================================================================
 *  WHICH CONTAINER
 * ===========================================================================
 *
 *  A purchase order, a cutting issue, a cutting challan and a dispatch carry
 *  their own Container No, and keep it. Everything else - stitching, QC,
 *  packing not yet on a dispatch, fabric issues - knows only its order and
 *  style, and takes the container from that order and style's current plan
 *  approvals and cutting challans, then from the buyer order itself.
 *
 *  An order and style shipping in two containers cannot honestly split a
 *  stitching record between them, so it is counted against both together
 *  ("CN-91 + CN-92") rather than guessed into one.
 *
 * ===========================================================================
 *  ONE LIST OF MOVEMENTS
 * ===========================================================================
 *
 *  Each stage loads its documents as a flat list of movements - stage, style,
 *  container, order, document, date, quantity. The summary groups them; the
 *  drilldown filters them. The two cannot disagree, because they are the same
 *  rows.
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';
import { D } from '../utils/figures.js';

const ZERO = D(0);
const PCS = 'Pcs';
export const NO_CONTAINER = 'No container';
export const NO_STYLE = 'No style';

// ===========================================================================
//  STAGES
// ===========================================================================

/**
 * `from` names the stages a derived figure is worked out of: the first less
 * the second. A derived stage has no documents of its own to drill into.
 */
export const STAGES = [
  { key: 'purchased', label: 'Purchased', group: 'FABRIC', permission: 'PURCHASE_ORDER.VIEW' },
  { key: 'received', label: 'Received', group: 'FABRIC', permission: 'GRN.VIEW' },
  { key: 'pendingSupply', label: 'Pending from supplier', group: 'FABRIC', from: ['purchased', 'received'] },
  { key: 'toDyeing', label: 'Sent to dyeing', group: 'FABRIC', permission: 'FABRIC_ISSUE.VIEW' },
  { key: 'backFromDyeing', label: 'Back from dyeing', group: 'FABRIC', permission: 'DYE_ISSUE.VIEW' },
  { key: 'notBack', label: 'Not back yet', group: 'FABRIC', from: ['toDyeing', 'backFromDyeing'] },
  { key: 'toCutting', label: 'Issued to cutting', group: 'FABRIC', permission: 'FABRIC_ISSUE.VIEW' },
  { key: 'inStore', label: 'In store', group: 'FABRIC', permission: 'FABRIC_ROLL.VIEW' },
  { key: 'ordered', label: 'Ordered', group: 'PIECES', permission: 'BUYER_ORDER.VIEW' },
  { key: 'cut', label: 'Cut', group: 'PIECES', permission: 'CUT_PIECES_RECEIPT.VIEW' },
  { key: 'issuedToUnits', label: 'Issued to units', group: 'PIECES', permission: 'CUTTING_ISSUE.VIEW' },
  { key: 'stitched', label: 'Stitched', group: 'PIECES', permission: 'STITCHING_RECORD.VIEW' },
  { key: 'qcPassed', label: 'QC passed', group: 'PIECES', permission: 'EXTERNAL_QC.VIEW' },
  { key: 'packed', label: 'Packed', group: 'PIECES', permission: 'PACKING.VIEW' },
  { key: 'dispatched', label: 'Dispatched', group: 'PIECES', permission: 'DISPATCH.VIEW' },
  { key: 'toDispatch', label: 'To dispatch', group: 'PIECES', from: ['ordered', 'dispatched'] },
];

const STAGE = Object.fromEntries(STAGES.map((s) => [s.key, s]));

/** The stages this person may see. A derived one needs both of its parts. */
export function visibleStages(has) {
  const own = new Set(STAGES.filter((s) => s.permission && has(s.permission)).map((s) => s.key));
  return STAGES.filter((s) => (s.from ? s.from.every((k) => own.has(k)) : own.has(s.key)));
}

// ===========================================================================
//  CONTAINERS
// ===========================================================================

const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null);

/**
 * Where an order and style ship, from the documents that say so. Pure.
 *
 * @param {Array<{ orderId: string, styleId?: string|null, containerNo?: string|null }>} sources
 *        plan approvals, cutting issues and cutting challans - anything that
 *        ties an order (and perhaps a style) to a container
 * @param {Array<{ id: string, containerNo?: string|null }>} orders
 */
export function containerIndex(sources, orders) {
  const byPair = new Map();
  const byOrder = new Map();
  const add = (map, key, c) => {
    const set = map.get(key) ?? new Set();
    set.add(c);
    map.set(key, set);
  };
  for (const s of sources) {
    const c = clean(s.containerNo);
    if (!c || !s.orderId) continue;
    if (s.styleId) add(byPair, `${s.orderId}|${s.styleId}`, c);
    add(byOrder, s.orderId, c);
  }
  const orderOwn = new Map(orders.map((o) => [o.id, clean(o.containerNo)]));
  const label = (set) => [...set].sort().join(' + ');

  /**
   * The container a movement belongs to.
   *
   * @param {string|null} own      the document's own Container No, if it has one
   * @param {string|null} orderId
   * @param {string|null} styleId
   */
  return function containerOf(own, orderId, styleId) {
    const c = clean(own);
    if (c) return c;
    if (!orderId) return NO_CONTAINER;
    const pair = styleId ? byPair.get(`${orderId}|${styleId}`) : null;
    if (pair?.size) return label(pair);
    const whole = byOrder.get(orderId);
    if (whole?.size) return label(whole);
    return orderOwn.get(orderId) ?? NO_CONTAINER;
  };
}

// ===========================================================================
//  LOADERS - one per stage, each returning movements
// ===========================================================================

const notCancelled = { status: { not: 'CANCELLED' } };
const liveWorkflow = { workflowState: { notIn: ['REJECTED', 'CANCELLED'] } };
const orderPick = { select: { id: true, orderNo: true, buyerId: true, styleId: true } };
const stylePick = { select: { id: true, styleNo: true } };

/** Scope to one order or one buyer's orders, on a model with `orderId`. */
function orderScope(f) {
  return {
    ...(f.orderId ? { orderId: f.orderId } : {}),
    ...(f.buyerId ? { order: { is: { buyerId: f.buyerId } } } : {}),
  };
}

function mv(stage, x) {
  return {
    stage,
    styleId: x.style?.id ?? null,
    styleNo: x.style?.styleNo ?? null,
    orderId: x.order?.id ?? null,
    orderNo: x.order?.orderNo ?? null,
    own: x.own ?? null,
    docNo: x.docNo,
    party: x.party ?? null,
    date: x.date ?? null,
    qty: D(x.qty),
    uom: x.uom || PCS,
    link: x.link ?? null,
  };
}

/** A purchase order's style: its own, else its order's. */
const poStyle = (po, styles) => po.style ?? (po.order?.styleId ? styles.get(po.order.styleId) ?? null : null);

async function stylesById(ids) {
  const list = ids.length
    ? await prisma.style.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, styleNo: true } })
    : [];
  return new Map(list.map((s) => [s.id, s]));
}

const poInclude = { order: orderPick, style: stylePick, vendor: { select: { vendorName: true } } };

const LOADERS = {
  async purchased(f) {
    const pos = await prisma.purchaseOrder.findMany({
      where: { ...notDeleted, ...liveWorkflow, ...notCancelled, approvalStatus: 'APPROVED', category: 'FABRIC', ...orderScope(f) },
      include: poInclude,
    });
    const styles = await stylesById(pos.map((p) => p.order?.styleId).filter(Boolean));
    return pos.map((p) =>
      mv('purchased', {
        style: poStyle(p, styles), order: p.order, own: p.containerNo,
        docNo: p.poId, party: p.vendor?.vendorName, date: p.poDate,
        qty: p.orderQty, uom: p.uom, link: `/purchase-orders/${p.id}`,
      }),
    );
  },

  async received(f) {
    const grns = await prisma.grn.findMany({
      where: {
        ...notDeleted, ...liveWorkflow, ...notCancelled,
        purchaseOrder: { is: { category: 'FABRIC', ...orderScope(f) } },
      },
      include: {
        vendor: { select: { vendorName: true } },
        purchaseOrder: { include: { order: orderPick, style: stylePick } },
        reversals: { where: { ...notDeleted, workflowState: 'POSTED' }, select: { reversedQty: true } },
      },
    });
    const styles = await stylesById(grns.map((g) => g.purchaseOrder.order?.styleId).filter(Boolean));
    return grns.map((g) => {
      const po = g.purchaseOrder;
      const reversed = g.reversals.reduce((a, r) => a.plus(D(r.reversedQty)), ZERO);
      return mv('received', {
        style: poStyle(po, styles), order: po.order, own: po.containerNo,
        docNo: g.grnNo, party: g.vendor?.vendorName, date: g.grnDate,
        qty: D(g.receivingQty).minus(reversed), uom: g.uom, link: `/grns/${g.id}`,
      });
    });
  },

  toDyeing: (f) => fabricIssues('toDyeing', ['DYEING', 'PRINTING'], f),
  toCutting: (f) => fabricIssues('toCutting', ['CUTTING'], f),

  async backFromDyeing(f) {
    const rows = await prisma.dyeingReceipt.findMany({
      where: { ...notDeleted, dyeIssue: { is: { ...notDeleted, ...orderScope(f) } } },
      include: {
        roll: { select: { uom: true } },
        dyeIssue: { select: { id: true, dyeIssueNo: true, uom: true, order: orderPick, style: stylePick, vendor: { select: { vendorName: true } } } },
      },
    });
    return rows.map((r) =>
      mv('backFromDyeing', {
        style: r.dyeIssue.style, order: r.dyeIssue.order,
        docNo: r.receiptNo, party: r.dyeIssue.vendor?.vendorName, date: r.receiptDate,
        qty: r.qtyReceived, uom: r.dyeIssue.uom || r.roll?.uom, link: `/job-works/${r.dyeIssue.id}`,
      }),
    );
  },

  /**
   * The balance on every roll a fabric purchase brought in, wherever the
   * roll's own record says it is. A remnant belongs to its parent's purchase.
   */
  async inStore(f) {
    const poSelect = { select: { containerNo: true, category: true, order: orderPick, style: stylePick, orderId: true } };
    const rolls = await prisma.fabricRoll.findMany({
      where: { ...notDeleted, writtenOffAt: null, balanceQty: { gt: 0 } },
      select: {
        id: true, rollNo: true, uom: true, balanceQty: true, location: true, createdAt: true,
        grn: { select: { purchaseOrder: poSelect } },
        parentRoll: { select: { grn: { select: { purchaseOrder: poSelect } } } },
      },
    });
    const pos = rolls.map((r) => r.grn?.purchaseOrder ?? r.parentRoll?.grn?.purchaseOrder ?? null);
    const styles = await stylesById(pos.map((p) => p?.order?.styleId).filter(Boolean));
    const out = [];
    rolls.forEach((r, i) => {
      const po = pos[i];
      if (po && po.category !== 'FABRIC') return;
      if (f.orderId && po?.orderId !== f.orderId) return;
      if (f.buyerId && po?.order?.buyerId !== f.buyerId) return;
      out.push(
        mv('inStore', {
          style: po ? poStyle(po, styles) : null, order: po?.order ?? null, own: po?.containerNo,
          docNo: r.rollNo, party: r.location, date: r.createdAt,
          qty: r.balanceQty, uom: r.uom, link: `/inventory/rolls/${r.id}`,
        }),
      );
    });
    return out;
  },

  async ordered(f) {
    const lines = await prisma.buyerOrderLine.findMany({
      where: {
        ...notDeleted,
        ...(f.orderId ? { orderId: f.orderId } : {}),
        order: { is: { ...notDeleted, ...liveWorkflow, ...notCancelled, ...(f.buyerId ? { buyerId: f.buyerId } : {}) } },
      },
      include: { order: { select: { ...orderPick.select, orderDate: true, containerNo: true } }, style: stylePick },
    });
    return lines.map((l) =>
      mv('ordered', {
        style: l.style, order: l.order,
        docNo: l.order.orderNo, party: [l.colorCode, l.sizeGroup].filter(Boolean).join(' / ') || null,
        date: l.order.orderDate, qty: l.orderQty, link: `/orders/${l.order.id}`,
      }),
    );
  },

  async cut(f) {
    const rows = await prisma.cutPiecesReceipt.findMany({
      where: { ...notDeleted, ...orderScope(f) },
      include: { order: orderPick, style: stylePick, cuttingChallan: { select: { containerNo: true } } },
    });
    return rows.map((r) =>
      mv('cut', {
        style: r.style, order: r.order, own: r.cuttingChallan?.containerNo,
        docNo: r.receiptNo, date: r.receiptDate, qty: r.pcsReceived, link: `/cut-pieces-receipts/${r.id}`,
      }),
    );
  },

  async issuedToUnits(f) {
    const rows = await prisma.cuttingIssue.findMany({
      where: { ...notDeleted, ...notCancelled, postedAt: { not: null }, ...orderScope(f) },
      include: { order: orderPick, style: stylePick },
    });
    return rows.map((r) =>
      mv('issuedToUnits', {
        style: r.style, order: r.order, own: r.containerNo,
        docNo: r.challanNo, party: r.firmName, date: r.issueDate, qty: r.cuttingPcsIssued, link: `/cutting-issues/${r.id}`,
      }),
    );
  },

  async stitched(f) {
    const rows = await prisma.stitchingRecord.findMany({
      where: { ...notDeleted, ...orderScope(f) },
      include: { order: orderPick, style: stylePick },
    });
    return rows.map((r) =>
      mv('stitched', {
        style: r.style, order: r.order,
        docNo: r.unit, date: r.recordDate, qty: r.actualStitched, link: `/stitching/${r.id}`,
      }),
    );
  },

  async qcPassed(f) {
    const rows = await prisma.externalQcEntry.findMany({
      where: { ...notDeleted, pcsApproved: { gt: 0 }, ...orderScope(f) },
      include: { order: orderPick, style: stylePick, agency: { select: { vendorName: true } } },
    });
    return rows.map((r) =>
      mv('qcPassed', {
        style: r.style, order: r.order,
        docNo: r.agency?.vendorName ?? 'External QC', date: r.entryDate, qty: r.pcsApproved, link: `/external-qc/${r.id}`,
      }),
    );
  },

  async packed(f) {
    const rows = await prisma.packingEntry.findMany({
      where: { ...notDeleted, ...orderScope(f) },
      include: { order: orderPick, style: stylePick, dispatch: { select: { id: true, dispatchNo: true, containerNo: true, deletedAt: true } } },
    });
    return rows.map((r) => {
      const d = r.dispatch && !r.dispatch.deletedAt ? r.dispatch : null;
      return mv('packed', {
        style: r.style, order: r.order, own: d?.containerNo,
        docNo: `Box ${r.boxNo}`, party: d?.dispatchNo ?? null, date: r.packDate, qty: r.pcsPacked,
        link: d ? `/dispatches/${d.id}` : '/packing',
      });
    });
  },

  async dispatched(f) {
    const rows = await prisma.dispatchLine.findMany({
      where: {
        ...(f.orderId ? { orderId: f.orderId } : {}),
        ...(f.buyerId ? { order: { is: { buyerId: f.buyerId } } } : {}),
        dispatch: { is: { ...notDeleted, status: { in: ['DISPATCHED', 'DELIVERED'] } } },
      },
      include: { order: orderPick, style: stylePick, dispatch: { select: { id: true, dispatchNo: true, dispatchDate: true, containerNo: true } } },
    });
    return rows.map((r) =>
      mv('dispatched', {
        style: r.style, order: r.order, own: r.dispatch.containerNo,
        docNo: r.dispatch.dispatchNo, date: r.dispatch.dispatchDate, qty: r.pcs, link: `/dispatches/${r.dispatch.id}`,
      }),
    );
  },
};

async function fabricIssues(stage, purposes, f) {
  const rows = await prisma.fabricIssue.findMany({
    where: { ...notDeleted, ...notCancelled, postedAt: { not: null }, purpose: { in: purposes }, ...orderScope(f) },
    include: { order: orderPick, style: stylePick, vendor: { select: { vendorName: true } } },
  });
  return rows.map((r) =>
    mv(stage, {
      style: r.style, order: r.order,
      docNo: r.issueNo, party: r.vendor?.vendorName ?? r.issuedToName, date: r.issueDate,
      qty: r.fabricQtyIssued, uom: r.uom, link: `/fabric-issues/${r.id}`,
    }),
  );
}

/**
 * Everything that names a container for an order (and perhaps a style).
 * Exported for the Fabric Mapping report, which must place a lot in the same
 * container this summary does.
 */
export async function loadContainerOf() {
  const [plans, issues, challans, orders] = await Promise.all([
    prisma.planApproval.findMany({
      where: { ...notDeleted, ...liveWorkflow, containerNo: { not: null }, OR: [{ isCurrent: true }, { supersedesId: null, supersededBy: { none: {} } }] },
      select: { orderId: true, styleId: true, containerNo: true },
    }),
    prisma.cuttingIssue.findMany({
      where: { ...notDeleted, ...notCancelled, containerNo: { not: null } },
      select: { orderId: true, styleId: true, containerNo: true },
    }),
    prisma.cuttingChallan.findMany({
      where: { ...notDeleted, containerNo: { not: null } },
      select: { orderId: true, styleId: true, containerNo: true },
    }),
    prisma.buyerOrder.findMany({ where: { containerNo: { not: null } }, select: { id: true, containerNo: true } }),
  ]);
  return containerIndex([...plans, ...issues, ...challans], orders);
}

async function load(stageKeys, filters) {
  const [containerOf, ...lists] = await Promise.all([
    loadContainerOf(),
    ...stageKeys.map((k) => LOADERS[k](filters)),
  ]);
  return lists.flat().map((m) => ({ ...m, container: containerOf(m.own, m.orderId, m.styleId) }));
}

// ===========================================================================
//  GROUPING - pure
// ===========================================================================

/** The row a movement belongs to. */
export function keyOf(by, m) {
  if (by === 'container') return { key: m.container, label: m.container };
  return { key: m.styleId ?? '', label: m.styleNo ?? NO_STYLE };
}

/** `{ uom: Decimal }` -> `[{ uom, qty }]`, metres first, nothing that is zero. */
function asList(byUom) {
  const order = (u) => ({ MTRS: 0, KGS: 1, PCS: 2 })[String(u).toUpperCase()] ?? 3;
  return Object.entries(byUom)
    .filter(([, q]) => !q.isZero())
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([uom, qty]) => ({ uom, qty: qty.toDecimalPlaces(2).toString() }));
}

/** First less second, per unit of measure; a shortfall below zero reads as nothing. */
function difference(a = {}, b = {}) {
  const out = {};
  for (const [u, q] of Object.entries(a)) {
    const left = q.minus(b[u] ?? ZERO);
    if (left.greaterThan(0)) out[u] = left;
  }
  return out;
}

/**
 * Groups movements into summary rows. Pure.
 *
 * @param {Array} movements  from load()
 * @param {'style'|'container'} by
 * @param {Array} stages     visibleStages()
 */
export function summarise(movements, by, stages) {
  const rows = new Map();
  const total = {};
  const blank = (k) => ({ key: k.key, label: k.label, sums: {}, orders: new Set(), others: new Set() });

  for (const m of movements) {
    const k = keyOf(by, m);
    const row = rows.get(k.key) ?? blank(k);
    const add = (sums) => {
      const s = (sums[m.stage] ??= {});
      s[m.uom] = (s[m.uom] ?? ZERO).plus(m.qty);
    };
    add(row.sums);
    add(total);
    if (m.orderNo) row.orders.add(m.orderNo);
    const other = by === 'container' ? m.styleNo : m.container;
    if (other && other !== NO_CONTAINER) row.others.add(other);
    rows.set(k.key, row);
  }

  const values = (sums) =>
    Object.fromEntries(
      stages.map((s) => [s.key, asList(s.from ? difference(sums[s.from[0]], sums[s.from[1]]) : sums[s.key] ?? {})]),
    );

  const last = by === 'container' ? NO_CONTAINER : '';
  const list = [...rows.values()]
    .map((r) => ({
      key: r.key,
      label: r.label,
      orders: [...r.orders].sort(),
      /** The containers of a style, or the styles in a container. */
      related: [...r.others].sort(),
      values: values(r.sums),
    }))
    .filter((r) => Object.values(r.values).some((v) => v.length))
    .sort((a, b) => (a.key === last) - (b.key === last) || a.label.localeCompare(b.label, undefined, { numeric: true }));

  return { rows: list, totals: values(total) };
}

// ===========================================================================
//  THE API
// ===========================================================================

const BY = new Set(['style', 'container']);

function checkBy(by) {
  if (!BY.has(by)) throw ApiError.badRequest('Summarise by "style" or "container".');
}

/**
 * The summary, as this person may see it.
 *
 * @param {{ has: (code: string) => boolean }} auth
 * @param {{ by: 'style'|'container', orderId?: string, buyerId?: string }} query
 */
export async function summary(auth, query) {
  checkBy(query.by);
  const stages = visibleStages(auth.has);
  const loaded = [...new Set(stages.flatMap((s) => s.from ?? [s.key]))];
  const movements = await load(loaded, query);
  return {
    by: query.by,
    stages: stages.map(({ key, label, group, from }) => ({ key, label, group, derived: Boolean(from) })),
    ...summarise(movements, query.by, stages),
    generatedAt: new Date().toISOString(),
  };
}

/**
 * The documents behind one figure: one row's one stage.
 *
 * @param {{ has: (code: string) => boolean }} auth
 * @param {{ by: 'style'|'container', key: string, stage: string, orderId?: string, buyerId?: string }} query
 */
export async function detail(auth, query) {
  checkBy(query.by);
  const stage = STAGE[query.stage];
  if (!stage || stage.from) throw ApiError.badRequest('Pick a stage that has documents.');
  if (!auth.has(stage.permission)) throw ApiError.forbidden(`This needs ${stage.permission}.`, { required: [stage.permission] });

  const movements = await load([stage.key], query);
  const rows = movements
    .filter((m) => query.key === '*' || keyOf(query.by, m).key === (query.key ?? ''))
    .sort((a, b) => (b.date?.getTime?.() ?? 0) - (a.date?.getTime?.() ?? 0) || String(a.docNo).localeCompare(String(b.docNo)))
    .map((m) => ({
      docNo: m.docNo,
      party: m.party,
      date: m.date,
      orderNo: m.orderNo,
      styleNo: m.styleNo,
      container: m.container,
      qty: m.qty.toDecimalPlaces(2).toString(),
      uom: m.uom,
      link: m.link,
    }));

  const byUom = {};
  for (const r of rows) byUom[r.uom] = (byUom[r.uom] ?? ZERO).plus(D(r.qty));
  return { stage: { key: stage.key, label: stage.label, group: stage.group }, rows, total: asList(byUom) };
}

// ===========================================================================
//  DOWNLOAD
// ===========================================================================

/**
 * The summary as a flat table for Excel or CSV: one row per style (or
 * container) and a Total row, one column per stage this person may see.
 *
 * A stage held in one unit throughout - pieces, or metres only - is a number
 * column with the unit in its heading, so it sums in Excel. A stage that mixes
 * units (metres and kilos) cannot honestly be one number, so it is written as
 * text, "1,200 Mtrs + 40 Kgs", exactly as the screen shows it.
 */
export async function exportTable(auth, query) {
  const s = await summary(auth, query);
  const byContainer = s.by === 'container';
  const all = [...s.rows.map((r) => r.values), s.totals];

  const stageColumns = s.stages.map((st) => {
    const uoms = new Set(all.flatMap((v) => (v[st.key] ?? []).map((x) => x.uom)));
    const single = all.every((v) => (v[st.key] ?? []).length <= 1) && uoms.size <= 1;
    const uom = [...uoms][0];
    return {
      key: st.key,
      label: single && uom ? `${st.label} (${uom})` : st.label,
      format: single ? 'qty' : 'text',
    };
  });

  const cellOf = (list, numeric) => {
    if (!list?.length) return numeric ? '0' : null;
    if (numeric) return list[0].qty;
    return list.map((x) => `${Number(x.qty).toLocaleString('en-IN')} ${x.uom}`).join(' + ');
  };
  const rowOf = (label, orders, related, values) => ({
    label,
    orders: orders.join(', ') || null,
    related: related.join(', ') || null,
    ...Object.fromEntries(stageColumns.map((c) => [c.key, cellOf(values[c.key], c.format === 'qty')])),
  });

  return {
    title: byContainer ? 'Style & Container Summary - by container' : 'Style & Container Summary - by style',
    columns: [
      { key: 'label', label: byContainer ? 'Container' : 'Style', format: 'text' },
      { key: 'orders', label: 'Orders', format: 'text' },
      { key: 'related', label: byContainer ? 'Styles' : 'Containers', format: 'text' },
      ...stageColumns,
    ],
    rows: [
      ...s.rows.map((r) => rowOf(r.label, r.orders, r.related, r.values)),
      rowOf('Total', [], [], s.totals),
    ],
  };
}
