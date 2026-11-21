/**
 * Inventory, stock ledger and fabric rolls.
 *
 * Note what is NOT here: there is no PATCH that sets a balance, and no POST
 * that writes an arbitrary stock movement. Stock moves only as a consequence
 * of a document - a GRN in, an issue out - through `postMovement()`. A ledger
 * with a public write endpoint is not a ledger, it is a spreadsheet with extra
 * steps.
 *
 * Two endpoints are close enough to that line to be named:
 *
 *   /reconcile          touches balances but does not SET them: it re-derives
 *                       every one of them from the movements.
 *
 *   /opening-stock      writes movements, once, for stock that was already on
 *                       the rack when this system started. It is still a
 *                       document - OPENING_BALANCE, numbered OB-0001 - and it
 *                       refuses any item that already has one, so it cannot be
 *                       used as a back door for adjusting a balance. The
 *                       reasoning is in openingStock.service.js.
 */

import { Router } from 'express';
import validate from '../middleware/validate.js';
import { can } from '../middleware/authorize.js';
import * as c from '../controllers/inventory.controller.js';
import { idParam } from '../validators/common.validator.js';
import {
  itemListQuery,
  itemOptionsQuery,
  ledgerListQuery,
  reconcileQuery,
  relocateRollSchema,
  markRollShadeSchema,
  inspectRollSchema,
  inspectRollBatchSchema,
  rollListQuery,
  stockSummaryQuery,
  updateItemSchema,
  createItemSchema,
  openingStockSchema,
  reverseOpeningBalanceSchema,
  reverseOpeningBalanceBatchSchema,
  reverseOpeningEntryBatchSchema,
} from '../validators/grn.validator.js';

const router = Router();

// --- Stock ------------------------------------------------------------------

/** On-hand by item and location, valued, with low stock called out. */
router.get('/stock', can('INVENTORY.VIEW'), validate({ query: stockSummaryQuery }), c.summary);

/** The register: date, item, roll, in, out, rate, order, reference, user. */
router.get(
  '/stock/ledger',
  can('STOCK_LEDGER.VIEW'),
  validate({ query: ledgerListQuery }),
  c.ledger,
);

/**
 * Rebuilds the balance cache from the ledger; ?dryRun=true reports the
 * differences without writing.
 *
 * Behind INVENTORY.EXPORT rather than VIEW: a reconciliation is a control
 * activity, and the roles that hold EXPORT on inventory - Store Manager,
 * Planning GM, Director - are the ones who would run one.
 */
router.post(
  '/stock/reconcile',
  can('INVENTORY.EXPORT'),
  validate({ query: reconcileQuery }),
  c.reconcile,
);

// --- Fabric rolls -----------------------------------------------------------

/*
 * OPENING STOCK - the one-time load of what was already here.
 *
 * Guarded by FABRIC_ROLL.CREATE, which is what it actually does: it creates
 * rolls and the ledger entries that put them on hand. INVENTORY is a
 * read-only module by design (see READ_ONLY in prisma/seed/data/rbac.js), so
 * there is no INVENTORY.CREATE to ask for and inventing one would make the
 * inventory module writable to say that stock may be loaded once.
 *
 * Before /rolls/:id, or Express reads "opening-stock" as a roll id.
 */
router.get('/opening-stock/status', can('FABRIC_ROLL.CREATE'), c.openingStockStatus);

router.post(
  '/opening-stock/preview',
  can('FABRIC_ROLL.CREATE'),
  validate({ body: openingStockSchema }),
  c.previewOpeningStock,
);

router.post(
  '/opening-stock',
  can('FABRIC_ROLL.CREATE'),
  validate({ body: openingStockSchema }),
  c.applyOpeningStock,
);

/**
 * UNDOING A BULK OPENING BALANCE - a trim, which has no roll.
 *
 * The roll routes below cannot serve these: a button is identified by the
 * ledger entry the opening balance wrote, not by a roll that was never
 * created. Same permission as loading it, for the reason given above.
 *
 * Batch first, so "reverse" is not read as an entry id.
 */
router.post(
  '/opening-stock/entries/reverse',
  can('FABRIC_ROLL.CREATE'),
  validate({ body: reverseOpeningEntryBatchSchema }),
  c.reverseOpeningEntryBatch,
);

