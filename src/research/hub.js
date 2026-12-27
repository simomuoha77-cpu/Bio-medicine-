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

// ── Self-setup: creates any missing table or column, so no manual database step is needed ──
const CREATE = [
  `CREATE TABLE IF NOT EXISTS research_programmes (
  _id       TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  createdAt TEXT NOT NULL
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_programmes_name ON research_programmes(name)`,
  `CREATE TABLE IF NOT EXISTS research_campuses (
  _id       TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  location  TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_campuses_name ON research_campuses(name)`,
  `CREATE TABLE IF NOT EXISTS research_suggestions (
  _id       TEXT PRIMARY KEY,
  userId    TEXT NOT NULL,
  message   TEXT NOT NULL,
  status    TEXT NOT NULL DEFAULT 'new',   
  createdAt TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS idx_suggestions_status ON research_suggestions(status, createdAt DESC)`,
  `CREATE TABLE IF NOT EXISTS research_departments (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, code TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS research_areas (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS research_facilities (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, level TEXT NOT NULL DEFAULT '', county TEXT NOT NULL DEFAULT '', subCounty TEXT NOT NULL DEFAULT '', equipment TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS research_supervisors (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, email TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS research_community (_id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, status TEXT NOT NULL DEFAULT 'pending', verified INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, UNIQUE(kind, name))`,
  `CREATE TABLE IF NOT EXISTS research_community_votes (communityId TEXT NOT NULL, userId TEXT NOT NULL, PRIMARY KEY (communityId, userId))`,
];
const COLUMNS = [
  ["research_programmes", "code", `TEXT NOT NULL DEFAULT ''`],
  ["research_programmes", "level", `TEXT NOT NULL DEFAULT ''`],
  ["research_programmes", "department", `TEXT NOT NULL DEFAULT ''`],
  ["research_programmes", "campuses", `TEXT NOT NULL DEFAULT ''`],
  ["research_programmes", "status", `TEXT NOT NULL DEFAULT 'active'`],
  ["research_campuses", "code", `TEXT NOT NULL DEFAULT ''`],
  ["research_campuses", "county", `TEXT NOT NULL DEFAULT ''`],
  ["research_campuses", "status", `TEXT NOT NULL DEFAULT 'active'`],
];
let schemaReady = false;

export async function ensureSchema(db) {
  if (schemaReady) return;
  for (const sql of CREATE) await db.prepare(sql).run();
  for (const [table, column, type] of COLUMNS) {
    const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
    if (results.some((r) => r.name === column)) continue;
    try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`).run(); }
    catch (e) { if (!String(e.message).includes("duplicate column")) throw e; }
  }
  schemaReady = true;
}
