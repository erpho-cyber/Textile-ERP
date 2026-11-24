import * as service from '../services/report.service.js';
import { grnTrail as grnTrailOf } from '../services/reports.fabricTrail.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok } from '../utils/http.js';
import { istDate, istIsoDate } from '../utils/dates.js';
import { toXlsx } from '../utils/xlsx.js';

/**
 * A UTF-8 byte-order mark on the CSV.
 *
 * Without it Excel opens the file in the system codepage and mangles vendor
 * names — which matters, because reconciling against the workbook is the whole
 * reason these exports exist.
 */
const BOM = '﻿';

/**
 * The reports this user may run, with their filters and columns.
 *
 * The catalogue IS the scope statement: it lists what can be reported on and
 * nothing else, so it no longer carries a paragraph explaining what is absent.
 * Where the pipeline ends is documented in the README and in
 * docs/APPLICATION-FLOW.md, not on a screen an operator reads every day.
 *
 * Optional query parameter:
 * - ?category=INVENTORY - Show only inventory reports
 * - ?category=STAFF_EFFICIENCY - Show only staff efficiency reports
 * - ?category=PLANNING - Show only planning reports
 * - ?category=PROCUREMENT - Show only procurement reports
 */
export const catalogue = asyncHandler(async (req, res) => {
  const category = req.query.category ?? null;
  ok(res, { reports: service.catalogue((code) => req.auth.has(code), category) });
});

/**
 * Authorises a report run from the report's OWN descriptor.
 *
 * Deliberately not `can('SOMETHING.VIEW')` on the route: with fourteen reports
 * that would be fourteen places for the permission to drift from the one
 * declared beside the report. This reads `REPORTS[key].permission` and checks
 * that — so the catalogue and the run can never disagree about who may see
 * what.
 */
export const requireReportPermission = (req, _res, next) => {
  try {
    const report = service.descriptorFor(req.params.key);
    if (!req.auth.has(report.permission)) {
      return next(
        ApiError.forbidden(`The "${report.title}" report requires ${report.permission}`, {
          required: [report.permission],
        }),
      );
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

/**
 * The caller's own permission check, handed to the report.
 *
 * A report that spans several registers (defect-reasons) opens under one
 * permission and then reads each register only for a caller who may view it.
 * Added after validation, so it can never come from the query string.
 */
const withCaller = (req) => ({ ...req.query, can: (code) => req.auth.has(code) });

/** Whose run this is, for the one-minute report cache - see report.service.js. */
const callerOf = (req) => ({ userId: req.auth.userId, fresh: req.query.fresh === '1' });

export const run = asyncHandler(async (req, res) => {
  const report = await service.run(req.params.key, withCaller(req), callerOf(req));
  if (report.cached) res.locals.timingNote = 'cached';
  return ok(res, report);
});

/** One GRN: what came in on it, and its trail in short. */
export const grnTrail = asyncHandler(async (req, res) =>
  ok(res, await grnTrailOf(req.params.id, { withIssues: req.auth.has('FABRIC_ISSUE.VIEW') })),
);

/** The same report, as a CSV download. */
export const csv = asyncHandler(async (req, res) => {
  // `runForExport`, not `run`: an export is the whole report, never a page of
  // it. The screen pages; the file does not.
  const report = await service.runForExport(req.params.key, withCaller(req), callerOf(req));
  const stamp = istIsoDate();

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.key}-${stamp}.csv"`);
  // A BOM, so Excel opens the file as UTF-8 rather than mangling vendor names.
  return res.send(BOM + service.toCsv(report));
});

/**
 * The same report as an Excel workbook: real number and date cells, a frozen
 * and filterable header row, and the title and period above it - see
 * utils/xlsx.js. The whole report, like the CSV.
 */
export const xlsx = asyncHandler(async (req, res) => {
  const report = await service.runForExport(req.params.key, withCaller(req), callerOf(req));
  const { dateFrom, dateTo } = req.query;
  const period =
    dateFrom || dateTo
      ? `${dateFrom ? istDate(dateFrom) : 'From the start'} to ${dateTo ? istDate(dateTo) : 'today'}`
      : 'All dates';
  const body = toXlsx({
    columns: report.columns,
    rows: report.rows,
    title: report.title,
    subtitle: `${period} · ${report.rowCount} rows · generated ${istDate(new Date())}`,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.key}-${istIsoDate()}.xlsx"`);
  return res.send(body);
});
