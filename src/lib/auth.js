import bcrypt from "bcryptjs";
import { createMiddleware } from "hono/factory";
import { safeEqual, nowIso, newId } from "./util.js";

// ───────────────────────── base64url ─────────────────────────
const enc = new TextEncoder();
const b64u = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uDecode = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

// ───────────────────────── JWT (HS256) ─────────────────────────
// Replaces the old base64("userId:timestamp") tokens, which anyone could forge.
async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signJwt(payload, secret, ttlSeconds) {
  const header = b64u(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(enc.encode(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`${header}.${body}`));
  return `${header}.${body}.${b64u(sig)}`;
}

export async function verifyJwt(token, secret) {
  try {
    const [h, p, s] = String(token).split(".");
    if (!h || !p || !s) return null;
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), b64uDecode(s), enc.encode(`${h}.${p}`));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64uDecode(p)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ───────────────────────── passwords ─────────────────────────
// PBKDF2-SHA256 via WebCrypto (native, fast). 100k is the maximum Workers allows.
const PBKDF2_ITER = 100_000;

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITER }, key, 256);
  return `pbkdf2$${PBKDF2_ITER}$${b64u(salt)}$${b64u(bits)}`;
}

/**
 * Verifies a password against a stored hash.
 * Accepts legacy bcrypt hashes ($2a/$2b) so migrated users can still sign in;
 * `needsRehash` tells the caller to upgrade the stored hash to PBKDF2.
 */
export async function verifyPassword(password, stored) {
  if (!stored) return { ok: false, needsRehash: false };
  if (stored.startsWith("pbkdf2$")) {
    const [, iterStr, saltB64, hashB64] = stored.split("$");
    const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: b64uDecode(saltB64), iterations: Number(iterStr) },
      key,
      256
    );
    return { ok: safeEqual(b64u(bits), hashB64), needsRehash: Number(iterStr) < PBKDF2_ITER };
  }
  if (stored.startsWith("$2")) {
    let ok = false;
    try {
      ok = bcrypt.compareSync(password, stored);
    } catch {
      ok = false;
    }
    return { ok, needsRehash: ok };
  }
  return { ok: false, needsRehash: false };
}

// ───────────────────────── middleware ─────────────────────────
export const userAuth = createMiddleware(async (c, next) => {
  // Header for fetch(); ?t= for window.open() downloads where headers can't be set.
  const token = c.req.header("x-user-token") || c.req.query("t");
  if (!token) return c.json({ success: false, message: "Please login first" }, 401);
  const payload = await verifyJwt(token, c.env.JWT_SECRET);
  if (!payload || payload.role !== "user") return c.json({ success: false, message: "Invalid token" }, 401);
  const user = await c.env.DB.prepare("SELECT * FROM users WHERE _id = ?").bind(payload.sub).first();
  if (!user) return c.json({ success: false, message: "User not found" }, 401);
  if (user.status === "suspended") return c.json({ success: false, message: "Account suspended" }, 403);
  c.set("user", user);
  await next();
});

export const adminAuth = createMiddleware(async (c, next) => {
  const token = c.req.header("x-admin-token");
  if (!token) return c.json({ success: false, message: "Unauthorized" }, 401);
  const payload = await verifyJwt(token, c.env.JWT_SECRET);
  if (!payload || payload.role !== "admin") return c.json({ success: false, message: "Invalid token" }, 401);
  c.set("admin", payload);
  await next();
});

/** Optional auth: sets c.var.user when a valid token is present, never rejects. */
export const optionalUser = createMiddleware(async (c, next) => {
  const token = c.req.header("x-user-token") || c.req.query("t");
  if (token) {
    const payload = await verifyJwt(token, c.env.JWT_SECRET);
    if (payload?.role === "user") {
      const user = await c.env.DB.prepare("SELECT * FROM users WHERE _id = ?").bind(payload.sub).first();
      if (user && user.status !== "suspended") c.set("user", user);
    }
  }
  await next();
});

// ───────────────────────── rate limiting (D1, fixed window) ─────────────────────────
export async function rateLimit(c, key, limit, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  const db = c.env.DB;
  const row = await db.prepare("SELECT count, resetAt FROM rate_limits WHERE key = ?").bind(key).first();
  if (!row || row.resetAt <= now) {
    await db
      .prepare("INSERT INTO rate_limits (key, count, resetAt) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, resetAt = excluded.resetAt")
      .bind(key, now + windowSec)
      .run();
    return { limited: false, retryAfter: 0 };
  }
  if (row.count >= limit) return { limited: true, retryAfter: row.resetAt - now };
  await db.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
  return { limited: false, retryAfter: 0 };
}

/** Read-only check: is this key already at its limit? (does not count the request) */
export async function rateLimitBlocked(c, key, limit) {
  const row = await c.env.DB.prepare("SELECT count, resetAt FROM rate_limits WHERE key = ?").bind(key).first();
  const now = Math.floor(Date.now() / 1000);
  return !!row && row.resetAt > now && row.count >= limit;
}

/** Counts one strike against a key (used for FAILED attempts only). */
export async function rateLimitStrike(c, key, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB
    .prepare(`INSERT INTO rate_limits (key, count, resetAt) VALUES (?, 1, ?)
              ON CONFLICT(key) DO UPDATE SET count = CASE WHEN resetAt <= ? THEN 1 ELSE count + 1 END,
                                             resetAt = CASE WHEN resetAt <= ? THEN excluded.resetAt ELSE resetAt END`)
    .bind(key, now + windowSec, now, now)
    .run();
}

export async function logActivity(db, type, message, userId = null, details = {}) {
  try {
    await db
      .prepare("INSERT INTO activity_logs (_id, type, message, userId, details, timestamp) VALUES (?,?,?,?,?,?)")
      .bind(newId(), type, message, userId, JSON.stringify(details), nowIso())
      .run();
  } catch {
    /* logging must never break a request */
  }
}
