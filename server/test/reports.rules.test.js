/**
 * Report registry tests. No database.
 *
 * The reporting module is driven entirely by its descriptors: the client
 * renders whatever columns they declare, and RBAC is whatever `permission`
 * says. A malformed descriptor would therefore fail silently — a report with no
 * permission would be readable by anyone, and a column with no `key` would
 * render as an empty stripe down a table nobody could explain.
 *
 * These cases assert the registry is well-formed, and that the CSV writer
 * agrees with it.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  REPORTS,
  cacheKeyOf,
  catalogue,
  clearReportCache,
  descriptorFor,
  run as runReport,
  runForExport,
  toCsv,
} from '../src/services/report.service.js';
import { DEFECT_STAGES, defectStagesFor, _internal as vendor } from '../src/services/reports.vendor.js';
import { parseCsvRecords, toCsv as writeCsv } from '../src/utils/csv.js';

const readRepoFile = (rel) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/** Every report in the catalogue, by key. */
const EXPECTED = [
  // Removed: Order status, Order book, Pending GRNs, Inventory, Roll-wise
  // stock, Dyeing status, Printing status, Cutting issue status, Planning
  // status, PO status, Scrutiny status, Plan approval status, Fabric issued,
  // Inward inspection, Sent for dyeing, External QC by agency, Stock movement
  // statement and Consumption vs costing.
  // Planned vs actual fabric per style, from posted cutting issues.
  'cutting-efficiency',
  // Stock on hand, valued first-in first-out, layer by layer.
  'stock-valuation',
  // Inventory analysis: stock by supplier, supplier yield.
  'supplier-stock',
  'supplier-yield',
  // Stock details: stage-wise, product-wise, SKU-wise.
  'stock-by-stage',
  'stock-by-product',
  'stock-by-sku',
  // Ironing: daily output by ironer and order, and the balance waiting.
  'ironing-daily',
  'ironing-balance',
  // Phase 4: External QC by order / reason and the Checker Report.
  // The Alteration Unit reports and the finishing pipeline were removed.
  'external-qc-by-order',
  'external-qc-by-reason',
  'checker-report',
  // The inspection report by defect, the stitching units side by side, and
  // the weekly trend.
  'external-qc-inspection-defects',
  'external-qc-by-unit',
  'external-qc-weekly',
  // Vendor performance: job workers' shrinkage and punctuality, suppliers'
  // delivery against the PO date, and defect reasons across the QC stages.
  'jobworker-performance',
  'supplier-delivery',
  'defect-reasons',
  // Stock and cost analysis.
  'below-reorder',
  // The Inventory category of the Reports Center - docs/INVENTORY-REPORTS.md.
  'inventory-summary',
  'stock-movement',
  'inventory-adjustments',
  'packing-history',
  'shipment-details',
  'fabric-stage-wise',
  'grn-audit-trail',
  'dyeing-ledger',
  'fabric-issue-register',
  'fabric-mapping',
];

/** Registered, but kept off the Reports Center: each drives a screen of its own. */
const UNLISTED_KEYS = [
  'stock-by-stage',
  'stock-by-product',
  'stock-by-sku',
  'stock-valuation',
  'supplier-stock',
  'supplier-yield',
  'below-reorder',
];

/**
 * Modules that do not exist in this system, and must not gain a report.
 * Phase 4 delivered External QC with its checker codes, the Alteration Unit
 * and the Rejected Register, so "checker", "alter" and "rejected" left.
 * Phase 6 delivered Packing and Dispatch, so "packing" and "dispatch" left.
 */
const OUT_OF_SCOPE = [
  'stitching',
  'hourly',
  'qc-size',
  'qc-defect',
  'rectification',
  'needle',
  'reconciliation',
];

describe('Reports - every report the brief asks for exists', () => {
  for (const key of EXPECTED) {
    test(`${key} is registered`, () => {
      assert.ok(REPORTS[key], `${key} is missing from the registry`);
    });
  }

  test('and nothing else is registered', () => {
    assert.deepEqual(Object.keys(REPORTS).sort(), [...EXPECTED].sort());
  });
});

