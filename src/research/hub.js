import { newId, nowIso } from "../lib/util.js";

export const TABLES = {
  programmes: "research_programmes",
  campuses: "research_campuses",
  departments: "research_departments",
  areas: "research_areas",
  facilities: "research_facilities",
  supervisors: "research_supervisors",
};
export const KINDS = { programme: "programmes", campus: "campuses", department: "departments" };

const setting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first())?.value;

export async function getHubConfig(db) {
  return {
    threshold: Number(await setting(db, "rh_threshold")) || 5,
    reminderDays: (await setting(db, "rh_reminder_days")) || "14,7,3,1,0",
  };
}

/** Adds a suggested name to its official list. Returns false if it was already there. */
export async function addOfficial(db, kind, name) {
  const table = TABLES[KINDS[kind]];
  if (await db.prepare(`SELECT 1 FROM ${table} WHERE name = ? COLLATE NOCASE`).bind(name).first()) return false;
  await db.prepare(`INSERT OR IGNORE INTO ${table} (_id, name, createdAt) VALUES (?,?,?)`).bind(newId(), name, nowIso()).run();
  return true;
}

/** A student typed a programme / campus / department: count it, and add it once enough students have. */
export async function recordSuggestion(db, userId, kind, raw) {
  const name = String(raw || "").trim().slice(0, 150);
  if (name.length < 3 || !KINDS[kind]) return;
  const table = TABLES[KINDS[kind]];
  if (await db.prepare(`SELECT 1 FROM ${table} WHERE name = ? COLLATE NOCASE`).bind(name).first()) return;
  await db.prepare("INSERT OR IGNORE INTO research_community (_id, kind, name, createdAt) VALUES (?,?,?,?)").bind(newId(), kind, name, nowIso()).run();
  const item = await db.prepare("SELECT * FROM research_community WHERE kind = ? AND name = ?").bind(kind, name).first();
  await db.prepare("INSERT OR IGNORE INTO research_community_votes (communityId, userId) VALUES (?,?)").bind(item._id, userId).run();
  if (item.status !== "pending") return;
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM research_community_votes WHERE communityId = ?").bind(item._id).first();
  if (n >= (await getHubConfig(db)).threshold) {
    const added = await addOfficial(db, kind, item.name);
    await db.prepare("UPDATE research_community SET status = 'active', added = ? WHERE _id = ?").bind(added ? 1 : 0, item._id).run();
  }
}
