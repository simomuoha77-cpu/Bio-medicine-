import { Hono } from "hono";
import { userAuth, logActivity } from "../lib/auth.js";
import { newId, nowIso, safeEqual } from "../lib/util.js";
import { stkPush, checkStatus, errorMessage } from "../lib/leetec.js";

const mpesa = new Hono();

const baseUrl = (env) => (env.MPESA_ENV === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke");

async function getToken(env) {
  const creds = btoa(`${env.MPESA_CONSUMER_KEY}:${env.MPESA_CONSUMER_SECRET}`);
  const r = await fetch(`${baseUrl(env)}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${creds}` } });
  const d = await r.json();
  if (!d.access_token) throw new Error("M-Pesa token failed");
  return d.access_token;
}

function stkPassword(env) {
  const timestamp = new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14);
  return { password: btoa(`${env.MPESA_SHORTCODE}${env.MPESA_PASSKEY}${timestamp}`), timestamp };
}

async function completePayment(db, payment, receipt) {
  const r = await db.prepare("UPDATE payments SET status = 'completed', mpesaReceiptNumber = ?, completedAt = ? WHERE _id = ? AND status = 'pending'").bind(String(receipt), nowIso(), payment._id).run();
  if (!r.meta.changes) return;
  const u = await db.prepare("SELECT purchasedPdfs FROM users WHERE _id = ?").bind(payment.userId).first();
  const list = new Set(JSON.parse(u?.purchasedPdfs || "[]"));
  list.add(payment.pdfId);
  await db.prepare("UPDATE users SET purchasedPdfs = ? WHERE _id = ?").bind(JSON.stringify([...list]), payment.userId).run();
  await logActivity(db, "payment_completed", `Paid: ${payment.pdfTitle} KES ${payment.amount} ${receipt}`, payment.userId);
}

const referenceFor = (pdfId) => `BIOMEDS-${String(pdfId).slice(-6)}`;

/** Asks LeeTec about a pending payment and saves the answer. Returns the up-to-date row. */
async function refreshLeetec(env, payment) {
  if (!env.LEETEC_API_KEY || payment.status !== "pending" || payment.merchantRequestId !== "leetec") return payment;
  try {
    const r = await checkStatus(env, payment._id, { amount: Math.ceil(payment.amount), reference: referenceFor(payment.pdfId) });
    if (r.mismatch) console.error("LeeTec SUCCESS not accepted, reply fields:", r.mismatch);
    if (r.status === "completed") await completePayment(env.DB, payment, r.receipt);
    else if (r.status === "failed") await env.DB.prepare("UPDATE payments SET status = 'failed' WHERE _id = ? AND status = 'pending'").bind(payment._id).run();
    else return payment;
    return await env.DB.prepare("SELECT * FROM payments WHERE _id = ?").bind(payment._id).first();
  } catch (e) { console.error("LeeTec status:", e.message); return payment; }
}

async function payWithLeetec(c, { user, pdf, amount, phone }) {
  const db = c.env.DB, id = newId();
  // Saved before sending, so a payment is never lost if the reply doesn't arrive.
  await db.prepare("INSERT INTO payments (_id, userId, pdfId, pdfTitle, amount, phone, checkoutRequestId, merchantRequestId, createdAt) VALUES (?,?,?,?,?,?,?,'leetec',?)")
    .bind(id, user._id, pdf._id, pdf.title, amount, phone, id, nowIso()).run();
  const started = Date.now();
  try {
    const r = await stkPush(c.env, { phone, amount: Math.ceil(amount), reference: referenceFor(pdf._id), requestId: id });
    console.log(`LeeTec push answered in ${Date.now() - started} ms (status ${r.status})`);
    if (r.status >= 400 && r.status < 500) {
      console.error("LeeTec refused:", r.status, JSON.stringify(r.body).slice(0, 300));
      await db.prepare("UPDATE payments SET status = 'failed' WHERE _id = ?").bind(id).run();
      return c.json({ success: false, message: errorMessage(r) });
    }
  } catch (e) { console.error("LeeTec push:", e.message); }
  c.executionCtx.waitUntil(logActivity(db, "payment_initiated", `Payment: ${pdf.title} KES ${amount}`, user._id));
  return c.json({ success: true, message: "Check your phone and enter your M-Pesa PIN.", checkoutRequestId: id, paymentId: id });
}

