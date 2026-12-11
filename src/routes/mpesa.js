import { Hono } from "hono";
import { userAuth, logActivity } from "../lib/auth.js";
import { newId, nowIso, safeEqual } from "../lib/util.js";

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

mpesa.post("/api/mpesa/pay", userAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const { pdfId, phone } = await c.req.json().catch(() => ({}));
  if (!pdfId || !phone) return c.json({ success: false, message: "PDF ID and phone required" });
  if (!c.env.MPESA_CONSUMER_KEY || !c.env.MPESA_SHORTCODE) return c.json({ success: false, message: "Payments are not configured yet." });

  const cleanPhone = String(phone).replace(/\s+/g, "").replace(/^0/, "254").replace(/^\+/, "");
  if (!/^254[0-9]{9}$/.test(cleanPhone)) return c.json({ success: false, message: "Invalid phone. Use: 07XXXXXXXX" });

  const pdf = await db.prepare("SELECT * FROM pdfs WHERE _id = ?").bind(pdfId).first();
  if (!pdf) return c.json({ success: false, message: "PDF not found" });
  const amount = pdf.price || 0;
  if (amount <= 0) return c.json({ success: false, message: "This PDF is free — just download it!" });

  const done = await db.prepare("SELECT 1 AS ok FROM payments WHERE userId = ? AND pdfId = ? AND status = 'completed'").bind(user._id, pdfId).first();
  if (done) return c.json({ success: false, message: "Already purchased", alreadyPurchased: true });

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
      await db.prepare("UPDATE payments SET status = 'completed', mpesaReceiptNumber = ?, completedAt = ? WHERE _id = ?").bind(String(receipt), nowIso(), payment._id).run();
      const u = await db.prepare("SELECT purchasedPdfs FROM users WHERE _id = ?").bind(payment.userId).first();
      const list = new Set(JSON.parse(u?.purchasedPdfs || "[]"));
      list.add(payment.pdfId);
      await db.prepare("UPDATE users SET purchasedPdfs = ? WHERE _id = ?").bind(JSON.stringify([...list]), payment.userId).run();
      await logActivity(db, "payment_completed", `Paid: ${payment.pdfTitle} KES ${payment.amount} ${receipt}`, payment.userId);
    } else {
      await db.prepare("UPDATE payments SET status = 'failed' WHERE _id = ?").bind(payment._id).run();
    }
  } catch (err) {
    console.error("[M-Pesa Callback]", err.message);
  }
  return ack;
});

mpesa.get("/api/mpesa/status/:checkoutId", userAuth, async (c) => {
  const p = await c.env.DB.prepare("SELECT status, mpesaReceiptNumber FROM payments WHERE checkoutRequestId = ? AND userId = ?").bind(c.req.param("checkoutId"), c.get("user")._id).first();
  if (!p) return c.json({ success: false, message: "Not found" });
  return c.json({ success: true, status: p.status, receipt: p.mpesaReceiptNumber });
});

mpesa.get("/api/mpesa/purchases", userAuth, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM payments WHERE userId = ? AND status = 'completed' ORDER BY completedAt DESC LIMIT 50").bind(c.get("user")._id).all();
  return c.json({ success: true, purchases: results });
});

export default mpesa;
