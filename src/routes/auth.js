import { Hono } from "hono";
import { hashPassword, verifyPassword, signJwt, rateLimit, logActivity } from "../lib/auth.js";
import { sendMail, otpMail, supportMail } from "../lib/mail.js";
import { newId, nowIso, randomOtp, hmacHex, safeEqual, clientIp } from "../lib/util.js";

const auth = new Hono();

const OTP_TTL_MS = 15 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const normEmail = (e) => String(e || "").trim().toLowerCase();
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;

/** Stores only an HMAC of the OTP, so a database leak does not expose live codes. */
const otpDigest = (env, email, otp) => hmacHex(env.JWT_SECRET, `${email}:${otp}`);

async function issueVerifyOtp(c, user, heading, intro) {
  const otp = randomOtp();
  await c.env.DB.prepare("UPDATE users SET verifyOtp = ?, verifyOtpExpiry = ?, otpAttempts = 0 WHERE _id = ?")
    .bind(await otpDigest(c.env, user.email, otp), new Date(Date.now() + OTP_TTL_MS).toISOString(), user._id)
    .run();
  try {
    await sendMail(c.env, {
      to: user.email,
      subject: "MASTER BIOMEDS — Verify Your Email",
      html: otpMail(heading, intro, otp),
    });
  } catch (e) {
    console.error("Verification email error:", e.message);
  }
}

// ── REGISTER ──
auth.post("/register", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const username = String(body.username || "").trim().slice(0, 80);
    const email = normEmail(body.email);
    const password = String(body.password || "");
    if (!username || !email || !password) return c.json({ success: false, message: "All fields required" });
    if (!validEmail(email)) return c.json({ success: false, message: "Enter a valid email address" });
    if (password.length < 6) return c.json({ success: false, message: "Password must be at least 6 characters" });

    const rl = await rateLimit(c, `register:${clientIp(c)}`, 10, 3600);
    if (rl.limited) return c.json({ success: false, message: "Too many attempts. Try again later." }, 429);

    const db = c.env.DB;
    const existing = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (existing) {
      if (existing.emailVerified) return c.json({ success: false, message: "Account already exists" });
      await issueVerifyOtp(c, existing, "Welcome to MASTER BIOMEDS", "Use this code to verify your email and activate your account. It expires in 15 minutes.");
      return c.json({ success: true, message: "This email already started signing up. We've sent a new verification code.", email });
    }

    const now = nowIso();
    const user = {
      _id: newId(),
      username,
      email,
      password: await hashPassword(password),
    };
    await db
      .prepare(
        `INSERT INTO users (_id, username, email, password, emailVerified, aiPoints, aiPointsResetAt, createdAt, lastLogin)
         VALUES (?, ?, ?, ?, 0, 5, ?, ?, ?)`
      )
      .bind(user._id, username, email, user.password, new Date(Date.now() + 86400000).toISOString(), now, now)
      .run();
    await issueVerifyOtp(c, user, "Welcome to MASTER BIOMEDS", "Use this code to verify your email and activate your account. It expires in 15 minutes.");
    await logActivity(db, "register", `Registered: ${email}`, user._id);
    return c.json({ success: true, message: "Account created. Check your email for a verification code.", email });
  } catch (err) {
    console.error("register", err);
    return c.json({ success: false, message: "Registration failed" });
  }
});

// Legacy stub kept for the old register page
auth.post("/verify", (c) => c.json({ success: true, message: "Verified" }));

