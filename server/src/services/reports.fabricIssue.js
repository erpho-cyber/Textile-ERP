/**
 * Fabric Issue Register - the store's issue book, one line per challan.
 *
 *   Date | Challan No | Qty issued | Issue To | Remark (style) | Con# |
 *   Dyer received / Balance at dyer (dyeing, printing) |
 *   Cutting received / Returned to store (cutting) |
 *   Cutting actual | Avg actual | Avg as per master (cutting)
 *
 * THE CHALLAN, NOT THE JOB WORK. Rolls posted together share a batch number
 * and print on one challan; a roll posted alone is its own challan under its
 * issue number - the same `batchNo ?? issueNo` the printed challan carries.
 * A dyeing issue is listed by that challan number, not by the job work order
 * it draws on.
 *
 * RECEIVED is what the dyer or printer has returned of the challan's rolls:
 * the dyeing receipts on the challan's job work order for those rolls.
 *
 * CUTTING ACTUAL is the pieces counted in on the Cut Pieces Receipts (good
 * and rejected) for the challan's fabric - see `allocatePieces`. AVG ACTUAL
 * is the fabric of the rolls those pieces were cut from divided by the
 * pieces; rolls not yet cut are left out, so a half-cut challan does not
 * report an inflated average.
 *
 * Registered into `REPORTS` in report.service.js.
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { D } from '../utils/figures.js';
import { loadContainerOf, NO_CONTAINER } from './styleContainerSummary.service.js';

const ZERO = D(0);
const col = (key, label, format = 'text') => ({ key, label, format });
const q2 = (v) => D(v).toDecimalPlaces(2).toFixed(2);
const q0 = (v) => D(v).toDecimalPlaces(0).toFixed(0);
const avg = (v) => D(v).toDecimalPlaces(4).toFixed(4);
const day = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00.000Z`) : null);

const LIVE_ISSUE = { ...notDeleted, status: { not: 'CANCELLED' }, postedAt: { not: null } };
const SENT_OUT = new Set(['DYEING', 'PRINTING']);
const CUT = new Set(['CUTTING', 'STITCHING', 'SAMPLING']);
const PURPOSE_LABEL = {
  CUTTING: 'Cutting',
  DYEING: 'Dyeing',
  PRINTING: 'Printing',
  STITCHING: 'Stitching',
  RETURN: 'Return',
  SAMPLING: 'Sampling',
  OTHER: 'Other',
};
const uniq = (values) => [...new Set(values.filter(Boolean))];

/** Splits `total` over `parts` ([{ id, weight }]) in proportion to weight. */
function split(total, parts) {
  const sum = parts.reduce((a, p) => a.plus(D(p.weight)), ZERO);
  return parts.map((p) => ({
    id: p.id,
    share: sum.greaterThan(0) ? D(total).mul(D(p.weight)).div(sum) : D(total).div(parts.length),
  }));
}

/**
 * Pieces cut, by fabric issue id, from the cut pieces receipts.
 *
 *   A receipt names the rolls it was cut from (roll 1 on the receipt, the rest
 *   as extra rolls), each against its fabric issue. Where the cutting master
 *   gave the pieces cut from every roll, each roll gets its own count. Where
 *   not - every receipt entered before that was asked - the receipt's pieces
 *   are shared over its rolls by the fabric each put on the floor. When all of
 *   the rolls are on one challan, which is the usual case, the challan's
 *   figure is exact either way.
 *
 *   A receipt that names no roll but names its cutting challan is shared over
 *   the fabric issues made against that cutting challan, by fabric issued.
 *
 *   A receipt that names neither - pieces only, the way cutting done before
 *   go-live is entered, with no roll history behind it - is shared over the
 *   fabric issued to cutting for its order and style, by fabric issued.
 *
 * @param receipts  [{ pcsCut, pcsReceived, pcsRejected, fabricIssueId, issuedQty,
 *                    cuttingChallanId, orderId, styleId,
 *                    extraRolls: [{ fabricIssueId, issuedQty, pcsCut }] }]
 * @param issuesOfChallan  Map cuttingChallanId -> [{ id, qty }]
 * @param qtyOf  Map fabricIssueId -> fabric issued, when a roll gives none
 * @param issuesOfStyle  Map `${orderId}|${styleId}` -> [{ id, qty }]
 * @returns Map fabricIssueId -> Decimal pieces
 */
