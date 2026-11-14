/**
 * The stages stock is reported at on the Stock Details screen.
 *
 * Not a roll stage (RollStage): this is where a holding SITS, decided from its
 * ledger location first and its roll's stage second - see stageOf() in
 * services/reports.stock.js. Accessories have no roll and are only ever in
 * the store or on the cutting floor.
 *
 * In the order stock moves through them. `key` names the report column,
 * `code` is what the Stage filter sends.
 */
export const STOCK_STAGES = [
  { key: 'store', code: 'IN_STORE', label: 'In store' },
  { key: 'dyed', code: 'IN_STORE_DYED', label: 'In store - dyed' },
  { key: 'printed', code: 'IN_STORE_PRINTED', label: 'In store - printed' },
  { key: 'atDyer', code: 'AT_DYER', label: 'At dyer' },
  { key: 'atPrinter', code: 'AT_PRINTER', label: 'At printer' },
  { key: 'jobWorker', code: 'OTHER_JOB_WORKER', label: 'Other job worker' },
  { key: 'held', code: 'ON_HOLD', label: 'On hold' },
  { key: 'cutting', code: 'CUTTING_FLOOR', label: 'Cutting floor' },
];

export const STOCK_STAGE_CODES = STOCK_STAGES.map((s) => s.code);