// ── VERIFY EMAIL ──
auth.post("/api/verify-email", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const email = normEmail(body.email);
    const otp = String(body.otp || "").trim();
    if (!email || !otp) return c.json({ success: false, message: "Email and code required" });

    const rl = await rateLimit(c, `verify:${clientIp(c)}:${email}`, 10, 900);
    if (rl.limited) return c.json({ success: false, message: "Too many attempts. Try again later." }, 429);

    const db = c.env.DB;
    const user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (!user) return c.json({ success: false, message: "Account not found" });
    if (user.emailVerified) return c.json({ success: true, message: "Already verified" });
    if (!user.verifyOtp || user.otpAttempts >= MAX_OTP_ATTEMPTS)
      return c.json({ success: false, message: "Too many wrong codes. Request a new one." });
    if (!user.verifyOtpExpiry || user.verifyOtpExpiry < nowIso())
      return c.json({ success: false, message: "Code expired. Request a new one." });
    if (!safeEqual(user.verifyOtp, await otpDigest(c.env, email, otp))) {
      await db.prepare("UPDATE users SET otpAttempts = otpAttempts + 1 WHERE _id = ?").bind(user._id).run();
      return c.json({ success: false, message: "Invalid or expired code" });
    }
    await db.prepare("UPDATE users SET emailVerified = 1, verifyOtp = NULL, verifyOtpExpiry = NULL, otpAttempts = 0 WHERE _id = ?").bind(user._id).run();
    await logActivity(db, "verify_email", `Email verified: ${email}`, user._id);
    return c.json({ success: true, message: "Email verified! You can now sign in." });
  } catch (err) {
    console.error("verify-email", err);
    return c.json({ success: false, message: "Something went wrong" });
  }
});

// ── RESEND VERIFICATION ──
auth.post("/api/resend-verification", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const email = normEmail(body.email);
    if (!email) return c.json({ success: false, message: "Email required" });
    const rl = await rateLimit(c, `resend:${clientIp(c)}:${email}`, 5, 3600);
    if (rl.limited) return c.json({ success: false, message: "Too many requests. Try again later." }, 429);
    const user = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (!user) return c.json({ success: false, message: "Account not found" });
    if (user.emailVerified) return c.json({ success: true, message: "Already verified" });
    await issueVerifyOtp(c, user, "Verify Your Email", "Here's your new code. It expires in 15 minutes.");
    return c.json({ success: true, message: "A new code has been sent." });
  } catch (err) {
    console.error("resend", err);
    return c.json({ success: false, message: "Something went wrong" });
  }
});

// ── LOGIN ──
auth.post("/login", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const email = normEmail(body.email);
    const password = String(body.password || "");
    if (!email || !password) return c.json({ success: false, message: "Email and password required" });

    const rl = await rateLimit(c, `login:${clientIp(c)}:${email}`, 10, 900);
    if (rl.limited) return c.json({ success: false, message: "Too many login attempts. Try again in a few minutes." }, 429);

    const db = c.env.DB;
    const user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (!user) return c.json({ success: false, message: "Account not found" });
    if (user.status === "suspended") return c.json({ success: false, message: "Account suspended" });
    const { ok, needsRehash } = await verifyPassword(password, user.password);
    if (!ok) return c.json({ success: false, message: "Wrong password" });
    if (!user.emailVerified)
      return c.json({ success: false, message: "Please verify your email first", needsVerification: true, email: user.email });

    const hash = needsRehash ? await hashPassword(password) : user.password;
    await db.prepare("UPDATE users SET lastLogin = ?, password = ? WHERE _id = ?").bind(nowIso(), hash, user._id).run();
    const token = await signJwt({ sub: user._id, role: "user" }, c.env.JWT_SECRET, 30 * 86400);
    await logActivity(db, "login", `Login: ${email}`, user._id);
    return c.json({
      success: true,
      message: "Login successful",
      token,
      user: { id: user._id, username: user.username, email: user.email, role: user.role },
    });
  } catch (err) {
    console.error("login", err);
    return c.json({ success: false, message: "Login failed" });
  }
});

