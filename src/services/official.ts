import { conveniencePages, hiShare, okMall } from './convenience';
import { parseDateRange, type DateRange } from '../lib/normalize';
import type { DealCategory, StoreBrand } from '../types';

export const officialPages = {
  ...conveniencePages,
  family: 'https://www.family.com.tw/Marketing/zh/Event',
  preorder: 'https://nevent.family.com.tw/Preorder/SP/',
  lets: 'https://nevent.family.com.tw/2018_letscafe/news/index.html',
  city: 'https://www.citycafe.com.tw/notice.aspx',
  op: 'https://www.7-11.com.tw/openpoint_event1/20mobile/index.html',
  health: 'https://healthtoken.hpa.gov.tw/promo/partner-materials',
} as const;
type Feed = keyof typeof officialPages;

export interface OfficialOffer extends DateRange {
  brand: StoreBrand;
  name: string;
  deal: string;
  category: DealCategory;
  channel: string;
  eligibility: string | null;
  redeem: string | null;
  url: string;
}

function text(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/&#233;/g, 'é')
    .replace(/&nbsp;|\s+/g, ' ').replace(/&amp;/g, '&').normalize('NFKC').trim();
}

function period(label: string): DateRange | null {
  if (/長期活動|常態優惠/.test(label)) return { start: null, end: null };
  const dates = label.replace(/\b(1\d{2})\//g, (_, year) => String(Number(year) + 1911) + '/');
  const parsed = parseDateRange(dates);
  return parsed.end ? parsed : null;
}

const coffee = /咖啡|拿鐵|那提|美式|卡布奇諾|CITY\s*(?:CAFE|PRIMA)|Let.s\s*Caf[eé]/i;
const pair = /買\s*(?:\d+|[一二三兩])\s*杯?\s*送\s*(?:\d+|[一二三兩])\s*杯?|第[二2]杯(?:半價|\d+(?:\.\d+)?(?:折|元))|(?:任選?|同品項)?[兩2]杯(?:只要|優惠價|合購價)?\d+(?:折|元)/;
const ignored = /已售完|已下架|活動結束|補貨中|無法購買/;

// Only extract the promotion blocks. Page navigation and refund examples are not offers.
export function parseOfficial(feed: Feed, html: string): OfficialOffer[] {
  if (feed === 'hiA' || feed === 'hiB') return hiShare(html);
  if (feed === 'okapp') return okMall(html);
  const offers = new Map<string, OfficialOffer>();
  const brand = ['family','preorder','lets'].includes(feed) ? 'familymart' : '7-11';
  function add(name: string, deal: string, dates: DateRange | null, channel: string,
               eligibility: string | null = null, redeem: string | null = null, url: string = officialPages[feed]) {
    if (!dates || !name || !coffee.test(name) || !pair.test(deal) || ignored.test(name + deal)) return;
    const category = /買[一1]杯?送[一1]/.test(deal) ? 'bogo' : /送/.test(deal) ? 'buy_n_get_m' : 'discount';
    const row = { ...dates, brand: brand as StoreBrand, name, deal, category: category as DealCategory, channel, eligibility, redeem, url };
    offers.set(identity(row), row);
  }

  const clean = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  if (feed === 'family') {
    const cards = clean.split(/<div class="card card--event">/).slice(1);
    if (!cards.length) throw new Error('Missing FamilyMart event cards');
    for (const card of cards) {
      const date = text(card.match(/class="card__date">([\s\S]*?)<\/p>/)?.[1] || '');
      const title = text(card.match(/class="card__title">([\s\S]*?)<\/h6>/)?.[1] || '');
      const info = text(card.match(/class="card__text[^"]*">([\s\S]*?)<\/p>/)?.[1] || '');
      if (ignored.test(info + title)) continue;
      const dates = period(date);
      if (/健康.*幣/.test(title) && /單品美式買1送1/.test(info)) {
        add('單品美式', '買一送一', dates, 'Health GO', '需健康幣兌換優惠券，結帳出示即時條碼',
          null, 'https://nevent.family.com.tw/FamilyMart_HPA_HealthGo/');
      } else if (/同品項/.test(title) && info.includes('第2杯79折') && info.includes('單品咖啡')) {
        add('經典大杯以上／單品咖啡', '第2杯79折', dates, '門市直購', '限同品項，不含小農拿鐵');
      } else if (coffee.test(info + title) && pair.test(info) && !/甜點|加價購|積木|券|抽獎|聯名卡/.test(info)) {
        add(coffee.test(title) ? title : info.split(pair)[0].trim(), info, dates,
          /隨買跨店取/.test(title + info) ? '全家 APP' : '門市直購');
      }
    }
  } else if (feed === 'preorder') {
    const cards = clean.split(/<div class="sp-card[^"]*">/).slice(1);
    if (!cards.length) throw new Error('Missing preorder cards');
    for (const card of cards) {
      const name = text(card.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1] || '');
      const deals = text(card.match(/class="card-text-sp2">([\s\S]*?)<\/p>/)?.[1] || '');
      for (const deal of deals.split('、')) add(name, deal, { start: null, end: null }, '全家 APP', '隨買跨店取，限全家會員');
    }
  } else if (feed === 'health') {
    const block = clean.match(/<section[^>]+aria-labelledby="seven-eleven"[^>]*>([\s\S]*?)<\/section>/)?.[1];
    if (!block) throw new Error('Missing 7-ELEVEN partner listing');
    const date = text(block).match(/兌換至\s*(\d{3,4})\s*年\s*(\d+)\s*月\s*(\d+)\s*日.*?使用至\s*(\d{3,4})\s*年\s*(\d+)\s*月\s*(\d+)\s*日/);
    if (!date) throw new Error('Missing Health GO deadlines');
    const dates = period('~' + date.slice(1,4).join('/'));
    const redeem = period('~' + date.slice(4,7).join('/'))?.end;
    for (const li of block.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)) {
      const row = text(li[1]);
      const item = row.match(/^CITY CAFE\s*(.+?):\s*(\d+)\s*幣.*?另付\s*(\d+)\s*元.*?買一送一/);
      if (item && !ignored.test(row)) add('CITY CAFE ' + item[1].replace('那提','拿鐵'),
        '買一送一', dates, 'Health GO', '需 ' + item[2] + ' 健康幣＋' + item[3] + ' 元，出示即時條碼', redeem);
    }
  } else {
    const sections = feed === 'city' ? clean.match(/<div class="txt-box">[\s\S]*?<\/div>/g)
      : feed === 'lets' ? clean.match(/<div class="news__content">[\s\S]*?<\/div>/g)
      : clean.match(/<section class="offers">[\s\S]*?<\/section>/g);
    if (!sections?.length) throw new Error('Missing offer sections for ' + feed);
    for (const section of sections) {
      const dates = period(text(section));
      if (!dates || ignored.test(text(section))) continue;
      const lines = feed === 'lets' ? Array.from(section.matchAll(/class="news__desc">([^<]+)/g), m => text(m[1]))
        : [text(section)];
      for (const line of lines) {
        const match = line.match(pair);
        if (!match || !coffee.test(line) || /滿\d+元|加價購|贈品|積木|送\d+點/.test(line)) continue;
        const name = line.slice(0, match.index).replace(/^.*?(?:\d{1,2}\/\d{1,2}\s+|👉)/u,'').trim();
        add(name, line.slice(match.index), dates, feed === 'op' ? 'OPENPOINT' : '門市直購',
          feed === 'op' ? '行動隨時取，限會員' : null);
      }
    }
  }
  return [...offers.values()];
}

