-- Keep third-party identifiers stable and expire each official listing independently.
ALTER TABLE promotions ADD COLUMN purchase_channel TEXT;
UPDATE promotions SET purchase_channel = CASE
  WHEN purchase_url LIKE 'https://giftshop-tw.line.me/products/%' THEN 'LINE 禮物'
  WHEN store_brand='familymart' AND id IN (2655,2657,2659,2661,2663,2665,2667,2669,2671) THEN '全家 APP'
  WHEN store_brand='7-11' AND id IN (60,61) THEN 'OPENPOINT'
END WHERE source='cpok' AND status='active';

CREATE TABLE official_promotions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feed TEXT NOT NULL,
  identity TEXT NOT NULL,
  store_brand TEXT NOT NULL,
  product_name TEXT NOT NULL,
  deal_type TEXT NOT NULL,
  deal_category TEXT NOT NULL,
  start_date TEXT, end_date TEXT,
  source_url TEXT NOT NULL,
  purchase_channel TEXT NOT NULL,
  eligibility TEXT,
  redemption_end_date TEXT,
  listed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(feed, identity)
);

CREATE VIEW promotion_catalog AS
SELECT id,store_brand,product_name,deal_type,deal_category,start_date,end_date,status,source,
  is_recurring,recurring_pattern,source_url,scraped_at,created_at,updated_at,purchase_condition,
  purchase_url,redemption_end_date,redemption_days,availability,purchase_channel,NULL AS eligibility
FROM promotions
UNION ALL
SELECT 1000000000+id,store_brand,product_name,deal_type,deal_category,start_date,end_date,
  CASE WHEN listed=0 OR end_date < date('now','+8 hours') THEN 'expired'
       WHEN start_date > date('now','+8 hours') THEN 'upcoming' ELSE 'active' END,
  CASE WHEN feed='verified' THEN 'manual' ELSE 'official' END,0,NULL,source_url,updated_at,created_at,updated_at,
  CASE WHEN end_date IS NULL THEN 'announcement' END,
  NULL,redemption_end_date,NULL,NULL,purchase_channel,eligibility
FROM official_promotions;