// ── FORGOT PASSWORD ──
auth.post("/api/forgot-password", async (c) => {
  const generic = "If that email is registered, a reset code has been sent.";
  try {
    const body = await c.req.json().catch(() => ({}));
    const email = normEmail(body.email);
    if (!email) return c.json({ success: false, message: "Email required" });
    const rl = await rateLimit(c, `forgot:${clientIp(c)}:${email}`, 5, 3600);
    if (rl.limited) return c.json({ success: true, message: generic }); // don't reveal throttling per-account

    const db = c.env.DB;
    const user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (!user) return c.json({ success: true, message: generic });

    const otp = randomOtp();
    await db
      .prepare("UPDATE users SET resetOtp = ?, resetOtpExpiry = ?, otpAttempts = 0 WHERE _id = ?")
      .bind(await otpDigest(c.env, email, otp), new Date(Date.now() + OTP_TTL_MS).toISOString(), user._id)
      .run();
    try {
      await sendMail(c.env, {
        to: user.email,
        subject: "MASTER BIOMEDS — Password Reset Code",
        html: otpMail("Password Reset", "Use this code to reset your password. It expires in 15 minutes.", otp, "If you didn't request this, you can safely ignore this email."),
      });
    } catch (e) {
      console.error("Reset email error:", e.message);
    }
    await logActivity(db, "forgot_password", `Reset code requested: ${email}`, user._id);
    return c.json({ success: true, message: generic });
  } catch (err) {
    console.error("forgot", err);
    return c.json({ success: false, message: "Something went wrong" });
  }
});

// ── RESET PASSWORD ──
auth.post("/api/reset-password", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const email = normEmail(body.email);
    const otp = String(body.otp || "").trim();
    const newPassword = String(body.newPassword || "");
    if (!email || !otp || !newPassword) return c.json({ success: false, message: "All fields required" });
    if (newPassword.length < 6) return c.json({ success: false, message: "Password must be at least 6 characters" });

    const rl = await rateLimit(c, `reset:${clientIp(c)}:${email}`, 10, 900);
    if (rl.limited) return c.json({ success: false, message: "Too many attempts. Try again later." }, 429);

    const db = c.env.DB;
    const user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    const bad = { success: false, message: "Invalid or expired code" };
    if (!user || !user.resetOtp || !user.resetOtpExpiry || user.otpAttempts >= MAX_OTP_ATTEMPTS) return c.json(bad);
    if (!safeEqual(user.resetOtp, await otpDigest(c.env, email, otp))) {
      await db.prepare("UPDATE users SET otpAttempts = otpAttempts + 1 WHERE _id = ?").bind(user._id).run();
      return c.json(bad);
    }
    if (user.resetOtpExpiry < nowIso()) return c.json({ success: false, message: "Code expired. Request a new one." });

    await db
      .prepare("UPDATE users SET password = ?, resetOtp = NULL, resetOtpExpiry = NULL, otpAttempts = 0 WHERE _id = ?")
      .bind(await hashPassword(newPassword), user._id)
      .run();
    await logActivity(db, "reset_password", `Password reset: ${email}`, user._id);
    return c.json({ success: true, message: "Password reset successfully. You can now sign in." });
  } catch (err) {
    console.error("reset", err);
    return c.json({ success: false, message: "Something went wrong" });
  }
});

// ── SUPPORT FORM ──
auth.post("/api/support", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = String(body.name || "").slice(0, 120);
  const email = normEmail(body.email);
  const message = String(body.message || "").slice(0, 5000);
  if (!name || !email || !message) return c.json({ success: false, message: "All fields required" });
  const rl = await rateLimit(c, `support:${clientIp(c)}`, 5, 3600);
  if (rl.limited) return c.json({ success: false, message: "Too many requests. Try again later." }, 429);
  const type = String(body.type || "general").slice(0, 40);
  const subject = String(body.subject || "No subject").slice(0, 200);
  try {
    await sendMail(c.env, {
      to: c.env.SUPPORT_INBOX || c.env.BREVO_SENDER_EMAIL,
      replyTo: validEmail(email) ? email : undefined,
      subject: `[SUPPORT] ${type.toUpperCase()} — ${subject}`.replace(/[\r\n]+/g, " "),
      html: supportMail({ name, email, type, subject, message }),
    });
    await logActivity(c.env.DB, "support", `Support: ${type} from ${email}`);
    return c.json({ success: true, message: "Support request sent!" });
  } catch (err) {
    console.error("Support email error:", err.message);
    return c.json({ success: true, message: "Received!" });
  }
});

export default auth;
