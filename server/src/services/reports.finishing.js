/**
 * Finishing reports - External QC, the Alteration Unit, the pipeline.
 *
 *   external-qc-by-order    approved / alteration / rejected % per order and style
 *   external-qc-by-reason   every faulty piece by box and reason, and where it went
 *   checker-report          the Checker Report: faulty pieces External QC traced
 *                           to each checker code (the number on the bag)
 *   external-qc-inspection-defects
 *                           the agency's inspection report (the 26 defects of
 *                           L_InspDefect26) ranked, by Critical / Major / Minor
 *   external-qc-by-unit     the stitching units side by side: offered, the
 *                           three shares, pieces per inspection
 *   external-qc-weekly      approved / alteration / rejected % week by week
 *   alteration-pending      the Alteration Unit's open bags, with their age
 *   alteration-summary      per order and style: received, altered, not
 *                           repairable, pending, oldest pending
 *   finishing-pipeline      every stage balance of an order and style, and
 *                           the proof that they add back up - no double counting
 *
 * A share is of the pieces offered. See domain/finishing.js.
 */

import prisma, { notDeleted } from '../config/prisma.js';
import { D } from '../utils/figures.js';
import { IRON, QC_BOXES, QC_REASONS, ironOf, pctText, shareOf } from '../domain/finishing.js';
import { finishingSums, flowOf } from './finishingFlow.service.js';

const col = (key, label, format = 'text') => ({ key, label, format });
const s = (v) => D(v).toString();

function between(field, from, to) {
  if (!from && !to) return {};
  return { [field]: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } };
}

const qcWhere = (q) => ({
  ...notDeleted,
  ...(q.orderId ? { orderId: q.orderId } : {}),
  ...(q.styleId ? { styleId: q.styleId } : {}),
  ...(q.vendorId ? { agencyId: q.vendorId } : {}),
  // The report screen's Unit filter (L_StitchingUnit).
  ...(q.firmName ? { stitchingUnit: q.firmName } : {}),
  ...between('entryDate', q.dateFrom, q.dateTo),
});

async function names(orderIds, styleIds) {
  const [orders, styles] = await Promise.all([
    prisma.buyerOrder.findMany({ where: { id: { in: [...new Set(orderIds)] } }, select: { id: true, orderNo: true, buyer: { select: { buyerName: true } } } }),
    prisma.style.findMany({ where: { id: { in: [...new Set(styleIds)] } }, select: { id: true, styleNo: true } }),
  ]);
  return {
    order: new Map(orders.map((o) => [o.id, o])),
    style: new Map(styles.map((x) => [x.id, x.styleNo])),
  };
}

/** The boxes and their shares, from summed figures. */
function boxes(sum) {
  const offered = D(sum.pcsOffered);
  const iron = ironOf(sum);
  return {
    pcsOffered: s(offered),
    pcsApproved: s(sum.pcsApproved),
    approvedPct: pctText(shareOf(sum.pcsApproved, offered)),
    pcsAlteration: s(sum.pcsAlteration),
    alterationPct: pctText(shareOf(sum.pcsAlteration, offered)),
    pcsRejected: s(sum.pcsRejected),
    rejectedPct: pctText(shareOf(sum.pcsRejected, offered)),
    pcsBackToIroning: s(iron),
    pcsToAlterationUnit: s(D(sum.pcsAlteration).plus(D(sum.pcsRejected)).minus(iron)),
  };
}

const BOX_SUMS = { pcsOffered: true, pcsApproved: true, pcsAlteration: true, pcsRejected: true, altIron: true, rejIron: true };

const BOX_COLUMNS = [
  col('pcsOffered', 'Offered', 'qty'),
  col('pcsApproved', 'Approved', 'qty'),
  col('approvedPct', 'Approved %'),
  col('pcsAlteration', 'Alteration', 'qty'),
  col('alterationPct', 'Alteration %'),
  col('pcsRejected', 'Rejected', 'qty'),
  col('rejectedPct', 'Rejected %'),
  col('pcsBackToIroning', 'Back to ironing (Iron)', 'qty'),
  col('pcsToAlterationUnit', 'To Alteration Unit', 'qty'),
];