router.post(
  '/opening-stock/entries/:id/reverse',
  can('FABRIC_ROLL.CREATE'),
  validate({ params: idParam, body: reverseOpeningBalanceSchema }),
  c.reverseOpeningEntry,
);

router.get('/rolls', can('FABRIC_ROLL.VIEW'), validate({ query: rollListQuery }), c.listRolls);

/**
 * `reverse-opening-balance` over a batch of rolls, selected from this same
 * list - a paste that loaded forty rows wrong is undone the way it was
 * loaded, not forty single-roll trips. Before `/rolls/:id` for the same
 * reason `/opening-stock` sits before it: Express would otherwise read
 * "reverse-opening-balance" as a roll id.
 */
router.post(
  '/rolls/reverse-opening-balance',
  can('FABRIC_ROLL.CREATE'),
  validate({ body: reverseOpeningBalanceBatchSchema }),
  c.reverseOpeningBalanceBatch,
);

/**
 * Inward inspection over a batch - a GRN's rolls passed in one go. Before
 * `/rolls/:id` for the same reason as the batch above.
 *
 * FABRIC_ROLL.EDIT, like shade grading: it is held by the store and by QC,
 * the two desks that inspect fabric, and it moves no stock.
 */
router.post(
  '/rolls/inspection',
  can('FABRIC_ROLL.EDIT'),
  validate({ body: inspectRollBatchSchema }),
  c.inspectRollBatch,
);

/** One roll, with its whole chain: GRN, vendor, PO, order, and issue history. */
router.get('/rolls/:id', can('FABRIC_ROLL.VIEW'), validate({ params: idParam }), c.getRoll);

/**
 * Takes one wrongly-loaded opening balance roll back out.
 *
 * Same permission as loading it in the first place - FABRIC_ROLL.CREATE is
 * what actually creates and un-creates a roll, and INVENTORY stays read-only
 * (see the note above /opening-stock). The service itself refuses anything
 * this route does not: a roll not from an opening balance, one that has
 * already moved, or one that is held.
 */
router.post(
  '/rolls/:id/reverse-opening-balance',
  can('FABRIC_ROLL.CREATE'),
  validate({ params: idParam, body: reverseOpeningBalanceSchema }),
  c.reverseOpeningBalance,
);

/** Grading a roll's shade and dye lot - see markRollShade() for when it closes. */
router.patch(
  '/rolls/:id/shade',
  can('FABRIC_ROLL.EDIT'),
  validate({ params: idParam, body: markRollShadeSchema }),
  c.markRollShade,
);

/** Inward inspection of one roll after the GRN. Records; never holds. */
router.patch(
  '/rolls/:id/inspection',
  can('FABRIC_ROLL.EDIT'),
  validate({ params: idParam, body: inspectRollSchema }),
  c.inspectRoll,
);

router.patch(
  '/rolls/:id/location',
  can('FABRIC_ROLL.EDIT'),
  validate({ params: idParam, body: relocateRollSchema }),
  c.relocateRoll,
);

// --- Stock items ------------------------------------------------------------

router.get(
  '/items/options',
  can('INVENTORY.VIEW'),
  validate({ query: itemOptionsQuery }),
  c.itemOptions,
);

router.get('/items', can('INVENTORY.VIEW'), validate({ query: itemListQuery }), c.listItems);

/**
 * The Item Master's "New item": an item set up before its first receipt, with
 * its reorder level. Under GRN.EDIT, the same as editing one below - whoever
 * owns receiving owns the list of what is received.
 */
router.post('/items', can('GRN.EDIT'), validate({ body: createItemSchema }), c.createItem);

/** Sets up every item the style BOMs name and the master lacks - see itemsFromBom. */
router.post('/items/from-bom', can('GRN.EDIT'), c.itemsFromBoms);
router.get('/items/:id', can('INVENTORY.VIEW'), validate({ params: idParam }), c.getItem);

/**
 * Only the description, the reorder level, the HSN code and the active flag.
 * The seven identity columns are the item's identity and the table's unique
 * key; an item that needs different ones is a different item.
 *
 * INVENTORY is a read-only module in the permission catalogue - it is a
 * projection of other documents - so the reorder level, which is the one
 * genuinely operational setting here, is edited by whoever owns the GRN that
 * created the item.
 */
router.patch(
  '/items/:id',
  can('GRN.EDIT'),
  validate({ params: idParam, body: updateItemSchema }),
  c.updateItem,
);

export default router;
