// LeeTec STK Push. Docs: https://leetec.online/api-reference
const BASE = "https://leetec.online";

async function call(env, path, init = {}) {
  const r = await fetch(BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${env.LEETEC_API_KEY}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body };
}

export function stkPush(env, { phone, amount, reference, requestId }) {
  const payload = { phoneNumber: phone, amount, accountReference: reference, requestId };
  if (env.LEETEC_TILL_ID) payload.tillId = env.LEETEC_TILL_ID;
  return call(env, "/api/v1/stkpush", { method: "POST", body: JSON.stringify(payload) });
}

export function errorMessage({ status, body }) {
  if (status === 402 || status === 412 || status === 401 || status === 403) return "Payments are temporarily unavailable. Please contact support.";
  const m = body?.message || body?.error?.message || body?.error;
  return typeof m === "string" ? m : "STK Push failed. Please try again.";
}

/**
 * Reads a status reply. "completed" only when LeeTec says SUCCESS and the amount covers the price;
 * anything unclear stays "pending" so nothing is unlocked by mistake.
 */
export function readStatus(body, { amount, reference }) {
  const t = [body?.data?.transaction, body?.transaction, body?.data, body].find((x) => x && typeof x === "object" && typeof x.status === "string");
  if (!t) return { status: "pending" };
  const s = t.status.toUpperCase();
  if (["FAILED", "CANCELLED", "CANCELED", "TIMEOUT", "EXPIRED"].includes(s)) return { status: "failed" };
  if (s !== "SUCCESS") return { status: "pending" };
  const paid = Number(t.amount);
  const ref = t.accountReference ?? t.reference;
  if (!(paid >= amount) || (ref && ref !== reference)) return { status: "pending", mismatch: Object.keys(t).join(",") };
  return { status: "completed", receipt: String(t.mpesaReceiptNumber || t.mpesaReceipt || t.receiptNumber || t.receipt || "") };
}

export async function checkStatus(env, requestId, expected) {
  const r = await call(env, `/api/v1/transactions/status?requestId=${encodeURIComponent(requestId)}`);
  return r.ok ? readStatus(r.body, expected) : { status: "pending" };
}
