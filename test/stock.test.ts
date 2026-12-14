import { env } from 'cloudflare:workers';
import { it, expect, vi } from 'vitest';
import schema from '../migrations/0001_initial.sql?raw';
import terms from '../migrations/0004_voucher_terms.sql?raw';
import worker from '../src/index';

it('keeps checking hidden vouchers, ignores errors and restores stock without a full scrape', async () => {
  const db = env.DB;
  await db.batch((schema + terms).split(';').filter(s => s.trim()).map(s => db.prepare(s)));
  const url = 'https://giftshop-tw.line.me/products/1234';
  await db.prepare(`INSERT INTO promotions (store_brand, product_name, deal_type, deal_category, purchase_url, availability, status)
    VALUES ('7-11','拿鐵','買一送一','bogo',?1,'sold_out','active'),
           ('7-11','過期','買一送一','bogo',?2,'sold_out','expired'),
           ('7-11','無連結','買一送一','bogo',NULL,NULL,'active')`).bind(url,url+'5').run();
  const event = { scheduledTime: Date.parse('2026-12-13T15:00:00Z'), cron: '0 * * * *' } as ScheduledController;
  const tick = async () => {
    await worker.scheduled(event, env, {} as ExecutionContext);
    return db.prepare('SELECT availability, redemption_days FROM promotions WHERE id = 1').first();
  };
  const page = (price: string) => new Response(`<div class="price_group"><span class="price">${price}</span></div>
    <p data-cy="expirationInfo">本券之兌換期為購買當日至50天止。</p>`);
  const request = vi.spyOn(globalThis,'fetch')
    .mockResolvedValueOnce(new Response(null, {status:503}))
    .mockResolvedValueOnce(page('無法購買'))
    .mockResolvedValueOnce(page(''))
    .mockResolvedValueOnce(page('$75'))
    .mockResolvedValueOnce(page('Sold out 補貨中'));
  try {
    expect(await tick()).toMatchObject({availability:'sold_out'});
    expect(await tick()).toMatchObject({availability:'unavailable'});
    expect(await tick()).toMatchObject({availability:'unavailable'});
    expect(await tick()).toMatchObject({availability:'available',redemption_days:50});
    expect(await tick()).toMatchObject({availability:'sold_out'});
    expect(request.mock.calls.map(c => c[0])).toEqual(Array(5).fill(url));
  } finally {
    request.mockRestore();
  }
});
