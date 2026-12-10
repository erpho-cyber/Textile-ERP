/**
 * Operational reports.
 *
 * ===========================================================================
 *  ONE REGISTRY, NOT FOURTEEN ENDPOINTS
 * ===========================================================================
 *
 * Every report is a row in `REPORTS` below, carrying its own title, the
 * permission it needs, the filters it accepts, the columns it returns and the
 * function that runs it. Three things follow from that shape:
 *
 *   RBAC IS DECLARED ONCE.  `permission` on the descriptor is the only place a
 *      report's access is stated, and `/reports` filters the catalogue by it -
 *      so a user is never offered a report the API would refuse. The route
 *      checks it again on every run, which is what actually protects the data.
 *
 *   THE UI NEEDS NO PER-REPORT CODE.  Columns are described here - key, label,
 *      alignment, format - so one React screen renders all fourteen and the CSV
 *      export works for all fourteen. Fourteen bespoke screens would be
 *      fourteen chances to format a quantity differently.
 *
 *   NOTHING IS COMPUTED IN THE BROWSER.  Every derived figure a report shows -
 *      an ageing bucket, a shortfall, a fill percentage - is worked out here in
 *      Decimal and sent as a string. Same rule as everywhere else in this
 *      application.
 *
 * ---------------------------------------------------------------------------
 *  SCOPE
 *
 *  Fourteen reports, one per implemented module, exactly as the brief lists
 *  them. There is deliberately no report for stitching, hourly monitoring, QC
 *  records, packing, dispatch or reconciliation - those modules do not exist in
 *  this system, and a report is not a permitted way to smuggle one in.
 * ---------------------------------------------------------------------------
 */

import { ApiError } from '../utils/ApiError.js';
import { toCsv as writeCsv } from '../utils/csv.js';
import { D } from '../utils/figures.js';
import { EXTRA_REPORTS } from './reports.extra.js';
import { INVENTORY_ANALYSIS_REPORTS } from './reports.inventory.js';
import { STOCK_DETAIL_REPORTS } from './reports.stock.js';
import { PRODUCTION_REPORTS } from './reports.production.js';
import { FINISHING_REPORTS } from './reports.finishing.js';
import { VENDOR_REPORTS } from './reports.vendor.js';
import { COST_REPORTS } from './reports.cost.js';
import { STOCK_LEDGER_REPORTS } from './reports.stockLedger.js';
import { FULFILMENT_REPORTS } from './reports.fulfilment.js';
import { FABRIC_TRAIL_REPORTS } from './reports.fabricTrail.js';
import { FABRIC_ISSUE_REPORTS } from './reports.fabricIssue.js';

// ===========================================================================
//  THE REPORTS
// ===========================================================================

/**
 * Every report the system offers.
 *
 * `filters` names what the report accepts, so the screen can render the right
 * controls without a per-report component.
 */
export const REPORTS = {
  // -------------------------------------------------------------------------
  //  ORDERS AND PLANNING
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  //  STORE
  // -------------------------------------------------------------------------



  // -------------------------------------------------------------------------
  //  JOB WORK
  //
  //  Dyeing and printing are separate reports because they are separate
  //  conversations with separate vendors, even though one register holds both.
  // -------------------------------------------------------------------------


  // -------------------------------------------------------------------------
  //  CUTTING
  // -------------------------------------------------------------------------


  // Cutting efficiency, stock valuation, ITC-04, TNA - see reports.extra.js.
  ...EXTRA_REPORTS,

  // Supplier-wise stock and supplier yield - see reports.inventory.js.
  ...INVENTORY_ANALYSIS_REPORTS,

  // Stock details: stage-wise, product-wise, SKU-wise - see reports.stock.js.
  ...STOCK_DETAIL_REPORTS,

  // Ironing: daily output by ironer and order, and the balance waiting.
  ...PRODUCTION_REPORTS,

  // Phase 4: External QC by order / reason, the Checker Report, the
  // Alteration Unit's pending and summary, and the net pipeline.
  ...FINISHING_REPORTS,

  // Vendor performance: job workers' shrinkage and punctuality, suppliers'
  // delivery against the PO date, and defect reasons across every QC stage.
  ...VENDOR_REPORTS,

  // Stock and cost analysis: items below their reorder level.
  ...COST_REPORTS,

  // The Inventory category of the Reports Center - docs/INVENTORY-REPORTS.md.
  // Inventory Summary, Stock Movement, Inventory Adjustments.
  ...STOCK_LEDGER_REPORTS,
  // Packing History, Shipment Details.
  ...FULFILMENT_REPORTS,
  // Fabric Stage-wise, GRN Audit Trail, Dyeing Ledger, Fabric Mapping.
  ...FABRIC_TRAIL_REPORTS,
  // Fabric Issue Register - challan-wise, cutting and dyeing.
  ...FABRIC_ISSUE_REPORTS,
};