describe('Reports - no report exists for an out-of-scope module', () => {
  test('the registry names none of them', () => {
    const keys = Object.keys(REPORTS).join(' ').toLowerCase();
    for (const banned of OUT_OF_SCOPE) {
      assert.ok(
        !keys.includes(banned),
        `a report key mentions "${banned}", which is out of scope`,
      );
    }
  });

  /**
   * The substantive check, rather than policing prose.
   *
   * A report can only read what its permission grants, and an out-of-scope
   * module has no permission in the catalogue at all — so if every report’s
   * permission names an in-scope module, no report can reach out-of-scope
   * data whatever its title happens to say.
   *
   * Checking the prose instead would be wrong: "after-stitching" is a
   * FabricStage the workbook itself names on the Printing sheet, and has
   * nothing to do with the Stitching Record module.
   */
  test('every report reads through an in-scope permission', () => {
    const IN_SCOPE = new Set([
      'MASTER_LIST', 'BUYER', 'VENDOR', 'EMPLOYEE', 'STYLE', 'USER', 'ROLE',
      'BUYER_ORDER', 'PLANNING', 'VENDOR_QUOTATION', 'PURCHASE_ORDER',
      'GATE_PASS', 'GRN', 'FABRIC_ROLL', 'INVENTORY', 'STOCK_LEDGER',
      'FABRIC_ISSUE', 'DYE_ISSUE', 'DYEING_RECEIPT', 'PRINTING',
      'FABRIC_SCRUTINY', 'PLAN_APPROVAL', 'CUTTING_ISSUE', 'REPORT',
      'IRONING',
      // Phase 4.
      'EXTERNAL_QC', 'ALTERATION', 'REJECTED_REGISTER',
      // Consumption vs costing reads cost sheets.
      'COST_SHEET',
      // Phase 6: Packing History and Shipment Details.
      'PACKING', 'DISPATCH',
    ]);

    for (const [key, report] of Object.entries(REPORTS)) {
      const [module] = report.permission.split('.');
      assert.ok(
        IN_SCOPE.has(module),
        `${key} reads through ${report.permission}, which is not an in-scope module`,
      );
    }
  });
});

describe('Reports - every descriptor is well-formed', () => {
  for (const [key, report] of Object.entries(REPORTS)) {
    test(`${key} declares everything the client and RBAC need`, () => {
      assert.ok(report.title, 'needs a title');
      assert.ok(report.description, 'needs a description');
      assert.ok(report.excelRef, 'needs an Excel reference to reconcile against');
      assert.equal(typeof report.run, 'function', 'needs a run function');

      // The one that matters: without a permission the route would have
      // nothing to check, and the report would be readable by anyone.
      assert.ok(report.permission, 'needs a permission');
      assert.match(
        report.permission,
        /^[A-Z_]+\.[A-Z]+$/,
        'permission must look like MODULE.ACTION',
      );

      assert.ok(Array.isArray(report.filters), 'needs a filter list');
      assert.ok(Array.isArray(report.columns) && report.columns.length > 0, 'needs columns');
    });

    test(`${key} has usable columns`, () => {
      const keys = new Set();
      for (const col of report.columns) {
        assert.ok(col.key, `${key}: a column has no key`);
        assert.ok(col.label, `${key}: column "${col.key}" has no label`);
        assert.ok(
          ['text', 'qty', 'money', 'date', 'state'].includes(col.format),
          `${key}: column "${col.key}" has an unknown format "${col.format}"`,
        );
        assert.ok(!keys.has(col.key), `${key}: duplicate column key "${col.key}"`);
        keys.add(col.key);
      }
    });
  }
});

describe('Reports - the catalogue is filtered by permission', () => {
  test('a user with nothing sees nothing', () => {
    assert.equal(catalogue(() => false).length, 0);
  });

  test('a user with everything sees every report', () => {
    assert.equal(catalogue(() => true).length, EXPECTED.length);
  });

  test('a user sees exactly the reports their permissions cover', () => {
    // Somebody who can only see purchase orders gets the PO report and
    // nothing else - suppliers' delivery against the PO date. (Pending PO
    // approvals and PO status were removed: the Approvals queue lists the
    // first, Pending GRNs and Supplier delivery cover the second.)
    const visible = catalogue((code) => code === 'PURCHASE_ORDER.VIEW').map((r) => r.key);
    assert.deepEqual(visible.sort(), ['supplier-delivery']);
  });

  test('the replaced inventory reports are registered but not listed', () => {
    const all = catalogue(() => true);
    const unlisted = all.filter((r) => r.listed === false).map((r) => r.key);
    assert.deepEqual(unlisted.sort(), [...UNLISTED_KEYS].sort());
  });

  test('the Reports Center lists exactly the new inventory reports under Inventory', () => {
    const listed = catalogue(() => true)
      .filter((r) => r.category === 'INVENTORY' && r.listed)
      .map((r) => r.key);
    assert.deepEqual(listed.sort(), [
      'dyeing-ledger', 'fabric-issue-register', 'fabric-mapping', 'fabric-stage-wise', 'grn-audit-trail', 'inventory-adjustments',
      'inventory-summary', 'packing-history', 'shipment-details', 'stock-movement',
    ]);
  });

  test('every declared tile names a figure the report totals', () => {
    for (const r of catalogue(() => true)) {
      for (const t of r.tiles) {
        assert.ok(t.key && t.label, `${r.key}: a tile needs a key and a label`);
      }
    }
  });

  test('the catalogue carries the columns, so one screen can render any report', () => {
    const [first] = catalogue(() => true);
    assert.ok(Array.isArray(first.columns));
    assert.ok(Array.isArray(first.filters));
    assert.ok(first.excelRef);
  });
});

