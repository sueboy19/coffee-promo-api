-- One-day recurring offers use an inclusive end date.
UPDATE promotions
SET end_date = start_date,
    status = CASE WHEN start_date < date('now','+8 hours') THEN 'expired' ELSE status END,
    updated_at = datetime('now')
WHERE source = 'recurring' AND is_recurring = 1
  AND recurring_pattern IN ('monday-coffee','monthly-6-coffee')
  AND start_date IS NOT NULL AND end_date IS NULL;

-- Verified against the Nov/Dec 2026 source tables. Keep duplicate IDs for audit
-- and existing references, leaving the original correctly dated records intact.
UPDATE promotions
SET status = 'expired', updated_at = datetime('now')
WHERE source = 'cpok' AND status IN ('active','upcoming')
  AND (id BETWEEN 2700 AND 2710 OR id IN (2713,2714))
  AND created_at LIKE '2026-12-%' AND end_date BETWEEN '2027-12-03' AND '2027-12-12'
  AND EXISTS (
    SELECT 1 FROM promotions AS original
    WHERE original.store_brand = promotions.store_brand
      AND original.product_name = promotions.product_name
      AND original.start_date IS date(promotions.start_date,'-1 year')
      AND original.end_date = date(promotions.end_date,'-1 year')
  );

UPDATE promotions
SET start_date = date(start_date,'-1 year'), end_date = date(end_date,'-1 year'),
    status = CASE WHEN date(end_date,'-1 year') < date('now','+8 hours') THEN 'expired' ELSE 'active' END,
    updated_at = datetime('now')
WHERE source = 'cpok' AND status IN ('active','upcoming')
  AND id BETWEEN 2633 AND 2678 AND created_at LIKE '2026-11-%'
  AND start_date BETWEEN '2027-11-25' AND '2027-11-27'
  AND end_date BETWEEN '2027-11-29' AND '2027-12-29';
