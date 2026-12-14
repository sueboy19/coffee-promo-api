import { getTodayTaiwan, parseDateRange } from '../lib/normalize';
import type { StoreBrand } from '../types';

const topics = 'https://www.nownews.com/tag?q=' + encodeURIComponent('超商咖啡優惠');
const simpleMartNews = 'https://www.findcoupon.tw/showroom-3001/news';

interface MarketDeal {
  brand: 'pxmart' | 'simplemart' | 'hilife';
  name: string;
  deal: string;
  channel: string;
  start: string;
  end: string;
  url: string;
  redeem?: string | null;
  days?: number;
  terms: string;
}

// Product pages with matching sale codes checked against this specific campaign.
const pxProducts: Record<string, string> = {
  '精品美式14杯369元': 'https://shop.pxgo.com.tw/inBatches/goods/433469-761061-2676106114316?eventId=2624007610610001',
  '小農拿鐵10杯369元': 'https://shop.pxgo.com.tw/inBatches/goods/433467-761051-2676105114317?eventId=2624007610510002',
};

function plain(html: string) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>|&nbsp;/g, ' ')
    .normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function articleLinks(html: string) {
  const links = Array.from(html.matchAll(/href=["'](https:\/\/www\.nownews\.com\/news\/\d+)\s*["']/g), m => m[1]);
  if (!links.length) throw new Error('Missing coffee news links');
  return [...new Set(links)].slice(0, 3);
}

export function marketNews(html: string, url: string): MarketDeal[] {
  const published = html.match(/"datePublished"\s*:\s*"(\d{4}-\d\d-\d\d)/)?.[1];
  if (!published) throw new Error('Missing publication date');
  const offers: MarketDeal[] = [];
  for (const section of plain(html).split('🟡').slice(1)) {
    if (/^萊爾富\s/.test(section)) {
      for (const block of section.split('📍').slice(1)) {
        const heading = block.match(/^\s*門市\s*\|\s*(\d{1,2}月\d{1,2}日至\d{1,2}月\d{1,2}日)\s*◾/);
        if (!heading) continue;
        const {start,end} = parseDateRange(heading[1].replace(/月/g,'/').replace(/日/g,''), published);
        if (!start || !end || end < published) continue;
        for (const line of block.split('◾').slice(1)) {
          const deal = line.trim().match(/^((?:特大杯|大杯|中杯)(?:特濃|重乳)?(?:美式|拿鐵))第[2二]杯(\d+)元,約?[\d.]+折\(原價(\d+)元、特價\d+元\)/);
          if (!deal || /售罄|已售完|補貨中|無法購買|限新戶/.test(line.split('▲')[0])) continue;
          const [,name,second,price] = deal;
          if (+second >= +price) continue;
          offers.push({brand:'hilife',name,start,end,url,channel:'門市直購',terms:'限同品項，須當場領取，不提供寄杯',
            deal:'第2杯' + second + '元（2杯' + (+price + +second) + '元）'});
        }
      }
      continue;
    }
    const px = /^全聯(?:福利中心)?\s/.test(section);
    if (!px && !/^美廉社\s/.test(section)) continue;
    for (const block of section.split('📍').slice(1)) {
      const heading = block.match(/^\s*(分批取|APP(?:隨買隨取)?)\s*\|\s*(\d{1,2}月\d{1,2}日(?:至\d{1,2}月\d{1,2}日)?)\s*◾/);
      if (!heading || px !== (heading[1] === '分批取')) continue;
      const {start,end} = parseDateRange(heading[2].replace(/月/g,'/').replace(/日/g,''), published);
      if (!start || !end || end < published) continue;
      for (const line of block.split('◾').slice(1)) {
        if (/已售完|售罄|補貨中|無法購買|限新戶|限新客/.test(line.split('▲')[0])) continue;
        const item = line.trim().match(/^((?:特大杯|大杯|中杯|小杯)?(?:經典|濃萃|精品|小農|榛果風味|特濃|鮮奶)*(?:美式(?:咖啡)?|拿鐵))(?:買(\d+)送(\d+)|(\d+)杯(\d+)元),約?[\d.]+折\(原價(\d+)元、特價\d+元\)/);
        if (!item) continue;
        const [,name,paid,free,cups,total,original] = item;
        if (!(+original > 0) || (paid ? !(+paid && +free) : !(+cups >= 2 && +total > 0 && +total < +original * +cups))) continue;
        const bundle = cups + '杯' + total + '元';
        const product = px && start === '2026-10-16' && end === '2026-12-31' && pxProducts[name + bundle];
        offers.push({
          brand: px ? 'pxmart' : 'simplemart', channel: px ? '全聯分批取' : '美廉社 APP',
          name: px ? 'OFF COFFEE ' + name : name, start, end,
          deal: paid ? '買' + paid + '送' + free : bundle + '（原價' + +original * +cups + '元）',
          terms: product ? '冰熱任選，限有供應咖啡的門市' : px ? '限有供應咖啡的門市' : '隨買隨取，限美廉社會員',
          url: product || url, days: product ? 120 : undefined,
        });
      }
    }
  }
  return offers;
}

// Only the explicit sale window is usable. The listing badge often counts down to redemption.
export function simpleMartPosts(html: string): MarketDeal[] {
  const posts = html.split(/<div class="item-data\s*">/).slice(1);
  if (!posts.length) throw new Error('Missing Simple Mart posts');
  const offers: MarketDeal[] = [];
  for (const post of posts) {
    const path = post.match(/href="(\/news-\d+\.htm)"/)?.[1];
    const ref = post.match(/class="date">.*?(\d{4}-\d\d-\d\d)/)?.[1];
    const content = post.match(/class="desc [^"]*">([\s\S]*?)<\/div>/)?.[1];
    if (!path || !content || !ref) continue;
    const body = plain(content).replace(/\s+/g, '');
    if (!body.includes('APP隨買隨取') || /已售完|售罄|補貨中|無法購買|限新戶|限新客/.test(body)) continue;
    const window = body.match(/活動時間:((?:\d{4}\/)?\d{1,2}\/\d{1,2}(?:\([一二三四五六日]\))?(?:[~至-](?:\d{4}\/)?\d{1,2}\/\d{1,2}(?:\([一二三四五六日]\))?)?)(?![\d~至-])/);
    if (!window || /活動時間:[^?]*\d:\d/.test(body)) continue;
    const {start,end} = parseDateRange(window[1], ref);
    if (!start || !end || start !== ref) continue;
    const redemption = body.match(/兌換期限至(\d{4}\/\d{1,2}\/\d{1,2})/);
    const redeem = redemption ? parseDateRange(redemption[1],ref).end : null;
    const limit = body.match(/會員限購\d+組/)?.[0];
    for (const group of body.split(/(?=買\d+送\d+)/)) {
      const deal = group.match(/^買(\d+)送(\d+)/);
      if (!deal) continue;
      for (const line of group.matchAll(/☕️?([^☕|]{1,24}(?:美式咖啡|拿鐵)[MLS]?)\|(\d+)杯\$(\d+)/g)) {
        if (+line[2] !== +deal[1] + +deal[2] || !+line[3]) continue;
        offers.push({brand:'simplemart', channel:'美廉社 APP', name:line[1], start,end,redeem,
          deal:deal[0] + '（' + line[2] + '杯' + line[3] + '元）',
          terms:['隨買隨取',limit,'數量有限，售完為止'].filter(Boolean).join('，'),
          url:'https://www.findcoupon.tw' + path});
      }
    }
  }
  return offers;
}

export async function saveMarketOffers(db: D1Database, rows: MarketDeal[], today = getTodayTaiwan()) {
  const seen = new Set<string>();
  const ops = [];
  for (const row of rows) {
    if (row.end < today) continue;
    const identity = JSON.stringify([row.brand,row.name,row.channel,row.start,row.end,row.deal]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    ops.push(db.prepare('INSERT INTO official_promotions ' +
      '(feed,identity,store_brand,product_name,deal_type,deal_category,start_date,end_date,source_url,purchase_channel,eligibility,redemption_end_date,redemption_days) ' +
      "VALUES ('market',?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(feed,identity) DO UPDATE SET " +
      'source_url=excluded.source_url, eligibility=excluded.eligibility, redemption_end_date=excluded.redemption_end_date, ' +
      'redemption_days=excluded.redemption_days, updated_at=CURRENT_TIMESTAMP')
      .bind(identity,row.brand,row.name,row.deal,row.deal.startsWith('買') ? 'buy_n_get_m' : row.deal.startsWith('第') ? 'discount' : 'bundle',
        row.start,row.end,row.url,row.channel,row.terms,row.redeem ?? null,row.days ?? null));
  }
  if (ops.length) await db.batch(ops);
  return ops.length;
}

async function page(url: string) {
  const res = await fetch(url, {signal:AbortSignal.timeout(10000)});
  if (!res.ok) throw new Error('Market source HTTP ' + res.status);
  return res.text();
}

export async function scrapeMarkets(db: D1Database, brands?: StoreBrand[]) {
  const jobs = [async () => {
    const links = articleLinks(await page(topics));
    const results = await Promise.allSettled(links.map(async link => marketNews(await page(link), link)));
    return results.flatMap(r => {
      if (r.status === 'fulfilled') return r.value;
      console.error('[market] article skipped', r.reason);
      return [];
    });
  }];
  if (!brands?.length || brands.includes('simplemart')) jobs.push(async () => simpleMartPosts(await page(simpleMartNews)));
  const sources = await Promise.allSettled(jobs.map(job => job()));
  const rows = sources.flatMap(r => {
    if (r.status === 'fulfilled') return r.value;
    console.error('[market] source skipped', r.reason);
    return [];
  });
  const counts = {pxmart:0, simplemart:0, hilife:0};
  for (const brand of ['pxmart','simplemart','hilife'] as const) {
    if (!brands?.length || brands.includes(brand)) {
      counts[brand] = await saveMarketOffers(db, rows.filter(row => row.brand === brand));
    }
  }
  return counts;
}
