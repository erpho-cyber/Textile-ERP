/**
 * Report query validation.
 *
 * One schema for all fourteen reports. Each report declares which of these
 * filters it actually accepts (`descriptor.filters`), and ignores the rest —
 * so a stray `vendorId` on the inventory report is harmless rather than an
 * error a user has to understand.
 *
 * There is no `permission` field, and no way to nominate one: the report's own
 * descriptor decides what it requires.
 */

import { z } from 'zod';
import { isoDate, uuid } from './common.validator.js';
import { STOCK_STAGE_CODES } from '../domain/stockStage.js';
import { FABRIC_STAGE_CODES, MAP_STATUSES, TRACK_STATUSES } from '../domain/fabricStage.js';


export const reportQuery = z
  .object({
    // Who and what
    buyerId: uuid.optional(),
    vendorId: uuid.optional(),
    orderId: uuid.optional(),
    styleId: uuid.optional(),
    itemId: uuid.optional(),

    // Where
    location: z.string().trim().max(80).optional(),
    firmName: z.string().trim().max(120).optional(),

    // What kind
    itemCategory: z.string().trim().max(60).optional(),
    colorCode: z.string().trim().max(60).optional(),
    purpose: z
      .enum(['CUTTING', 'DYEING', 'PRINTING', 'STITCHING', 'RETURN', 'SAMPLING', 'OTHER'])
      .optional(),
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

    /** Where stock sits - stock-by-stage. Not a roll stage: see reports.stock.js. */
    stockStage: z.enum(STOCK_STAGE_CODES).optional(),

    /** Job work process - jobworker-performance. */
    process: z.enum(['DYEING', 'PRINTING', 'WASHING', 'FINISHING']).optional(),
    /** Which QC stage's defects - defect-reasons. */
    qcStage: z.enum(['FABRIC_SCRUTINY', 'CUT_PIECES', 'INLINE_QC', 'EXTERNAL_QC', 'REJECTED']).optional(),
    /** Which severity of the inspection report - external-qc-defects. */
    severity: z.enum(['CRITICAL', 'MAJOR', 'MINOR']).optional(),

    // The inventory reports - docs/INVENTORY-REPORTS.md.
    /** Stock movement: inward or outward. */
    movementType: z.enum(['INWARD', 'OUTWARD']).optional(),
    /** Packing history: where a packing line stands. */
    packStatus: z.enum(['PACKED', 'AWAITING_DISPATCH', 'DISPATCHED', 'DELIVERED']).optional(),
    /** Shipment details: the status worked out from the dates. */
    shipStatus: z
      .enum(['AWAITING_DISPATCH', 'IN_TRANSIT', 'OVERDUE', 'DELIVERED', 'DELIVERED_LATE'])
      .optional(),
    /** Fabric stage-wise: the stage and the row status. */
    fabricStage: z.enum(FABRIC_STAGE_CODES).optional(),
    trackStatus: z.enum(TRACK_STATUSES).optional(),
    /** Fabric mapping: the row status. */
    mapStatus: z.enum(MAP_STATUSES).optional(),
    /** GRN audit trail (and the drill-down into it): part of a GRN number. */
    grnNo: z.string().trim().max(40).optional(),
    invoiceNo: z.string().trim().max(60).optional(),
    containerNo: z.string().trim().max(40).optional(),

    // What state
    status: z.string().trim().max(30).optional(),
    inspectionStatus: z.enum(['PENDING', 'PASSED', 'FAILED']).optional(),

    // When
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),

    /**
     * A ceiling, not a page size. These are operational reports over one
     * factory's live documents, but a mis-set date filter should still not be
     * able to pull an entire table into a browser.
     */
    limit: z.coerce.number().int().positive().max(2000).optional(),

    /**
     * Paging of the assembled report. The CSV export ignores both - it is
     * always the whole thing. See `runForExport` in the service.
     */
    page: z.coerce.number().int().positive().optional(),
    pageSize: z.coerce.number().int().positive().max(5000).optional(),
    /** '1' runs the report again instead of reusing the last minute's run. */
    fresh: z.enum(['1']).optional(),
  })
  .passthrough();
