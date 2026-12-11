import { runAfterPaid, odooSaleOrderStep, googleSheetStep } from "../../payment-kit/server/after-paid/index.js";

function parseItems(order) {
  try {
    const items = JSON.parse(order.items_json || "[]");
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

const forwardOrder = runAfterPaid([
  odooSaleOrderStep({
    toSaleOrder: (order) => ({
      reference: order.id,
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
      lines: parseItems(order).map((item) => ({
        sku: item.sku,
        productName: `${item.name} (${item.variant})`,
        description: `${item.name} — ${item.variant}`,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
      })),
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
