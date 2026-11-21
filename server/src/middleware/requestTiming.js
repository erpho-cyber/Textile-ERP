/**
 * One log line per API request, written when the response finishes:
 *
 *     GET /api/reports/fabric-stage-wise 200 3420ms SLOW
 *     GET /api/reports/fabric-stage-wise 200 12ms cached
 *
 * On Azure this goes to the App Service log stream, so a slow screen can be
 * found by name instead of guessed at. The query string is left off - it can
 * carry search text and ids, and the path already names the report.
 *
 * `res.locals.timingNote` lets a handler add a word to its own line; the
 * report runner uses it to say a page came from the cache.
 */

const SLOW_MS = Number(process.env.SLOW_REQUEST_MS) || 1000;
const SKIP = new Set(['/api/health']);

export function requestTiming(req, res, next) {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const path = req.originalUrl.split('?')[0];
    if (SKIP.has(path)) return;
    const ms = Number((process.hrtime.bigint() - started) / 1_000_000n);
    const notes = [res.locals.timingNote, ms >= SLOW_MS ? 'SLOW' : null].filter(Boolean).join(' ');
    process.stdout.write(`${req.method} ${path} ${res.statusCode} ${ms}ms${notes ? ` ${notes}` : ''}\n`);
  });
  next();
}
