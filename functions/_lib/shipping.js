// Shipping fee = FedEx rate for the order, minus the company's support (capped per order).
// The customer pays only the part above the cap: customerFee = max(0, fedexFee - cap).
// Cap, warehouse address and packed sizes live in src/data/products.js (SHIPPING, SIZES[].package).
// Fees in the other currency are converted at the live rate (fx.js).
import { products, SIZES, SHIPPING } from "../../src/data/products.js";
import { fedexConfigured, fedexRates } from "./fedex.js";
import { vndPerUsd } from "./fx.js";
import { rememberRates } from "./rate-cache.js";

const PACKAGING = Object.fromEntries(SIZES.map((size) => [size.id, size.package]));

const bySku = new Map(products.map((product) => [product.id, product]));
const sizeById = new Map(SIZES.map((size) => [size.id, size]));
const roundMoney = (amount, currency) => (currency === "VND" ? Math.round(amount) : Math.round(amount * 100) / 100);

// rawItems: [{ sku, quantity }] -> { packages, commodities } (one FedEx package per pad).
function shipmentFor(rawItems) {
  const countBySize = new Map();
  const commodities = [];
  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    const product = bySku.get(String(raw?.sku || ""));
    if (!product) continue;
    const quantity = Math.max(1, Math.round(Number(raw.quantity) || 1));
    countBySize.set(product.size, (countBySize.get(product.size) || 0) + quantity);
    commodities.push({
      description: `Scaffold safety pad HANDYPAD ${sizeById.get(product.size).label_en}`,
      quantity,
      weightKg: Math.round(PACKAGING[product.size].weightKg * quantity * 100) / 100,
      valueUsd: Math.round(product.prices.USD * quantity * 100) / 100,
    });
  }
  const packages = [...countBySize].map(([size, count]) => ({ count, ...PACKAGING[size] }));
  return { packages, commodities };
}

// Pick the price the company actually pays (account rate), in the page's currency if FedEx gave it.
function feeIn(charges, currency, fx) {
  const ordered = [...charges].sort((a, b) => Number(b.account) - Number(a.account));
  const exact = ordered.find((charge) => charge.currency === currency);
  if (exact) return exact.amount;
  const other = ordered.find((charge) => ["VND", "USD"].includes(charge.currency));
  if (!other || !(fx > 0)) return null;
  return currency === "VND" ? other.amount * fx : other.amount / fx;
}

const subsidyCap = (currency) => Math.max(0, Number(SHIPPING.subsidyCap[currency]) || 0);

// FedEx does not rate parcels within Vietnam: one fixed fee per order, paid by the customer.
async function domesticQuote(env, currency) {
  const fee = roundMoney(currency === "VND" ? SHIPPING.domesticFeeVnd : SHIPPING.domesticFeeVnd / await vndPerUsd(env), currency);
  if (!Number.isFinite(fee)) return { available: false, reason: "not_configured" };
  return { available: true, currency, options: [{ service: "DOMESTIC_FLAT", name: "Delivery within Vietnam", transitDays: null, fedexFee: fee, subsidy: 0, customerFee: fee, customerFeeVnd: SHIPPING.domesticFeeVnd }] };
}

// customerFeeVnd: the same fee as charged by ZaloPay, which takes VND whatever currency the page shows.
// -> { available: true, currency, options: [{ service, name, transitDays, fedexFee, subsidy, customerFee, customerFeeVnd }] }
//  | { available: false, reason }
export async function quoteShipping(env, { items, shipping, currency }) {
  if (!["VND", "USD"].includes(currency)) return { available: false, reason: "currency" };
  const countryCode = String(shipping?.countryCode || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) return { available: false, reason: "address" };

  const { packages, commodities } = shipmentFor(items);
  if (!packages.length) return { available: false, reason: "empty" };

  if (countryCode === SHIPPING.origin.countryCode) return domesticQuote(env, currency);
  if (!fedexConfigured(env)) return { available: false, reason: "not_configured" };

  let rates;
  try {
    const request = {
      origin: SHIPPING.origin,
      recipient: { countryCode, city: String(shipping.city || "").slice(0, 35), postalCode: String(shipping.postalCode || "").trim().slice(0, 10) },
      packages,
      commodities,
      // Always USD: asking for VND returns no usable prices. feeIn() still takes a VND price when the
      // account is billed in VND, and otherwise converts at the live rate.
      preferredCurrency: "USD",
    };
    // FedEx's answer is reused for 24 hours for the same parcels, destination and FedEx account.
    rates = await rememberRates(env, { ...request, fedexEnv: env.FEDEX_ENV, account: env.FEDEX_ACCOUNT_NUMBER }, () => fedexRates(env, request));
  } catch (err) {
    console.error(err);
    // A missing / wrong postal code is the usual reason; let the customer fix it.
    const postal = (err.fedexErrors || []).some((e) => /POSTAL/i.test(`${e.code} ${e.message}`));
    // detail: FedEx's error codes only (no keys, no address), to diagnose without opening the logs.
    return { available: false, reason: postal ? "postal_code" : "fedex_error", detail: err.fedexDetail || { step: "network" } };
  }

  const fx = await vndPerUsd(env);
  const priceIn = (rate, target) => {
    const raw = feeIn(rate.charges, target, fx);
    if (raw == null) return null;
    const fedexFee = roundMoney(raw, target);
    const subsidy = roundMoney(Math.min(subsidyCap(target), fedexFee), target);
    return { fedexFee, subsidy, customerFee: roundMoney(fedexFee - subsidy, target) };
  };
  const options = rates
    .map((rate) => {
      const price = priceIn(rate, currency), vnd = priceIn(rate, "VND");
      return price && vnd && { service: rate.service, name: rate.name, transitDays: rate.transitDays, ...price, customerFeeVnd: vnd.customerFee };
    })
    .filter(Boolean)
    .sort((a, b) => a.fedexFee - b.fedexFee);

  return options.length ? { available: true, currency, options } : { available: false, reason: "no_service" };
}