/**
 * Reports that are not listed in the Reports Center.
 *
 * The inventory reports they were are replaced there by the ones above, but
 * each still drives a screen of its own - Stock Details, Inventory Analysis,
 * Cost Analysis, Vendor Performance - which runs it from this registry. So
 * they stay registered, permission-checked and exportable, and the catalogue
 * marks them `listed: false` for the Reports Center to leave out.
 */
export const UNLISTED = new Set([
  'stock-by-stage',
  'stock-by-product',
  'stock-by-sku',
  'stock-valuation',
  'supplier-stock',
  'supplier-yield',
  'below-reorder',
]);

// ===========================================================================
//  THE CATALOGUE
// ===========================================================================

/**
 * The reports this user may actually run.
 *
 * Filtered by permission so nobody is offered a report the API would refuse.
 * The route checks the same permission again on every run.
 *
 * @param has - Permission check function
 * @param category - Optional: filter by report category (INVENTORY, STAFF_EFFICIENCY, PLANNING, PROCUREMENT)
 */
export function catalogue(has, category) {
  return Object.entries(REPORTS)
    .filter(([, r]) => has(r.permission) && (!category || r.category === category))
    .map(([key, r]) => ({
      key,
      title: r.title,
      description: r.description,
      permission: r.permission,
      excelRef: r.excelRef,
      category: r.category,
      filters: r.filters,
      columns: r.columns,
      tiles: r.tiles ?? [],
      // What the date range filters on - "GRN date", "Shipment date".
      dateLabel: r.dateLabel ?? null,
      // Days the screen's date range starts on when none is given.
      defaultDays: r.defaultDays ?? null,
      listed: !UNLISTED.has(key),
    }));
}

/** Looks a report up, refusing an unknown key rather than returning nothing. */
export function descriptorFor(key) {
  const report = REPORTS[key];
  if (!report) {
    throw ApiError.notFound(`Report "${key}"`);
  }
  return report;
}

/**
 * Runs a report.
 *
 * Row limits are applied by each query. These are operational reports over one
 * factory's live documents, not analytics over history - but a limit is still
 * passed so a mis-set date filter cannot pull the whole table into a browser.
 */
/**
 * The most rows any single report will ever assemble.
 *
 * A guard against a filterless run on a table that has grown, not a page size.
 * A report that hits it says so - see `truncated` below - so the reader is
 * told their figures are partial rather than left to assume they are whole.
 */
const HARD_CAP = 5000;

/** Rows on a page of a report, and the most anybody may ask for at once. */
const DEFAULT_PAGE_SIZE = 20;
// As large as HARD_CAP, so Print can ask for the whole report in one page.
const MAX_PAGE_SIZE = HARD_CAP;

/**
 * Runs one report and returns one page of it.
 *
 * ===========================================================================
 *  THE TOTALS ARE OF THE WHOLE REPORT. THE ROWS ARE ONE PAGE.
 * ===========================================================================
 *
 * Every report descriptor computes its `totals` by walking the rows it
 * selected. That is what makes paging here delicate: had the descriptor been
 * handed a `skip` and a `take`, "Total PO value" would quietly have become
 * "total PO value of the fifty lines on this page" - a figure that changes as
 * you page through, is wrong on every page but the first, and looks exactly
 * like the right answer.
 *
 * So the descriptor still selects the whole filtered set and still totals all
 * of it. The paging happens here, afterwards, on the assembled rows.
 *
 * ---------------------------------------------------------------------------
 *  WHAT THIS BUYS, AND WHAT IT DOES NOT
 *
 *  It buys the payload and the render: a fourteen-column report of 2,000 rows
 *  was ~2 MB of JSON and 28,000 table cells for a browser to lay out, on every
 *  run. A page is fifty rows of that.
 *
 *  It does NOT reduce the database's work - the query behind the report still
 *  reads every matching row, because the totals are made of them. Pushing the
 *  paging down to SQL would mean giving every one of the fourteen reports a
 *  second, aggregate-only query to compute its totals from. That is the right
 *  change if these reports ever get slow at the database rather than in the
 *  browser; it is not the problem today, and fourteen hand-written aggregates
 *  is a large surface to get subtly wrong for a gain nobody can currently
 *  measure.
 *
 *  The CSV export deliberately does not page. An export is for the whole
 *  report - see the csv controller.
 * ---------------------------------------------------------------------------
 */
