/**
 * Where a fabric lot is in production - the Fabric Stage-wise report.
 *
 * Up to cutting a lot is followed roll by roll, from where its metres sit in
 * the stock ledger. After cutting the cloth has become pieces of an order, so
 * the lot is where its order and style's pieces have got to - the furthest
 * register that has recorded them. See services/reports.fabricTrail.js.
 *
 * In pipeline order. `limit` is how many days a lot may sit at the stage
 * before it reads as Delayed (a job work lot is also Delayed once its due
 * date has passed); `null` means the stage is never "delayed" - a hold waits
 * on a decision, and dispatched is done.
 */
export const FABRIC_STAGES = [
  { code: 'INWARD', label: 'Inward', next: 'Dyeing or cutting', limit: 30 },
  { code: 'DYEING', label: 'Dyeing', next: 'Back to store', limit: 21 },
  { code: 'PRINTING', label: 'Printing', next: 'Back to store', limit: 21 },
  { code: 'JOB_WORK', label: 'Other job work', next: 'Back to store', limit: 21 },
  { code: 'PROCESSED', label: 'Dyed / printed, in store', next: 'Cutting', limit: 15 },
  { code: 'ON_HOLD', label: 'On hold', next: 'Scrutiny decision', limit: null },
  { code: 'CUTTING', label: 'Cutting', next: 'Stitching', limit: 7 },
  { code: 'STITCHING', label: 'Stitching', next: 'Ironing', limit: 15 },
  { code: 'IRONING', label: 'Ironing', next: 'QC', limit: 5 },
  { code: 'QC', label: 'QC', next: 'Packing', limit: 7 },
  { code: 'PACKING', label: 'Packing', next: 'Dispatch', limit: 7 },
  { code: 'DISPATCHED', label: 'Dispatched', next: null, limit: null },
];

export const FABRIC_STAGE_CODES = FABRIC_STAGES.map((s) => s.code);

/** Row status on the stage-wise report. */
export const TRACK_STATUSES = ['ON_TRACK', 'DELAYED', 'ON_HOLD', 'COMPLETED'];

/** Row status on the container & order mapping. */
export const MAP_STATUSES = ['UNALLOCATED', 'PARTIALLY_ALLOCATED', 'ALLOCATED', 'LOADED', 'DISPATCHED'];
