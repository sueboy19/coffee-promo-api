import { scrapeMarkets } from './services/markets';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import promotionRoutes from './routes/promotions';
import adminRoutes from './routes/admin';
import { ScraperService } from './services/scraper';
import { scrapeOfficial } from './services/official';
import { generateRecurringPromotions } from './services/recurring';
import { getTodayTaiwan } from './lib/normalize';
import { DB } from './lib/db';

const app = new Hono<{ Bindings: Env }>();

// ── CORS ──

app.use('*', cors({
  origin: (origin, c) => {
    const allowed = c.env.CORS_ORIGINS.split(',');
    return allowed.includes(origin) ? origin : allowed[0];
  },
  allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'X-API-Key'],
}));

// ── Error handler ──

app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json({ error: 'Internal Server Error' }, 500);
});

// ── Routes ──

app.route('/', promotionRoutes);
app.route('/', adminRoutes);

// Recheck linked products hourly. The 14:00 Taipei full scrape already reads stock.
const scheduled = async (event: ScheduledController, env: Env, ctx: ExecutionContext) => {
  const hour = new Date(event.scheduledTime).getUTCHours();
  const scraper = new ScraperService(env);
  if (hour === 16 || hour === 6) {
    const db = new DB(env.DB);
    await db.refreshStatuses();
    await generateRecurringPromotions(db);
  }
  if (hour === 16) await Promise.all([scrapeOfficial(env.DB), scrapeMarkets(env.DB)]);
  if (hour !== 6) {
    await scraper.refreshGiftStock();
    await purgeActiveCache(env);
    return;
  }

  try {
    const results = await scraper.scrapeAll();

    for (const result of results) {
      console.log(
        `[scheduled] ${result.brand}: found=${result.itemsFound}, added=${result.itemsAdded}, updated=${result.itemsUpdated}`,
        result.error ? `, error=${result.error}` : ''
      );
    }

    ctx.waitUntil(purgeActiveCache(env));
    ctx.waitUntil(cleanOldLogs(env));
    if (results.some(result => result.error)) throw new Error("Incomplete promotion scrape");

    console.log('[scheduled] Scrape completed successfully');
  } catch (err) {
    console.error('[scheduled] Scrape failed:', err);
    throw err;
  }
};

async function purgeActiveCache(env: Env): Promise<void> {
  try {
    const cache = caches.default;
    const baseUrl = `https://${env.ENVIRONMENT === 'production' ? 'coffee-promo-api-prod.ffbizs.com' : 'localhost:8788'}`;
    const keys = ['all','7-11','familymart','pxmart','simplemart','hilife','okmart'];
    await Promise.all(keys.map(key =>
      cache.delete(new Request(new URL(`/promotions/active/${getTodayTaiwan()}/${key}`, baseUrl)))));
  } catch {
    // Cache purge failure is non-critical
  }
}

async function cleanOldLogs(env: Env): Promise<void> {
  try {
    const db = new DB(env.DB);
    const deleted = await db.deleteOldScrapeLogs(90);
    if (deleted > 0) {
      console.log(`[scheduled] Cleaned ${deleted} old scrape logs`);
    }
  } catch {
    // Log cleanup failure is non-critical
  }
}

// ── Export handlers ──

export default {
  fetch: app.fetch.bind(app),
  scheduled,
};
