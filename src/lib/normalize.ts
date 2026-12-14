import type { DealCategory, ProductCategory } from '../types';

// ── Taiwan timezone helper ──

export function getTodayTaiwan(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
}

/** Convert a UTC datetime string (e.g. "2026-04-28 13:27:33") to Taiwan timezone. */
export function toTaiwanTime(utcStr: string | null): string | null {
  if (!utcStr) return null;
  const d = new Date(utcStr + 'Z');
  if (isNaN(d.getTime())) return utcStr;
  return d.toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).replace(',', '');
}

export interface DateRange {
  start: string | null;
  end: string | null;
}

function calendarDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

// Anchor yearless dates to the article, allowing adjacent months across New Year.
// Passing the start of a promotion never advances it to next year.
function inferYear(month: number, reference: string): number {
  const [year, refMonth] = reference.split('-').map(Number);
  if (refMonth <= 2 && month >= 11) return year - 1;
  if (refMonth >= 11 && month <= 2) return year + 1;
  return year;
}

export function parseDateRange(raw: string, reference = getTodayTaiwan()): DateRange {
  const unknown = { start: null, end: null };
  const text = (raw || '').replace(/\s+/g, '').split(/(?:兌換|使用)期限/)[0]
    .replace(/[～–—至-]/g, '~').replace(/\([日一二三四五六]\)|（[日一二三四五六]）/g, '');
  const range = text.match(/(?:(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2}))?~(?:(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2}))?/);
  if (!range) {
    const single = text.match(/^(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})(?:當天|限定)?$/);
    if (!single) return unknown;
    const day = calendarDate(Number(single[1]) || inferYear(+single[2], reference), +single[2], +single[3]);
    return { start: day, end: day };
  }
  const [, sy, sm, sd, ey, em, ed] = range;
  const rollover = Number(sm) > Number(em) ? 1 : 0;
  const startYear = sy ? +sy : ey ? +ey - rollover : inferYear(Number(sm || em), reference);
  const endYear = ey ? +ey : startYear + rollover;
  const start = sm ? calendarDate(startYear, +sm, +sd) : null;
  const end = em ? calendarDate(endYear, +em, +ed) : null;
  if ((sm && !start) || (em && !end) || (start && end && end < start)) return unknown;
  return { start, end };
}

// ── Deal Type Normalization ──

export interface NormalizedDeal {
  category: DealCategory;
  display: string;
}

const INVALID_DEAL_TYPES = new Set(['前往購買', '-', '']);

const DEAL_PATTERNS: { pattern: RegExp; category: DealCategory }[] = [
  { pattern: /買[一1]送[一1]/, category: 'bogo' },
  { pattern: /買\s*(\d+|[兩二三四五六七八九十])\s*送\s*(\d+|[兩二三四五六七八九十])/, category: 'buy_n_get_m' },
  { pattern: /第\s*[二2]\s*杯/, category: 'discount' },
  { pattern: /第[二2]杯半價/, category: 'discount' },
  { pattern: /\d+折/, category: 'discount' },
  { pattern: /半價/, category: 'discount' },
  { pattern: /加\d+元多一件/, category: 'discount' },
  { pattern: /^\d[\d,]*元$/, category: 'fixed_price' },
  { pattern: /\d+杯[\d,]+元/, category: 'bundle' },
  { pattern: /[\d,]+元.*杯/, category: 'bundle' },
  { pattern: /\d+杯.*[\d,]+元/, category: 'bundle' },
];

export function normalizeDealType(raw: string): NormalizedDeal {
  if (!raw) return { category: 'other', display: raw };

  const cleaned = raw.trim();

  if (INVALID_DEAL_TYPES.has(cleaned)) {
    return { category: 'other', display: cleaned };
  }

  for (const { pattern, category } of DEAL_PATTERNS) {
    if (pattern.test(cleaned)) {
      return { category, display: cleaned };
    }
  }

  return { category: 'other', display: cleaned };
}

// ── Row Normalization ──

