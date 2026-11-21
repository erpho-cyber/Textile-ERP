/**
 * Server entry point.
 */

import { createApp } from './app.js';
import { env } from './config/env.js';
import prisma from './config/prisma.js';
import { startPoolWarmer, stopPoolWarmer } from './config/poolWarmer.js';
import { warmUp } from './config/warmUp.js';
import {
  startNotificationDispatcher,
  stopNotificationDispatcher,
} from './services/notification.service.js';
import { startDailySummary, stopDailySummary } from './services/dailySummary.service.js';

const app = createApp();

// Email / WhatsApp delivery of notifications. Does nothing unless SMTP or
// WhatsApp keys are set; in-app notifications need no background work.
if (startNotificationDispatcher()) {
  process.stdout.write('Notification outbox dispatcher started.\n');
}

// The evening summary of the day's work, to holders of REPORT.SUMMARY.
if (startDailySummary()) {
  process.stdout.write(`Daily summary scheduled for ${env.DAILY_SUMMARY_TIME} India time.\n`);
}

// The first-screen queries run once before the port opens, so the first
// person after a deploy does not wait on a cold server - see warmUp.js.
await warmUp();

const server = app.listen(env.PORT, () => {
  process.stdout.write(
    `\nSekawati Impex ERP API\n` +
      `  env    : ${env.NODE_ENV}\n` +
      `  listen : http://localhost:${env.PORT}/api\n` +
      `  health : http://localhost:${env.PORT}/api/health\n` +
      `  client : ${env.CLIENT_ORIGIN}\n\n`,
  );
  // Open the database connections now, not on the first user's login.
  startPoolWarmer();
});

async function shutdown(signal) {
  process.stdout.write(`\n${signal} received, shutting down...\n`);
  stopNotificationDispatcher();
  stopDailySummary();
  stopPoolWarmer();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  // Do not hang forever on a stuck connection.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  process.stderr.write(`\nUnhandled promise rejection: ${reason?.stack ?? reason}\n`);
});
