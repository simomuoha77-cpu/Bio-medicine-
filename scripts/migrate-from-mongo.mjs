#!/usr/bin/env node
/**
 * One-off migration: MongoDB (Mongoose + GridFS "uploads") → Cloudflare D1 + R2.
 *
 *   npm i --no-save mongodb
 *   MONGO_URI="mongodb+srv://..." node scripts/migrate-from-mongo.mjs
 *   # then follow the printed instructions (import data.sql, run upload-r2.sh)
 *
 * Output (./migration-out):
 *   data.sql        INSERT statements for users, categories, pdfs, notifications, settings, payments, schedules, ai_chats
 *   files/<id>      every GridFS file, named by its id — that id is also the R2 key the app uses
 *   upload-r2.sh    `wrangler r2 object put` for each file
 *
 * Passwords: existing bcrypt hashes are copied as-is. The Worker accepts them at login and
 * silently upgrades each one to PBKDF2 — no password resets needed.
 * NOTE: written against the old schema but not run against your database; review data.sql first.
 */
import { MongoClient, GridFSBucket } from "mongodb";
import fs from "node:fs";
import path from "node:path";

const URI = process.env.MONGO_URI;
if (!URI) { console.error("Set MONGO_URI"); process.exit(1); }
const BUCKET = process.env.R2_BUCKET || "master-biomeds-files";
const out = path.resolve("migration-out");
fs.mkdirSync(path.join(out, "files"), { recursive: true });

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? "1" : "0") : `'${String(v).replace(/'/g, "''")}'`);
const iso = (d) => (d ? new Date(d).toISOString() : new Date().toISOString());
const id = (v) => (v ? String(v) : null);
const sql = [];
const insert = (table, row) => sql.push(`INSERT OR IGNORE INTO ${table} (${Object.keys(row).join(",")}) VALUES (${Object.values(row).map(q).join(",")});`);

const client = await new MongoClient(URI).connect();
const db = client.db();
const all = (c) => db.collection(c).find({}).toArray();

for (const u of await all("users"))
  insert("users", {
    _id: id(u._id), username: u.username, email: String(u.email).toLowerCase(), password: u.password, role: u.role || "user", status: u.status || "active",
    aiPoints: u.aiPoints ?? 5, aiPointsResetAt: iso(u.aiPointsResetAt), aiUsageCount: u.aiUsageCount || 0,
    purchasedPdfs: JSON.stringify((u.purchasedPdfs || []).map(String)), emailVerified: u.emailVerified === false ? 0 : 1, createdAt: iso(u.createdAt), lastLogin: iso(u.lastLogin),
  });
for (const c of await all("categories")) insert("categories", { _id: id(c._id), name: c.name, department: c.department || "", pdfCount: c.pdfCount || 0, createdAt: iso(c.createdAt) });
for (const p of await all("pdfs"))
  insert("pdfs", {
    _id: id(p._id), title: p.title, description: p.description || "", category: id(p.category), subject: p.subject || "", semester: p.semester || "", department: p.department || "",
    access: p.access || "public", price: p.price || 0, fileId: id(p.fileId), thumbnailId: id(p.thumbnailId), filename: p.filename || "", originalName: p.originalName || "",
    fileSize: p.fileSize || 0, fileType: p.fileType || "pdf", thumbnail: p.thumbnail || "", downloads: p.downloads || 0, views: p.views || 0, uploadedBy: id(p.uploadedBy), uploadedAt: iso(p.uploadedAt), updatedAt: iso(p.updatedAt),
  });
for (const n of await all("notifications")) insert("notifications", { _id: id(n._id), title: n.title, message: n.message, type: n.type || "announcement", sentBy: id(n.sentBy), recipients: n.recipients || 0, sentAt: iso(n.sentAt) });
for (const s of await all("settings")) if (s.key !== "admin_password") insert("settings", { key: s.key, value: String(s.value), updatedAt: iso(s.updatedAt) });
for (const p of await all("payments"))
  insert("payments", { _id: id(p._id), userId: id(p.userId), pdfId: id(p.pdfId), pdfTitle: p.pdfTitle || "", amount: p.amount || 0, phone: p.phone || "", checkoutRequestId: p.checkoutRequestId, merchantRequestId: p.merchantRequestId, status: p.status || "pending", mpesaReceiptNumber: p.mpesaReceiptNumber || "", createdAt: iso(p.createdAt), completedAt: p.completedAt ? iso(p.completedAt) : null });
for (const s of await all("schedules")) insert("schedules", { _id: id(s._id), userId: id(s.userId), title: s.title, day: s.day, time: s.time || "", notes: s.notes || "", completed: !!s.completed, completedAt: s.completedAt ? iso(s.completedAt) : null, createdAt: iso(s.createdAt) });
for (const c of await all("aichats")) insert("ai_chats", { _id: id(c._id), userId: id(c.userId), question: c.question, answer: c.answer, createdAt: iso(c.createdAt) });
// The schema seeds default categories; replace them so PDF → category ids stay consistent.
sql.unshift("DELETE FROM categories;");
fs.writeFileSync(path.join(out, "data.sql"), sql.join("\n") + "\n");

// GridFS → local files
const bucket = new GridFSBucket(db, { bucketName: "uploads" });
const files = await db.collection("uploads.files").find({}).toArray();
const upload = ["#!/usr/bin/env bash", "set -e"];
for (const f of files) {
  const key = String(f._id);
  await new Promise((res, rej) => bucket.openDownloadStream(f._id).pipe(fs.createWriteStream(path.join(out, "files", key))).on("finish", res).on("error", rej));
  const type = f.contentType || f.metadata?.contentType || "application/octet-stream";
  upload.push(`npx wrangler r2 object put "${BUCKET}/${key}" --file "migration-out/files/${key}" --content-type "${type}" --remote`);
  process.stdout.write(`\rexported ${upload.length - 2}/${files.length} files`);
}
fs.writeFileSync(path.join(out, "upload-r2.sh"), upload.join("\n") + "\n", { mode: 0o755 });
await client.close();

console.log(`\n\nDone. ${sql.length} rows → migration-out/data.sql, ${files.length} files → migration-out/files\n
Next:
  npx wrangler d1 execute master-biomeds --remote --file migration-out/data.sql
  bash migration-out/upload-r2.sh
(migration-out/ contains user data — delete it afterwards.)`);
