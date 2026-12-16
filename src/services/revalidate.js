import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

const TIMEOUT_MS = 5000;

/** POST to the Next.js site. Never throws: failures are logged so the admin request still succeeds. */
async function post(url, payload, what) {
  if (!url || !config.REVALIDATE_SECRET) {
    logger.warn(`Revalidation skipped for ${what}: NEXT_REVALIDATE_URL / REVALIDATE_SECRET not set`);
    return { ok: false, skipped: true };
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: config.REVALIDATE_SECRET, ...payload }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.error(`Revalidation for ${what} failed: HTTP ${res.status}`);
      return { ok: false, status: res.status };
    }
    logger.info(`Revalidated ${what}`);
    return { ok: true };
  } catch (err) {
    logger.error(`Revalidation for ${what} failed: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

/**
 * Ask the Next.js site to revalidate a case study page (on-demand ISR). The site refreshes /risk-checker with it.
 * Fire-and-forget from routes; the returned promise is only awaited by tests.
 */
export const revalidateSlug = (slug) => post(config.NEXT_REVALIDATE_URL, { slug }, `"${slug}"`);

/** Refresh only /risk-checker, after its questions, options or themes change. Same site, same secret. */
export const revalidateRiskChecker = () =>
  post(config.NEXT_REVALIDATE_URL && new URL('/api/revalidate-risk-checker', config.NEXT_REVALIDATE_URL).href, {}, '/risk-checker');

/** Kick off revalidation for one or more slugs without blocking the response. */
export function triggerRevalidation(...slugs) {
  const unique = [...new Set(slugs.filter(Boolean))];
  return Promise.all(unique.map(revalidateSlug));
}
