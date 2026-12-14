import { parseDateRange } from './normalize';
import type { OfferTerms } from '../types';

export function lineGiftUrl(url: string | null): string | null {
  return url && /^https:\/\/giftshop-tw\.line\.me\/products\/\d+$/.test(url) ? url : null;
}

export async function readOfferTerms(period: string, url: string | null): Promise<OfferTerms> {
  const terms: OfferTerms = {
    purchase_condition: /到公告截止|公告截止為止/.test(period) ? 'announcement'
      : /未定/.test(period) ? 'undetermined' : null,
    purchase_url: lineGiftUrl(url),
    redemption_end_date: null,
    redemption_days: null,
    availability: null,
  };
  if (!terms.purchase_url) return terms;

  try {
    const page = await fetch(terms.purchase_url, {
      redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Accept: 'text/html' },
    });
    if (!page.ok) throw new Error('HTTP ' + page.status);
    let expiry = '';
    let price = '';
    const reader = new HTMLRewriter()
      .on('[data-cy="expirationInfo"]', { text(chunk) { expiry += chunk.text; } })
      .on('.price_group .price', { text(chunk) { price += chunk.text; } });
    await reader.transform(page).text();

    const end = expiry.match(/至(20\d\d\/\d{1,2}\/\d{1,2})止/);
    const days = expiry.match(/購買當日(?:起算)?至(\d{1,3})天止/);
    if (end) terms.redemption_end_date = parseDateRange('~' + end[1]).end;
    else if (days && Number(days[1]) > 0) terms.redemption_days = Number(days[1]);
    if (/補貨中|sold out/i.test(price)) terms.availability = 'sold_out';
    else if (/無法購買/.test(price)) terms.availability = 'unavailable';
    else if (/\$\d/.test(price)) terms.availability = 'available';
  } catch (error) {
    // Do not invent a date or carry a previous voucher's terms over to a new URL.
    console.warn('Unable to read gift terms', terms.purchase_url, String(error));
  }
  return terms;
}
