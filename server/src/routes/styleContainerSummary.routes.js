/**
 * Style & Container Summary - see services/styleContainerSummary.service.js.
 *
 *   GET /api/style-container-summary          ?by=style|container  the rows
 *   GET /api/style-container-summary/detail   ?by&key&stage        the documents behind one figure
 *
 * REPORT.VIEW to open it. Each stage is then shown only to a person who may
 * view the register it comes from; the service decides that, stage by stage.
 */

import { Router } from 'express';
import { z } from 'zod';
import validate from '../middleware/validate.js';
import { can } from '../middleware/authorize.js';
import { uuid } from '../validators/common.validator.js';
import * as service from '../services/styleContainerSummary.service.js';
import { asyncHandler, ok } from '../utils/http.js';
import { toCsv } from '../utils/csv.js';
import { toXlsx } from '../utils/xlsx.js';
import { istDate, istIsoDate } from '../utils/dates.js';

const router = Router();

const scope = {
  by: z.enum(['style', 'container']).default('style'),
  orderId: uuid.optional(),
  buyerId: uuid.optional(),
};

router.get(
  '/',
  can('REPORT.VIEW'),
  validate({ query: z.object(scope) }),
  asyncHandler(async (req, res) => ok(res, await service.summary(req.auth, req.query))),
);

router.get(
  '/detail',
  can('REPORT.VIEW'),
  validate({
    query: z.object({
      ...scope,
      // A style id, a container number, '' for "no style / no container",
      // or '*' for every row.
      key: z.string().trim().max(120).default(''),
      stage: z.string().trim().min(1).max(40),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await service.detail(req.auth, req.query))),
);

/**
 * The summary as a download: ?format=xlsx (the default) or csv. The same
 * figures as the screen, under the same permission and the same scope.
 */
router.get(
  '/export',
  can('REPORT.VIEW'),
  validate({ query: z.object({ ...scope, format: z.enum(['xlsx', 'csv']).default('xlsx') }) }),
  asyncHandler(async (req, res) => {
    const table = await service.exportTable(req.auth, req.query);
    const name = `style-container-summary-${req.query.by}-${istIsoDate()}`;
    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
      return res.send('﻿' + toCsv(table.columns, table.rows));
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    return res.send(toXlsx({ ...table, subtitle: `Generated ${istDate(new Date())}` }));
  }),
);

export default router;
