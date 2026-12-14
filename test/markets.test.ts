import { env } from 'cloudflare:workers';
import { it, expect } from 'vitest';
import { articleLinks, marketNews, simpleMartPosts, saveMarketOffers } from '../src/services/markets';
import schema from '../migrations/0001_initial.sql?raw';
import terms from '../migrations/0004_voucher_terms.sql?raw';
import catalog from '../migrations/0005_official_promotions.sql?raw';
import markets from '../migrations/0006_market_promotions.sql?raw';

const url = 'https://www.nownews.com/news/1234';
const article = '<script>{"datePublished":"2026-12-11T08:00:00+08:00"}</script>' +
  '🟡美廉社 📍APP｜12月12日 ◾特大杯經典美式咖啡買10送12，4.7折（原價60元、特價28元）' +
  '🟡全聯福利中心 📍分批取｜10月16日至12月31日 ◾精品美式14杯369元，5.9折（原價45元、特價26元）' +
  '🟡全家 📍APP｜12月12日 ◾大杯美式買2送2，5折（原價45元、特價23元）';

it('uses dated market sections and separates the redemption period', () => {
  expect(articleLinks('<a href="' + url + '\n"><a href="https://elsewhere.example/news/1">')).toEqual([url]);
  expect(marketNews(article,url)).toMatchObject([
    {brand:'simplemart',deal:'買10送12',start:'2026-12-12',end:'2026-12-12'},
    {brand:'pxmart',deal:'14杯369元（原價630元）',days:120,end:'2026-12-31',url:expect.stringContaining('shop.pxgo.com.tw')},
  ]);
  expect(marketNews(article.replace('14杯369元','14杯700元'),url)).toHaveLength(1);
  expect(marketNews(article.replace('買10送12','買10送12 已售完'),url)).toHaveLength(1);
});

it('never substitutes a Simple Mart redemption date for a sale day', () => {
  const post = '<div class="item-data "><a href="/news-123.htm"></a><div class="date">2026-12-03 ~ 12-24</div>' +
    '<div class="desc ellipsis">買 2 送 3 ☕️ 濃萃美式咖啡L｜5杯 $100 ☕️ 可可M｜5杯 $110 APP 隨買隨取 活動時間：12/3(四) *兌換期限至2026/12/24</div>';
  expect(simpleMartPosts(post)).toMatchObject([{name:'濃萃美式咖啡L',end:'2026-12-03',redeem:'2026-12-24'}]);
  expect(simpleMartPosts(post.replace('活動時間','兌換期間'))).toEqual([]);
  expect(simpleMartPosts(post.replace('5杯','6杯'))).toEqual([]);
});

it('ignores expired articles and preserves IDs across repeated market imports', async () => {
  await env.DB.batch([schema,terms,catalog,markets].flatMap(sql => sql.replace(/^--.*$/gm,'').split(';').filter(s=>s.trim()).map(s=>env.DB.prepare(s))));
  const rows = marketNews(article,url);
  expect(await saveMarketOffers(env.DB,rows,'2027-01-01')).toBe(0);
  expect(await saveMarketOffers(env.DB,[...rows,...rows],'2026-12-14')).toBe(1);
  const query = env.DB.prepare("SELECT id,source,store_brand,redemption_days FROM promotion_catalog WHERE store_brand='pxmart'");
  const before = await query.first();
  expect(before).toMatchObject({source:'news',store_brand:'pxmart',redemption_days:120});
  await saveMarketOffers(env.DB,rows,'2026-12-14');
  expect((await query.all()).results).toEqual([before]);
});
