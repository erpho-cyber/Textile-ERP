/**
 * Runs the first-screen queries once, before the server takes any traffic.
 *
 * After a deploy the live log showed every first request taking 1.5-2.3 s -
 * the session check, the notification count, the dropdown lists - and the
 * same requests 60-80 ms a minute later. Nothing was wrong with them; they
 * were simply the first to open database connections, plan their queries and
 * run their code. Azure sends no traffic to a new container until it answers
 * on its port, so doing that work here, before `listen`, means the first
 * person after a deploy lands on a warm server.
 *
 * Read-only, and bounded: a step that fails is logged and skipped, and the
 * whole warm-up gives up after WARM_UP_TIMEOUT_MS so a database that is down
 * cannot keep the server from starting.
 */

import prisma from './prisma.js';
import { warmPool } from './poolWarmer.js';
import * as buyerOrderService from '../services/buyerOrder.service.js';
import * as buyerService from '../services/buyer.service.js';
import * as vendorService from '../services/vendor.service.js';
import * as styleService from '../services/style.service.js';
import * as inventoryService from '../services/inventory.service.js';
import * as openingStock from '../services/openingStock.service.js';

const TIMEOUT_MS = Number(process.env.WARM_UP_TIMEOUT_MS) || 30_000;

/** The queries behind the screens everyone opens first. */
const STEPS = {
  // What authenticate.js reads on every request.
  session: () =>
    Promise.all([
      prisma.user.findFirst({
        where: { deletedAt: null },
        include: {
          employee: { select: { id: true, empId: true, empName: true, department: true, designation: true, unitLine: true } },
          roles: {
            include: { role: { include: { permissions: { include: { permission: { select: { code: true } } } } } } },
          },
        },
      }),
      prisma.userSession.findFirst({ select: { id: true } }),
    ]),
  notifications: () => prisma.notification.count({ where: { readAt: null, dismissedAt: null } }),
  orders: () => buyerOrderService.options(),
  buyers: () => buyerService.options(),
  vendors: () => vendorService.options({}),
  styles: () => styleService.options({}),
  items: () => inventoryService.itemOptions({}),
  openingStock: () => openingStock.status(),
};

export async function warmUp() {
  const started = Date.now();
  const failed = [];
  const work = (async () => {
    // Connections first, so the steps below do not each open their own.
    await warmPool().catch((e) => failed.push(`pool (${e.message})`));
    await Promise.all(
      Object.entries(STEPS).map(([name, step]) => step().catch((e) => failed.push(`${name} (${e.message})`))),
    );
  })();

  let timer;
  const timedOut = await Promise.race([
    work.then(() => false),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(true), TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);

  const ms = Date.now() - started;
  if (timedOut) process.stdout.write(`Warm-up gave up after ${ms}ms; starting anyway.\n`);
  else process.stdout.write(`Warm-up done in ${ms}ms.\n`);
  if (failed.length) process.stderr.write(`Warm-up skipped: ${failed.join('; ')}\n`);
}
