-- Redemption terms do not set or extend the promotional purchase window.
ALTER TABLE promotions ADD COLUMN purchase_condition TEXT;
ALTER TABLE promotions ADD COLUMN purchase_url TEXT;
ALTER TABLE promotions ADD COLUMN redemption_end_date TEXT;
ALTER TABLE promotions ADD COLUMN redemption_days INTEGER;
ALTER TABLE promotions ADD COLUMN availability TEXT;
