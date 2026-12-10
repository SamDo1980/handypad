// Shipping fee = FedEx rate for the order, minus the company's support (capped per order).
// The customer pays only the part above the cap: customerFee = max(0, fedexFee - cap).
// Cap, warehouse address and packed sizes live in src/data/products.js (SHIPPING, SIZES[].package).
// Env: SHIPPING_FX_VND_PER_USD converts the fee for the VND page when FedEx answers in USD.
import { products, SIZES, SHIPPING } from "../../src/data/products.js";
import { fedexConfigured, fedexRates } from "./fedex.js";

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
function feeIn(charges, currency, env) {
  const ordered = [...charges].sort((a, b) => Number(b.account) - Number(a.account));
  const exact = ordered.find((charge) => charge.currency === currency);
  if (exact) return exact.amount;
  const fx = Number(env.SHIPPING_FX_VND_PER_USD);
  const other = ordered.find((charge) => ["VND", "USD"].includes(charge.currency));
  if (!other || !(fx > 0)) return null;
  return currency === "VND" ? other.amount * fx : other.amount / fx;
}

const subsidyCap = (currency) => Math.max(0, Number(SHIPPING.subsidyCap[currency]) || 0);

// FedEx does not rate parcels within Vietnam: one fixed fee per order, paid by the customer.
function domesticQuote(env, currency) {
  const fee = roundMoney(currency === "VND" ? SHIPPING.domesticFeeVnd : SHIPPING.domesticFeeVnd / Number(env.SHIPPING_FX_VND_PER_USD), currency);
  if (!Number.isFinite(fee)) return { available: false, reason: "not_configured" };
  return { available: true, currency, options: [{ service: "DOMESTIC_FLAT", name: "Delivery within Vietnam", transitDays: null, fedexFee: fee, subsidy: 0, customerFee: fee }] };
}

// -> { available: true, currency, options: [{ service, name, transitDays, fedexFee, subsidy, customerFee }] }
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
    rates = await fedexRates(env, {
      origin: SHIPPING.origin,
      recipient: { countryCode, city: String(shipping.city || "").slice(0, 35), postalCode: String(shipping.postalCode || "").trim().slice(0, 10) },
      packages,
      commodities,
      // Always USD: asking for VND returns no usable prices. feeIn() still takes a VND price when the
      // account is billed in VND, and otherwise converts with SHIPPING_FX_VND_PER_USD.
      preferredCurrency: "USD",
    });
  } catch (err) {
    console.error(err);
    // A missing / wrong postal code is the usual reason; let the customer fix it.
    const postal = (err.fedexErrors || []).some((e) => /POSTAL/i.test(`${e.code} ${e.message}`));
    // detail: FedEx's error codes only (no keys, no address), to diagnose without opening the logs.
    return { available: false, reason: postal ? "postal_code" : "fedex_error", detail: err.fedexDetail || { step: "network" } };
  }

  const cap = subsidyCap(currency);
  const options = rates
    .map((rate) => {
      const raw = feeIn(rate.charges, currency, env);
      if (raw == null) return null;
      const fedexFee = roundMoney(raw, currency);
      const subsidy = roundMoney(Math.min(cap, fedexFee), currency);
      return { service: rate.service, name: rate.name, transitDays: rate.transitDays, fedexFee, subsidy, customerFee: roundMoney(fedexFee - subsidy, currency) };
    })
    .filter(Boolean)
    .sort((a, b) => a.fedexFee - b.fedexFee);

  return options.length ? { available: true, currency, options } : { available: false, reason: "no_service" };
}
