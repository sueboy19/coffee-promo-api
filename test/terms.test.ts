import { afterEach, expect, it, vi } from 'vitest';
import { readOfferTerms } from '../src/lib/offerTerms';
import { parsePromotionTables } from '../src/lib/parser';

const url = 'https://giftshop-tw.line.me/products/1234';
afterEach(() => vi.restoreAllMocks());

it('associates only allowed product links with the right row', async () => {
  const purchaseUrls = new Map<string[], string>();
  const rows = await parsePromotionTables(new Response(`<table>
  <thead><tr><th>優惠</th><th>價格</th><th>時間</th></tr></thead><tbody>
  <tr><td>美式</td><td>買一送一<a href="${url}">👉前往購買</a></td><td>到公告截止</td></tr>
  <tr><td>拿鐵</td><td>買一送一<a href="https://example.com/">👉前往購買</a></td><td>未定</td></tr>
  </tbody></table>`), { purchaseUrls });
  expect(purchaseUrls.get(rows[0])).toBe(url);
  expect(purchaseUrls.get(rows[1])).toBeUndefined();
});

it('keeps redemption dates separate from sale conditions', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(`
    <div class="price_group"><span class="price">$75</span></div>
    <p data-cy="expirationInfo">本券之兌換期為購買當日起算至2026/12/31止。</p>`));
  expect(await readOfferTerms('到公告截止', url)).toMatchObject({
    purchase_condition:'announcement', availability:'available', redemption_end_date:'2026-12-31', redemption_days:null,
  });
});

it('retains rolling terms and stock notices without inventing dates', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(`
    <div class="price_group"><span class="price">無法購買</span></div>
    <p data-cy="expirationInfo">本券之兌換期為購買當日至50天止。</p>`));
  expect(await readOfferTerms('未定', url)).toMatchObject({
    purchase_condition:'undetermined', availability:'unavailable', redemption_days:50, redemption_end_date:null,
  });
});

it('does not follow untrusted links and preserves the sale condition on failures', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, {status:503}));
  expect((await readOfferTerms('', url + '?redirect=other')).purchase_url).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(await readOfferTerms('到公告截止', url)).toMatchObject({
    purchase_condition:'announcement', availability:null, redemption_end_date:null, redemption_days:null,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});