describe('Reports - an unknown key is refused, not answered with nothing', () => {
  test('descriptorFor throws a 404 rather than returning undefined', () => {
    assert.throws(() => descriptorFor('stitching-status'), /not found/i);
  });
});

describe('Reports - the CSV agrees with the columns', () => {
  const report = {
    columns: [
      { key: 'poId', label: 'PO ID', format: 'text' },
      { key: 'amount', label: 'Amount', format: 'money' },
      { key: 'vendorName', label: 'Vendor', format: 'text' },
    ],
    rows: [
      { poId: 'RF-001', amount: '801000.00', vendorName: 'Rajasthan Fabrics' },
      { poId: 'MA-001', amount: '108000.00', vendorName: null },
    ],
  };

  test('the header comes from the labels, in column order', () => {
    assert.equal(toCsv(report).split('\r\n')[0], 'PO ID,Amount,Vendor');
  });

  test('rows follow the same order, so the file lines up with the screen', () => {
    assert.equal(toCsv(report).split('\r\n')[1], 'RF-001,801000.00,Rajasthan Fabrics');
  });

  test('a null renders as empty rather than the word "null"', () => {
    assert.equal(toCsv(report).split('\r\n')[2], 'MA-001,108000.00,');
  });

  test('commas, quotes and newlines are escaped', () => {
    const awkward = {
      columns: [{ key: 'note', label: 'Note', format: 'text' }],
      rows: [
        { note: 'Lowest of 3, and cheapest' },
        { note: 'He said "no"' },
        { note: 'line one\nline two' },
      ],
    };
    const lines = toCsv(awkward);
    assert.ok(lines.includes('"Lowest of 3, and cheapest"'));
    assert.ok(lines.includes('"He said ""no"""'));
    assert.ok(lines.includes('"line one\nline two"'));
  });

  test('a cell that Excel would run as a formula is written as text', () => {
    const risky = {
      columns: [{ key: 'v', label: 'V', format: 'text' }],
      rows: [
        { v: '=HYPERLINK("http://x","y")' },
        { v: '@SUM(A1)' },
        { v: '-2+cmd|x' },
        { v: '-1200.00' },
        { v: '+91 98290 12345' },
      ],
    };
    const lines = toCsv(risky).split('\r\n');
    assert.equal(lines[1], `"'=HYPERLINK(""http://x"",""y"")"`);
    assert.equal(lines[2], "'@SUM(A1)");
    assert.equal(lines[3], "'-2+cmd|x");
    assert.equal(lines[4], '-1200.00');
    assert.equal(lines[5], '+91 98290 12345');
  });

  test('the formula guard comes off again on import', () => {
    const values = ['=HYPERLINK("x")', "'=already quoted", "it's fine", '-1200.00'];
    const text = writeCsv([{ key: 'v', label: 'V' }], values.map((v) => ({ v })));
    assert.deepEqual(parseCsvRecords(text).records.map((r) => r.values.V), values);
  });

  test('a report with no rows still emits its header', () => {
    assert.equal(toCsv({ ...report, rows: [] }), 'PO ID,Amount,Vendor');
  });
});

// ===========================================================================
//  THE DATE RANGE EVERY REPORT IS ASKED ABOUT
// ===========================================================================