/** The whole filter's figures - what the headline tiles read. */
async function qcTotals(q) {
  const t = await prisma.externalQcEntry.aggregate({ where: qcWhere(q), _sum: BOX_SUMS, _count: { _all: true } });
  const b = boxes(t._sum);
  return {
    inspections: String(t._count._all),
    offered: b.pcsOffered,
    approvedPct: b.approvedPct,
    alterationPct: b.alterationPct,
    rejectedPct: b.rejectedPct,
  };
}

/** A share as a number to sort on; nothing offered sorts last. */
const rank = (part, offered) => shareOf(part, offered) ?? D(-1);

async function qcByOrder(q) {
  const groups = await prisma.externalQcEntry.groupBy({
    by: ['orderId', 'styleId'],
    where: qcWhere(q),
    _sum: BOX_SUMS,
    _count: { _all: true },
    _min: { entryDate: true },
    _max: { entryDate: true },
  });
  const n = await names(groups.map((g) => g.orderId), groups.map((g) => g.styleId));
  // Worst first: the highest rejected share, then the highest alteration share.
  const rows = groups
    .map((g) => ({
      _rej: rank(g._sum.pcsRejected, g._sum.pcsOffered),
      _alt: rank(g._sum.pcsAlteration, g._sum.pcsOffered),
      orderNo: n.order.get(g.orderId)?.orderNo ?? '-',
      buyerName: n.order.get(g.orderId)?.buyer?.buyerName ?? '-',
      styleNo: n.style.get(g.styleId) ?? '-',
      inspections: String(g._count._all),
      firstDate: g._min.entryDate,
      lastDate: g._max.entryDate,
      ...boxes(g._sum),
    }))
    .sort(
      (a, b) =>
        b._rej.comparedTo(a._rej) ||
        b._alt.comparedTo(a._alt) ||
        a.orderNo.localeCompare(b.orderNo) ||
        a.styleNo.localeCompare(b.styleNo),
    )
    .slice(0, q.limit)
    .map(({ _rej, _alt, ...r }) => r);
  return { rows, totals: await qcTotals(q) };
}

async function qcByReason(q) {
  const fields = Object.fromEntries(
    QC_BOXES.flatMap((b) => QC_REASONS.map((r) => [`${b.prefix}${r.suffix}`, true])),
  );
  // The entries themselves rather than one aggregate, so each reason can say
  // the first and last day it was found in the range asked for.
  const entries = await prisma.externalQcEntry.findMany({
    where: qcWhere(q),
    select: { ...fields, entryDate: true, pcsOffered: true, pcsAlteration: true, pcsRejected: true },
  });
  const t = {};
  for (const e of entries) {
    for (const k of Object.keys(e)) if (k !== 'entryDate') t[k] = D(t[k]).plus(D(e[k]));
  }
  const offered = D(t.pcsOffered);
  const faulty = D(t.pcsAlteration).plus(D(t.pcsRejected));

  const rows = QC_REASONS.map((r) => {
    const alt = D(t[`alt${r.suffix}`]);
    const rej = D(t[`rej${r.suffix}`]);
    const total = alt.plus(rej);
    const seen = entries
      .filter((e) => D(e[`alt${r.suffix}`]).plus(D(e[`rej${r.suffix}`])).greaterThan(0))
      .map((e) => e.entryDate)
      .sort((a, b) => a - b);
    return {
      reason: r.key,
      firstDate: seen[0] ?? null,
      lastDate: seen[seen.length - 1] ?? null,
      pcsAlterationBox: s(alt),
      pcsRejectedBox: s(rej),
      pcsTotal: s(total),
      pctOfOffered: pctText(shareOf(total, offered)),
      pctOfFaulty: pctText(shareOf(total, faulty)),
      goesTo: r.key === IRON ? 'Ironing (Re-iron)' : 'Alteration Unit',
    };
  });
  const top = rows.reduce((best, r) => (D(r.pcsTotal).greaterThan(D(best?.pcsTotal)) ? r : best), null);
  return {
    rows,
    totals: {
      inspections: String(entries.length),
      offered: s(offered),
      faulty: s(faulty),
      faultyPct: pctText(shareOf(faulty, offered)),
      topReason: top ? `${top.reason} (${top.pctOfFaulty})` : '-',
    },
  };
}

