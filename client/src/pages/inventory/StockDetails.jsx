/**
 * Stock details - what is held, and where in the process it sits.
 *
 * Three views, each one a report from the server's registry
 * (reports.stock.js), so the figures, the permission and the CSV are the same
 * ones the Reports screen gives:
 *
 *     Stage-wise        in store, at the dyer / printer, on hold, cutting floor
 *     Product-wise      per item and sub-category, a column per stage
 *     SKU-wise          per stock item, a column per stage, value, reorder level
 *
 * Opens on fabric, like Stock on Hand; the Category filter widens it.
 * Quantities in different units never add, so the tiles show value.
 */

import { fmtMoney, fmtNum } from '../../utils/format.js';
import AnalysisScreen from '../reports/AnalysisScreen.jsx';

const stockTiles = (t) => [
  { label: 'SKUs', value: fmtNum(t.skus) },
  { label: 'Rolls', value: fmtNum(t.rolls) },
  { label: 'Stock value', value: fmtMoney(t.value) },
  { label: 'In store', value: fmtMoney(t.storeValue) },
  { label: 'At dyer', value: fmtMoney(t.atDyerValue) },
  { label: 'On hold', value: fmtMoney(t.heldValue), bad: Number(t.heldValue) > 0 },
];

const VIEWS = [
  { key: 'stock-by-stage', label: 'Stage-wise', tiles: stockTiles },
  {
    key: 'stock-by-product',
    label: 'Product-wise',
    tiles: (t) => [{ label: 'Products', value: fmtNum(t.products) }, ...stockTiles(t)],
  },
  {
    key: 'stock-by-sku',
    label: 'SKU-wise',
    tiles: (t) => [
      ...stockTiles(t),
      { label: 'Below reorder level', value: fmtNum(t.belowReorder), bad: t.belowReorder > 0 },
    ],
  },
];

export default function StockDetails() {
  return (
    <AnalysisScreen
      title="Stock Details"
      views={VIEWS}
      category="INVENTORY"
      initialFilters={{ itemCategory: 'Fabric' }}
      emptyMessage="Your role does not have access to the stock reports."
    />
  );
}
