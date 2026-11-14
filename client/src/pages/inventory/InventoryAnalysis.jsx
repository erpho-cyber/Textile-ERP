/**
 * Inventory analysis - the store, supplier by supplier.
 *
 * Two views, each one a report from the server's registry
 * (reports.inventory.js), so the figures, the permission and the CSV are the
 * same ones the Reports screen gives. The two questions people ask of a
 * supplier's fabric -
 *
 *     how much of theirs do we hold?          Stock by supplier
 *     how well does their cloth cut?          Supplier yield
 *
 * The screen itself - tabs, filters, tiles, charts, table - is AnalysisScreen,
 * shared with Vendor Performance. The active view lives in `?tab=`.
 */

import { fmtMoney, fmtNum } from '../../utils/format.js';
import AnalysisScreen from '../reports/AnalysisScreen.jsx';

/*
 * `tiles` turns the report's totals into the headline row. Every figure is
 * already computed on the server; this only picks which ones to show and how.
 */
const VIEWS = [
  {
    key: 'supplier-stock',
    label: 'Stock by supplier',
    tiles: (t) => [
      { label: 'Suppliers', value: fmtNum(t.suppliers) },
      { label: 'Items', value: fmtNum(t.items) },
      { label: 'On hand', value: fmtNum(t.onHandQty) },
      { label: 'Stock value', value: fmtMoney(t.value) },
      { label: 'With job workers', value: fmtNum(t.withJobWorkerQty) },
      { label: 'Rolls awaiting inspection', value: fmtNum(t.inspectionPending), bad: t.inspectionPending > 0 },
    ],
  },
  {
    key: 'supplier-yield',
    label: 'Supplier yield',
    tiles: (t) => [
      { label: 'Suppliers', value: fmtNum(t.suppliers) },
      { label: 'Items', value: fmtNum(t.items) },
      { label: 'Received', value: fmtNum(t.receivedQty) },
      { label: 'Issued to cutting', value: fmtNum(t.cutIssuedQty) },
      { label: 'Overall cutting yield', value: t.yieldPct ?? '-' },
      { label: 'Best yield', value: t.bestSupplier ?? '-', small: true },
    ],
    chartEmpty: () => 'None of this fabric has been cut yet.',
  },
];

export default function InventoryAnalysis() {
  return (
    <AnalysisScreen
      title="Inventory Analysis"
      views={VIEWS}
      category="INVENTORY"
      emptyMessage="Your role does not have access to the inventory analysis reports."
    />
  );
}