/**
 * THE CHECKER REPORT. One row per checker code: the faulty pieces External
 * QC traced to it, across how many inspections and orders, and its share of
 * every faulty piece in the period.
 */
async function checkerReport(q) {
  const where = {
    entry: qcWhere(q),
    ...(q.checkerCode ? { checkerCode: String(q.checkerCode).trim().toUpperCase() } : {}),
  };
  const lines = await prisma.externalQcCheckerLine.findMany({
    where,
    select: {
      checkerCode: true,
      pcs: true,
      employee: { select: { empId: true, empName: true } },
      entry: { select: { id: true, entryDate: true, orderId: true, order: { select: { orderNo: true } } } },
    },
  });
  const faulty = (await prisma.externalQcEntry.aggregate({ where: qcWhere(q), _sum: { pcsAlteration: true, pcsRejected: true } }))._sum;
  const allFaulty = D(faulty.pcsAlteration).plus(D(faulty.pcsRejected));

  const by = new Map();
  for (const l of lines) {
    const g = by.get(l.checkerCode)
      ?? { checkerCode: l.checkerCode, employee: null, pcs: D(0), entries: new Set(), orders: new Set(), first: null, last: null };
    g.pcs = g.pcs.plus(D(l.pcs));
    if (!g.first || l.entry.entryDate < g.first) g.first = l.entry.entryDate;
    if (!g.last || l.entry.entryDate > g.last) g.last = l.entry.entryDate;
    g.employee = g.employee ?? l.employee;
    g.entries.add(l.entry.id);
    g.orders.add(l.entry.order.orderNo);
    by.set(l.checkerCode, g);
  }
  const traced = [...by.values()].reduce((a, g) => a.plus(g.pcs), D(0));
  const rows = [...by.values()]
    .sort((a, b) => b.pcs.comparedTo(a.pcs) || a.checkerCode.localeCompare(b.checkerCode))
    .slice(0, q.limit)
    .map((g) => ({
      checkerCode: g.checkerCode,
      checkerName: g.employee?.empName ?? '-',
      inspections: String(g.entries.size),
      firstDate: g.first,
      lastDate: g.last,
      orders: [...g.orders].sort().join(', '),
      pcsExternalFaulty: s(g.pcs),
      shareOfTraced: pctText(shareOf(g.pcs, traced)),
      shareOfAllFaulty: pctText(shareOf(g.pcs, allFaulty)),
    }));
  return {
    rows,
    totals: {
      checkers: String(by.size),
      traced: s(traced),
      tracedPct: pctText(shareOf(traced, allFaulty)),
      allFaulty: s(allFaulty),
      untraced: s(allFaulty.minus(traced)),
    },
  };
}

// ===========================================================================
//  THE INSPECTION REPORT, BY DEFECT
// ===========================================================================

export const SEVERITIES = [
  { code: 'CRITICAL', key: 'critical', label: 'Critical' },
  { code: 'MAJOR', key: 'major', label: 'Major' },
  { code: 'MINOR', key: 'minor', label: 'Minor' },
];

/**
 * The defects of the agency's inspection reports, most found first. The
 * pieces inspected are the pieces offered on the entries that carry a
 * report - an entry with no grid keyed found nothing, it was not looked at.
 * With a severity chosen, only that column is counted and ranked.
 */