/**
 * Assembles a whole report: every row the filters matched, and the totals over
 * all of them. Shared by the paged screen and the unpaged export, so the two
 * can never disagree about what the report contains.
 */
async function assemble(key, query) {
  const report = descriptorFor(key);

  /*
   * F-11 - THE CALLER'S CEILING IS HONOURED, CLAMPED TO OURS.
   *
   * This read `{ ...query, limit: HARD_CAP }`, which overwrote the caller's
   * value unconditionally. `limit` is validated, documented and capped at 2000
   * by report.validator.js, and then never reached a report: an API consumer
   * asking for 100 rows got no error, no warning and five thousand.
   *
   * An advertised filter that does nothing is worse than an absent one,
   * because the caller has no way to find out. The choice was to honour it or
   * to stop advertising it, and honouring it costs one line.
   *
   * `Math.min` and not the caller's value alone: HARD_CAP is not a default the
   * caller may raise, it is the ceiling that stops a filterless run pulling a
   * whole table into a browser. A request for more than it is served the cap,
   * and `truncated` below tells the reader the figures are partial.
   */
  const limit = Math.min(query.limit ?? HARD_CAP, HARD_CAP);
  const result = await report.run({ ...query, limit });
  const rows = result.rows ?? [];

  return {
    key,
    title: report.title,
    description: report.description,
    excelRef: report.excelRef,
    columns: report.columns,
    generatedAt: new Date().toISOString(),
    ...result,
    rows,
    /** The Total row, column by column, over every matched row. */
    columnTotals: columnTotals(report.columns, rows),
    /** Every row the filters matched - what the totals describe. */
    rowCount: rows.length,
    /**
     * F-11: measured against the limit ACTUALLY APPLIED, not against HARD_CAP.
     * A caller who asked for 100 rows and got 100 has a truncated report and
     * has to be told so; comparing against the cap would have called it whole.
     */
    truncated: rows.length >= limit,
    /** What bounded this run, so a caller can see their own limit took effect. */
    limit,
  };
}

/**
 * The WHOLE report, unpaged. What an export is for.
 *
 * Its own function rather than an option on `run()`, because the difference
 * matters too much to hide in a flag: a CSV that silently held one page of a
 * report would be a spreadsheet somebody reconciles against and finds short,
 * with nothing on the file to say why.
 */
export async function runForExport(key, query, caller) {
  return (await cachedAssemble(key, query, caller)).report;
}

// ===========================================================================
//  A FINISHED REPORT IS KEPT FOR A MINUTE
// ===========================================================================
//
//  Page 2, a different page size, the CSV of what is on screen - each of those
//  asked for the whole report to be assembled again, because the totals are of
//  the whole report (see `run` below). Now the assembled report is kept for
//  REPORT_CACHE_MS, per user and per filter set, and those requests only cut
//  a different page out of it.
//
//  Per user, so a report that reads registers by the caller's own permissions
//  (`can`) is never handed to someone who may see less. Opening a report asks
//  for `fresh`, so a document posted a moment ago is in it; only paging and
//  exporting within the minute reuse it. Changing a filter is a different set,
//  so it always runs.

const REPORT_CACHE_MS = Number(process.env.REPORT_CACHE_MS) || 60_000;
const REPORT_CACHE_MAX = 100;
const cache = new Map();

/** What makes two runs the same report: who, which report, which filters. */
export function cacheKeyOf(key, query, userId) {
  // eslint-disable-next-line no-unused-vars
  const { page, pageSize, can, fresh, ...filters } = query ?? {};
  const pairs = Object.keys(filters)
    .sort()
    .map((k) => [k, filters[k]]);
  return JSON.stringify([key, userId ?? null, pairs]);
}

async function cachedAssemble(key, query, { userId, fresh } = {}) {
  const now = Date.now();
  for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);

  const { fresh: _f, ...clean } = query ?? {};
  // No user, no cache: the run cannot be told apart from anyone else's.
  if (!userId) return { report: await assemble(key, clean), cached: false };

  const ck = cacheKeyOf(key, query, userId);
  const hit = !fresh && cache.get(ck);
  if (hit) return { report: await hit.promise, cached: true };

  // The promise is kept, not the result, so two requests arriving together
  // (the page and its export) share one run instead of racing two.
  const promise = assemble(key, clean);
  cache.set(ck, { promise, expires: now + REPORT_CACHE_MS });
  while (cache.size > REPORT_CACHE_MAX) cache.delete(cache.keys().next().value);
  try {
    return { report: await promise, cached: false };
  } catch (err) {
    if (cache.get(ck)?.promise === promise) cache.delete(ck);
    throw err;
  }
}

