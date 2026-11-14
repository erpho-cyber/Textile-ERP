/**
 * Stock & cost analysis - what to buy, after what is already on order.
 *
 * A report from the server's registry (reports.cost.js), so the figures, the
 * permission and the CSV are the ones the Reports screen gives.
 *
 * The screen itself - tabs, filters, tiles, charts, table - is AnalysisScreen.
 */

import { fmtMoney, fmtNum } from '../../utils/format.js';
import AnalysisScreen from './AnalysisScreen.jsx';

const rupees = (v) => `₹${fmtMoney(v)}`;

const VIEWS = [
  {
    key: 'below-reorder',
    label: 'Below reorder level',
    tiles: (t) => [
      { label: 'Items below reorder', value: fmtNum(t.items), bad: t.items > 0 },
      { label: 'Out of stock', value: fmtNum(t.outOfStock), bad: t.outOfStock > 0 },
      { label: 'To order', value: fmtNum(t.toOrder), bad: t.toOrder > 0 },
      { label: 'Covered by open PO', value: fmtNum(t.coveredByPo) },
      { label: 'To order value', value: rupees(t.toOrderValue) },
    ],
    chartEmpty: () => 'Nothing is below its reorder level.',
  },
];

export default function CostAnalysis() {
  return (
    <AnalysisScreen
      title="Stock & Cost Analysis"
      views={VIEWS}
      emptyMessage="Your role does not have access to the stock and cost reports."
    />
  );
}