async function qcDefects(q) {
  const sev = SEVERITIES.find((x) => x.code === q.severity)?.key ?? null;
  const count = (l) => (sev ? l[sev] : l.critical + l.major + l.minor);
  const entries = await prisma.externalQcEntry.findMany({
    where: qcWhere(q),
    select: {
      id: true,
      entryDate: true,
      orderId: true,
      pcsOffered: true,
      inspectionLines: { select: { particular: true, critical: true, major: true, minor: true } },
    },
  });
  const reported = entries.filter((e) => e.inspectionLines.length);
  const inspected = reported.reduce((a, e) => a.plus(D(e.pcsOffered)), D(0));

  const by = new Map();
  const sums = { critical: 0, major: 0, minor: 0 };
  for (const e of reported) {
    for (const l of e.inspectionLines) {
      for (const x of SEVERITIES) sums[x.key] += l[x.key];
      if (!count(l)) continue;
      const g = by.get(l.particular)
        ?? { particular: l.particular, critical: 0, major: 0, minor: 0, entries: new Set(), orders: new Set(), first: null, last: null };
      for (const x of SEVERITIES) g[x.key] += l[x.key];
      g.entries.add(e.id);
      g.orders.add(e.orderId);
      if (!g.first || e.entryDate < g.first) g.first = e.entryDate;
      if (!g.last || e.entryDate > g.last) g.last = e.entryDate;
      by.set(l.particular, g);
    }
  }
  const all = sev ? sums[sev] : sums.critical + sums.major + sums.minor;
  const ranked = [...by.values()]
    .map((g) => ({ ...g, n: count(g) }))
    .sort((a, b) => b.n - a.n || b.critical - a.critical || b.major - a.major || a.particular.localeCompare(b.particular));

  const rows = ranked.slice(0, q.limit).map((g, i) => ({
    rank: String(i + 1),
    particular: g.particular,
    critical: String(g.critical),
    major: String(g.major),
    minor: String(g.minor),
    total: String(g.critical + g.major + g.minor),
    pctOfDefects: pctText(shareOf(g.n, all)),
    defectRatio: pctText(shareOf(g.n, inspected)),
    inspections: String(g.entries.size),
    orders: String(g.orders.size),
    firstDate: g.first,
    lastDate: g.last,
  }));

  const top = ranked[0];
  return {
    rows,
    totals: {
      reports: `${reported.length} of ${entries.length}`,
      inspected: s(inspected),
      defects: String(all),
      defectRatio: pctText(shareOf(all, inspected)),
      critical: String(sums.critical),
      major: String(sums.major),
      minor: String(sums.minor),
      topDefect: top ? `${top.particular} (${pctText(shareOf(top.n, all))})` : '-',
    },
    charts: ranked.length
      ? [{
        key: 'defects',
        title: sev ? `${SEVERITIES.find((x) => x.key === sev).label} defects` : 'Defects found',
        note: `${all} across ${ranked.length} defect${ranked.length === 1 ? '' : 's'}`,
        unit: 'pcs',
        bars: ranked.slice(0, 10).map((g) => ({
          label: g.particular,
          value: String(g.n),
          display: String(g.n),
          sub: `${g.critical} critical, ${g.major} major, ${g.minor} minor`,
        })),
      }]
      : [],
  };
}

// ===========================================================================
//  THE STITCHING UNITS, SIDE BY SIDE
// ===========================================================================

export const NOT_RECORDED = 'Not recorded';

/** A difference of two shares in percentage points: "+2.4 pts", "-0.8 pts". */
export function ptsText(share, base) {
  if (share == null || base == null) return '-';
  const d = D(share).minus(D(base)).mul(100).toDecimalPlaces(1);
  return `${d.greaterThan(0) ? '+' : ''}${d.toFixed(1)} pts`;
}

/** Sums the box figures of a set of entries. */
function addBoxes(into, e) {
  for (const k of Object.keys(BOX_SUMS)) into[k] = D(into[k]).plus(D(e[k]));
  return into;
}

/**
 * External QC per stitching unit - the unit whose pieces were offered. Worst
 * first. Entries keyed before the unit was asked for sit in one "Not
 * recorded" row at the foot, and are left out of the charts.
 */
