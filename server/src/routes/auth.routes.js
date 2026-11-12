import { Router } from 'express';
import rateLimit, { onlyFailures } from '../middleware/rateLimit.js';
import validate from '../middleware/validate.js';
import authenticate from '../middleware/authenticate.js';
import * as controller from '../controllers/auth.controller.js';
import {
  changePasswordSchema,
  loginSchema,
  refreshSchema,
} from '../validators/auth.validator.js';

const router = Router();

// Public -------------------------------------------------------------------
/*
 * Login is not rate limited: failed attempts never lock anyone out. Removed
 * at the office's request - a person who mistyped their password a few times
 * was locked out for fifteen minutes.
 */
router.post('/login', validate({ body: loginSchema }), controller.login);
/*
 * Refresh, for the same reason: a client with a valid session refreshes on a
 * timer and must never be throttled for doing so. What sixty failures in a
 * quarter of an hour means is somebody replaying stolen or guessed tokens.
 */
router.post(
  '/refresh',
  rateLimit({ windowMs: 15 * 60_000, max: 60, countWhen: onlyFailures }),
  validate({ body: refreshSchema }),
  controller.refresh,
);

// Authenticated ------------------------------------------------------------
router.get('/me', authenticate, controller.me);
router.get('/sessions', authenticate, controller.sessions);
router.post('/change-password', authenticate, validate({ body: changePasswordSchema }), controller.changePassword);
router.post('/logout', authenticate, controller.logout);
router.post('/logout-all', authenticate, controller.logoutAll);

export default router;
