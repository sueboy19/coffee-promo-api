import { env } from 'cloudflare:workers';
import { it, expect } from 'vitest';
import { parseOfficial, refreshOfficial } from '../src/services/official';
import { marketNews } from '../src/services/markets';
import schema from '../migrations/0001_initial.sql?raw';
import terms from '../migrations/0004_voucher_terms.sql?raw';
import catalog from '../migrations/0005_official_promotions.sql?raw';
import markets from '../migrations/0006_market_promotions.sql?raw';

const hi = `<li class="list-prd-item" onclick="click_PrdDetail('00026032');">
<p class="prd-title">大杯美式30送30</p><p class="prd-date">活動期間：<br />2026/12/09-2027/01/05</p><button>開啟付款條碼</button></li>`;
const ok = '<a href="https://okapp.ok-net.com.tw/mailbox/6904"><h3>極淬莊園系列</h3>OK mall 同品項買10杯送10杯 限量10,000組，售完為止</a>';

it('uses exact product and date for redemption terms, excludes meal bundles and disabled offers', () => {
  expect(parseOfficial('hiA',hi+hi)).toMatchObject([{brand:'hilife',deal:'買30送30（60杯1350元）',end:'2027-01-05',redeem:'2027-11-05'}]);
  expect(parseOfficial('hiA',hi.replace('2027/01/05','2027/01/06'))[0].redeem).toBeNull();
  expect(parseOfficial('hiA',hi.replace('30送30','30杯+茶葉蛋30顆'))).toHaveLength(0);
  expect(parseOfficial('hiA',hi.replace('<button>','<button disabled>'))).toHaveLength(0);
  expect(parseOfficial('hiA',hi.replace('00026032','00026011').replace('大杯美式30送30','特大特濃美式6杯195元'))[0])
    .toMatchObject({redeem:'2027-03-05',deal:'6杯195元（原價390元）'});
});

it('separates estate products, preserves membership and ignores explicitly sold out offers', () => {
  const regular = ok.replace('6904','6905').replace('極淬莊園','莊園');
  const items = parseOfficial('okapp',ok+ok+regular);
  expect(items.map(r=>r.name)).toEqual(['大杯極淬莊園美式','大杯極淬莊園拿鐵','大杯莊園美式','大杯莊園拿鐵']);
  expect(items[0]).toMatchObject({end:'2026-12-31',eligibility:expect.stringContaining('會員'),channel:'OKmall'});
  expect(parseOfficial('okapp',ok.replace('售完為止','已售完'))).toEqual([]);
  expect(parseOfficial('okapp',ok.replace('6904','7300'))).toEqual([]);
});

it('only extracts dated second-cup store offers from Hi-Life articles and handles year rollover', () => {
  const html = '<script>{"datePublished":"2026-12-11"}</script>🟡萊爾富 📍門市｜12月9日至1月5日 ◾大杯特濃美式第2杯5元，5.5折（原價55元、特價30元） ◾茶第2杯5元，5.5折（原價55元、特價30元）';
  expect(marketNews(html,'https://www.nownews.com/news/6899919')).toMatchObject([
    {brand:'hilife',channel:'門市直購',deal:'第2杯5元（2杯60元）',end:'2027-01-05'}
  ]);
});

it('removes sold out items, restores by stable ID and retains previous offers on invalid responses', async () => {
  await env.DB.batch([schema,terms,catalog,markets].flatMap(sql=>sql.replace(/^--.*$/gm,'').split(';').filter(s=>s.trim()).map(s=>env.DB.prepare(s))));
  const active = () => env.DB.prepare('SELECT id FROM official_promotions WHERE listed=1 ORDER BY id').all();
  await refreshOfficial(env.DB,'hiA',hi);
  await refreshOfficial(env.DB,'okapp',ok);
  const ids=(await active()).results;
  expect(ids).toHaveLength(3);
  await refreshOfficial(env.DB,'okapp',ok.replace('售完為止','補貨中'));
  expect((await active()).results).toHaveLength(1);
  await refreshOfficial(env.DB,'okapp',ok);
  await expect(refreshOfficial(env.DB,'okapp','invalid')).rejects.toThrow();
  expect((await active()).results).toEqual(ids);
});