/** Empties the cache - for tests. */
export function clearReportCache() {
  cache.clear();
}

/**
 * Cuts an assembled report into one page, and describes the cut.
 *
 * Exported and pure so the arithmetic can be driven directly - see
 * test/dashboard.rules.test.js. Paging arithmetic is where off-by-ones live,
 * and an off-by-one here does not throw: it silently drops a row between two
 * pages, or shows an empty table that reads as "no results".
 *
 * Three behaviours worth stating:
 *
 *   `pageSize` is clamped into [1, MAX_PAGE_SIZE], so a hand-edited URL cannot
 *   ask for the whole table in one response.
 *
 *   `page` is clamped to the last page that exists. Narrowing a filter while
 *   on page seven of the old result would otherwise return nothing at all,
 *   which looks exactly like "your filter matched nothing".
 *
 *   An empty report has `pageCount: 1`, not 0 - it is one empty page, and
 *   "Page 1 of 0" is not a thing to put in front of somebody.
 */
export function pageOf(rows, { page: wantPage, pageSize: wantSize } = {}) {
  const all = rows ?? [];
  const pageSize = Math.min(Math.max(Number(wantSize) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const pageCount = Math.max(Math.ceil(all.length / pageSize), 1);
  const page = Math.min(Math.max(Number(wantPage) || 1, 1), pageCount);
  const skip = (page - 1) * pageSize;

  return {
    rows: all.slice(skip, skip + pageSize),
    meta: {
      total: all.length,
      page,
      pageSize,
      pageCount,
      hasNext: page < pageCount,
      hasPrev: page > 1,
    },
  };
}

export async function run(key, query, caller) {
  const { report: full, cached } = await cachedAssemble(key, query, caller);
  const { rows, meta } = pageOf(full.rows, query);

  return {
    ...full,
    /** One page. `rowCount` and `totals` above still cover the whole report. */
    rows,
    meta,
    cached,
  };
}

// ===========================================================================
//  CSV
// ===========================================================================

/**
 * Renders a finished report as CSV.
 *
 * Done on the server so the exported file and the screen carry the same
 * figures — a client-side exporter would be a second place a number could be
 * formatted, and a spreadsheet is exactly where a discrepancy would be
 * discovered months later.
 */
export function toCsv(report) {
  // The escaping itself lives in utils/csv.js, which is also what the master
  // IMPORT reads with. One writer and one reader that agree is what lets an
  // exported file be edited and sent back - see the note at the head of that
  // file.
  return writeCsv(report.columns, rowsWithTotal(report));
}

/**
 * The report's rows with the Total row last, labelled in the first column -
 * what the CSV and the Excel download carry, so a file reads the same as the
 * printed report.
 */
export function rowsWithTotal(report) {
  const totals = report.columnTotals ?? columnTotals(report.columns, report.rows);
  const rows = [...report.rows];
  if (rows.length && Object.keys(totals).length) {
    const first = report.columns[0]?.key;
    rows.push({ ...(first ? { [first]: 'Total' } : {}), ...totals });
  }
  return rows;
}

/**
 * Numeric columns that must NOT be added up in a report's Total row.
 *
 * A rate, an average, an age in days, a rank or a reorder level is a number,
 * but the sum of fifty of them means nothing - and a Total row that prints
 * one invites somebody to read it as a figure.
 */
const NOT_ADDITIVE = /rate|avg|days|turnaround|level|version|rank|competing/i;

/**
 * The Total row printed under a report and at the foot of its CSV: one sum
 * per additive `qty` / `money` column, over EVERY row the filters matched -
 * not one page. Columns that do not add up are left out of the object.
 */
export function columnTotals(columns, rows) {
  const out = {};
  for (const c of columns ?? []) {
    if (c.format !== 'qty' && c.format !== 'money') continue;
    if (c.total === false || NOT_ADDITIVE.test(c.key)) continue;
    let sum = D(0);
    let any = false;
    for (const r of rows ?? []) {
      const v = r[c.key];
      if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) continue;
      sum = sum.plus(D(v));
      any = true;
    }
    if (!any) continue;
    out[c.key] = c.format === 'money' ? sum.toFixed(2) : sum.toDecimalPlaces(4).toFixed();
  }
  return out;
}
