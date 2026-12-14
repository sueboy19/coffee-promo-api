import { parseDateRange } from '../lib/normalize';
import type { OfficialOffer } from './official';

export const conveniencePages = {
  hiA: 'https://hievent.hilife.com.tw/HiShare/Menu/?listid=A01',
  hiB: 'https://hievent.hilife.com.tw/HiShare/Menu/?listid=A02',
  okapp: 'https://okapp.ok-net.com.tw/mailbox',
} as const;

const unavailable = /已售完|已售罄|售罄|完售|售完(?!為止)|補貨中|暫停販售|無法購買|已下架|活動結束/;
function clean(s: string) {
  return s.replace(/<[^>]*>|&nbsp;|\s+/g, '').normalize('NFKC');
}

// The price and redemption period in HiShare's images are specific to the SKU and sale window.
const hiTerms: Record<string, [string, string, string]> = {
  '00026011': ['特大特濃美式6杯195元','6杯195元（原價390元）','2027-03-05'],
  '00026023': ['特大特濃拿鐵6杯240元','6杯240元（原價480元）','2027-03-05'],
  '00026024': ['特大重乳拿鐵6杯255元','6杯255元（原價510元）','2027-03-05'],
  '00026032': ['大杯美式30送30','買30送30（60杯1350元）','2027-11-05'],
  '00026033': ['大杯拿鐵30送25','買30送25（55杯1650元）','2027-11-05'],
};

export function hiShare(html: string): OfficialOffer[] {
  const cards = html.match(/<li\b[^>]*class="list-prd-item[^"]*"[^>]*>[\s\S]*?<\/li>/gi);
  if (!cards) throw new Error('Missing HiShare products');
  const rows = new Map<string, OfficialOffer>();
  for (const card of cards) {
    const id = card.match(/click_PrdDetail\('(\d+)'\)/)?.[1];
    const title = clean(card.match(/class="prd-title">([\s\S]*?)<\/p>/)?.[1] || '');
    const dates = clean(card.match(/class="prd-date">([\s\S]*?)<\/p>/)?.[1] || '');
    if (!id || unavailable.test(clean(card)) || !card.includes('開啟付款條碼') || /<button[^>]*\bdisabled/i.test(card)) continue;
    const product = title.match(/^([^0-9+]+(?:美式|拿鐵)(?:咖啡)?)(?:買?(\d+)杯?送(\d+)杯?|\d+杯\d+元)$/);
    if (!product || !/\d{4}\/\d{1,2}\/\d{1,2}[-~至]\d{4}\/\d{1,2}\/\d{1,2}/.test(dates)) continue;
    const {start,end} = parseDateRange(dates);
    if (!start || !end) continue;
    const known = start === '2026-12-09' && end === '2027-01-05' && hiTerms[id]?.[0] === title ? hiTerms[id] : null;
    const gift = Number(product[2]) > 0 && Number(product[3]) > 0;
    if (!known && !gift) continue;
    const deal = known?.[1] ?? '買' + product[2] + '送' + product[3];
    rows.set(product[1] + deal + start + end, {
      brand:'hilife', name:product[1], deal, start,end, redeem: known?.[2] ?? null,
      category: gift ? (product[2]==='1' && product[3]==='1' ? 'bogo' : 'buy_n_get_m') : 'bundle',
      channel:'萊爾富來送禮', eligibility: known ? '出示條碼到店付款，可分次跨店領取，逾期須補差價' : '出示條碼到店付款',
      url:'https://hievent.hilife.com.tw/HiShare/Menu/Product/Detail?prdid=' + id,
    });
  }
  return [...rows.values()];
}

// OK's 6905 description repeats 6904. Its own artwork identifies the regular estate series.
// The dates are corroborated by https://ctinews.com/news/items/57nGrkBvxk
const okTerms: Record<string,[string,string,number,number]> = {
  '6903':['今天這杯','特大杯莊園',60,70],
  '6904':['極淬莊園系列','大杯極淬莊園',55,65],
  '6905':['莊園系列','大杯莊園',45,55],
};

export function okMall(html: string): OfficialOffer[] {
  const cards = [...html.matchAll(/<a\s+href="(https:\/\/okapp\.ok-net\.com\.tw\/mailbox\/(\d+))"[^>]*>([\s\S]*?)<\/a>/g)];
  if (!cards.length) throw new Error('Missing OKmart announcements');
  const rows = new Map<string, OfficialOffer>();
  for (const [,url,id,card] of cards) {
    const body = clean(card);
    const title = clean(card.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] || '');
    const promo = body.match(/買(\d+)杯?送(\d+)杯?/);
    if (!promo || !+promo[1] || !+promo[2] || !/OKmall/i.test(body) || unavailable.test(body)) continue;
    const known = okTerms[id];
    if (known && (!title.includes(known[0]) || promo[1] !== '10' || promo[2] !== '10')) continue;
    const dates = body.match(/(?:活動|購買)(?:日期|期間):?(\d{4}\/\d{1,2}\/\d{1,2}[-~至]\d{4}\/\d{1,2}\/\d{1,2})/);
    const {start,end} = dates ? parseDateRange(dates[1]) : known ? {start:'2026-07-23',end:'2026-12-31'} : {};
    if (!start || !end) continue;
    const limit = body.match(/限量[\d,]+組/)?.[0];
    const products = new Map<string, number>();
    if (known) {
      products.set(known[1]+'美式', known[2]);
      products.set(known[1]+'拿鐵', known[3]);
    } else {
      for (const match of body.matchAll(/☛((?:特大|大|中)杯(?:極淬)?莊園)[冰熱]?(美式|拿鐵)/g)) {
        products.set(match[1]+match[2], 0);
      }
    }
    for (const [name,price] of products) {
      const deal = '買' + promo[1] + '送' + promo[2] + (price ? '（' + price/2 + '元/杯）' : '');
      rows.set(name + deal + start + end, {brand:'okmart',name,deal,start,end,url,
        category:promo[1]==='1' && promo[2]==='1' ? 'bogo' : 'buy_n_get_m',
        channel:'OKmall', eligibility:['限 APP 會員，同品項',limit,'售完為止'].filter(Boolean).join('，'), redeem:null});
    }
  }
  return [...rows.values()];
}
