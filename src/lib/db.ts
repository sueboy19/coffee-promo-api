import type {
  Promotion,
  OfferTerms,
  ScrapeLog,
  PromotionQuery,
  StoreBrand,
  DealCategory,
  PromotionStatus,
  ScrapeLogStatus,
} from '../types';
import { getTodayTaiwan } from './normalize';

// Evaluate the Taiwan business day at read time as well as during scheduled maintenance.
export const ACTIVE_WINDOW = `status = 'active'
  AND (start_date IS NULL OR start_date <= date('now', '+8 hours'))
  AND (end_date IS NULL OR end_date >= date('now', '+8 hours'))`;

export class DB {
  /** Exposed for direct SQL access when needed */
  public readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
  }

  // ── Promotion CRUD ──

  async createPromotion(p: {
    store_brand: StoreBrand;
    product_name: string;
    deal_type: string;
    deal_category: DealCategory;
    start_date: string | null;
    end_date: string | null;
    status: PromotionStatus;
    source: string;
    is_recurring?: number;
    recurring_pattern?: string | null;
    source_url?: string | null;
  }): Promise<Promotion> {
    const result = await this.d1
      .prepare(
        `INSERT INTO promotions (store_brand, product_name, deal_type, deal_category, start_date, end_date, status, source, is_recurring, recurring_pattern, source_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        p.store_brand, p.product_name, p.deal_type, p.deal_category,
        p.start_date, p.end_date, p.status, p.source,
        p.is_recurring ?? 0, p.recurring_pattern ?? null, p.source_url ?? null
      )
      .run();

    const created = await this.getPromotionById(result.meta.last_row_id);
    if (!created) throw new Error('Failed to create promotion');
    return created;
  }

  async getPromotionById(id: number): Promise<Promotion | null> {
    return this.d1.prepare('SELECT * FROM promotion_catalog WHERE id = ?').bind(id).first<Promotion>();
  }

  async listPromotions(query: PromotionQuery = {}): Promise<{ data: Promotion[]; total: number }> {
    const conditions: string[] = [];
    const values: any[] = [];

    if (query.brand) {
      conditions.push('store_brand = ?');
      values.push(query.brand);
    }
    if (query.status === 'active') {
      conditions.push(ACTIVE_WINDOW);
    } else if (query.status) {
      conditions.push('status = ?');
      values.push(query.status);
    }
    if (query.deal_category) {
      conditions.push('deal_category = ?');
      values.push(query.deal_category);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(query.limit || 50, 100);
    const offset = query.offset || 0;

    const countResult = await this.d1
      .prepare(`SELECT COUNT(*) as total FROM promotion_catalog ${where}`)
      .bind(...values)
      .first<{ total: number }>();

    const result = await this.d1
      .prepare(`SELECT * FROM promotion_catalog ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .bind(...values, limit, offset)
      .all<Promotion>();

    return { data: result.results || [], total: countResult?.total || 0 };
  }

  async listActivePromotions(brand?: StoreBrand): Promise<Promotion[]> {
    let sql = `SELECT * FROM promotion_catalog WHERE ${ACTIVE_WINDOW}`;
    const values: string[] = [];

    if (brand) {
      sql += ` AND store_brand = ?`;
      values.push(brand);
    }

    sql += ` ORDER BY store_brand, start_date DESC`;
    const result = await this.d1.prepare(sql).bind(...values).all<Promotion>();
    return result.results || [];
  }

  async refreshStatuses(): Promise<void> {
    const today = getTodayTaiwan();
    // Rows withdrawn by the source must stay expired even if their date is still valid.
    await this.d1.prepare(`UPDATE promotions SET status = CASE
      WHEN end_date < ?1 THEN 'expired'
      WHEN start_date > ?1 THEN 'upcoming'
      ELSE 'active' END, updated_at = datetime('now')
      WHERE status IN ('active', 'upcoming') AND (
        end_date < ?1 OR (status = 'active' AND start_date > ?1)
        OR (status = 'upcoming' AND (start_date IS NULL OR start_date <= ?1))
      )`).bind(today).run();
  }

  async updatePromotion(id: number, updates: Partial<Pick<Promotion, 'deal_type' | 'deal_category' | 'start_date' | 'end_date' | 'status' | 'source_url'>>): Promise<Promotion | null> {
    const setClauses: string[] = ['updated_at = datetime(\'now\')'];
    const values: any[] = [];

    for (const [key, value] of Object.entries(updates)) {
      setClauses.push(`${key} = ?`);
      values.push(value ?? null);
    }

    await this.d1
      .prepare(`UPDATE promotions SET ${setClauses.join(', ')} WHERE id = ?`)
      .bind(...values, id)
      .run();

    return this.getPromotionById(id);
  }

  async deletePromotion(id: number): Promise<boolean> {
    const result = await this.d1.prepare('DELETE FROM promotions WHERE id = ?').bind(id).run();
    return (result.meta.changes || 0) > 0;
  }

  async deleteExpiredPromotions(olderThanDays: number = 30): Promise<number> {
    const result = await this.d1
      .prepare(`DELETE FROM promotions WHERE status = 'expired' AND end_date < date('now', '-' || ? || ' days')`)
      .bind(olderThanDays)
      .run();
    return result.meta.changes || 0;
  }

  // ── Dedup / Upsert ──

  async findExistingPromotion(brand: StoreBrand, productName: string, startDate: string | null, endDate: string | null): Promise<Promotion | null> {
    return this.d1
      .prepare(`SELECT * FROM promotions WHERE store_brand = ? AND product_name = ? AND start_date IS ? AND end_date IS ? AND status != 'expired'`)
      .bind(brand, productName, startDate, endDate)
      .first<Promotion>();
  }

  async upsertPromotion(p: {
    store_brand: StoreBrand;
    product_name: string;
    deal_type: string;
    deal_category: DealCategory;
    start_date: string | null;
    end_date: string | null;
    source: string;
    source_url?: string;
    terms: OfferTerms;
    channel: string | null;
  }): Promise<{ id: number; added: boolean }> {
    const t = p.terms;
    const terms = [p.channel, t.purchase_condition, t.purchase_url, t.redemption_end_date, t.redemption_days, t.availability];
    // SELECT first because ON CONFLICT with NULLs is unreliable.
    // Don't filter by status — expired records still occupy the UNIQUE slot.
    const existing = await this.d1
      .prepare(
        `SELECT id FROM promotions WHERE store_brand = ? AND product_name = ? AND start_date IS ? AND end_date IS ? LIMIT 1`
      )
      .bind(p.store_brand, p.product_name, p.start_date, p.end_date)
      .first<{ id: number }>();

    if (existing) {
      await this.d1
        .prepare(
          `UPDATE promotions SET deal_type = ?, deal_category = ?, status = 'active', source_url = ?,
           purchase_channel = ?, purchase_condition = ?, purchase_url = ?, redemption_end_date = ?, redemption_days = ?, availability = ?,
           scraped_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
        )
        .bind(p.deal_type, p.deal_category, p.source_url ?? null, ...terms, existing.id)
        .run();
      return { id: existing.id, added: false };
    }

    const result = await this.d1
      .prepare(
        `INSERT INTO promotions (store_brand, product_name, deal_type, deal_category, start_date, end_date, status, source, source_url,
          purchase_channel, purchase_condition, purchase_url, redemption_end_date, redemption_days, availability, scraped_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        p.store_brand, p.product_name, p.deal_type, p.deal_category,
        p.start_date, p.end_date, p.source, p.source_url ?? null, ...terms
      )
      .run();

    return { id: result.meta.last_row_id, added: true };
  }

  // ── Mark stale promotions as expired ──

  async markExpiredPromotions(activeIds: number[], brand: StoreBrand): Promise<number> {
    if (activeIds.length === 0) return 0;

    const placeholders = activeIds.map(() => '?').join(',');

    // Mark cpok-sourced items not in current scrape as expired.
    // Exclude recurring/manual items which are managed separately.
    const result = await this.d1
      .prepare(
        `UPDATE promotions SET status = 'expired', updated_at = datetime('now')
         WHERE store_brand = ? AND status IN ('active','upcoming') AND source = 'cpok'
           AND id NOT IN (${placeholders})`
      )
      .bind(brand, ...activeIds)
      .run();
    return result.meta.changes || 0;
  }

  // ── Scrape Logs ──

  async createScrapeLog(source: string, url: string): Promise<number> {
    const result = await this.d1
      .prepare(`INSERT INTO scrape_logs (source, url, status, items_found, started_at) VALUES (?, ?, 'partial', 0, datetime('now'))`)
      .bind(source, url)
      .run();
    return result.meta.last_row_id;
  }

  async completeScrapeLog(
    id: number,
    status: ScrapeLogStatus,
    itemsFound: number,
    itemsAdded: number,
    itemsUpdated: number,
    errorMessage?: string
  ): Promise<void> {
    await this.d1
      .prepare(
        `UPDATE scrape_logs SET status = ?, items_found = ?, items_added = ?, items_updated = ?, error_message = ?, completed_at = datetime('now') WHERE id = ?`
      )
      .bind(status, itemsFound, itemsAdded, itemsUpdated, errorMessage || null, id)
      .run();
  }

  async getLatestScrapeLog(source: string): Promise<ScrapeLog | null> {
    return this.d1
      .prepare(`SELECT * FROM scrape_logs WHERE source = ? ORDER BY started_at DESC LIMIT 1`)
      .bind(source)
      .first<ScrapeLog>();
  }

  async deleteOldScrapeLogs(olderThanDays: number = 90): Promise<number> {
    const result = await this.d1
      .prepare(`DELETE FROM scrape_logs WHERE started_at < datetime('now', '-' || ? || ' days')`)
      .bind(olderThanDays)
      .run();
    return result.meta.changes || 0;
  }

  // ── Recurring Promotions ──

  async upsertRecurringPromotion(p: {
    store_brand: StoreBrand;
    product_name: string;
    deal_type: string;
    deal_category: DealCategory;
    start_date: string | null;
    end_date: string | null;
    recurring_pattern: string;
    source: string;
  }): Promise<{ id: number; added: boolean }> {
    const existing = await this.d1
      .prepare(
        `SELECT id FROM promotions WHERE store_brand = ? AND product_name = ? AND start_date IS ? AND end_date IS ? LIMIT 1`
      )
      .bind(p.store_brand, p.product_name, p.start_date, p.end_date)
      .first<{ id: number }>();

    if (existing) {
      await this.d1
        .prepare(
          `UPDATE promotions SET deal_type = ?, deal_category = ?, status = 'active', scraped_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
        )
        .bind(p.deal_type, p.deal_category, existing.id)
        .run();
      return { id: existing.id, added: false };
    }

    const result = await this.d1
      .prepare(
        `INSERT INTO promotions (store_brand, product_name, deal_type, deal_category, start_date, end_date, status, source, is_recurring, recurring_pattern, scraped_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 1, ?, datetime('now'))`
      )
      .bind(
        p.store_brand, p.product_name, p.deal_type, p.deal_category,
        p.start_date, p.end_date, p.source, p.recurring_pattern
      )
      .run();

    return { id: result.meta.last_row_id, added: true };
  }
}
