-- FedEx shipping quote chosen at checkout. Fees are in shipping_currency (the order's currency).
-- shipping_fee_customer = shipping_fee_fedex - shipping_subsidy, and is included in `amount`.
ALTER TABLE orders ADD COLUMN shipping_postal_code TEXT;
ALTER TABLE orders ADD COLUMN shipping_service TEXT;
ALTER TABLE orders ADD COLUMN shipping_currency TEXT;
ALTER TABLE orders ADD COLUMN shipping_fee_fedex REAL;
ALTER TABLE orders ADD COLUMN shipping_subsidy REAL;
ALTER TABLE orders ADD COLUMN shipping_fee_customer REAL;
