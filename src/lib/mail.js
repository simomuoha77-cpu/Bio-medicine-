import { escapeHtml } from "./util.js";

// Email is sent through Brevo's HTTPS API (works from Workers; raw SMTP does not).
const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

async function brevo(env, payload, retries = 2) {
  if (!env.BREVO_API_KEY) throw new Error("BREVO_API_KEY is not configured");
  const sender = { name: env.MAIL_SENDER_NAME || "MASTER BIOMEDS", email: env.BREVO_SENDER_EMAIL };
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const r = await fetch(BREVO_URL, {
        method: "POST",
        headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ sender, ...payload }),
      });
      if (!r.ok) throw new Error(`Brevo ${r.status}: ${await r.text()}`);
      return await r.json();
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((res) => setTimeout(res, 1000 * attempt));
    }
  }
  throw lastErr;
}

export const sendMail = (env, { to, subject, html, replyTo }) =>
  brevo(env, { to: [{ email: to }], subject, htmlContent: html, ...(replyTo ? { replyTo: { email: replyTo } } : {}) });

/** Broadcast in BCC chunks to stay well under the Workers subrequest limit. */
export async function sendBroadcast(env, emails, subject, html) {
  const CHUNK = 50;
  for (let i = 0; i < emails.length; i += CHUNK) {
    const bcc = emails.slice(i, i + CHUNK).map((email) => ({ email }));
    try {
      await brevo(env, { to: [{ email: env.BREVO_SENDER_EMAIL }], bcc, subject, htmlContent: html }, 1);
    } catch (e) {
      console.error("broadcast chunk failed:", e.message);
    }
  }
}

// ───────────── templates ─────────────
const shell = (inner) => `<div style="background:#071018;padding:30px;color:#fff;font-family:Arial,sans-serif;border-radius:12px;">${inner}</div>`;

export const otpMail = (heading, intro, otp, footer = "") =>
  shell(`<h2 style="color:#00d9ff;">${escapeHtml(heading)}</h2>
  <p style="color:#9fb4c2;line-height:1.6;">${escapeHtml(intro)}</p>
  <div style="background:#0b1622;border-radius:8px;padding:20px;margin:16px 0;text-align:center;">
    <span style="font-size:32px;letter-spacing:8px;font-weight:700;color:#00d9ff;">${escapeHtml(otp)}</span>
  </div>${footer ? `<p style="color:#5a7a8a;font-size:12px;">${escapeHtml(footer)}</p>` : ""}`);

export const supportMail = ({ name, email, type, subject, message }) =>
  shell(`<h2 style="color:#00d9ff;">MASTER BIOMEDS — Support Request</h2>
  <table style="width:100%;margin:20px 0;">
    <tr><td style="color:#5a7a8a;padding:6px 0;">Name</td><td>${escapeHtml(name)}</td></tr>
    <tr><td style="color:#5a7a8a;padding:6px 0;">Email</td><td>${escapeHtml(email)}</td></tr>
    <tr><td style="color:#5a7a8a;padding:6px 0;">Type</td><td style="color:#00d9ff;">${escapeHtml(type)}</td></tr>
    <tr><td style="color:#5a7a8a;padding:6px 0;">Subject</td><td>${escapeHtml(subject)}</td></tr>
  </table>
  <div style="background:#0b1622;border-radius:8px;padding:16px;"><p style="line-height:1.7;white-space:pre-wrap;">${escapeHtml(message)}</p></div>`);

export const announcementMail = (title, message) =>
  shell(`<h1 style="color:#00d9ff;">MASTER BIOMEDS</h1><h2>${escapeHtml(title)}</h2><p style="white-space:pre-wrap;">${escapeHtml(message)}</p>`);
