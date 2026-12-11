# HANDYPAD storefront + payment backend

Frontend: `index.html` + `src/` (native ES modules, no build step).
Backend: Cloudflare Pages Functions + D1, built from the reusable `payment-kit/`
folder — see [payment-kit/README.md](payment-kit/README.md) (*Hướng dẫn kết nối payment*).

Payment methods: **ZaloPay** (charges VND; on the English/USD page the
VND amount is shown before paying) and **PayPal** (charges USD, offered on the English/USD page only). Card and bank transfer are switched off in
`src/checkout/config.js` and not shown.

After a verified payment: Odoo Sales Order (confirmed, emailed to the customer
from Odoo; a VAT-invoice request is written in the order's note) and a Google
Sheets row.

## What was added to the frontend-only project

| Path | Role |
| --- | --- |
| `payment-kit/` | Reusable payment + after-payment code (unchanged copy) |
| `functions/api/**` | Routes: `create-order`, `order-status/:id`, `webhook/zalopay`, `webhook/paypal`, `paypal/return` |
| `functions/_lib/payments.js` | Gateways, pricing, stored order columns (incl. tax code / VAT invoice) |
| `functions/_lib/catalog.js` | Prices read directly from `src/data/products.js` — one price source |
| `functions/_lib/order-success.js` | Maps a paid order to the Odoo and Google Sheets steps |
| `schema.sql`, `migrations/`, `wrangler.toml` | D1 schema and Cloudflare config |

## Frontend files changed

| File | Change |
| --- | --- |
| `src/checkout/config.js` | `paymentMode: 'live'`, `apiBase: '/api'`, PayPal + ZaloPay on |
| `src/checkout/payment-service.js` | Replaced by an adapter over `payment-kit/client` |
| `src/checkout/checkout-store.js` | Polls the order status every 4 s while a payment is pending |
| `src/components/payment-modal.js` | Opens the gateway window during the click (popup blockers) |
| `src/components/order-completion.js` | Hides methods that are switched off |

## Before deploying

`wrangler.toml` is a copy of handypad-landing's: same Pages project name, same D1
database, same Odoo and Sheet. Keep it only if this replaces that site; for a
separate site change `name`, the D1 `database_name` / `database_id` and `SITE_URL`.

- New D1 database: run `schema.sql` in the D1 Console.
- Existing `handypad` database: run `migrations/0003_payment_kit_currency.sql`
  (if not done yet), `migrations/0004_vat_invoice.sql` and `migrations/0005_fedex_shipping.sql`.
- Secrets (Pages project > Settings > Variables and Secrets): `PAYPAL_CLIENT_ID`,
  `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `ZALOPAY_APP_ID`, `ZALOPAY_KEY1`,
  `ZALOPAY_KEY2`, `ODOO_API_KEY`.

## FedEx shipping fee

FedEx is used only to price shipping (no labels). `POST /api/shipping-quote` asks the FedEx
Rate API for every service to the customer's address; the customer picks one at checkout.
The company covers up to `SHIPPING.subsidyCap` (in `src/data/products.js`) per order and the
customer pays the rest, which is added to the PayPal / ZaloPay amount. `create-order` asks
FedEx again and refuses (409) if the fee no longer matches what the customer saw.

- Secrets: `FEDEX_API_KEY`, `FEDEX_SECRET_KEY`, `FEDEX_ACCOUNT_NUMBER`.
- Vars in `wrangler.toml`: `FEDEX_ENV` (`sandbox` / `live`), `SHIPPING_FX_VND_PER_USD` (backup rate: the live one comes
  from Vietcombank, then currency-api, see `functions/_lib/fx.js`).
- In `src/data/products.js`: `SHIPPING.origin` (warehouse), `SHIPPING.subsidyCap` (VND / USD)
  and each size's `package` (packed weight and carton size of one pad).
- No fee, no payment: without the 3 secrets, when FedEx fails or has no service for the address,
  the Payment step stays locked and `create-order` refuses (409). Delivery within Vietnam is
  not rated by FedEx: it costs a fixed `SHIPPING.domesticFeeVnd` per order (`src/data/products.js`).
- FedEx answers are reused for 24 hours (same parcels, address and account) from the D1 table
  `shipping_rate_cache`, created automatically (`functions/_lib/rate-cache.js`). Failures are not stored.
- Local testing: `FEDEX_API_BASE` in `.dev.vars` points the API at a mock server.

## Before every deploy

After editing anything in `src/` (prices included) or `payment-kit/client/`, run
`node scripts/build-css.mjs` and commit `index.html` and `src/styles/bundle.css`. It bundles the CSS and
puts a content hash in every JS / CSS URL; without it Cloudflare and browsers may serve the old files for hours.
