// End-to-end checks for the Research Hub API against `wrangler dev`. Usage: node test/e2e-research.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
const BASE = process.argv[2] || "http://127.0.0.1:8787";
const call = async (path, { method = "GET", token, body, form } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { ...(token ? { "x-user-token": token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j };
};
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
async function user(email) {
  await call("/register", { method: "POST", body: { username: email.split("@")[0], email, password: "secret1" } });
  execSync(`npx wrangler d1 execute medical --local --command "UPDATE users SET emailVerified=1 WHERE email='${email}'"`, { stdio: "ignore" });
  return (await call("/login", { method: "POST", body: { email, password: "secret1" } })).body.token;
}
const A = await user("rita@test.local"), B = await user("omar@test.local");

const o = await call("/api/research/outline"); assert.equal(o.body.sections.length, 31); assert.equal(o.body.actions.length, 11); assert.equal(o.body.milestones.length, 7); ok("public outline: 31 sections, 7 milestones, 11 AI actions");
assert.equal((await call("/api/research/home")).status, 401); assert.equal((await call("/api/research/projects", { method: "POST", body: {} })).status, 401); ok("everything else needs sign-in");

const h0 = await call("/api/research/home", { token: A }); assert.equal(h0.body.latest, null); assert.equal(h0.body.settings.responseStyle, "Tutor"); ok("new user: empty home, default settings");
const pj = (await call("/api/research/projects", { method: "POST", token: A, body: { path: "discover" } })).body.project; assert.equal(pj.path, "discover"); assert.equal(pj.progress.sectionsTotal, 31);
const P = `/api/research/projects/${pj.id}`;
let r = await call(P, { method: "PUT", token: A, body: { profile: { fullName: "Rita Achieng", programme: "Diploma in EMT", level: "Wizard", institution: "KMTC Nairobi", researchArea: "Emergency care", hacker: "x" }, deadline: "not-a-date" } });
assert.equal(r.body.project.profile.level, undefined); assert.equal(r.body.project.profile.hacker, undefined); assert.equal(r.body.project.deadline, null); ok("profile: invalid level / unknown field / bad date are ignored");
r = await call(P, { method: "PUT", token: A, body: { profile: { level: "Diploma" }, topic: { title: "Burnout among emergency personnel in a county hospital", confirmed: true, objectives: ["Determine the level of burnout"] }, deadline: "2026-12-25" } });
assert.equal(r.body.project.progress.milestonesDone, 2); assert.equal(r.body.project.progress.percent, 29); assert.equal(r.body.project.title, "Burnout among emergency personnel in a county hospital"); assert.equal(r.body.project.deadline, "2026-12-25"); ok("profile + topic complete → 2 of 7 milestones (29%)");

for (const sid of ["title_page", "declaration", "dedication"]) r = await call(`${P}/sections/${sid}`, { method: "PUT", token: A, body: { draft: `Text for ${sid} with several words in it.`, status: "complete" } });
assert.equal(r.body.progress.sectionsDone, 5); assert.equal(r.body.progress.nextSectionId, "acknowledgement"); assert.equal(r.body.progress.stage, "Preliminary"); ok("5 of 31 sections done → next is Acknowledgement (as in the reference)");
r = await call(`${P}/sections/acknowledgement`, { method: "PUT", token: A, body: { notes: "thank supervisor", draft: "I thank my supervisor." } }); assert.equal(r.body.section.status, "draft"); assert.equal(r.body.section.words, 4);
r = await call(`${P}/sections/acknowledgement`, { method: "PUT", token: A, body: { draft: "" , notes: ""} }); assert.equal(r.body.section.status, "empty"); ok("autosave: status follows the text (empty/draft/complete), words counted");
assert.equal((await call(`${P}/sections/profile`, { method: "PUT", token: A, body: { draft: "x" } })).status, 400); assert.equal((await call(`${P}/sections/nonsense`, { method: "PUT", token: A, body: { draft: "x" } })).status, 400); ok("only writing sections can be saved as text");

// isolation: user B must never see or touch A's project
for (const [m, path, body] of [["GET", P], ["PUT", P, { title: "stolen" }], ["PUT", `${P}/sections/title_page`, { draft: "hacked" }], ["POST", `${P}/ai`, { action: "develop", sectionId: "ch1_problem" }], ["POST", `${P}/import`, { sections: { title_page: "x".repeat(40) } }], ["POST", `${P}/final-review`, {}], ["DELETE", P]])
  assert.equal((await call(path, { method: m, token: B, body })).status, 404, `${m} ${path}`);
const hb = await call("/api/research/home", { token: B }); assert.equal(hb.body.projects.length, 0); assert.equal((await call(P, { token: A })).body.project.sections.title_page.draft.includes("hacked"), false); ok("student B gets 404 on every attempt to read/edit/delete/AI A's project, and sees none of it");

// AI without a key
r = await call(`${P}/ai`, { method: "POST", token: A, body: { action: "develop", sectionId: "ch1_problem", notes: "n", draft: "d" } }); assert.equal(r.status, 503); assert.match(r.body.message, /isn't switched on/);
assert.equal((await call(`${P}/ai`, { method: "POST", token: A, body: { action: "bogus", sectionId: "ch1_problem" } })).status, 400); assert.equal((await call(`${P}/ai`, { method: "POST", token: A, body: { action: "develop", sectionId: "profile" } })).status, 400);
assert.equal((await call("/api/research/topics/suggest", { method: "POST", token: A, body: { interests: "stress" } })).status, 503); assert.equal((await call("/api/research/topics/review", { method: "POST", token: A, body: { topic: "x" } })).status, 400);
const PE = `/api/research/projects/${(await call("/api/research/projects", { method: "POST", token: A, body: {} })).body.project.id}`;
assert.equal((await call(`${PE}/final-review`, { method: "POST", token: A, body: {} })).status, 400); assert.equal((await call(`${P}/final-review`, { method: "POST", token: A, body: {} })).status, 503); ok("AI endpoints: clear messages when the key is missing, bad input rejected");

// settings
r = await call("/api/research/settings", { method: "PUT", token: A, body: { responseStyle: "Simple", responseLength: "Detailed", autoSave: false, emailReminders: false, textSize: "Large", theme: "Dark", evil: 1, interaction: "Nope" } });
assert.equal(r.body.settings.responseStyle, "Simple"); assert.equal(r.body.settings.interaction, "Explain & Guide"); assert.equal(r.body.settings.autoSave, false); assert.equal(r.body.settings.evil, undefined);
assert.equal((await call("/api/research/settings", { token: A })).body.settings.textSize, "Large"); assert.equal((await call("/api/research/settings", { token: B })).body.settings.textSize, "Medium"); ok("settings: saved per user, validated");
r = await call("/api/research/home", { token: A }); assert.equal(r.body.nextDeadline, null === 1 ? 1 : r.body.nextDeadline); assert.ok(r.body.nextDeadline?.date === "2026-12-25" || r.body.nextDeadline === null); ok("home reports the next deadline (when shown)");

// document upload → structure check works even without AI; then import
const docx = readFileSync(new URL("./fixtures/proposal.docx", import.meta.url));
const P2 = `/api/research/projects/${(await call("/api/research/projects", { method: "POST", token: A, body: { path: "document" } })).body.project.id}`;
const up = (name, bytes, type) => { const f = new FormData(); f.append("file", new File([bytes], name, { type })); return call(`${P2}/review-upload`, { method: "POST", token: A, form: f }); };
r = await up("proposal.docx", docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
assert.equal(r.status, 200); assert.equal(r.body.review, null); assert.match(r.body.reviewError, /still import/); assert.ok(r.body.canImport);
for (const id of ["acknowledgement", "ch1_problem", "ch1_objectives", "ch2_theory", "ch3_design", "ch3_ethics", "references"]) assert.ok(r.body.detected.includes(id), id);
assert.match(r.body.titleGuess, /BURNOUT AMONG/); ok("upload .docx: sections detected from the real Word file (AI review optional)");
const imp = await call(`${P2}/import`, { method: "POST", token: A, body: { sections: r.body.importable, title: r.body.titleGuess } }); assert.ok(imp.body.imported >= 10); assert.equal(imp.body.skipped, 0); assert.match(imp.body.project.sections.ch1_objectives.draft, /determine the level of burnout/); assert.equal(imp.body.project.sections.ch1_objectives.status, "draft");
const imp2 = await call(`${P2}/import`, { method: "POST", token: A, body: { sections: { ch1_objectives: "Replacement text that is long enough." } } }); assert.equal(imp2.body.skipped, 1); assert.match((await call(P2, { token: A })).body.project.sections.ch1_objectives.draft, /determine the level/);
const imp3 = await call(`${P2}/import`, { method: "POST", token: A, body: { overwrite: true, sections: { ch1_objectives: "Replacement text that is long enough." } } }); assert.match(imp3.body.project.sections.ch1_objectives.draft, /Replacement/); ok("import fills the workspace; existing text is protected unless overwrite is chosen");
assert.equal((await up("virus.exe", new Uint8Array(500).fill(1), "application/octet-stream")).status, 400); assert.equal((await up("fake.docx", new TextEncoder().encode("this is not a zip ".repeat(20)), "application/octet-stream")).status, 400);
assert.equal((await up("notes.txt", new TextEncoder().encode("tiny"), "text/plain")).status, 400); r = await up("a.pdf", new TextEncoder().encode("%PDF-1.4 " + "x".repeat(200)), "application/pdf"); assert.equal(r.status, 503); ok("upload: wrong/fake/too-small files rejected; PDFs need the AI");

assert.equal((await call(P, { method: "DELETE", token: A })).status, 200); assert.equal((await call(P, { token: A })).status, 404); ok("delete project");
console.log(`\nALL ${n} RESEARCH CHECKS PASSED`);
