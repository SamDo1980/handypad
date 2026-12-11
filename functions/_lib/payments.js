import { createPaymentKit, PaymentError, zalopayProvider, paypalProvider } from "../../payment-kit/server/index.js";
import { resolveOrderItems } from "./catalog.js";
import { nextOrderId } from "./order-id.js";
import { handlePaymentSuccess } from "./order-success.js";
import { quoteShipping } from "./shipping.js";

// Currency each payment method charges in (must match the provider's currency()).
const METHOD_CURRENCY = { zalopay: "VND", paypal: "USD" };

const FEE_TOLERANCE = 0.02;

// ZALOPAY_TEST_AMOUNT (wrangler.toml): while it is set, every ZaloPay payment takes only this many đồng, to
// record or try a real payment. The page keeps showing the full price. Remove it before selling.
const zalopayTestAmount = (env) => Math.max(0, Math.round(Number(env.ZALOPAY_TEST_AMOUNT) || 0));

export const payments = createPaymentKit({
  providers: { zalopay: zalopayProvider(), paypal: paypalProvider() },
  returnPath: "/#order-payment",
  returnPagePath: "/api/payment-return",
  nextOrderId,
  onPaid: handlePaymentSuccess,

  async prepareOrder(body, env) {
    const shipping = body.shipping || {};

    const { items, subtotal, subtotalUsd } = resolveOrderItems(body.items);
    if (!items.length) throw new PaymentError("Giỏ hàng trống hoặc sản phẩm không hợp lệ");

    // The shipping fee is worked out again here, and the fee the customer saw must still match it,
    // otherwise they are asked to review it.
    const currency = METHOD_CURRENCY[body.method];
    if (!currency) throw new PaymentError("Phương thức không hỗ trợ");
    const quote = await quoteShipping(env, { items: body.items, shipping, currency });
    // No fee, no payment: the goods are never charged without their shipping.
    if (!quote.available) console.error(`Từ chối đơn: chưa có phí ship (${quote.reason})`);
    if (!quote.available) throw new PaymentError("Chưa có phí vận chuyển cho đơn hàng này, chưa thể thanh toán", 409);
    const current = quote.options.find((option) => option.service === body.shippingService);
    const shownFee = Number(body.shippingFee);
    // The exchange rate is live, so the fee may move a little between the quote and the payment. The
    // customer pays the fee they were shown if it is within FEE_TOLERANCE; a bigger gap is refused.
    if (!current || !Number.isFinite(shownFee) || shownFee < 0 || Math.abs(shownFee - current.customerFee) > current.customerFee * FEE_TOLERANCE) {
      console.error(`Từ chối đơn: phí ship không khớp, khách thấy ${body.shippingService} ${body.shippingFee}, hiện tại ${current?.customerFee ?? "không còn dịch vụ"} ${currency}`);
      throw new PaymentError("Phí vận chuyển đã thay đổi, vui lòng chọn lại", 409);
    }
    const customerFee = currency === "VND" ? Math.round(shownFee) : Math.round(shownFee * 100) / 100;
    const chosen = { ...current, customerFee, fedexFee: Math.round((customerFee + current.subsidy) * 100) / 100 };
    const shippingFee = chosen.customerFee;
    const merchandise = currency === "VND" ? subtotal : subtotalUsd;
    const total = currency === "VND" ? merchandise + shippingFee : Math.round((merchandise + shippingFee) * 100) / 100;

    const note = items.map((i) => `${i.quantity}x ${i.name} (${i.variant})`).join("; ")
      + (chosen.service === "DOMESTIC_FLAT" ? `; Ship nội địa (phí cố định): ${chosen.customerFee} ${currency}`
        : `; Ship ${chosen.name}: ${chosen.fedexFee} ${currency} (công ty hỗ trợ ${chosen.subsidy}, khách trả ${chosen.customerFee})`);
    const testAmount = body.method === "zalopay" ? zalopayTestAmount(env) : 0;
    return {
      amounts: { [currency]: testAmount || total },
      ...(testAmount ? { quotedAmount: total } : {}),
      description: note,
      columns: {
        payment_type: testAmount ? "test" : "full",
        order_total_vnd: subtotal,
        customer_name: body.customerName || null,
        customer_email: body.customerEmail || null,
        customer_phone: body.customerPhone || null,
        company_name: body.company || null,
        tax_code: body.vatInvoice ? body.taxCode || null : null,
        vat_invoice: body.vatInvoice ? 1 : 0,
        shipping_address: shipping.address || null,
        shipping_city: shipping.city || null,
        shipping_country: shipping.country || null,
        shipping_postal_code: shipping.postalCode || null,
        shipping_service: chosen.service,
        shipping_currency: currency,
        shipping_fee_fedex: chosen.fedexFee,
        shipping_subsidy: chosen.subsidy,
        shipping_fee_customer: chosen.customerFee,
        items_json: JSON.stringify(items),
        note
      }
    };
  }
});
