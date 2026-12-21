import { sendMail } from "../lib/mail.js";
import { escapeHtml, parseJsonSafe } from "../lib/util.js";
import { sanitizeSettings } from "./settings.js";
import { getHubConfig } from "./hub.js";

export const REMINDER_OFFSETS = [14, 7, 3, 1, 0];

const dayNumber = (isoDate) => Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 86400000);
export const daysUntil = (deadline, today) => dayNumber(deadline) - dayNumber(today);

/**
 * Pure selection logic (unit-tested): which rows need an email today?
 * @param rows [{projectId, deadline, settingsJson, sent:Set<number>}]
 */
export function dueReminders(rows, today, offsets = REMINDER_OFFSETS) {
  const out = [];
  for (const r of rows) {
    if (!r.deadline) continue;
    const left = daysUntil(r.deadline, today);
    if (!offsets.includes(left)) continue;
    if (sanitizeSettings(parseJsonSafe(r.settingsJson, {})).emailReminders !== true) continue;
    if (r.sent?.has(left)) continue;
    out.push({ ...r, daysLeft: left });
  }
  return out;
}

const subject = (d, title) => (d === 0 ? `Due today: ${title}` : `${d} day${d === 1 ? "" : "s"} to your research deadline: ${title}`);
export const reminderMail = ({ name, title, daysLeft, deadline }) => `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#1b2623">
  <h2 style="color:#14584b;margin:0 0 12px">MASTER RESEARCH HUB</h2>
  <p>Hello ${escapeHtml(name || "there")},</p>
  <p>${daysLeft === 0 ? "Your research deadline is <b>today</b>." : `Your research deadline is in <b>${daysLeft} day${daysLeft === 1 ? "" : "s"}</b> (${escapeHtml(deadline)}).`}</p>
  <p style="background:#eef6f3;padding:12px;border-radius:8px"><b>${escapeHtml(title || "Your research project")}</b></p>
  <p>Open Master Research Hub, check the status card, and finish the next section. Small steps today save a stressful last week.</p>
  <p style="color:#66756f;font-size:12px">You can turn these reminders off in Research Hub → Settings → Research Deadline Reminders.</p></div>`;

export async function sendDeadlineReminders(env, now = new Date()) {
  if (!env.BREVO_API_KEY) return { sent: 0, skipped: "email not configured" };
  const today = now.toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT p._id AS projectId, p.title, p.deadline, u.email, u.username, s.data AS settingsJson
       FROM research_projects p JOIN users u ON u._id = p.userId LEFT JOIN research_settings s ON s.userId = p.userId
      WHERE p.deadline IS NOT NULL AND p.deadline >= ? AND u.status = 'active' AND u.emailVerified = 1`
  ).bind(today).all();
  const sentRows = results.length ? (await env.DB.prepare(`SELECT projectId, offsetDays FROM research_reminders WHERE projectId IN (${results.map(() => "?").join(",")})`).bind(...results.map((r) => r.projectId)).all()).results : [];
  const sent = {};
  for (const s of sentRows) (sent[s.projectId] ||= new Set()).add(s.offsetDays);
  const due = dueReminders(results.map((r) => ({ ...r, sent: sent[r.projectId] })), today, (await getHubConfig(env.DB)).reminderDays.split(",").map(Number));
  let count = 0;
  for (const r of due) {
    const claim = await env.DB.prepare("INSERT OR IGNORE INTO research_reminders (projectId, offsetDays, sentAt) VALUES (?,?,?)").bind(r.projectId, r.daysLeft, now.toISOString()).run();
    if (!claim.meta.changes) continue;
    try {
      await sendMail(env, { to: r.email, subject: subject(r.daysLeft, r.title || "Research project"), html: reminderMail({ name: r.username, title: r.title, daysLeft: r.daysLeft, deadline: r.deadline }) });
      count++;
    } catch (e) {
      console.error("reminder failed:", e.message);
      await env.DB.prepare("DELETE FROM research_reminders WHERE projectId = ? AND offsetDays = ?").bind(r.projectId, r.daysLeft).run(); // retry tomorrow only if still due
    }
  }
  return { sent: count };
}
