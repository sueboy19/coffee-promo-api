import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import schema from '../migrations/0001_initial.sql?raw';
import terms from '../migrations/0004_voucher_terms.sql?raw';
import official from '../migrations/0005_official_promotions.sql?raw';
import cleanup from '../migrations/0003_fix_promotion_windows.sql?raw';
import { parseDateRange, getTodayTaiwan } from '../src/lib/normalize';
import { parsePromotionTables } from '../src/lib/parser';
import { DB } from '../src/lib/db';
import { generateRecurringPromotions } from '../src/services/recurring';

describe('Taiwan promotion dates', () => {
  it.each([
    ['11/25~12/22', '2026-11-25', '2026-12-22'],
    ['11/25～12/22兌換期限：2027/5/31', '2026-11-25', '2026-12-22'],
    ['~12/8', null, '2026-12-08'],
    ['12/6', '2026-12-06', '2026-12-06'],
    ['2026/12/30~1/3', '2026-12-30', '2027-01-03'],
    ['12/30~2027/1/3', '2026-12-30', '2027-01-03'],
    ['~1/3', null, '2027-01-03'],
    ['未定無兌換期限', null, null],
    ['2026/2/29~3/1', null, null],
    ['~2910/12/31', null, null],
  ])('%s', (text, start, end) => {
    expect(parseDateRange(text!, '2026-12-13')).toEqual({start, end});
  });

  it('recognizes December in January and keeps the article update date', async () => {
    expect(parseDateRange('12/28~1/8', '2027-01-02')).toEqual({start:'2026-12-28', end:'2027-01-08'});
    const article = {};
    await parsePromotionTables(new Response('<p>【2026/11/27更新：新增咖啡優惠】</p>'), article);
    expect(article).toEqual({reference:'2026-11-27'});
  });

  it('generates both recurring rules at Taiwan midnight with inclusive dates', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-07-05T16:00:00Z'));
      const upsertRecurringPromotion = vi.fn().mockResolvedValue({added:true});
      await generateRecurringPromotions({upsertRecurringPromotion} as unknown as DB);
      expect(upsertRecurringPromotion).toHaveBeenCalledTimes(2);
      for (const [offer] of upsertRecurringPromotion.mock.calls) {
        expect(offer).toMatchObject({start_date:'2026-07-06', end_date:'2026-07-06'});
      }
    } finally { vi.useRealTimers(); }
  });

  it('cleans old single-day offers twice safely and enforces both ends of the window', async () => {
    const db = new DB(env.DB);
    async function apply(sql: string) {
      const statements = sql.replace(/^--.*$/gm, '').split(';').filter(s => s.trim());
      await db.d1.batch(statements.map(s => db.d1.prepare(s)));
    }
    await apply(schema);
    await apply(terms);
    await apply(official);
    await apply(`INSERT INTO promotions (store_brand, product_name, deal_type, deal_category, start_date, end_date, status, source, is_recurring, recurring_pattern) VALUES
      ('familymart','old','a','other','2000-01-01',NULL,'active','recurring',1,'monthly-6-coffee'),
      ('7-11','future','a','other','2099-01-01',NULL,'active','cpok',0,NULL),
      ('7-11','expired','a','other',NULL,'2001-01-01','active','cpok',0,NULL),
      ('7-11','today','a','other','${getTodayTaiwan()}','${getTodayTaiwan()}','active','cpok',0,NULL),
      ('7-11','withdrawn','a','other',NULL,NULL,'expired','cpok',0,NULL)`);
    await apply(cleanup);
    await apply(cleanup);
    expect(await db.getPromotionById(1)).toMatchObject({status:'expired',end_date:'2000-01-01'});
    expect((await db.listPromotions({status:'active'})).total).toBe(1);
    expect((await db.listActivePromotions()).map(row => row.product_name)).toEqual(['today']);
    await db.refreshStatuses();
    expect((await db.listPromotions({status:'upcoming'})).total).toBe(1);
    expect((await db.listPromotions({status:'expired'})).total).toBe(3);
  });
});
