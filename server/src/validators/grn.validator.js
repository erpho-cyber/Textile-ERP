/**
 * GRN and inventory validation.
 *
 * Absent from every schema below, deliberately: `amount`, `variationPct`,
 * `toleranceBreached`, `postedAt`, `postedByName`, `inventoryItemId`, and every
 * column of the stock ledger and the stock balance.
 *
 * The first three are formulas (grn.service.js). The posting stamp is set
 * inside the transaction that actually posts. The item is resolved from the PO.
 * And the ledger has no input schema at all, because there is no endpoint that
 * writes a movement directly - the only way stock moves in this application is
 * as a consequence of a document, through `postMovement()`.
 */

import { z } from 'zod';
import { decimal, isoDate, listQuery, optionalText, requiredText, uuid } from './common.validator.js';


const grnPurpose = z.enum([
  'RAW_MATERIAL',
  'DYEING',
  'PRINTING',
  'JOB_WORK_RETURN',
  'ACCESSORIES',
]);
const statusGeneral = z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD', 'CANCELLED']);

export const grnListQuery = listQuery.extend({
  /// Only the lines of one receipt document.
  headerId: uuid.optional(),
  purchaseOrderId: uuid.optional(),
  vendorId: uuid.optional(),
  gatePassId: uuid.optional(),
  itemId: uuid.optional(),
  purpose: grnPurpose.optional(),
  status: statusGeneral.optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  /** Receipts that came in over tolerance - the thing worth looking at. */
  breachesOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

/**
 * One roll on a multi-roll delivery.
 *
 * A fabric receipt is usually several rolls, each with its own number and its
 * own length. The service refuses a list whose quantities do not add up to the
 * receiving quantity: stock that no roll accounts for is stock nobody can find.
 */
export const rollLine = z.object({
  /// Left blank, the server issues FAB-nnn from the roll sequence.
  rollNo: optionalText(40),
  qty: decimal('Roll quantity', { min: 0, allowZero: false }),
  /// Excel: "Width" (Dye issue, in inches)
  width: decimal('Width', { min: 0, allowZero: false }).nullish(),
  construction: optionalText(20),
  fabricName: optionalText(120),
  /// Shade band and dye lot, from the mill's packing list. Optional - see
  /// FabricRoll.shade for why an ungraded roll stays honestly blank.
  shade: optionalText(20),
  dyeLot: optionalText(40),
  remarks: optionalText(500),
});

export const createGrnSchema = z.object({
  /// System GRN number (GRN-001). Left blank, the server issues one.
  grnNo: optionalText(40),
  /// Excel: "PO ID" (Dropdown -> PO). The receipt's whole authority.
  purchaseOrderId: uuid,
  /// Excel: "Bill No" (Manual) - the vendor's invoice. Unique per PO.
  /// Must not be blank, must be uppercase, max 60 chars
  billNo: requiredText(60, 'Bill number')
    .transform((v) => v.toUpperCase().trim())
    .refine((v) => /^[A-Z0-9\-/.]+$/.test(v), 'Bill number can only contain letters, numbers, and -/.'),
  /// The vendor's tax invoice number, when it differs from the bill no.
  invoiceNo: optionalText(60)
    .transform((v) => (v ? v.toUpperCase().trim() : v))
    .refine((v) => !v || /^[A-Z0-9\-/.]+$/.test(v), 'Invoice number can only contain letters, numbers, and -/.'),
  /// Excel: "Date" (Auto) - defaults to today.
  /// Cannot be a future date
  grnDate: isoDate
    .optional()
    .refine((date) => !date || new Date(date) <= new Date(), 'GRN date cannot be in the future'),
  /// Excel: "purpose" (Dropdown -> L_GRNPurpose)
  purpose: grnPurpose.optional(),
  /// Excel: "Receiving Qty" (Manual)
  /// Must be > 0, reasonable upper limit
  receivingQty: decimal('Receiving quantity', { min: 0, allowZero: false })
    // decimal() hands back a string, not a Decimal - compare it as a number.
    .refine((qty) => Number(qty) <= 999999, 'Receiving quantity seems unreasonably high'),
  /// Excel: "Inventory Rate" (Formula). Left blank, the PO rate is used.
  /// Must be positive if provided
  inventoryRate: decimal('Inventory rate', { min: 0 }).nullish(),
  /// Excel: "HSN Code" (Auto, from PO). Overridable when the bill differs.
  /// Must be valid HSN format if provided
  hsnCode: optionalText(20)
    .refine((code) => !code || /^(\d{4}|\d{6}|\d{8})$/.test(code), 'HSN code must be 4, 6 or 8 digits'),

  /// The GST the vendor charged on this bill.
  gstRatePct: optionalText(20),

  /// Excel: "Roll No" (Manual) - for a single-roll receipt.
  rollNo: optionalText(40),
  /// Several rolls, when the delivery came as several.
  rolls: z.array(rollLine).max(200).optional(),

  /// Where the goods were put (-> L_StockLocation). Defaults to the main store.
  location: optionalText(80),
  /// The inward gate pass the goods entered on.
  gatePassId: uuid.nullish(),

  /**
   * Over-tolerance receipts are recorded, not refused - the goods are in the
   * yard either way. What is refused is recording one SILENTLY: the first
   * attempt comes back with the numbers and this flag unset, and the checker
   * has to send it again saying they know.
   */
  acknowledgeToleranceBreach: z.boolean().optional(),

  /// Excel: "Remarks" (Text)
  remarks: optionalText(2000),
}).strict();

/**
 * MULTI-LINE: one delivery against one vendor bill, receiving several PO
 * lines. The bill, date, location and gate pass are the document's; each
 * line is what a single GRN always was.
 */
const grnLine = createGrnSchema
  .omit({ grnNo: true, billNo: true, invoiceNo: true, grnDate: true, location: true, gatePassId: true })
  .extend({ purpose: grnPurpose.optional() });

export const createGrnDocumentSchema = z
  .object({
    grnNo: optionalText(40),
    billNo: requiredText(60, 'Bill number')
      .transform((v) => v.toUpperCase().trim())
      .refine((v) => /^[A-Z0-9\-/.]+$/.test(v), 'Bill number can only contain letters, numbers, and -/.'),
    billDate: isoDate.nullish(),
    /// The vendor's tax invoice number, when it differs from the bill no.
    invoiceNo: optionalText(60)
      .transform((v) => (v ? v.toUpperCase().trim() : v))
      .refine((v) => !v || /^[A-Z0-9\-/.]+$/.test(v), 'Invoice number can only contain letters, numbers, and -/.'),
    grnDate: isoDate
      .optional()
      .refine((date) => !date || new Date(date) <= new Date(), 'GRN date cannot be in the future'),
    /// The purpose for every line that does not state its own.
    purpose: grnPurpose.optional(),
    gstRatePct: optionalText(20),
    location: optionalText(80),
    gatePassId: uuid.nullish(),
    acknowledgeToleranceBreach: z.boolean().optional(),
    headerRemarks: optionalText(2000),
    lines: z.array(grnLine).min(1, 'Add at least one line').max(50),
  });

/**
 * Editing a receipt.
 *
 * Quantities, rates, the PO and the rolls are all absent. They are in the stock
 * ledger, which is append-only; a receipt entered wrongly is corrected by a
 * reversal, not by editing what the ledger already recorded.
 */
export const updateGrnSchema = z.object({
  billNo: z.string().trim().min(1).max(60).optional(),
  invoiceNo: optionalText(60)
    .transform((v) => (v ? v.toUpperCase().trim() : v))
    .refine((v) => !v || /^[A-Z0-9\-/.]+$/.test(v), 'Invoice number can only contain letters, numbers, and -/.'),
  grnDate: isoDate.optional(),
  purpose: grnPurpose.optional(),
  hsnCode: optionalText(20),
  // `status` is deliberately absent. A fulfilment status is a controlled
  // transition, not a field: it moves through POST /grns/:id/status, which
  // checks the move against the table in approvalEngine.js. Letting it be
  // set here would allow a screen to mark a cancelled receipt completed.
  remarks: optionalText(2000),
});

/** Moving a receipt's fulfilment status. The transition is checked server-side. */
export const setGrnStatusSchema = z.object({
  status: statusGeneral,
  remarks: optionalText(2000),
});

/**
 * The receipt figures for a GRN that has not been saved yet: amount, variance,
 * the tolerance it is measured against, and the stock item it will land on.
 */
export const previewGrnSchema = z.object({
  purchaseOrderId: uuid,
  receivingQty: decimal('Receiving quantity', { min: 0 }).optional(),
  inventoryRate: decimal('Inventory rate', { min: 0 }).nullish(),
});

// ===========================================================================
//  INVENTORY, LEDGER AND ROLLS
// ===========================================================================

export const itemListQuery = listQuery.extend({
  itemCategory: z.string().trim().max(60).optional(),
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  lowStock: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

/**
 * What may be edited on a stock item.
 *
 * Not the identity columns - category, sub-category, colour, GSM, count, UOM.
 * Those seven are what makes the item that item, they are the unique key on the
 * table, and every receipt and every ledger row already points at them. An item
 * that needs different ones is a different item.
 */
/**
 * A stock item set up ahead of its first receipt - the Item Master.
 *
 * The identity columns are the same ones a purchase order carries, so the GRN
 * against that PO finds this item rather than creating a second one. Empty
 * means "not applicable" (an accessory has no GSM), never "unknown".
 */
export const createItemSchema = z.object({
  itemCategory: requiredText(60, 'Item category'),
  subCategory: optionalText(60),
  accessoriesItem: optionalText(80),
  colorCode: optionalText(60),
  gsm: optionalText(20),
  count: optionalText(20),
  content: optionalText(80),
  uom: requiredText(20, 'UOM'),
  description: optionalText(200),
  hsnCode: optionalText(20),
  reorderLevel: decimal('Reorder level', { min: 0 }).optional(),
});

export const updateItemSchema = z.object({
  description: z.string().trim().min(1).max(200).optional(),
  reorderLevel: decimal('Reorder level', { min: 0 }).optional(),
  hsnCode: optionalText(20),
  isActive: z.boolean().optional(),
});

export const ledgerListQuery = listQuery.extend({
  itemId: uuid.optional(),
  rollId: uuid.optional(),
  orderId: uuid.optional(),
  location: z.string().trim().max(80).optional(),
  documentType: z
    .enum([
      'GRN',
      'FABRIC_ISSUE',
      'DYE_ISSUE',
      'DYEING_RECEIPT',
      'PRINTING',
      'FABRIC_SCRUTINY',
      'CUTTING_ISSUE',
    ])
    .optional(),
  direction: z.enum(['IN', 'OUT']).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
});

export const rollListQuery = listQuery.extend({
  stage: z
    .enum([
      'RAW',
      'ISSUED_FOR_DYEING',
      'ISSUED_FOR_PRINTING',
      'DYED',
      'PRINTED',
      'SCRUTINY_HOLD',
      'ISSUED_TO_CUTTING',
      'CONSUMED',
      'REJECTED',
    ])
    .optional(),
  location: z.string().trim().max(80).optional(),
  vendorId: uuid.optional(),
  grnId: uuid.optional(),
  itemId: uuid.optional(),
  colorCode: z.string().trim().max(60).optional(),
  shade: z.string().trim().max(20).optional(),
  dyeLot: z.string().trim().max(40).optional(),
  inStockOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  isHeld: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  inspectionStatus: z.enum(['PENDING', 'PASSED', 'FAILED']).optional(),
});

/**
 * Inward inspection of one roll. Only the result is required; each
 * measurement is optional, because an inspector who did not measure has
 * nothing to put there.
 */
export const inspectRollSchema = z.object({
  status: z.enum(['PASSED', 'FAILED']),
  inspectedQty: decimal('Measured length', { allowZero: false }).nullable().optional(),
  inspectedWidth: decimal('Measured width', { allowZero: false }).nullable().optional(),
  inspectedGsm: decimal('Measured GSM', { allowZero: false }).nullable().optional(),
  defectQty: decimal('Faulty length').nullable().optional(),
  remarks: optionalText(1000),
});

/** One result over several rolls - no measurements, which are per roll. */
export const inspectRollBatchSchema = z.object({
  rollIds: z.array(uuid).min(1).max(200),
  status: z.enum(['PASSED', 'FAILED']),
  remarks: optionalText(1000),
});

/**
 * Grading a roll's shade and dye lot. Empty clears. `remarks` says how it was
 * judged - "light box, against buyer's standard".
 */
export const markRollShadeSchema = z.object({
  shade: optionalText(20),
  dyeLot: optionalText(40),
  remarks: optionalText(500),
});

/** Moving a roll between store locations. The stock does not move, the shelf does. */
export const relocateRollSchema = z.object({
  location: requiredText(80, 'Location'),
  remarks: optionalText(500),
});

/**
 * The stock screen is a list, so it accepts the list query every other list
 * accepts - page, pageSize, search - rather than a bespoke pair of filters.
 *
 * `lowStock` is a string here because it arrives in a query string; the same
 * true/false shape the item list already uses.
 */
export const stockSummaryQuery = listQuery.extend({
  location: z.string().trim().max(80).optional(),
  itemCategory: z.string().trim().max(60).optional(),
  lowStock: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

/**
 * Reconciling the balance cache against the ledger.
 *
 * `dryRun` reports the differences without writing, which is the form an
 * auditor wants. Without it the balances are rebuilt from the movements.
 */
export const reconcileQuery = z.object({
  dryRun: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const itemOptionsQuery = z.object({
  itemCategory: z.string().trim().max(60).optional(),
  rollTrackedOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

/**
 * OPENING STOCK - what was already on the rack when this system started.
 *
 * The office sheet carries three columns, so only three are required here:
 * the fabric type (which is the sub-category a purchase order uses, 10OZ or
 * 12OZ), the colour, and the quantity. Everything else has a default, because
 * a required field somebody has to invent a value for is a field that gets a
 * made-up value.
 *
 * `rate` is optional and defaults to zero. That is deliberate - see the note
 * in openingStock.service.js: stock carried at no value is honest, and a rate
 * invented to fill the box becomes the FIFO cost of the first issue.
 */
const openingStockRow = z.object({
  /// The fabric weight - 10OZ, 12OZ. Named either way, as the sheet does.
  subCategory: z.string().trim().min(1, 'Fabric type is required').max(60).optional(),
  fabricType: z.string().trim().max(60).optional(),
  colorCode: z.string().trim().max(60).optional(),
  color: z.string().trim().max(60).optional(),
  qty: decimal('Quantity', { min: 0, allowZero: false }),

  /**
   * ACCESSORIES. The same two columns a purchase order names a trim by, and
   * deliberately the same field names: an item loaded here has to be THE SAME
   * item a later PO for that trim resolves to, and identity is built from
   * these. Which of these and `subCategory` are required depends on the
   * category - see `normaliseRow()` in openingStock.service.js.
   */
  accessoriesItem: z.string().trim().max(80).optional(),
  /// Free text, exactly as on a PO line - "4-hole horn, 18L" for a Button.

  itemCategory: z.string().trim().max(60).optional(),
  gsm: z.string().trim().max(20).optional(),
  content: z.string().trim().max(80).optional(),
  count: z.string().trim().max(20).optional(),
  width: decimal('Width', { min: 0 }).nullish(),
  uom: z.string().trim().max(20).optional(),
  rate: decimal('Rate', { min: 0 }).nullish(),
  /// Left blank the roll is numbered from the FAB- series, as a receipt is.
  rollNo: z.string().trim().max(40).optional(),
  location: z.string().trim().max(80).optional(),
  remarks: z.string().trim().max(2000).optional(),
});

export const openingStockSchema = z.object({
  rows: z
    .array(openingStockRow)
    .min(1, 'Add at least one row')
    .max(500, 'More than 500 rows at once - split the file'),
});

export const reverseOpeningBalanceSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required').max(500),
});

export const reverseOpeningBalanceBatchSchema = z.object({
  rollIds: z
    .array(z.string().uuid())
    .min(1, 'Choose at least one roll')
    .max(200, 'More than 200 at once - do it in smaller batches'),
  reason: z.string().trim().min(1, 'A reason is required').max(500),
});

/**
 * The same, for stock held in BULK - a trim, not a roll.
 *
 * Keyed on the opening balance's own LEDGER ENTRY, because a button has no
 * roll to name. See `reverseEntry()` in openingStock.service.js.
 */
export const reverseOpeningEntryBatchSchema = z.object({
  ledgerIds: z
    .array(z.string().uuid())
    .min(1, 'Choose at least one entry')
    .max(200, 'More than 200 at once - do it in smaller batches'),
  reason: z.string().trim().min(1, 'A reason is required').max(500),
});
