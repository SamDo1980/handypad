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
    // No fee, no payment: the goods are never charged without their shipping.
    if (!quote.available) console.error(`Từ chối đơn: chưa có phí ship (${quote.reason})`);
    if (!quote.available) throw new PaymentError("Chưa có phí vận chuyển cho đơn hàng này, chưa thể thanh toán", 409);
    const chosen = quote.options.find((option) => option.service === body.shippingService);
    if (!chosen || Number(body.shippingFee) !== chosen.customerFee) console.error(`Từ chối đơn: phí ship không khớp, khách thấy ${body.shippingService} ${body.shippingFee}, hiện tại ${chosen?.customerFee ?? "không còn dịch vụ"} ${currency}`);
    if (!chosen || Number(body.shippingFee) !== chosen.customerFee) throw new PaymentError("Phí vận chuyển đã thay đổi, vui lòng chọn lại", 409);
    const shippingFee = chosen.customerFee;
    const merchandise = currency === "VND" ? subtotal : subtotalUsd;
    const total = currency === "VND" ? merchandise + shippingFee : Math.round((merchandise + shippingFee) * 100) / 100;

    const note = items.map((i) => `${i.quantity}x ${i.name} (${i.variant})`).join("; ")
      + (chosen.service === "DOMESTIC_FLAT" ? `; Ship nội địa (phí cố định): ${chosen.customerFee} ${currency}`
        : `; Ship ${chosen.name}: ${chosen.fedexFee} ${currency} (công ty hỗ trợ ${chosen.subsidy}, khách trả ${chosen.customerFee})`);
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
