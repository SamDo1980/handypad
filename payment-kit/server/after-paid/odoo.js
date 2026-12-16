async function odooCall(env, service, method, args) {
  const res = await fetch(`${env.ODOO_URL}/jsonrpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "call",
      params: { service, method, args },
      id: Date.now(),
    }),
  });
  const data = await res.json();
  console.log(`Odoo ${service}.${method} kết quả:`, data.result);
  if (data.error) {
    throw new Error(`Odoo lỗi: ${data.error.data?.message || JSON.stringify(data.error)}`);
  }
  return data.result;
}

async function odooLogin(env) {
  const uid = await odooCall(env, "common", "login", [
    env.ODOO_DB,
    env.ODOO_USERNAME,
    env.ODOO_API_KEY,
  ]);
  if (!uid) throw new Error("Odoo login thất bại — kiểm tra ODOO_DB/USERNAME/API_KEY");
  return uid;
}

// odoo: { uid, companyId }. With a company set, every call works inside that company only (as if it were
// the only company ticked in Odoo's company switcher), so records land in the right company of a
// multi-company database.
function execute(env, odoo, model, method, args, kwargs = {}) {
  const context = { ...(odoo.companyId ? { allowed_company_ids: [odoo.companyId] } : {}), ...kwargs.context };
  kwargs = { ...kwargs, context };
  console.log(`Chạy Odoo ${model}.${method}(${JSON.stringify(args)}, ${JSON.stringify(kwargs)})`);
  return odooCall(env, "object", "execute_kw", [env.ODOO_DB, odoo.uid, env.ODOO_API_KEY, model, method, args, kwargs]);
}

// Records of this company, or shared by all companies.
const companyDomain = (odoo) => (odoo.companyId ? [["company_id", "in", [odoo.companyId, false]]] : []);

// company: numeric id, tax code (VAT) or exact name of the company in Odoo.
// A tax code is all digits too, so it is looked up first; a number that matches no tax code is an id.
async function findCompanyId(env, odoo, company) {
  for (const field of ["vat", "name"]) {
    const ids = await execute(env, odoo, "res.company", "search", [[[field, "=ilike", company]]], { limit: 1 });
    if (ids?.[0]) return ids[0];
  }
  if (/^\d+$/.test(String(company))) return Number(company);
  throw new Error(`Không tìm thấy công ty Odoo "${company}" (hoặc user API không có quyền vào công ty này)`);
}

const firstId = (result) => (Array.isArray(result) ? result[0] : result) || null;

async function findCountryId(env, odoo, countryName) {
  if (!countryName) return false;
  const ids = await execute(env, odoo, "res.country", "search", [[["name", "=ilike", countryName]]], { limit: 1 });
  return ids?.[0] || false;
}

async function findOrCreatePartner(env, odoo, customer, reference) {
  if (customer.email) {
    const ids = await execute(env, odoo, "res.partner", "search", [[["email", "=ilike", customer.email], ...companyDomain(odoo)]], {
      limit: 1,
      order: "id desc",
    });
    if (ids?.[0]) return ids[0];
  }

  const values = {
    name: customer.name || customer.email || `Customer ${reference}`,
    email: customer.email || false,
    phone: customer.phone || false,
    street: customer.street || false,
    city: customer.city || false,
    country_id: await findCountryId(env, odoo, customer.country),
  };
  if (customer.company) values.company_name = customer.company;

  return firstId(await execute(env, odoo, "res.partner", "create", [values]));
}

async function findOrCreateProduct(env, odoo, line) {
  const domain = line.sku ? [["default_code", "=", line.sku]] : [["name", "=", line.productName]];
  const ids = await execute(env, odoo, "product.product", "search", [[...domain, ...companyDomain(odoo)]], { limit: 1 });
  if (ids?.[0]) return ids[0];

  const values = {
    name: line.productName,
    list_price: line.unitPrice,
    sale_ok: true,
    type: line.productType || "consu"
  };
  if (line.sku) values.default_code = line.sku;
  return firstId(await execute(env, odoo, "product.product", "create", [values]));
}

async function sendSaleOrderEmail(env, odoo, saleOrderId) {
  const action = await execute(env, odoo, "sale.order", "action_quotation_send", [[saleOrderId]]);
  const context = action?.context || {};
  const wizardId = firstId(await execute(env, odoo, "mail.compose.message", "create", [{}], { context }));
  await execute(env, odoo, "mail.compose.message", "action_send_mail", [[wizardId]], { context });
}

// journal: numeric id, journal code (e.g. "PAYPL") or exact name.
async function findJournalId(env, odoo, journal) {
  if (/^\d+$/.test(String(journal))) return Number(journal);
  for (const field of ["code", "name"]) {
    const ids = await execute(env, odoo, "account.journal", "search", [[[field, "=ilike", journal], ...(odoo.companyId ? [["company_id", "=", odoo.companyId]] : [])]], { limit: 1 });
    if (ids?.[0]) return ids[0];
  }
  throw new Error(`Không tìm thấy sổ nhật ký Odoo "${journal}"`);
}

// The "Create invoice" button of a Sales Order: a down payment invoice for 100% of the order (the goods
// are not delivered yet), or a regular invoice of the lines ready to invoice.
async function createInvoice(env, odoo, saleOrderId, kind) {
  const context = { active_model: "sale.order", active_ids: [saleOrderId], active_id: saleOrderId };
  const values = kind === "regular"
    ? { advance_payment_method: "delivered" }
    : { advance_payment_method: "percentage", amount: 100 };
  const wizardId = firstId(await execute(env, odoo, "sale.advance.payment.inv", "create",
    [{ ...values, sale_order_ids: [[6, 0, [saleOrderId]]] }], { context }));
  await execute(env, odoo, "sale.advance.payment.inv", "create_invoices", [[wizardId]], { context });
  const ids = await execute(env, odoo, "account.move", "search", [[
    ["line_ids.sale_line_ids.order_id", "=", saleOrderId], ["move_type", "=", "out_invoice"], ["state", "=", "draft"],
  ]], { order: "id desc", limit: 1 });
  if (!ids?.[0]) throw new Error(`Không tạo được hoá đơn cho Sales Order ${saleOrderId}`);
  return ids[0];
}

// The "Register payment" button of a posted invoice: pays its full residual into the journal and
// reconciles the payment with the invoice.
async function registerPayment(env, odoo, invoiceId, { journalId, memo }) {
  const context = { active_model: "account.move", active_ids: [invoiceId], dont_redirect_to_payments: true };
  const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10); // Vietnam date
  const wizardId = firstId(await execute(env, odoo, "account.payment.register", "create",
    [{ journal_id: journalId, payment_date: today, ...(memo ? { communication: memo } : {}) }], { context }));
  await execute(env, odoo, "account.payment.register", "action_create_payments", [[wizardId]], { context });
}

// invoice: "down_payment" | "regular" | false. paymentJournal: journal to record the payment in; without
// one the invoice is posted but left unpaid.
export async function createOdooSaleOrder(env, sale, { confirm = true, sendEmail = true, invoice = false, paymentJournal = null, company = null } = {}) {
  const lines = Array.isArray(sale.lines) ? sale.lines : [];
  if (!lines.length) throw new Error(`Đơn ${sale.reference} không có sản phẩm để tạo Sales Order`);
  const customer = sale.customer || {};

  const odoo = { uid: await odooLogin(env) };
  if (company) odoo.companyId = await findCompanyId(env, odoo, company);
  const partnerId = await findOrCreatePartner(env, odoo, customer, sale.reference);

  const orderLines = [];
  for (const line of lines) {
    const productId = await findOrCreateProduct(env, odoo, line);
    orderLines.push([0, 0, {
      product_id: productId,
      name: line.description || line.productName,
      product_uom_qty: line.quantity,
      price_unit: line.unitPrice
    }]);
  }

  const saleOrderId = firstId(await execute(env, odoo, "sale.order", "create", [{
    partner_id: partnerId,
    ...(odoo.companyId ? { company_id: odoo.companyId } : {}),
    client_order_ref: sale.reference,
    origin: sale.origin || sale.reference,
    order_line: orderLines,
    ...(sale.note ? { note: sale.note } : {})
  }]));

  if (confirm) await execute(env, odoo, "sale.order", "action_confirm", [[saleOrderId]]);

  let emailSent = false;
  if (sendEmail && customer.email) {
    try {
      await sendSaleOrderEmail(env, odoo, saleOrderId);
      emailSent = true;
    } catch (err) {
      console.error(`Odoo gửi email Sales Order ${saleOrderId} lỗi:`, err.message);
    }
  }

  let invoiceId = null, paid = false;
  if (confirm && invoice) {
    invoiceId = await createInvoice(env, odoo, saleOrderId, invoice);
    await execute(env, odoo, "account.move", "action_post", [[invoiceId]]);
    if (paymentJournal) {
      const journalId = await findJournalId(env, odoo, paymentJournal);
      await registerPayment(env, odoo, invoiceId, { journalId, memo: sale.paymentMemo || sale.reference });
      paid = true;
    }
  }

  return { saleOrderId, emailSent, invoiceId, paid };
}

// toSaleOrder(order, env), paymentJournal(order, env) and company(order, env) may be async.
// company: the Odoo company that sells (multi-company databases); none = the API user's default company.
export function odooSaleOrderStep({ toSaleOrder, confirm = true, sendEmail = true, invoice = false, paymentJournal = () => null, company = () => null }) {
  return {
    name: "odoo-sale-order",
    enabled: (env) => Boolean(env.ODOO_URL),
    async run(env, order) {
      const { saleOrderId, emailSent, invoiceId, paid } = await createOdooSaleOrder(env, await toSaleOrder(order, env), {
        confirm, sendEmail, invoice, paymentJournal: await paymentJournal(order, env), company: await company(order, env),
      });
      console.log(`Odoo Sales Order ${saleOrderId} cho ${order.id} (email khách hàng: ${emailSent ? "đã gửi" : "chưa gửi"}`
        + `${invoiceId ? `, hoá đơn ${invoiceId} ${paid ? "đã ghi nhận thanh toán" : "chưa ghi nhận thanh toán (chưa cấu hình sổ nhật ký)"}` : ""})`);
    }
  };
}