/**
 * `between()` builds an INCLUSIVE range from bare date strings, and
 * `new Date('2026-09-01')` is midnight UTC. Against a `@db.Date` column that
 * is the whole of 1 September; against a `@db.Timestamptz` column it is the
 * first instant of it, so a range ending 1 September silently excludes
 * everything that happened during 1 September - and excludes it 5.5 hours out
 * of step besides, because the factory works in IST and the boundary is drawn
 * in UTC.
 *
 * The helper cannot defend itself: every column it might be pointed at is a
 * `DateTime` to Prisma, and only the schema knows which are dates. So the
 * check lives here, reading the schema and the service as text. It is the only
 * way to catch a report that quietly filters on `createdAt` - the row's
 * write time - instead of the business date the report is actually about.
 */
describe('Reports - every date range filters a date column', () => {
  const schema = readRepoFile('../prisma/schema.prisma');
  // The vendor reports are read too: they filter on three registers' dates.
  const source =
    readRepoFile('../src/services/report.service.js') + readRepoFile('../src/services/reports.vendor.js');

  /** Field name -> the set of column kinds the schema gives it. */
  const kindsByField = new Map();
  for (const [, name, rest] of schema.matchAll(/^ {2}(\w+)\s+DateTime\??\s+(.*)$/gm)) {
    const kind = rest.includes('@db.Date')
      ? 'Date'
      : rest.includes('@db.Timestamptz')
        ? 'Timestamptz'
        : 'Untyped';
    if (!kindsByField.has(name)) kindsByField.set(name, new Set());
    kindsByField.get(name).add(kind);
  }

  const callSites = [...source.matchAll(/between\('(\w+)'/g)].map((m) => m[1]);
  const filtered = [...new Set(callSites)];

  test('the reports do filter by date at all', () => {
    // Guards the two regexes above: if either stops matching, every case below
    // passes vacuously and the check quietly stops being a check.
    assert.ok(
      callSites.length >= 8,
      `expected most reports to take a date range, saw ${callSites.length} between() calls`,
    );
    assert.ok(kindsByField.size > 20, `the schema scan found only ${kindsByField.size} date columns`);
  });

  for (const field of filtered) {
    test(`between('${field}') targets a @db.Date column`, () => {
      const kinds = kindsByField.get(field);
      assert.ok(kinds, `${field} is not a DateTime column in the schema`);
      assert.deepEqual(
        [...kinds],
        ['Date'],
        `between() is inclusive and UTC-midnight-bound, so ${field} must be @db.Date. ` +
          'A timestamp column drops the final day of every range, shifted by the IST offset.',
      );
    });
  }

  test('no report filters on the row write time instead of its business date', () => {
    assert.ok(
      !filtered.includes('createdAt'),
      'createdAt is when a row was written, not what the document is FOR. A report asked ' +
        'for "September" means the work done in September, not the data entered in it.',
    );
  });

  test('a report offering a date range shows the date it filters on', () => {
    for (const [key, descriptor] of Object.entries(REPORTS)) {
      const takesRange =
        descriptor.filters?.includes('dateFrom') || descriptor.filters?.includes('dateTo');
      if (!takesRange) continue;
      assert.ok(
        descriptor.columns.some((c) => c.format === 'date'),
        `${key} filters by date range but shows no date column, so nobody can reconcile ` +
          'its rows against the range they asked for',
      );
    }
  });
});

/**
 * Vendor performance - the on-time rule and the stage gating, with no
 * database. The reports are only as fair as these two rules.
 */
describe('Vendor performance - what counts as on time', () => {
  const { judge, newPunctuality, punctualityFigures } = vendor;
  const day = (iso) => new Date(iso);
  const NOW = day('2026-10-21');

  test('done on or before the due date is on time; after it is late by whole days', () => {
    const p = newPunctuality();
    judge(p, day('2026-10-10'), day('2026-10-10'), NOW);
    judge(p, day('2026-10-10'), day('2026-10-08'), NOW);
    judge(p, day('2026-10-10'), day('2026-10-14'), NOW);
    const f = punctualityFigures(p);
    assert.equal(f.dueCount, 3);
    assert.equal(f.onTimeCount, 2);
    assert.equal(f.lateCount, 1);
    assert.equal(f.onTimePct, '66.7%');
    assert.equal(f.avgDaysLate, '4.0');
  });

  test('still not done after the due date counts against the rate, as overdue', () => {
    // A lot that never comes back must not score better than one a day late.
    const p = newPunctuality();
    judge(p, day('2026-10-01'), null, NOW);
    const f = punctualityFigures(p);
    assert.equal(f.overdueCount, 1);
    assert.equal(f.onTimePct, '0.0%');
    assert.equal(f.worstDaysLate, 20);
  });

  test('not yet due and not yet done is left out of the rate', () => {
    const p = newPunctuality();
    judge(p, day('2026-11-01'), null, NOW);
    const f = punctualityFigures(p);
    assert.equal(f.dueCount, 0);
    assert.equal(f.notYetDueCount, 1);
    assert.equal(f.onTimePct, null, 'no rate rather than 0% or 100%');
  });

  test('no due date, no judgement', () => {
    const p = newPunctuality();
    judge(p, null, day('2026-10-01'), NOW);
    assert.equal(punctualityFigures(p).dueCount, 0);
  });
});

describe('Vendor performance - defect reasons show only the stages you may view', () => {
  test('each stage names an in-scope register permission', () => {
    for (const s of DEFECT_STAGES) assert.match(s.permission, /^[A-Z_]+\.VIEW$/, s.key);
  });

  test('a caller with no stage permission reads no stage', () => {
    assert.deepEqual(defectStagesFor(() => false), []);
    assert.deepEqual(defectStagesFor(undefined), [], 'no permission check handed in means nothing, not everything');
  });

  test('a QC user who sees External QC alone gets External QC alone', () => {
    const got = defectStagesFor((c) => c === 'EXTERNAL_QC.VIEW').map((s) => s.key);
    assert.deepEqual(got, ['EXTERNAL_QC']);
  });

  test('the stage filter narrows within what the caller may see, never beyond it', () => {
    const all = () => true;
    assert.deepEqual(defectStagesFor(all, 'INLINE_QC').map((s) => s.key), ['INLINE_QC']);
    assert.deepEqual(defectStagesFor((c) => c === 'EXTERNAL_QC.VIEW', 'INLINE_QC'), []);
  });

  test('the report runs under a permission everyone with Reports holds, and gates inside', () => {
    assert.equal(REPORTS['defect-reasons'].permission, 'REPORT.VIEW');
    assert.ok(REPORTS['defect-reasons'].filters.includes('qcStage'));
  });
});

// ---------------------------------------------------------------------------
//  External QC - the style filter and the headline tiles
// ---------------------------------------------------------------------------

describe('External QC reports', () => {
  const QC = [
    'external-qc-by-order',
    'external-qc-by-reason',
    'checker-report',
    'external-qc-inspection-defects',
    'external-qc-by-unit',
    'external-qc-weekly',
  ];

  test('each filters by style, and the validator accepts a style id', async () => {
    const { reportQuery } = await import('../src/validators/report.validator.js');
    for (const key of QC) assert.ok(REPORTS[key].filters.includes('styleId'), key);
    const id = '6f1c2b0e-8a7d-4c1e-9b2a-3d4e5f6a7b8c';
    assert.equal(reportQuery.parse({ styleId: id }).styleId, id);
    assert.throws(() => reportQuery.parse({ styleId: 'ST-101' }));
  });

  test('each declares headline tiles, and the catalogue sends them', () => {
    const offered = catalogue(() => true);
    for (const key of QC) {
      const tiles = offered.find((r) => r.key === key).tiles;
      assert.ok(tiles.length >= 4, key);
      assert.ok(tiles.every((t) => t.key && t.label), key);
    }
  });

  test('each but the unit comparison filters by stitching unit; that one groups by it', () => {
    for (const key of QC) {
      assert.equal(REPORTS[key].filters.includes('firmName'), key !== 'external-qc-by-unit', key);
    }
  });

  test('the defects report filters by severity, and the validator holds it to the three', async () => {
    const { reportQuery } = await import('../src/validators/report.validator.js');
    assert.ok(REPORTS['external-qc-inspection-defects'].filters.includes('severity'));
    assert.equal(reportQuery.parse({ severity: 'CRITICAL' }).severity, 'CRITICAL');
    assert.throws(() => reportQuery.parse({ severity: 'SEVERE' }));
  });

  test('a week runs Monday to Sunday', async () => {
    const { weekStartOf } = await import('../src/services/reports.finishing.js');
    const monday = (iso) => weekStartOf(new Date(`${iso}T00:00:00.000Z`)).toISOString().slice(0, 10);
    assert.equal(monday('2026-11-16'), '2026-11-16'); // a Monday
    assert.equal(monday('2026-11-17'), '2026-11-16');
    assert.equal(monday('2026-11-22'), '2026-11-16'); // the Sunday after
    assert.equal(monday('2026-11-23'), '2026-11-23');
    assert.equal(monday('2026-01-01'), '2025-12-29'); // across a year end
  });

  test('a change in share is in percentage points, signed', async () => {
    const { ptsText } = await import('../src/services/reports.finishing.js');
    assert.equal(ptsText('0.95', '0.9'), '+5.0 pts');
    assert.equal(ptsText('0.874', '0.9'), '-2.6 pts');
    assert.equal(ptsText('0.9', '0.9'), '0.0 pts');
    assert.equal(ptsText(null, '0.9'), '-');
  });
});

// ---------------------------------------------------------------------------
//  Stock details - where a holding sits
// ---------------------------------------------------------------------------

describe('Stock details - the stage of a holding', async () => {
  const { stageOf, productOf, STAGES } = (await import('../src/services/reports.stock.js'))._internal;

  test('the location decides first', () => {
    assert.equal(stageOf('AT DYEING VENDOR', { stage: 'RAW' }), 'atDyer');
    assert.equal(stageOf('AT PRINTING VENDOR', { stage: 'DYED' }), 'atPrinter');
    assert.equal(stageOf('CUTTING FLOOR', { stage: 'ISSUED_TO_CUTTING', isHeld: true }), 'cutting');
  });

  test('"with job worker" is the dyer or the printer by the roll\'s own stage', () => {
    assert.equal(stageOf('WITH JOB WORKER', { stage: 'ISSUED_FOR_DYEING' }), 'atDyer');
    assert.equal(stageOf('WITH JOB WORKER', { stage: 'ISSUED_FOR_PRINTING' }), 'atPrinter');
    assert.equal(stageOf('WITH JOB WORKER', { stage: 'DYED' }), 'jobWorker');
  });

  test('in the store: held before dyed or printed, and undyed otherwise', () => {
    assert.equal(stageOf('MAIN STORE', { stage: 'DYED', isHeld: true }), 'held');
    assert.equal(stageOf('MAIN STORE', { stage: 'SCRUTINY_HOLD' }), 'held');
    assert.equal(stageOf('MAIN STORE', { stage: 'REJECTED' }), 'held');
    assert.equal(stageOf('REMNANT STORE', { stage: 'DYED' }), 'dyed');
    assert.equal(stageOf('MAIN STORE', { stage: 'PRINTED' }), 'printed');
    assert.equal(stageOf('MAIN STORE', { stage: 'RAW' }), 'store');
    assert.equal(stageOf(null, null), 'store');
  });

  test('an accessory, with no roll, is in the store or on the cutting floor', () => {
    assert.equal(stageOf('MAIN STORE'), 'store');
    assert.equal(stageOf('CUTTING FLOOR'), 'cutting');
  });

  test('the product is the item and its sub-category', () => {
    assert.equal(productOf({ itemCategory: 'Fabric', subCategory: 'Canvas' }), 'Fabric Canvas');
    assert.equal(productOf({ itemCategory: 'Accessories', subCategory: '', accessoriesItem: 'Zip' }), 'Accessories Zip');
    assert.equal(productOf(null), 'Unassigned fabric');
  });

  test('every stage has a filter code the validator accepts', async () => {
    const { reportQuery } = await import('../src/validators/report.validator.js');
    for (const s of STAGES) {
      assert.equal(reportQuery.parse({ stockStage: s.code }).stockStage, s.code);
    }
    assert.throws(() => reportQuery.parse({ stockStage: 'atDyer' }));
  });
});

/**
 * Below reorder level - how ledger rows become usual consumption, with no
 * database.
 */
describe('Ledger rows are netted per document', async () => {
  const { netMovements } = (await import('../src/services/reports.cost.js'))._internal;
  const row = (documentId, documentType, direction, qty, value, itemId = 'i1', entryDate = '2026-11-02') => ({
    itemId, documentId, documentType, direction, entryDate,
    qtyIn: direction === 'IN' ? qty : 0,
    qtyOut: direction === 'OUT' ? qty : 0,
    value,
  });

  test('a transfer between locations is not a movement', () => {
    const m = netMovements([
      row('fi1', 'FABRIC_ISSUE', 'OUT', 100, 10000),
      row('fi1', 'FABRIC_ISSUE', 'IN', 100, 10000),
    ]).get('i1');
    assert.equal(m.outQty.toFixed(2), '0.00');
    assert.equal(m.inQty.toFixed(2), '0.00');
    assert.equal(m.last, null);
  });

  test('a cutting receipt nets to what was used, not what left the floor', () => {
    // 100 off the floor, 12 back to the store as remainder, 3 as a remnant roll.
    const m = netMovements([
      row('cpr1', 'CUT_PIECES_RECEIPT', 'OUT', 100, 10000),
      row('cpr1', 'CUT_PIECES_RECEIPT', 'IN', 12, 1200),
      row('cpr1', 'CUT_PIECES_RECEIPT', 'IN', 3, 300),
    ]).get('i1');
    assert.equal(m.outQty.toFixed(2), '85.00');
    assert.equal(m.outValue.toFixed(2), '8500.00');
  });

  test('receipts are purchases; a reversal reduces them', () => {
    const m = netMovements([
      row('g1', 'GRN', 'IN', 500, 50000),
      row('r1', 'GRN_REVERSAL', 'OUT', 50, 5000),
    ]).get('i1');
    assert.equal(m.purchasedQty.toFixed(2), '450.00');
    assert.equal(m.purchasedValue.toFixed(2), '45000.00');
    assert.equal(m.outQty.toFixed(2), '0.00');
  });

  test('quantity and value are netted separately', () => {
    // A dyeing receipt: 5 lost to shrinkage, 2,000 of dyeing added.
    const m = netMovements([
      row('d1', 'DYEING_RECEIPT', 'OUT', 100, 10000),
      row('d1', 'DYEING_RECEIPT', 'IN', 95, 12000),
    ]).get('i1');
    assert.equal(m.outQty.toFixed(2), '5.00');
    assert.equal(m.inValue.toFixed(2), '2000.00');
    assert.equal(m.outValue.toFixed(2), '0.00');
  });
});

describe('a finished report is kept for a minute', () => {
  const KEY = '__cache-test';
  let runs = 0;
  const install = () => {
    runs = 0;
    clearReportCache();
    REPORTS[KEY] = {
      title: 'Cache test',
      permission: 'X',
      columns: [],
      run: async () => {
        runs += 1;
        return { rows: Array.from({ length: 45 }, (_, i) => ({ id: i })), totals: { runs } };
      },
    };
  };
  const remove = () => {
    delete REPORTS[KEY];
    clearReportCache();
  };

  test('paging and page size are the same report; filters, user and report are not', () => {
    const a = cacheKeyOf('r', { dateFrom: '2026-01-01', status: 'X', page: 1, pageSize: 20, fresh: '1', can: () => true }, 'u1');
    const b = cacheKeyOf('r', { status: 'X', dateFrom: '2026-01-01', page: 3, pageSize: 50 }, 'u1');
    assert.equal(a, b);
    assert.notEqual(a, cacheKeyOf('r', { dateFrom: '2026-02-01', status: 'X' }, 'u1'));
    assert.notEqual(a, cacheKeyOf('r', { dateFrom: '2026-01-01', status: 'X' }, 'u2'));
    assert.notEqual(a, cacheKeyOf('other', { dateFrom: '2026-01-01', status: 'X' }, 'u1'));
  });

  test('page 2 and the export reuse the run; fresh, a new filter or no user run again', async () => {
    install();
    try {
      const caller = { userId: 'u1' };
      const first = await runReport(KEY, { page: 1, pageSize: 20 }, { ...caller, fresh: true });
      assert.equal(first.cached, false);
      const second = await runReport(KEY, { page: 2, pageSize: 20 }, caller);
      assert.equal(second.cached, true);
      assert.equal(second.rows[0].id, 20);
      assert.equal(second.rowCount, 45);
      await runForExport(KEY, {}, caller);
      assert.equal(runs, 1);

      await runReport(KEY, { page: 1 }, { ...caller, fresh: true });
      assert.equal(runs, 2);
      await runReport(KEY, { page: 1, status: 'OPEN' }, caller);
      assert.equal(runs, 3);
      await runReport(KEY, { page: 1 }, { userId: 'u2' });
      assert.equal(runs, 4);
      await runReport(KEY, { page: 1 }, {});
      await runReport(KEY, { page: 1 }, {});
      assert.equal(runs, 6);
    } finally {
      remove();
    }
  });

  test('a failed run is not kept', async () => {
    install();
    let fail = true;
    REPORTS[KEY].run = async () => {
      runs += 1;
      if (fail) throw new Error('boom');
      return { rows: [], totals: {} };
    };
    try {
      await assert.rejects(runReport(KEY, {}, { userId: 'u1' }), /boom/);
      fail = false;
      const ok = await runReport(KEY, {}, { userId: 'u1' });
      assert.equal(ok.cached, false);
      assert.equal(runs, 2);
    } finally {
      remove();
    }
  });

  test('the heavy reports open on the last 30 days', () => {
    const days = Object.fromEntries(catalogue(() => true).map((r) => [r.key, r.defaultDays]));
    for (const k of ['fabric-stage-wise', 'grn-audit-trail', 'fabric-mapping', 'supplier-yield']) {
      assert.equal(days[k], 30, k);
    }
    assert.equal(days['fabric-issue-register'], null);
  });
});

describe('fabric issue register - pieces cut, by fabric issue', async () => {
  const { _internal } = await import('../src/services/reports.fabricIssue.js');
  const { allocatePieces } = _internal;
  const s = (m, id) => m.get(id)?.toFixed(2);

  test('a multi-roll receipt with no per-roll count is shared by fabric on the floor', () => {
    const m = allocatePieces([
      {
        pcsReceived: 1750, pcsRejected: 50, pcsCut: null, fabricIssueId: 'a', issuedQty: 300,
        extraRolls: [{ fabricIssueId: 'b', issuedQty: 600, pcsCut: null }],
      },
    ]);
    assert.equal(s(m, 'a'), '600.00');
    assert.equal(s(m, 'b'), '1200.00');
  });

  test('per-roll counts win when every roll has one', () => {
    const m = allocatePieces([
      {
        pcsReceived: 999, pcsRejected: 0, pcsCut: 700, fabricIssueId: 'a', issuedQty: 300,
        extraRolls: [{ fabricIssueId: 'b', issuedQty: 600, pcsCut: 1100 }],
      },
    ]);
    assert.equal(s(m, 'a'), '700.00');
    assert.equal(s(m, 'b'), '1100.00');
  });

  test('a roll with no fabric figure falls back to what was issued on it', () => {
    const m = allocatePieces(
      [{ pcsReceived: 300, pcsRejected: 0, fabricIssueId: 'a', issuedQty: 0, extraRolls: [{ fabricIssueId: 'b', issuedQty: 0 }] }],
      new Map(),
      new Map([['a', 100], ['b', 200]]),
    );
    assert.equal(s(m, 'a'), '100.00');
    assert.equal(s(m, 'b'), '200.00');
  });

  test('a receipt naming only its cutting challan is shared over the issues against it', () => {
    const m = allocatePieces(
      [{ pcsReceived: 1000, pcsRejected: 0, fabricIssueId: null, cuttingChallanId: 'cc', extraRolls: [] }],
      new Map([['cc', [{ id: 'a', qty: 250 }, { id: 'b', qty: 750 }]]]),
    );
    assert.equal(s(m, 'a'), '250.00');
    assert.equal(s(m, 'b'), '750.00');
  });

  test('a pieces-only receipt (cut before go-live) is shared over its order and style', () => {
    const m = allocatePieces(
      [{ pcsReceived: 900, pcsRejected: 100, fabricIssueId: null, cuttingChallanId: null, orderId: 'o', styleId: 's', extraRolls: [] }],
      new Map(),
      new Map(),
      new Map([['o|s', [{ id: 'a', qty: 400 }, { id: 'b', qty: 600 }]]]),
    );
    assert.equal(s(m, 'a'), '400.00');
    assert.equal(s(m, 'b'), '600.00');
  });

  test('the cutting challan wins over the order and style', () => {
    const m = allocatePieces(
      [{ pcsReceived: 100, pcsRejected: 0, fabricIssueId: null, cuttingChallanId: 'cc', orderId: 'o', styleId: 's', extraRolls: [] }],
      new Map([['cc', [{ id: 'a', qty: 1 }]]]),
      new Map(),
      new Map([['o|s', [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }]]]),
    );
    assert.equal(s(m, 'a'), '100.00');
    assert.equal(m.has('b'), false);
  });

  test('receipts add up; one naming nothing is left out', () => {
    const m = allocatePieces([
      { pcsReceived: 100, pcsRejected: 0, fabricIssueId: 'a', issuedQty: 50, extraRolls: [] },
      { pcsReceived: 40, pcsRejected: 10, fabricIssueId: 'a', issuedQty: 20, extraRolls: [] },
      { pcsReceived: 500, pcsRejected: 0, fabricIssueId: null, cuttingChallanId: null, extraRolls: [] },
    ]);
    assert.equal(s(m, 'a'), '150.00');
    assert.equal(m.size, 1);
  });
});
