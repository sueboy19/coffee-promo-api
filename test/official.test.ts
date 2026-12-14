import { env } from 'cloudflare:workers';
import { it, expect } from 'vitest';
import { parseOfficial, refreshOfficial } from '../src/services/official';
import { DB } from '../src/lib/db';
import schema from '../migrations/0001_initial.sql?raw';
import terms from '../migrations/0004_voucher_terms.sql?raw';
import catalog from '../migrations/0005_official_promotions.sql?raw';

const card = '<div class="card card--event"><p class="card__date">2026/12/01 - 2026/12/22</p><h6 class="card__title">顧健康賺飽幣</h6><p class="card__text line-clamp">健康生活在全家，單品美式買1送1!</p></div>';
const app = '<div class="sp-card h-100"><h2>美式</h2><p class="card-text-sp2">2杯88折、買10杯送2杯</p></div>';

it('deduplicates repeated FamilyMart event cards, keeping requirements', () => {
  expect(parseOfficial('family',card+card)).toEqual([expect.objectContaining({
    name:'單品美式', deal:'買一送一', channel:'Health GO', eligibility:expect.stringContaining('健康幣'),
    start:'2026-12-01', end:'2026-12-22'
  })]);
  expect(parseOfficial('preorder',app).map(r => r.deal)).toEqual(['2杯88折','買10杯送2杯']);
});

it('separates voucher issuance and use, excluding other products', () => {
  const html = '<section aria-labelledby="seven-eleven"><p>兌換至 116 年 1 月 31 日，使用至 116 年 2 月 14 日</p><li>CITY CAFE 特大美式：10 幣，另付 65 元；買一送一兩杯</li><li>CITY TEA 茶：5 幣，另付 40 元；買一送一兩杯</li></section>';
  expect(parseOfficial('health',html)).toEqual([expect.objectContaining({
    end:'2027-01-31', redeem:'2027-02-14', eligibility:expect.stringContaining('10 健康幣＋65 元'),
  })]);
});

it('limits each store to its published coffee promotions', () => {
  const body = '2026/12/09~2027/01/05 CITY CAFE 經典拿鐵 第2杯7折';
  expect(parseOfficial('city','<div class="txt-box">' + body + '</div><div class="txt-box">2026/12/1~12/31 CITY PRIMA 滿250元送濾掛</div>'))
    .toEqual([expect.objectContaining({channel:'門市直購', deal:'第2杯7折', end:'2027-01-05'})]);
  expect(parseOfficial('op','<section class="offers">' + body + '</section>')[0].channel).toBe('OPENPOINT');
  expect(parseOfficial('op','<section class="offers">商品優惠</section><p>' + body + '</p>')).toHaveLength(0);
  const lets = '<div class="news__content"><p class="news__title">115/10/28-11/24</p><p class="news__desc">特濃咖啡大杯任選2杯89元</p></div>';
  expect(parseOfficial('lets',lets)[0]).toMatchObject({end:'2026-11-24',name:'特濃咖啡大杯'});
});

it('refreshes one publisher atomically, keeping stable IDs and other feeds', async () => {
  const db = new DB(env.DB);
  await env.DB.batch([schema,terms,catalog].flatMap(sql => sql.replace(/^--.*$/gm,'').split(';').filter(s=>s.trim()).map(s=>env.DB.prepare(s))));
  await refreshOfficial(env.DB,'preorder',app);
  const before = await db.listActivePromotions();
  expect(before).toHaveLength(2);
  await refreshOfficial(env.DB,'preorder',app);
  await expect(refreshOfficial(env.DB,'preorder','no valid cards')).rejects.toThrow();
  expect((await db.listActivePromotions()).map(x=>x.id)).toEqual(before.map(x=>x.id));
  await refreshOfficial(env.DB,'preorder',app.replace('、買10杯送2杯',''));
  expect((await db.listPromotions({status:'active'})).total).toBe(1);
  expect((await db.listPromotions({status:'expired'})).total).toBe(1);
});