async function qcByUnit(q) {
  const entries = await prisma.externalQcEntry.findMany({
    where: qcWhere(q),
    select: { stitchingUnit: true, orderId: true, entryDate: true, ...BOX_SUMS },
  });
  const all = entries.reduce(addBoxes, {});
  const allApproved = shareOf(all.pcsApproved, all.pcsOffered);

  const by = new Map();
  for (const e of entries) {
    const unit = e.stitchingUnit ?? NOT_RECORDED;
    const g = by.get(unit) ?? { unit, n: 0, orders: new Set(), sum: {}, first: null, last: null };
    g.n += 1;
    g.orders.add(e.orderId);
    if (!g.first || e.entryDate < g.first) g.first = e.entryDate;
    if (!g.last || e.entryDate > g.last) g.last = e.entryDate;
    addBoxes(g.sum, e);
    by.set(unit, g);
  }
  const groups = [...by.values()].sort(
    (a, b) =>
      (a.unit === NOT_RECORDED) - (b.unit === NOT_RECORDED) ||
      rank(b.sum.pcsRejected, b.sum.pcsOffered).comparedTo(rank(a.sum.pcsRejected, a.sum.pcsOffered)) ||
      rank(b.sum.pcsAlteration, b.sum.pcsOffered).comparedTo(rank(a.sum.pcsAlteration, a.sum.pcsOffered)) ||
      a.unit.localeCompare(b.unit),
  );

  const rows = groups.slice(0, q.limit).map((g) => ({
    unit: g.unit,
    inspections: String(g.n),
    orders: String(g.orders.size),
    firstDate: g.first,
    lastDate: g.last,
    avgPcs: D(g.sum.pcsOffered).div(g.n).toDecimalPlaces(1).toString(),
    ...boxes(g.sum),
    approvedVsAll: ptsText(shareOf(g.sum.pcsApproved, g.sum.pcsOffered), allApproved),
  }));

  const recorded = groups.filter((g) => g.unit !== NOT_RECORDED);
  const bar = (field) => (g) => {
    const share = shareOf(g.sum[field], g.sum.pcsOffered) ?? D(0);
    return {
      label: g.unit,
      value: share.mul(100).toDecimalPlaces(1).toString(),
      display: pctText(share),
      sub: `of ${s(g.sum.pcsOffered)} offered, ${g.n} inspection${g.n === 1 ? '' : 's'}`,
    };
  };
  const byShare = (field) => [...recorded].sort(
    (a, b) => rank(b.sum[field], b.sum.pcsOffered).comparedTo(rank(a.sum[field], a.sum.pcsOffered)) || a.unit.localeCompare(b.unit),
  );

  return {
    rows,
    totals: {
      units: String(recorded.length),
      inspections: String(entries.length),
      offered: s(all.pcsOffered),
      approvedPct: pctText(allApproved),
      rejectedPct: pctText(shareOf(all.pcsRejected, all.pcsOffered)),
      notRecorded: s(by.get(NOT_RECORDED)?.sum.pcsOffered ?? 0),
    },
    charts: recorded.length
      ? [
        { key: 'approved', title: 'Approved %', unit: '%', max: 100, bars: byShare('pcsApproved').map(bar('pcsApproved')) },
        { key: 'rejected', title: 'Rejected %', unit: '%', bars: byShare('pcsRejected').map(bar('pcsRejected')) },
      ]
      : [],
  };
}

// ===========================================================================
//  WEEK BY WEEK
// ===========================================================================

const DAY = 24 * 60 * 60 * 1000;

/**
 * The Monday a date falls in. An entry date is a calendar day stored at UTC
 * midnight, so the UTC weekday is the day's own.
 */
export function weekStartOf(date) {
  const d = new Date(date);
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
}

/**
 * The three shares week by week, newest first, and how the approved share
 * moved on the week before it that had an inspection.
 */
