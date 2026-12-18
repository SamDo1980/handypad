import { runAfterPaid, odooSaleOrderStep, googleSheetStep } from "../../payment-kit/server/after-paid/index.js";
import { vndPerUsd } from "./fx.js";

function parseItems(order) {
  try {
    const items = JSON.parse(order.items_json || "[]");
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

// The shipping fee the customer paid becomes a line of the Sales Order, so the invoice covers everything
// that was paid. Sales Orders are in VND: a fee paid in USD is converted at today's rate.
async function shippingLine(order, env) {
  const fee = Number(order.shipping_fee_customer) || 0;
  if (fee <= 0) return [];
  const domestic = order.shipping_service === "DOMESTIC_FLAT";
  const unitPrice = order.shipping_currency === "USD" ? Math.round(fee * await vndPerUsd(env)) : Math.round(fee);
  return [{
    sku: domestic ? "SHIP-DOMESTIC" : "SHIP-FEDEX",
    productName: domestic ? "Phí vận chuyển nội địa" : "Phí vận chuyển FedEx",
    description: domestic ? "Phí vận chuyển nội địa (cố định)"
      : `Phí vận chuyển FedEx ${order.shipping_service}${order.shipping_currency === "USD" ? ` (${fee} USD)` : ""}`,
    quantity: 1,
    unitPrice,
    productType: "service",
  }];
}

const forwardOrder = runAfterPaid([
  odooSaleOrderStep({
    // After payment: confirmed Sales Order → 100% down payment invoice, posted → payment recorded in the
    // journal set for the payment method (ODOO_PAYMENT_JOURNAL_ZALOPAY / _PAYPAL in wrangler.toml).
    invoice: "down_payment",
    // Multi-company Odoo: everything is created in the selling company (ODOO_COMPANY in wrangler.toml).
    company: (order, env) => env.ODOO_COMPANY || null,
    paymentJournal: (order, env) => env[`ODOO_PAYMENT_JOURNAL_${String(order.method).toUpperCase()}`] || env.ODOO_PAYMENT_JOURNAL || null,
    toSaleOrder: async (order, env) => ({
      reference: order.id,
      paymentMemo: [order.id, order.method === "paypal" ? "PayPal" : "Zalopay", order.provider_trans_id].filter(Boolean).join(" "),
      origin: `Website HANDYPAD ${order.id}`,
      note: [
        order.vat_invoice ? `Yêu cầu xuất hoá đơn VAT — Công ty: ${order.company_name || ""} — MST: ${order.tax_code || ""}` : "",
        order.shipping_service === "DOMESTIC_FLAT"
          ? `Giao trong Việt Nam, phí cố định: khách đã trả ${order.shipping_fee_customer} ${order.shipping_currency}`
          : order.shipping_service
          ? `Vận chuyển FedEx ${order.shipping_service}: phí ${order.shipping_fee_fedex} ${order.shipping_currency}, công ty hỗ trợ ${order.shipping_subsidy}, khách đã trả ${order.shipping_fee_customer}`
          : "Phí vận chuyển: chưa báo giá, cần xác nhận với khách",
      ].filter(Boolean).join("\n"),
      customer: {
        name: order.customer_name || order.customer_email || `Khách hàng ${order.id}`,
        email: order.customer_email,
        phone: order.customer_phone,
        company: order.company_name,
        street: order.shipping_address,
        city: order.shipping_city,
        country: order.shipping_country,
      },
      lines: [
        ...parseItems(order).map((item) => ({
          sku: item.sku,
          productName: `${item.name} (${item.variant})`,
          description: `${item.name} — ${item.variant}`,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
        })),
        ...await shippingLine(order, env),
      ],
    }),
  }),

  googleSheetStep({
    toPayload: (order) => ({
      orderId: order.id,
      method: order.method,
      paymentType: "Thanh toán đầy đủ",
      amount: order.order_total_vnd ?? order.amount,
      amountUsd: order.currency === "USD" ? order.amount : "",
      fxRate: "",
      status: order.status,
      customerName: order.customer_name || "",
      customerEmail: order.customer_email || "",
      customerPhone: order.customer_phone || "",
    }),
  }),
]);

// Payments made with ZALOPAY_TEST_AMOUNT are not sales: they stay out of Odoo (which also emails the customer)
// and the Google Sheet.
export const handlePaymentSuccess = async (env, order) => {
  if (order.payment_type === "test") return;
  await forwardOrder(env, order);
};
