ALTER TABLE official_promotions ADD COLUMN redemption_days INTEGER;
DROP VIEW promotion_catalog;
CREATE VIEW promotion_catalog AS
SELECT id,store_brand,product_name,deal_type,deal_category,start_date,end_date,status,source,
  is_recurring,recurring_pattern,source_url,scraped_at,created_at,updated_at,purchase_condition,
  purchase_url,redemption_end_date,redemption_days,availability,purchase_channel,NULL AS eligibility
FROM promotions
UNION ALL
SELECT 1000000000+id,store_brand,product_name,deal_type,deal_category,start_date,end_date,
  CASE WHEN listed=0 OR end_date < date('now','+8 hours') THEN 'expired'
       WHEN start_date > date('now','+8 hours') THEN 'upcoming' ELSE 'active' END,
  CASE WHEN feed='verified' THEN 'manual' WHEN feed='market' THEN 'news' ELSE 'official' END,0,NULL,source_url,updated_at,created_at,updated_at,
  CASE WHEN end_date IS NULL THEN 'announcement' END,
  NULL,redemption_end_date,redemption_days,NULL,purchase_channel,eligibility
FROM official_promotions;