async function qcWeekly(q) {
  const entries = await prisma.externalQcEntry.findMany({
    where: qcWhere(q),
    select: { entryDate: true, ...BOX_SUMS },
  });
  const by = new Map();
  for (const e of entries) {
    const start = weekStartOf(e.entryDate);
    const k = start.getTime();
    const g = by.get(k) ?? { start, n: 0, sum: {} };
    g.n += 1;
    addBoxes(g.sum, e);
    by.set(k, g);
  }
  const weeks = [...by.values()].sort((a, b) => a.start - b.start);
  const share = (g, field) => shareOf(g.sum[field], g.sum.pcsOffered);

  const rows = weeks
    .map((g, i) => ({
      weekStart: g.start,
      weekEnd: new Date(g.start.getTime() + 6 * DAY),
      inspections: String(g.n),
      ...boxes(g.sum),
      approvedChange: i ? ptsText(share(g, 'pcsApproved'), share(weeks[i - 1], 'pcsApproved')) : '-',
      rejectedChange: i ? ptsText(share(g, 'pcsRejected'), share(weeks[i - 1], 'pcsRejected')) : '-',
    }))
    .reverse()
    .slice(0, q.limit);

  const all = entries.reduce(addBoxes, {});
  const latest = weeks[weeks.length - 1];
  const before = weeks[weeks.length - 2];
  const shown = weeks.slice(-12);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDay = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;

  return {
    rows,
    totals: {
      weeks: String(weeks.length),
      approvedPct: pctText(shareOf(all.pcsApproved, all.pcsOffered)),
      rejectedPct: pctText(shareOf(all.pcsRejected, all.pcsOffered)),
      latestApprovedPct: latest ? pctText(share(latest, 'pcsApproved')) : '-',
      latestChange: latest && before ? ptsText(share(latest, 'pcsApproved'), share(before, 'pcsApproved')) : '-',
    },
    charts: shown.length
      ? [{
        key: 'approved-by-week',
        title: 'Approved % by week',
        note: `${shown.length} week${shown.length === 1 ? '' : 's'}, oldest first`,
        unit: '%',
        max: 100,
        bars: shown.map((g) => ({
          label: `${fmtDay(g.start)} - ${fmtDay(new Date(g.start.getTime() + 6 * DAY))}`,
          value: (share(g, 'pcsApproved') ?? D(0)).mul(100).toDecimalPlaces(1).toString(),
          display: pctText(share(g, 'pcsApproved')),
          sub: `${pctText(share(g, 'pcsAlteration'))} alteration, ${pctText(share(g, 'pcsRejected'))} rejected`,
        })),
      }]
      : [],
  };
}

/**
 * Every stage of an order and style after the stitching units, net. The
 * Difference column is (sum of the stages) - (received from the units): zero
 * on every row, because a piece sent back leaves the stage that sent it.
 */
export async function finishingPipeline(q) {
  const sums = await finishingSums(prisma, q.orderId ? { orderId: q.orderId } : {});
  const flows = [...sums.values()].map((x) => ({ ...x, f: flowOf(x) }));
  const n = await names(flows.map((x) => x.orderId), flows.map((x) => x.styleId));
  const rows = flows
    .map(({ orderId, styleId, f }) => ({
      orderNo: n.order.get(orderId)?.orderNo ?? '-',
      styleNo: n.style.get(styleId) ?? '-',
      receivedFromUnits: s(f.receivedFromUnits),
      atIroning: s(f.atIroning),
      damageUndecided: s(f.damageUndecided),
      waitingForQc: s(f.waitingForQc),
      approved: s(f.approved),
      reIronPending: s(f.reIronPending),
      atAlteration: s(f.atAlteration),
      alteredPending: s(f.alteredPending),
      rejected: s(f.rejected),
      accounted: s(f.accounted),
      difference: s(f.difference),
    }))
    .sort((a, b) => a.orderNo.localeCompare(b.orderNo) || a.styleNo.localeCompare(b.styleNo))
    .slice(0, q.limit);
  const sum = (k) => s(rows.reduce((a, r) => a.plus(D(r[k])), D(0)));
  return {
    rows,
    totals: { receivedFromUnits: sum('receivedFromUnits'), accounted: sum('accounted'), difference: sum('difference'), approved: sum('approved') },
  };
}