export function allocatePieces(receipts, issuesOfChallan = new Map(), qtyOf = new Map(), issuesOfStyle = new Map()) {
  const out = new Map();
  const add = (id, pcs) => out.set(id, (out.get(id) ?? ZERO).plus(pcs));
  for (const r of receipts) {
    const total = D(r.pcsReceived).plus(D(r.pcsRejected));
    const rolls = [
      { fabricIssueId: r.fabricIssueId, issuedQty: r.issuedQty, pcsCut: r.pcsCut },
      ...(r.extraRolls ?? []),
    ].filter((x) => x.fabricIssueId);

    if (rolls.length) {
      if (rolls.every((x) => x.pcsCut != null && D(x.pcsCut).greaterThan(0))) {
        for (const x of rolls) add(x.fabricIssueId, D(x.pcsCut));
      } else if (total.greaterThan(0)) {
        const parts = rolls.map((x) => ({
          id: x.fabricIssueId,
          weight: D(x.issuedQty).greaterThan(0) ? D(x.issuedQty) : (qtyOf.get(x.fabricIssueId) ?? ZERO),
        }));
        for (const p of split(total, parts)) add(p.id, p.share);
      }
      continue;
    }
    if (!total.greaterThan(0)) continue;
    const fed = r.cuttingChallanId ? issuesOfChallan.get(r.cuttingChallanId) : null;
    const pool = fed?.length ? fed : issuesOfStyle.get(styleKey(r.orderId, r.styleId));
    if (pool?.length) {
      for (const p of split(total, pool.map((i) => ({ id: i.id, weight: i.qty })))) add(p.id, p.share);
    }
  }
  return out;
}

const styleKey = (orderId, styleId) => `${orderId}|${styleId}`;

/** Loads the receipts for these fabric issues and allocates their pieces. */
async function piecesByIssue(issues) {
  const cutIssues = issues.filter((i) => CUT.has(i.purpose));
  if (!cutIssues.length) return new Map();
  const ids = cutIssues.map((i) => i.id);
  const challanIds = uniq(cutIssues.map((i) => i.cuttingChallanLine?.challanId));
  const pairs = [
    ...new Map(cutIssues.map((i) => [styleKey(i.orderId, i.styleId), { orderId: i.orderId, styleId: i.styleId }])).values(),
  ];

  const [receipts, fed, sameStyle] = await Promise.all([
    prisma.cutPiecesReceipt.findMany({
      where: {
        ...notDeleted,
        OR: [
          { fabricIssueId: { in: ids } },
          { extraRolls: { some: { fabricIssueId: { in: ids } } } },
          ...(challanIds.length ? [{ fabricIssueId: null, cuttingChallanId: { in: challanIds } }] : []),
          ...pairs.map((p) => ({ fabricIssueId: null, ...p })),
        ],
      },
      select: {
        pcsCut: true,
        pcsReceived: true,
        pcsRejected: true,
        fabricIssueId: true,
        issuedQty: true,
        cuttingChallanId: true,
        orderId: true,
        styleId: true,
        extraRolls: { select: { fabricIssueId: true, issuedQty: true, pcsCut: true } },
      },
    }),
    // Every fabric issue against those cutting challans - not only the ones in
    // this run's dates - so a receipt is shared over all the cloth it came from.
    challanIds.length
      ? prisma.fabricIssue.findMany({
          where: { ...LIVE_ISSUE, cuttingChallanLine: { challanId: { in: challanIds } } },
          select: { id: true, fabricQtyIssued: true, cuttingChallanLine: { select: { challanId: true } } },
        })
      : [],
    // Likewise every fabric issue to cutting for those orders and styles, for
    // the pieces-only receipts that name neither a roll nor a challan.
    pairs.length
      ? prisma.fabricIssue.findMany({
          where: { ...LIVE_ISSUE, purpose: { in: [...CUT] }, OR: pairs },
          select: { id: true, fabricQtyIssued: true, orderId: true, styleId: true },
        })
      : [],
  ]);

  const issuesOfChallan = new Map();
  for (const i of fed) {
    const k = i.cuttingChallanLine.challanId;
    issuesOfChallan.set(k, [...(issuesOfChallan.get(k) ?? []), { id: i.id, qty: i.fabricQtyIssued }]);
  }
  const issuesOfStyle = new Map();
  for (const i of sameStyle) {
    const k = styleKey(i.orderId, i.styleId);
    issuesOfStyle.set(k, [...(issuesOfStyle.get(k) ?? []), { id: i.id, qty: i.fabricQtyIssued }]);
  }
  const qtyOf = new Map([...cutIssues, ...fed].map((i) => [i.id, D(i.fabricQtyIssued)]));
  return allocatePieces(receipts, issuesOfChallan, qtyOf, issuesOfStyle);
}