export interface RawPromotionRow {
  product_name: string;
  deal_type: string;
  date_range: string;
}

export interface NormalizedPromotion {
  product_name: string;
  deal_type: string;
  deal_category: DealCategory;
  start_date: string | null;
  end_date: string | null;
}

export function normalizeRow(row: string[], brand: string, reference?: string): NormalizedPromotion | null {
  if (row.length < 2) return null;

  const product_name = row[0]?.trim();
  const deal_type = row[1]?.trim();
  const date_range = row[2]?.trim() || '';

  if (!product_name || !deal_type) return null;

  // Skip invalid deal types
  if (INVALID_DEAL_TYPES.has(deal_type)) return null;

  // Skip menu items (prices like "35元" without deal keywords)
  if (/^\d+元$/.test(deal_type) && !product_name.includes('買')) return null;

  let { category, display } = normalizeDealType(deal_type);

  // If deal_type didn't produce a useful category, check product_name for deal keywords
  if (category === 'other') {
    if (/買[一1]送[一1]/.test(product_name)) {
      category = 'bogo';
    } else if (/買\s*\d+\s*送\s*\d+/.test(product_name)) {
      category = 'buy_n_get_m';
    }
  }

  const { start, end } = parseDateRange(date_range, reference);

  return {
    product_name,
    deal_type: display,
    deal_category: category,
    start_date: start,
    end_date: end,
  };
}

// ── Product Category Classification ──

const PRODUCT_KEYWORDS: { category: ProductCategory; keywords: string[] }[] = [
  {
    category: 'coffee',
    keywords: ['咖啡', '拿鐵', '美式', '拿铁', '卡布奇諾', '卡布奇诺', '摩卡', '濃縮', '浓缩', 'espree', 'café', 'cafe', 'latte', 'cappuccino', 'mocha', '濾掛', '滤挂', '即溶', '即溶', 'ucc', '伯朗', 'mr.brown', '褐色', '職人', '职人'],
  },
  {
    category: 'tea',
    keywords: ['茶', '紅茶', '绿茶', '綠茶', '烏龍', '乌龙', '奶茶', '青茶', '麥茶', '麦茶', '花茶', '茶飲', '茶饮', 'tea', '錫蘭', '锡兰', '伯爵', 'jasmine'],
  },
  {
    category: 'milk',
    keywords: ['牛奶', '鮮奶', '鲜奶', '鮮乳', '鲜乳', '乳品', '奶', 'milk', '豆漿', '豆浆', '豆奶', '優格', '优格', '優酪乳', '优酪乳', '乳'],
  },
  {
    category: 'juice',
    keywords: ['果汁', 'juice', '氣泡', '气泡', '汽水', '可樂', '可乐', '沙士', '運動', '饮料', '飲料', ' soda', 'water', '礦泉水', '純水'],
  },
  {
    category: 'bread',
    keywords: ['麵包', '面包', '吐司', '三明治', 'sandwich', '貝果', '贝果', '漢堡', '汉堡', '飯糰', '饭团', '沙拉', 'salad'],
  },
  {
    category: 'dessert',
    keywords: ['蛋糕', '甜點', '甜点', '布丁', '果凍', '果冻', '巧克力', 'chocolate', '餅乾', '饼干', 'donut', '甜甜圈', '冰', '冰淇淋', '霜淇淋', '霜', '提拉米蘇', '舒芙蕾', '大福', '麻糬'],
  },
];

export function classifyProduct(productName: string): ProductCategory {
  if (!productName) return 'other';
  const lower = productName.toLowerCase();

  for (const { category, keywords } of PRODUCT_KEYWORDS) {
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) {
        return category;
      }
    }
  }
  return 'other';
}

export const PRODUCT_CATEGORY_LABELS: Record<ProductCategory, string> = {
  coffee: '咖啡',
  tea: '茶飲',
  milk: '牛奶/乳品',
  juice: '果汁/飲料',
  bread: '麵包/輕食',
  dessert: '甜點/零食',
  other: '其他',
};
