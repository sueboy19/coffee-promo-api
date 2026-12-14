import { scrapeMarkets } from './markets';
import { ACTIVE_WINDOW, DB } from '../lib/db';
import { scrapeOfficial } from './official';
import { readOfferTerms } from '../lib/offerTerms';
import { parsePromotionTables } from '../lib/parser';
import { normalizeRow } from '../lib/normalize';
import type { StoreBrand, ScrapeResult } from '../types';

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;

export class ScraperService {
  private db: DB;

  constructor(private env: Env) {
    this.db = new DB(env.DB);
  }

  // Recheck the linked vouchers even while they are hidden by Free2Free.
  // A timeout is not evidence of restocking. Retain the last known status.
  async refreshGiftStock(): Promise<void> {
    const { results } = await this.db.d1.prepare(`
      SELECT DISTINCT purchase_url FROM promotions
      WHERE source = 'cpok' AND purchase_url IS NOT NULL AND ${ACTIVE_WINDOW}
      ORDER BY purchase_url LIMIT 24
    `).all<{ purchase_url: string }>();
    const checks = await Promise.all(results.map(row => readOfferTerms('', row.purchase_url)));
    const updates = checks.flatMap(terms => {
      if (!terms.availability) return [];
      return [this.db.d1.prepare(`
        UPDATE promotions SET availability = ?1, redemption_end_date = ?2, redemption_days = ?3,
          updated_at = datetime('now')
        WHERE source = 'cpok' AND purchase_url = ?4 AND ${ACTIVE_WINDOW}
          AND (availability IS NOT ?1 OR redemption_end_date IS NOT ?2 OR redemption_days IS NOT ?3)
      `).bind(terms.availability, terms.redemption_end_date, terms.redemption_days, terms.purchase_url)];
    });
    if (updates.length) await this.db.d1.batch(updates);
  }

  async scrapeAll(brands?: StoreBrand[]): Promise<ScrapeResult[]> {
    const allBrands: ('7-11' | 'familymart')[] = ['7-11', 'familymart'];
    const targetBrands = brands?.length ? allBrands.filter(b => brands.includes(b)) : allBrands;

    const settled = await Promise.allSettled(
      targetBrands.map(brand => this.scrapeBrand(brand))
    );

    const results: ScrapeResult[] = [];
    for (const r of settled) {
      if (r.status === 'fulfilled') {
        results.push(r.value);
      } else {
        results.push({
          brand: '7-11',
          itemsFound: 0,
          itemsAdded: 0,
          itemsUpdated: 0,
          error: r.reason instanceof Error ? r.reason.message : String(r.reason),
        });
      }
    }

    await this.db.refreshStatuses();
    if (!brands?.length || brands.some(b=>b==='hilife' || b==='okmart')) {
      const counts = await scrapeOfficial(this.db.d1, brands);
      if (brands?.length) {
        for (const brand of ['hilife','okmart'] as const) {
          if (!brands.includes(brand)) continue;
          const group = counts.filter(r=>brand==='hilife' ? r.feed==='hiA' || r.feed==='hiB' : r.feed==='okapp');
          results.push({brand,itemsFound:group.reduce((n,r)=>n+(r.count ?? 0),0),itemsAdded:0,itemsUpdated:0,
            error:group.some(r=>r.count===null) ? 'Incomplete official feed' : undefined});
        }
      }
    }

    if (!brands?.length || brands.some(b => b === 'pxmart' || b === 'simplemart' || b === 'hilife')) {
      const markets = await scrapeMarkets(this.db.d1, brands);
      console.log('[market] campaigns', markets);
      const hilife = results.find(r => r.brand === 'hilife');
      if (hilife) hilife.itemsFound += markets.hilife;
      if (brands?.length) {
        for (const brand of ['pxmart','simplemart'] as const) {
          if (brands.includes(brand)) results.push({brand, itemsFound: markets[brand], itemsAdded: 0, itemsUpdated: 0});
        }
      }
    }

    return results;
  }

  async scrapeBrand(brand: '7-11' | 'familymart'): Promise<ScrapeResult> {
    const url = brand === '7-11'
      ? this.env.CPOK_711_URL
      : this.env.CPOK_FAMILYMART_URL;

    if (!url) {
      return { brand, itemsFound: 0, itemsAdded: 0, itemsUpdated: 0, error: `No URL configured for ${brand}` };
    }

    const logId = await this.db.createScrapeLog(`cpok-${brand}`, url);

    try {
      const response = await this.fetchWithRetry(url);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }

      const purchaseUrls = new Map<string[], string>();
      const channels = new Map<string[], string>();
      const article: { reference?: string; purchaseUrls: typeof purchaseUrls; channels: typeof channels } = { purchaseUrls, channels };
      const rawRows = await parsePromotionTables(response, article);

      const normalized = rawRows
        .map(row => {
          const promo = normalizeRow(row, brand, article.reference);
          return promo && { ...promo, channel: channels.get(row), period: row[2] || '', url: purchaseUrls.get(row) ?? null };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);

      if (!normalized.length) throw new Error('Empty promotion table');
      let itemsAdded = 0;
      const activeIds: number[] = [];

      const giftLinks = [...new Set(normalized.filter(p => p.deal_category === 'bogo' && p.url).map(p => p.url!))].slice(0, 12);
      const giftTerms = new Map(await Promise.all(giftLinks.map(async url =>
        [url, await readOfferTerms('', url)] as const)));

      for (const promo of normalized) {
        const terms = await readOfferTerms(promo.period, null);
        const gift = promo.url && giftTerms.get(promo.url);
        if (gift) Object.assign(terms, gift, { purchase_condition: terms.purchase_condition });
        const { id, added } = await this.db.upsertPromotion({
          store_brand: brand,
          product_name: promo.product_name,
          deal_type: promo.deal_type,
          deal_category: promo.deal_category,
          start_date: promo.start_date,
          end_date: promo.end_date,
          source: 'cpok',
          source_url: url,
          terms,
          channel: terms.purchase_url ? 'LINE 禮物' : promo.channel ?? null,
        });
        if (added) itemsAdded++;
        activeIds.push(id);
      }

      const itemsUpdated = activeIds.length > 0
        ? await this.db.markExpiredPromotions(activeIds, brand)
        : 0;

      await this.db.completeScrapeLog(logId, 'success', normalized.length, itemsAdded, itemsUpdated);

      return {
        brand,
        itemsFound: normalized.length,
        itemsAdded,
        itemsUpdated,
      };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await this.db.completeScrapeLog(logId, 'failed', 0, 0, 0, errorMsg);

      return {
        brand,
        itemsFound: 0,
        itemsAdded: 0,
        itemsUpdated: 0,
        error: errorMsg,
      };
    }
  }

  private async fetchWithRetry(url: string, retries: number = MAX_RETRIES): Promise<Response> {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await fetch(url, {
          headers: {
            'User-Agent': 'CoffeePromoAPI/1.0',
            'Accept': 'text/html',
          },
          signal: AbortSignal.timeout(15000),
        });
        return response;
      } catch (err) {
        if (attempt < retries) {
          await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw new Error(`Fetch failed after ${retries + 1} attempts: ${url}`);
  }
}
