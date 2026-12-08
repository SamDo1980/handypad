import { createPaymentKit, PaymentError, zalopayProvider, paypalProvider } from "../../payment-kit/server/index.js";
import { resolveOrderItems } from "./catalog.js";
import { nextOrderId } from "./order-id.js";
import { handlePaymentSuccess } from "./order-success.js";
import { quoteShipping } from "./shipping.js";

// Currency each payment method charges in (must match the provider's currency()).
const METHOD_CURRENCY = { zalopay: "VND", paypal: "USD" };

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

    // The shipping fee is never taken from the browser: FedEx is asked again here, and the
    // fee the customer saw must still match, otherwise they are asked to review it.
    const currency = METHOD_CURRENCY[body.method];
    if (!currency) throw new PaymentError("Phương thức không hỗ trợ");
    const quote = await quoteShipping(env, { items: body.items, shipping, currency });
    let chosen = null;
    if (quote.available) {
      chosen = quote.options.find((option) => option.service === body.shippingService);
      if (!chosen || Number(body.shippingFee) !== chosen.customerFee) throw new PaymentError("Phí vận chuyển đã thay đổi, vui lòng chọn lại", 409);
    }
    const shippingFee = chosen ? chosen.customerFee : 0;
    const merchandise = currency === "VND" ? subtotal : subtotalUsd;
    const total = currency === "VND" ? merchandise + shippingFee : Math.round((merchandise + shippingFee) * 100) / 100;

    const note = items.map((i) => `${i.quantity}x ${i.name} (${i.variant})`).join("; ")
      + (chosen ? `; Ship FedEx ${chosen.name}: ${chosen.fedexFee} ${currency} (công ty hỗ trợ ${chosen.subsidy}, khách trả ${chosen.customerFee})` : "; Phí ship: chờ xác nhận");
    return {
      amounts: { [currency]: total },
      description: note,
      columns: {
        payment_type: "full",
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
        shipping_service: chosen?.service || null,
        shipping_currency: chosen ? currency : null,
        shipping_fee_fedex: chosen?.fedexFee ?? null,
        shipping_subsidy: chosen?.subsidy ?? null,
        shipping_fee_customer: chosen?.customerFee ?? null,
        items_json: JSON.stringify(items),
        note
      }
    };
  }
});