mpesa.post("/api/mpesa/pay", userAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const { pdfId, phone } = await c.req.json().catch(() => ({}));
  if (!pdfId || !phone) return c.json({ success: false, message: "PDF ID and phone required" });
  if (!c.env.LEETEC_API_KEY && (!c.env.MPESA_CONSUMER_KEY || !c.env.MPESA_SHORTCODE)) return c.json({ success: false, message: "Payments are not configured yet." });

  const cleanPhone = String(phone).replace(/\s+/g, "").replace(/^0/, "254").replace(/^\+/, "");
  if (!/^254[0-9]{9}$/.test(cleanPhone)) return c.json({ success: false, message: "Invalid phone. Use: 07XXXXXXXX" });

  // Read both at once: every separate database trip delays the phone prompt.
  const [pdf, done] = await Promise.all([
    db.prepare("SELECT * FROM pdfs WHERE _id = ?").bind(pdfId).first(),
    db.prepare("SELECT 1 AS ok FROM payments WHERE userId = ? AND pdfId = ? AND status = 'completed'").bind(user._id, pdfId).first(),
  ]);
  if (!pdf) return c.json({ success: false, message: "PDF not found" });
  const amount = pdf.price || 0;
  if (amount <= 0) return c.json({ success: false, message: "This PDF is free — just download it!" });
  if (done) return c.json({ success: false, message: "Already purchased", alreadyPurchased: true });

  if (c.env.LEETEC_API_KEY) return payWithLeetec(c, { user, pdf, amount, phone: cleanPhone });

  try {
    const token = await getToken(c.env);
    const { password, timestamp } = stkPassword(c.env);
    const origin = c.env.MPESA_CALLBACK_BASE || new URL(c.req.url).origin;
    const callbackUrl = `${origin}/api/mpesa/callback/${c.env.MPESA_CALLBACK_SECRET}`;
    const r = await fetch(`${baseUrl(c.env)}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: c.env.MPESA_SHORTCODE,
        Password: password,
        Timestamp: timestamp,
        TransactionType: "CustomerPayBillOnline",
        Amount: Math.ceil(amount),
        PartyA: cleanPhone,
        PartyB: c.env.MPESA_SHORTCODE,
        PhoneNumber: cleanPhone,
        CallBackURL: callbackUrl,
        AccountReference: `BIOMEDS-${String(pdfId).slice(-6)}`,
        TransactionDesc: `Buy: ${pdf.title.substring(0, 30)}`,
      }),
    });
    const d = await r.json();
    if (d.ResponseCode !== "0") return c.json({ success: false, message: d.errorMessage || d.ResponseDescription || "STK Push failed" });

    const paymentId = newId();
    await db
      .prepare("INSERT INTO payments (_id, userId, pdfId, pdfTitle, amount, phone, checkoutRequestId, merchantRequestId, createdAt) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(paymentId, user._id, pdfId, pdf.title, amount, cleanPhone, d.CheckoutRequestID, d.MerchantRequestID, nowIso())
      .run();
    await logActivity(db, "payment_initiated", `Payment: ${pdf.title} KES ${amount}`, user._id);
    return c.json({ success: true, message: `STK sent to ${phone}. Enter M-Pesa PIN.`, checkoutRequestId: d.CheckoutRequestID, paymentId });
  } catch (err) {
    console.error("mpesa pay", err);
    return c.json({ success: false, message: "M-Pesa error: " + err.message });
  }
});

// Safaricom does not sign callbacks, so the URL itself carries a secret (set MPESA_CALLBACK_SECRET).
mpesa.post("/api/mpesa/callback/:secret", async (c) => {
  const ack = c.json({ ResultCode: 0, ResultDesc: "OK" });
  if (!c.env.MPESA_CALLBACK_SECRET || !safeEqual(c.req.param("secret"), c.env.MPESA_CALLBACK_SECRET)) return ack;
  try {
    const body = (await c.req.json())?.Body?.stkCallback;
    if (!body) return ack;
    const db = c.env.DB;
    const { CheckoutRequestID, ResultCode, CallbackMetadata } = body;
    const payment = await db.prepare("SELECT * FROM payments WHERE checkoutRequestId = ?").bind(CheckoutRequestID).first();
    if (!payment || payment.status !== "pending") return ack; // idempotent: ignore replays

    if (ResultCode === 0) {
      const items = CallbackMetadata?.Item || [];
      const receipt = items.find((i) => i.Name === "MpesaReceiptNumber")?.Value || "";
      const paid = Number(items.find((i) => i.Name === "Amount")?.Value ?? payment.amount);
      if (paid < Math.ceil(payment.amount)) {
        await db.prepare("UPDATE payments SET status = 'failed' WHERE _id = ?").bind(payment._id).run();
        await logActivity(db, "payment_mismatch", `Underpaid ${paid} < ${payment.amount} (${receipt})`, payment.userId);
        return ack;
      }
      await completePayment(db, payment, receipt);
    } else {
      await db.prepare("UPDATE payments SET status = 'failed' WHERE _id = ?").bind(payment._id).run();
    }
  } catch (err) {
    console.error("[M-Pesa Callback]", err.message);
  }
  return ack;
});

mpesa.get("/api/mpesa/status/:checkoutId", userAuth, async (c) => {
  let p = await c.env.DB.prepare("SELECT * FROM payments WHERE checkoutRequestId = ? AND userId = ?").bind(c.req.param("checkoutId"), c.get("user")._id).first();
  if (!p) return c.json({ success: false, message: "Not found" });
  p = await refreshLeetec(c.env, p);
  return c.json({ success: true, status: p.status, receipt: p.mpesaReceiptNumber });
});

mpesa.get("/api/mpesa/purchases", userAuth, async (c) => {
  // Catch payments that finished after the student closed the payment window.
  const since = new Date(Date.now() - 86400000).toISOString();
  const { results: waiting } = await c.env.DB.prepare("SELECT * FROM payments WHERE userId = ? AND status = 'pending' AND merchantRequestId = 'leetec' AND createdAt > ? ORDER BY createdAt DESC LIMIT 3").bind(c.get("user")._id, since).all();
  for (const p of waiting) await refreshLeetec(c.env, p);
  const { results } = await c.env.DB.prepare("SELECT * FROM payments WHERE userId = ? AND status = 'completed' ORDER BY completedAt DESC LIMIT 50").bind(c.get("user")._id).all();
  return c.json({ success: true, purchases: results });
});

export default mpesa;