/**
 * The fabric of each roll issued to cutting, as the cutting floor accounted
 * for it: what it received off the roll, and what went back to the store -
 * returned to the rack plus end-bits kept as remnants.
 *
 *   Cut Pieces Receipts, roll 1 and the further rolls, and the older Cutting
 *   Issues that carried fabric figures and moved them in the ledger.
 *
 * @returns Map fabricIssueId -> { received, returned } (Decimals)
 */
export async function fabricBackByIssue(ids) {
  if (!ids.length) return new Map();
  const FIGS = { fabricIssueId: true, issuedQty: true, remainderQty: true, remnantQty: true };
  const [heads, rolls, challans] = await Promise.all([
    prisma.cutPiecesReceipt.findMany({
      where: { ...notDeleted, fabricIssueId: { in: ids }, issuedQty: { gt: 0 } },
      select: FIGS,
    }),
    prisma.cutPiecesReceiptRoll.findMany({
      where: { fabricIssueId: { in: ids }, issuedQty: { gt: 0 }, receipt: notDeleted },
      select: FIGS,
    }),
    prisma.cuttingIssue.findMany({
      where: {
        ...notDeleted,
        fabricIssueId: { in: ids },
        status: { not: 'CANCELLED' },
        stockPostedAt: { not: null },
        issuedQty: { gt: 0 },
      },
      select: FIGS,
    }),
  ]);
  const out = new Map();
  for (const r of [...heads, ...rolls, ...challans]) {
    const o = out.get(r.fabricIssueId) ?? { received: ZERO, returned: ZERO };
    out.set(r.fabricIssueId, {
      received: o.received.plus(D(r.issuedQty)),
      returned: o.returned.plus(D(r.remainderQty)).plus(D(r.remnantQty)),
    });
  }
  return out;
}