export const FINISHING_REPORTS = {
  'external-qc-by-order': {
    title: 'External QC - by order',
    description: 'Per order and style, worst first: pieces offered to the external agency and the share approved, sent for alteration and rejected, and where the faulty pieces went.',
    permission: 'EXTERNAL_QC.VIEW',
    excelRef: '— derived from External QC entries',
    category: 'PRODUCTION',
    filters: ['orderId', 'styleId', 'vendorId', 'firmName', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'inspections', label: 'Inspections' },
      { key: 'offered', label: 'Offered' },
      { key: 'approvedPct', label: 'Approved', format: 'text' },
      { key: 'alterationPct', label: 'Alteration', format: 'text' },
      { key: 'rejectedPct', label: 'Rejected', format: 'text' },
    ],
    columns: [
      col('orderNo', 'Order No'),
      col('buyerName', 'Buyer'),
      col('styleNo', 'Style'),
      col('inspections', 'Inspections'),
      col('firstDate', 'First inspection', 'date'),
      col('lastDate', 'Last inspection', 'date'),
      ...BOX_COLUMNS,
    ],
    run: qcByOrder,
  },
  'external-qc-by-reason': {
    title: 'External QC - by reason',
    description: 'Every faulty piece by reason (Alter, Iron, Defected, Spoiled, Other), in the Alteration and the Rejected box, as a share of the pieces offered, and where it went next.',
    permission: 'EXTERNAL_QC.VIEW',
    excelRef: '— derived from External QC entries',
    category: 'PRODUCTION',
    filters: ['orderId', 'styleId', 'vendorId', 'firmName', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'offered', label: 'Offered' },
      { key: 'faulty', label: 'Faulty' },
      { key: 'faultyPct', label: 'Faulty share', format: 'text' },
      { key: 'topReason', label: 'Top reason', format: 'text' },
    ],
    columns: [
      col('reason', 'Reason'),
      col('firstDate', 'First found', 'date'),
      col('lastDate', 'Last found', 'date'),
      col('pcsAlterationBox', 'Alteration box', 'qty'),
      col('pcsRejectedBox', 'Rejected box', 'qty'),
      col('pcsTotal', 'Total', 'qty'),
      col('pctOfOffered', '% of offered'),
      col('pctOfFaulty', '% of faulty'),
      col('goesTo', 'Goes to'),
    ],
    run: qcByReason,
  },
  'checker-report': {
    title: 'Checker Report',
    description: 'Per checker code (the number marked on the bag): the faulty pieces External QC traced to it - sent for alteration or rejected - across inspections and orders, and its share of all faulty pieces.',
    permission: 'EXTERNAL_QC.VIEW',
    excelRef: '— derived from External QC checker codes',
    category: 'PRODUCTION',
    filters: ['checkerCode', 'orderId', 'styleId', 'vendorId', 'firmName', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'allFaulty', label: 'Faulty' },
      { key: 'traced', label: 'Traced to a checker' },
      { key: 'tracedPct', label: 'Traced share', format: 'text' },
      { key: 'untraced', label: 'Not traced', alert: 'warn' },
      { key: 'checkers', label: 'Checkers' },
    ],
    columns: [
      col('checkerCode', 'Checker code'),
      col('checkerName', 'Checker'),
      col('inspections', 'Inspections'),
      col('firstDate', 'First inspection', 'date'),
      col('lastDate', 'Last inspection', 'date'),
      col('orders', 'Orders'),
      col('pcsExternalFaulty', 'External QC rejects traced', 'qty'),
      col('shareOfTraced', '% of traced'),
      col('shareOfAllFaulty', '% of all faulty'),
    ],
    run: checkerReport,
  },
  'external-qc-inspection-defects': {
    title: 'External QC - inspection defects',
    description: "The defects on the agency's inspection reports, most found first, by Critical, Major and Minor, with each defect's share of all defects and of the pieces inspected.",
    permission: 'EXTERNAL_QC.VIEW',
    excelRef: '— derived from External Secondary Checking (the inspection report)',
    category: 'PRODUCTION',
    filters: ['severity', 'orderId', 'styleId', 'vendorId', 'firmName', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'reports', label: 'Inspections with a report', format: 'text' },
      { key: 'inspected', label: 'Pcs inspected' },
      { key: 'defects', label: 'Defects' },
      { key: 'defectRatio', label: 'Defect ratio', format: 'text' },
      { key: 'critical', label: 'Critical', alert: 'bad' },
      { key: 'major', label: 'Major' },
      { key: 'minor', label: 'Minor' },
      { key: 'topDefect', label: 'Top defect', format: 'text' },
    ],
    columns: [
      col('rank', 'Rank'),
      col('particular', 'Defect'),
      col('critical', 'Critical', 'qty'),
      col('major', 'Major', 'qty'),
      col('minor', 'Minor', 'qty'),
      col('total', 'Total', 'qty'),
      col('pctOfDefects', '% of defects'),
      col('defectRatio', '% of pcs inspected'),
      col('inspections', 'Inspections found in'),
      col('orders', 'Orders'),
      col('firstDate', 'First found', 'date'),
      col('lastDate', 'Last found', 'date'),
    ],
    run: qcDefects,
  },
  'external-qc-by-unit': {
    title: 'External QC - by stitching unit',
    description: 'The stitching units side by side: pieces offered to External QC, the share approved, sent for alteration and rejected, pieces per inspection, and each unit against all units.',
    permission: 'EXTERNAL_QC.VIEW',
    excelRef: '— derived from External QC entries',
    category: 'PRODUCTION',
    filters: ['orderId', 'styleId', 'vendorId', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'units', label: 'Units' },
      { key: 'inspections', label: 'Inspections' },
      { key: 'offered', label: 'Offered' },
      { key: 'approvedPct', label: 'Approved, all units', format: 'text' },
      { key: 'rejectedPct', label: 'Rejected, all units', format: 'text' },
      { key: 'notRecorded', label: 'Offered, unit not recorded', alert: 'warn' },
    ],
    columns: [
      col('unit', 'Stitching unit'),
      col('inspections', 'Inspections'),
      col('orders', 'Orders'),
      col('firstDate', 'First inspection', 'date'),
      col('lastDate', 'Last inspection', 'date'),
      col('avgPcs', 'Avg pcs / inspection', 'qty'),
      ...BOX_COLUMNS,
      col('approvedVsAll', 'Approved % vs all units'),
    ],
    run: qcByUnit,
  },
  'external-qc-weekly': {
    title: 'External QC - weekly trend',
    description: 'Approved, alteration and rejected % week by week (Monday to Sunday), newest first, with the change in the approved and rejected share on the week before.',
    permission: 'EXTERNAL_QC.VIEW',
    excelRef: '— derived from External QC entries',
    category: 'PRODUCTION',
    filters: ['orderId', 'styleId', 'vendorId', 'firmName', 'dateFrom', 'dateTo'],
    tiles: [
      { key: 'weeks', label: 'Weeks' },
      { key: 'approvedPct', label: 'Approved, all weeks', format: 'text' },
      { key: 'rejectedPct', label: 'Rejected, all weeks', format: 'text' },
      { key: 'latestApprovedPct', label: 'Approved, latest week', format: 'text' },
      { key: 'latestChange', label: 'Change on the week before', format: 'text' },
    ],
    columns: [
      col('weekStart', 'Week from', 'date'),
      col('weekEnd', 'Week to', 'date'),
      col('inspections', 'Inspections'),
      ...BOX_COLUMNS,
      col('approvedChange', 'Approved % change'),
      col('rejectedChange', 'Rejected % change'),
    ],
    run: qcWeekly,
  },
};
