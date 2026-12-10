import { hmacSha256Hex, timingSafeEqual } from "../hmac.js";
import { PaymentError } from "../errors.js";

const SANDBOX_ENDPOINT = "https://sb-openapi.zalopay.vn/v2/create";

// All three come from ZaloPay's integration email. There is no built-in fallback: ZaloPay now refuses
// its old public test keys, and a public callback key would let anyone forge a "paid" notification.
// Trimmed because keys pasted from an email often carry a stray space or line break.
function credentials(env) {
  const names = ["ZALOPAY_APP_ID", "ZALOPAY_KEY1", "ZALOPAY_KEY2"];
  const [appId, key1, key2] = names.map((name) => String(env[name] || "").trim());
  const missing = names.filter((name) => !String(env[name] || "").trim());
  if (missing.length) {
    console.error(`ZaloPay thiếu cấu hình: ${missing.join(", ")}`);
    throw new PaymentError(`ZaloPay chưa được cấu hình (thiếu ${missing.join(", ")})`, 503);
  }
  return { appId, key1, key2 };
}

function vietnamDatePrefix() {
  const d = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const yy = String(d.getUTCFullYear()).slice(2);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yy}${mm}${dd}`;
}

export function zalopayProvider({ callbackRoute = "/api/webhook/zalopay" } = {}) {
  return {
    currency: () => "VND",

    async createPayment({ env, order, siteUrl, returnUrl }) {
      const { appId, key1 } = credentials(env);
      const endpoint = env.ZALOPAY_ENDPOINT || SANDBOX_ENDPOINT;

      const appTransId = `${vietnamDatePrefix()}_${order.id}`;
      const appTime = Date.now();
      const appUser = "guest";
      const amount = Math.round(order.amount);
      // Empty list = the gateway shows every method in the merchant's contract (international cards included).
      const embedData = JSON.stringify({ redirecturl: returnUrl, preferred_payment_method: [] });
      const item = "[]";

      const macInput = [appId, appTransId, appUser, amount, appTime, embedData, item].join("|");
      const mac = await hmacSha256Hex(key1, macInput);

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          app_id: String(appId),
          app_user: appUser,
          app_time: String(appTime),
          amount: String(amount),
          app_trans_id: appTransId,
          embed_data: embedData,
          item,
          bank_code: "",
          // ZaloPay allows 256 characters; an order with many products is longer than that.
          description: (order.description || `Thanh toan don hang ${order.id}`).slice(0, 256),
          callback_url: `${siteUrl}${callbackRoute}`,
          mac
        })
      });
      const json = await res.json();
      if (json.return_code !== 1 || !json.order_url) {
        console.error("ZaloPay tạo đơn lỗi:", JSON.stringify(json));
        // The code (e.g. -402 = wrong key / app id) is enough to diagnose from the browser.
        throw new PaymentError(`ZaloPay từ chối tạo giao dịch (mã ${json.sub_return_code ?? json.return_code})`, 502);
      }
      return { providerTransId: appTransId, payUrl: json.order_url };
    },

    async handleWebhook({ request, env, confirmPaid }) {
      try {
        const { data, mac } = await request.json();
        const expected = await hmacSha256Hex(credentials(env).key2, data);
        if (!timingSafeEqual(expected, mac)) {
          return Response.json({ return_code: 2, return_message: "mac not matched" });
        }

        const info = JSON.parse(data);
        const orderId = String(info.app_trans_id).slice(String(info.app_trans_id).indexOf("_") + 1);
        const result = await confirmPaid(orderId, { amount: info.amount, currency: "VND" });
        if (!result.ok) return Response.json({ return_code: 2, return_message: result.reason });

        return Response.json({ return_code: 1, return_message: "success" });
      } catch (err) {
        console.error(err);
        return Response.json({ return_code: 0, return_message: "error" });
      }
    },
  };
}