async function fabricIssueRegister(q) {
  const from = day(q.dateFrom);
  const to = day(q.dateTo);
  const issues = await prisma.fabricIssue.findMany({
    where: {
      ...LIVE_ISSUE,
      ...(q.rollIds ? { rollId: { in: q.rollIds } } : {}),
      ...(q.purpose ? { purpose: q.purpose } : {}),
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      ...(q.orderId ? { orderId: q.orderId } : {}),
      ...(q.styleId ? { styleId: q.styleId } : {}),
      ...(from || to ? { issueDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    },
    orderBy: [{ issueDate: 'asc' }, { issueNo: 'asc' }],
    select: {
      id: true,
      issueNo: true,
      batchNo: true,
      issueDate: true,
      purpose: true,
      rollId: true,
      fabricQtyIssued: true,
      uom: true,
      orderId: true,
      styleId: true,
      jobWorkId: true,
      issuedToName: true,
      vendor: { select: { vendorName: true } },
      order: { select: { orderNo: true } },
      style: { select: { styleNo: true, avgFabricUtilizationPerPc: true } },
      cuttingChallanLine: {
        select: { challanId: true, challan: { select: { containerNo: true, issueToName: true } } },
      },
    },
  });

  // What came back from the dyer / printer, by job work order and roll.
  const jobIds = uniq(issues.filter((i) => SENT_OUT.has(i.purpose)).map((i) => i.jobWorkId));
  const [dyeReceipts, pieces, containerOf, fabricBack] = await Promise.all([
    jobIds.length
      ? prisma.dyeingReceipt.findMany({
          where: { ...notDeleted, dyeIssueId: { in: jobIds } },
          select: { dyeIssueId: true, rollId: true, qtyReceived: true },
        })
      : [],
    piecesByIssue(issues),
    loadContainerOf(),
    fabricBackByIssue(issues.filter((i) => CUT.has(i.purpose)).map((i) => i.id)),
  ]);
  const returned = new Map();
  for (const r of dyeReceipts) {
    const k = `${r.dyeIssueId}|${r.rollId}`;
    returned.set(k, (returned.get(k) ?? ZERO).plus(D(r.qtyReceived)));
  }

  // One challan per batch, or per issue posted alone.
  const challans = new Map();
  for (const i of issues) {
    const no = i.batchNo ?? i.issueNo;
    const c = challans.get(no) ?? { no, members: [] };
    c.members.push(i);
    challans.set(no, c);
  }

  const wantContainer = q.containerNo?.trim().toUpperCase() || null;

  const rows = [];
  for (const { no, members } of challans.values()) {
    const first = members[0];
    const qty = members.reduce((a, i) => a.plus(D(i.fabricQtyIssued)), ZERO);
    const container = uniq(
      members.map((i) => containerOf(i.cuttingChallanLine?.challan?.containerNo, i.orderId, i.styleId)),
    )
      .filter((c) => c !== NO_CONTAINER)
      .join(' + ');
    if (wantContainer && !container.toUpperCase().includes(wantContainer)) continue;

    let received = null;
    let cutPcs = null;
    let avgActual = null;
    let avgMaster = null;
    let cutReceived = null;
    let returnedToStore = null;
    if (SENT_OUT.has(first.purpose) && first.jobWorkId) {
      // A roll is counted once, however many receipts brought it back.
      const rolls = uniq(members.map((i) => `${i.jobWorkId}|${i.rollId}`));
      received = rolls.reduce((a, k) => a.plus(returned.get(k) ?? ZERO), ZERO);
    }
    if (CUT.has(first.purpose)) {
      cutReceived = members.reduce((a, i) => a.plus(fabricBack.get(i.id)?.received ?? ZERO), ZERO);
      returnedToStore = members.reduce((a, i) => a.plus(fabricBack.get(i.id)?.returned ?? ZERO), ZERO);
      let cutQty = ZERO;
      for (const i of members) {
        const pcs = pieces.get(i.id);
        if (!pcs || !pcs.greaterThan(0)) continue;
        cutPcs = (cutPcs ?? ZERO).plus(pcs);
        cutQty = cutQty.plus(D(i.fabricQtyIssued));
      }
      if (cutPcs) avgActual = cutQty.div(cutPcs);
      const masters = uniq(members.map((i) => i.style?.avgFabricUtilizationPerPc?.toString()));
      if (masters.length === 1 && D(masters[0]).greaterThan(0)) avgMaster = D(masters[0]);
    }

    rows.push({
      id: no,
      route: `/fabric-issues/${first.id}`,
      issueDate: first.issueDate,
      challanNo: no,
      qty: q2(qty),
      uom: first.uom,
      purpose: first.purpose,
      issueTo: PURPOSE_LABEL[first.purpose] ?? first.purpose,
      party:
        first.vendor?.vendorName ?? first.issuedToName ?? first.cuttingChallanLine?.challan?.issueToName ?? null,
      remark: uniq(members.map((i) => i.style?.styleNo)).join(', ') || null,
      orderNo: uniq(members.map((i) => i.order?.orderNo)).join(', ') || null,
      containerNo: container || null,
      receivedQty: received == null ? null : q2(received),
      balanceQty: received == null ? null : q2(qty.minus(received)),
      cutReceivedQty: cutReceived == null ? null : q2(cutReceived),
      returnedQty: returnedToStore == null ? null : q2(returnedToStore),
      cuttingActual: cutPcs == null ? null : q0(cutPcs),
      avgActual: avgActual == null ? null : avg(avgActual),
      avgMaster: avgMaster == null ? null : avg(avgMaster),
      alert: avgActual && avgMaster && avgActual.greaterThan(avgMaster) ? 'warn' : null,
    });
    if (rows.length >= q.limit) break;
  }

  const sum = (pick, keep) => q2(rows.filter(keep).reduce((a, r) => a.plus(D(pick(r) ?? 0)), ZERO));
  return {
    rows,
    totals: {
      challans: rows.length,
      toCutting: sum((r) => r.qty, (r) => CUT.has(r.purpose)),
      toDyeing: sum((r) => r.qty, (r) => SENT_OUT.has(r.purpose)),
      received: sum((r) => r.receivedQty, (r) => SENT_OUT.has(r.purpose)),
      balance: sum((r) => r.balanceQty, (r) => SENT_OUT.has(r.purpose)),
      cutReceived: sum((r) => r.cutReceivedQty, (r) => CUT.has(r.purpose)),
      returned: sum((r) => r.returnedQty, (r) => CUT.has(r.purpose)),
      cutPcs: q0(rows.reduce((a, r) => a.plus(D(r.cuttingActual ?? 0)), ZERO)),
    },
  };
}

/**
 * The register for one GRN's rolls (and the remnants cut from them) - shown
 * on the GRN popup. A challan that also carried rolls from other GRNs counts
 * only this GRN's rolls here.
 */
export async function issueRegisterOfRolls(rollIds) {
  if (!rollIds.length) return { rows: [], totals: null };
  return fabricIssueRegister({ rollIds });
}

export const FABRIC_ISSUE_REPORTS = {
  'fabric-issue-register': {
    title: 'Fabric Issue Register',
    description:
      'Every fabric challan by date - to cutting or to the dyer - with the style and container, ' +
      'what the dyer has returned, and the pieces cut against the average fabric per piece.',
    permission: 'FABRIC_ISSUE.VIEW',
    excelRef: '— Fabric Issue, Job Work returns and Cut Pieces Receipt',
    category: 'INVENTORY',
    dateLabel: 'Challan date',
    filters: ['purpose', 'vendorId', 'orderId', 'styleId', 'containerNo', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'challans', label: 'Challans' },
      { key: 'toCutting', label: 'Issued to cutting', format: 'qty' },
      { key: 'toDyeing', label: 'Issued to dyeing / printing', format: 'qty' },
      { key: 'received', label: 'Received back', format: 'qty' },
      { key: 'balance', label: 'Balance at dyer', format: 'qty', alert: 'warn' },
      { key: 'cutReceived', label: 'Received by cutting', format: 'qty' },
      { key: 'returned', label: 'Returned to store', format: 'qty' },
      { key: 'cutPcs', label: 'Pieces cut', format: 'qty' },
    ],
    columns: [
      col('issueDate', 'Date', 'date'),
      col('challanNo', 'Challan No'),
      col('issueTo', 'Issue To'),
      col('party', 'Party'),
      col('remark', 'Remark'),
      col('containerNo', 'Con#'),
      col('qty', 'Qty Issued', 'qty'),
      col('uom', 'UOM'),
      col('receivedQty', 'Dyer Received', 'qty'),
      col('balanceQty', 'Balance at Dyer', 'qty'),
      col('cutReceivedQty', 'Cutting Received', 'qty'),
      col('returnedQty', 'Returned to Store', 'qty'),
      col('cuttingActual', 'Cutting Actual', 'qty'),
      col('avgActual', 'Avg. Actual'),
      col('avgMaster', 'Avg. as per Master'),
    ],
    run: fabricIssueRegister,
  },
};

export const _internal = { allocatePieces };