function identity(row: OfficialOffer) {
  return JSON.stringify([row.brand,row.channel,row.name,row.deal,row.start,row.end]);
}

export async function refreshOfficial(db: D1Database, feed: Feed, html: string) {
  const offers = parseOfficial(feed, html);
  const batch = [db.prepare('UPDATE official_promotions SET listed=0 WHERE feed=? AND listed=1').bind(feed)];
  for (const row of offers) {
    batch.push(db.prepare(`INSERT INTO official_promotions
      (feed,identity,store_brand,product_name,deal_type,deal_category,start_date,end_date,source_url,purchase_channel,eligibility,redemption_end_date)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(feed,identity) DO UPDATE SET listed=1, updated_at=CURRENT_TIMESTAMP,
        eligibility=excluded.eligibility, redemption_end_date=excluded.redemption_end_date, source_url=excluded.source_url`)
      .bind(feed, identity(row), row.brand, row.name, row.deal, row.category, row.start, row.end,
        row.url, row.channel, row.eligibility, row.redeem));
  }
  await db.batch(batch);
  return offers.length;
}

export async function scrapeOfficial(db: D1Database, brands?: StoreBrand[]) {
  const feeds = (Object.keys(officialPages) as Feed[]).filter(feed => !brands?.length ||
    ((feed === 'hiA' || feed === 'hiB') && brands.includes('hilife')) ||
    (feed === 'okapp' && brands.includes('okmart')));
  const results = await Promise.allSettled(feeds.map(async feed => {
    const response = await fetch(officialPages[feed], { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const count = await refreshOfficial(db, feed, await response.text());
    console.log('[official]', feed, count);
    return count;
  }));
  results.forEach((result, i) => {
    if (result.status === 'rejected') console.error('[official] retained last data', feeds[i], result.reason);
  });
  return results.map((result,i)=>({feed:feeds[i],count:result.status==='fulfilled' ? result.value : null}));
}
