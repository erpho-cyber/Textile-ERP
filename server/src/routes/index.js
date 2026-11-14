import { Router } from 'express';
import prisma from '../config/prisma.js';
import authenticate from '../middleware/authenticate.js';
import { asyncHandler, ok } from '../utils/http.js';
import authRoutes from './auth.routes.js';
import userRoutes from './user.routes.js';
import masterRoutes from './master.routes.js';
import buyerOrderRoutes from './buyerOrder.routes.js';
import planningRoutes from './planning.routes.js';
import materialPlanRoutes from './materialPlan.routes.js';
import vendorQuotationRoutes from './vendorQuotation.routes.js';
import purchaseOrderRoutes from './purchaseOrder.routes.js';
import gatePassRoutes from './gatePass.routes.js';
import grnRoutes from './grn.routes.js';
import grnReversalRoutes from './grnReversal.routes.js';
import cutPiecesReceiptRoutes from './cutPiecesReceipt.routes.js';
import inventoryRoutes from './inventory.routes.js';
import {
  cuttingChallanRoutes,
  cuttingIssueRoutes,
  excessRoutes,
  fabricIssueRoutes,
  jobWorkRoutes,
  planApprovalRoutes,
  scrutinyRoutes,
  workflowRoutes,
} from './production.routes.js';
import toleranceRoutes from './tolerance.routes.js';
import reportRoutes from './report.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import styleContainerSummaryRoutes from './styleContainerSummary.routes.js';
import auditRoutes from './audit.routes.js';
import notificationRoutes from './notification.routes.js';
import costSheetRoutes from './costSheet.routes.js';
import stitchingRoutes from './stitching.routes.js';
import inlineQcRoutes from './inlineQc.routes.js';
import ironingRoutes from './ironing.routes.js';
import externalQcRoutes from './externalQc.routes.js';
import alterationRoutes, { rejectedRegisterRoutes } from './alteration.routes.js';
import {
  finishedCheckerRoutes,
  internalQcRoutes,
  productionLookupRoutes,
  reconciliationRoutes,
  spotRectificationRoutes,
} from './productionRegister.routes.js';
import { dispatchRoutes, needleRoutes, packingRoutes } from './shipping.routes.js';
import { exportRoutes, importRoutes } from './dataTransfer.routes.js';
import assistantRoutes from './assistant.routes.js';

const router = Router();

/** Liveness + database reachability. Public. */
router.get(
  '/health',
  asyncHandler(async (_req, res) => {
    let database = 'up';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }
    return ok(res, {
      status: database === 'up' ? 'ok' : 'degraded',
      database,
      phase: 'Phase 18 - complete: Masters through Cutting Issue',
      pipelineEndsAt: 'CUTTING_ISSUE',
      time: new Date().toISOString(),
    });
  }),
);

// Public + self-service auth.
router.use('/auth', authRoutes);

// Everything past this point requires a valid session.
router.use(authenticate);

router.use('/users', userRoutes);
router.use('/orders', buyerOrderRoutes);
router.use('/cost-sheets', costSheetRoutes);
router.use('/plannings', planningRoutes);
// C12 - the raw material plan: what fabric and accessories this order needs
// bought in. Mounted beside the other plans because it is one of them.
router.use('/material-plans', materialPlanRoutes);
router.use('/quotations', vendorQuotationRoutes);
router.use('/purchase-orders', purchaseOrderRoutes);
router.use('/gate-passes', gatePassRoutes);
router.use('/grns', grnRoutes);
// F-04 - the compensating document a posted receipt is corrected by. Its own
// path rather than a sub-resource of /grns, because it is its own approvable
// document with its own permissions and its own place in the approval queue.
router.use('/grn-reversals', grnReversalRoutes);
// Stock, the ledger, rolls and items all hang off /inventory.
router.use('/inventory', inventoryRoutes);

// The shop floor, and the two engines the whole pipeline leans on.
router.use('/fabric-issues', fabricIssueRoutes);
router.use('/job-works', jobWorkRoutes);
router.use('/scrutinies', scrutinyRoutes);
router.use('/plan-approvals', planApprovalRoutes);
// C5 - the requirement the cutting floor raises BEFORE any fabric is issued.
router.use('/cutting-challans', cuttingChallanRoutes);
router.use('/cut-pieces-receipts', cutPiecesReceiptRoutes);
router.use('/cutting-issues', cuttingIssueRoutes);
// Production Phase 2 - stitching, hourly monitoring, printing after stitching.
router.use('/stitching', stitchingRoutes);
// Phase 3 - Inline QC, on the line beside stitching.
router.use('/inline-qc', inlineQcRoutes);
// After stitching, before final QC.
router.use('/ironing', ironingRoutes);
// Phase 4 - External QC, the Alteration Unit and the Rejected Register.
router.use('/external-qc', externalQcRoutes);
router.use('/alteration', alterationRoutes);
router.use('/rejected-register', rejectedRegisterRoutes);
// Phase 5 - final QC, spot rectification and the reconciliation: one register
// per workbook sheet, all from one engine.
router.use('/internal-quality-checks', internalQcRoutes);
router.use('/finished-checker-records', finishedCheckerRoutes);
router.use('/spot-rectifications', spotRectificationRoutes);
router.use('/reconciliation-reports', reconciliationRoutes);
router.use('/production-lookups', productionLookupRoutes);
// Phase 6 - External QC's Approved to the buyer: needle checking, packing and
// dispatch.
router.use('/needle-checking', needleRoutes);
router.use('/packing', packingRoutes);
router.use('/dispatches', dispatchRoutes);
router.use('/excess', excessRoutes);
// C2 / C3 - the date-versioned tolerance masters, and the gap report.
router.use('/tolerances', toleranceRoutes);
router.use('/workflow', workflowRoutes);

// The first screen. No permission of its own - it is the union of eleven
// modules, and the service decides section by section what this caller sees.
router.use('/dashboard', dashboardRoutes);

// Operational reports. Each one declares its own permission; the catalogue is
// filtered by it and every run is checked against it.
router.use('/reports', reportRoutes);

// Every stage of an order, one row per style or per container, with a click
// from any figure to its documents. Each stage behind its own register's VIEW.
router.use('/style-container-summary', styleContainerSummaryRoutes);

// Questions answered by Claude from the reports and the uploaded documents,
// under the asking user's own permissions - see assistant.service.js.
router.use('/assistant', assistantRoutes);

// Who changed what. Read-only, behind its own permission.
router.use('/audit', auditRoutes);

// The caller's own inbox - see notification.routes.js.
router.use('/notifications', notificationRoutes);

/*
 * Tables out, masters in.
 *
 * Mounted here rather than under each module because "download this table" is
 * one behaviour, not twenty-eight - see services/dataset.registry.js. Neither
 * route carries a `can()`: both read the required permission from the registry
 * entry the key resolves to, because a permission taken from the URL is a
 * permission the caller chose.
 */
router.use('/exports', exportRoutes);
router.use('/imports', importRoutes);

router.use('/', masterRoutes);

export default router;
