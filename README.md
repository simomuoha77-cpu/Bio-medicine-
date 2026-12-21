# MASTER BIOMEDS — Cloudflare edition

Frontend **and** backend run entirely on Cloudflare's free plan (no card needed), as one Worker deployment:

| Was | Now |
|---|---|
| Express + Node on a server | **Cloudflare Worker** (Hono) — `src/` |
| MongoDB Atlas | **D1** (SQLite) — `migrations/` |
| GridFS (PDFs, thumbnails, APK) | **Workers KV** (free, no card). R2 is optional: bind `FILES` and it is used automatically |
| `public/` served by Express | **Workers Static Assets** (`public/`) |
| `bcryptjs` + forgeable base64 tokens | PBKDF2 + **signed JWTs** (legacy bcrypt hashes still work and upgrade on login) |
| self-ping to stay awake | not needed; a daily **Cron Trigger** cleans expired OTPs |
| Nodemailer/SMTP | Brevo HTTPS API (SMTP isn't available in Workers) |

New: **Burnout & Wellbeing module** built from the Kajiado County Hospital research note (see below).

## Deploy (≈10 minutes)

```bash
npm install
npx wrangler login

# 1. storage
npx wrangler d1 create medical                   # copy the database_id into wrangler.jsonc
npx wrangler d1 migrations apply medical --remote
# file storage: the FILES_KV namespace is created automatically on first deploy

# 2. secrets (never commit these)
for s in JWT_SECRET ADMIN_EMAIL ADMIN_PASSWORD ADMIN_SECRET GEMINI_API_KEY \
         BREVO_API_KEY BREVO_SENDER_EMAIL SUPPORT_INBOX \
         MPESA_CONSUMER_KEY MPESA_CONSUMER_SECRET MPESA_SHORTCODE MPESA_PASSKEY MPESA_CALLBACK_SECRET; do
  npx wrangler secret put $s
done
# set MPESA_ENV to "production" in wrangler.jsonc when you go live

# 3. ship
npx wrangler deploy
```
`JWT_SECRET` and `MPESA_CALLBACK_SECRET`: use long random strings (`openssl rand -hex 32`). The admin sign-in **fails closed** — the old built-in defaults (`Admin123`, …) no longer exist.

Local dev: copy `.dev.vars.example` → `.dev.vars`, then `npm run db:migrate:local && npm run dev`.
Tests: `npm test` (statistics vs SciPy, scoring, confidentiality rules) and, with `wrangler dev` running, `node test/e2e.mjs` (34 end-to-end checks).

### Moving your existing data
```bash
npm i --no-save mongodb
MONGO_URI="..." node scripts/migrate-from-mongo.mjs
npx wrangler d1 execute master-biomeds --remote --file migration-out/data.sql
bash migration-out/upload-r2.sh
```
This script was written from your Mongoose schemas but **not run against your database** — review `data.sql` first.
Mobile app / Mpesa: set the Daraja callback to `https://<your-domain>/api/mpesa/callback/<MPESA_CALLBACK_SECRET>` (it is derived automatically; override with `MPESA_CALLBACK_BASE`).

## Burnout & Wellbeing module

Source: *Burnout among Emergency Medical Personnel at Kajiado County Hospital*. Everything in the note became a feature:

| From the note | Where it lives |
|---|---|
| Definition of burnout, 3 dimensions, JD-R model (§2) | `/burnout.html` → *Understand burnout* |
| Study population: doctors, clinical officers, ER nurses, paramedics (§3.3) | eligibility gate + cadre field |
| Workplace factors: shifts, staffing, workload, equipment, death, trauma (§1.10) | *Job demands / resources* sections + hours & night-shift bands |
| Individual factors: age, experience, coping (§1.10, §2.5) | profile + coping section (active vs avoidant) |
| Burnout: exhaustion, mental distance, low efficacy | 18 items, scored 0–4, low/moderate/high bands |
| Mental well-being (objective 2) | WHO-5 index (0–100) |
| Prevention: therapy, teamwork, schedules (objective 3) | 10 strategies rated for helpfulness + open suggestion |
| Pilot test of the questionnaire (§3) | Pilot code type, separate dataset, Cronbach's α table |
| Sample size / roster (§3) | roster setting, response rate, Yamane calculator |
| Statistical analysis; "do the most overworked score highest?" | Spearman ρ + p-values for every factor × outcome |
| Roadmap for hospital management (§1.7.2) | auto-generated *Key findings*, strongest-drain / weakest-resource tables |
| Ethics: voluntary, confidential | consent screen, anonymous codes, small-group suppression |

**Two ways to use it** — *Private self-check* (any user; scored, never stored) and *Research study* (needs a one-time code from you).
**Researcher console:** `/burnout-admin.html` (linked in the admin panel under *Research*): generate/print codes, live vs pilot data, results, associations, CSV + codebook for SPSS/R, delete pilot data.

**How anonymity is enforced:** no login, no cookies, no IP stored; codes kept as salted hashes and only flagged "used"; responses have no column that points to a code or person (checked by a test); dates coarsened to the week; any group under 5 people is hidden (plus a second group, so it can't be recovered by subtraction); analytics are withheld until 5 responses.

### Please read — things I had to decide
1. **The Maslach Burnout Inventory is licensed**, so its items are not included. The 18 burnout items are original statements for the same three dimensions and are **not yet validated**. Use the pilot to check α (≥ 0.70), or swap in the licensed MBI-HSS if your supervisor needs it — the whole questionnaire is one file, `src/burnout/instrument.js`. Bands (equal thirds of the scale) are *indicative*, not clinical cut-offs.
2. Sections 3.4–3.5 (inclusion/exclusion) were blank in the Word file; I used the §3.3 population as the rule. Edit `ELIGIBLE_CADRES` if your proposal says otherwise.
3. WHO-5 is free to use (WHO / Psychiatric Research Unit). Helpline numbers (Kenya Red Cross 1199, Befrienders Kenya 0722 178 177) were checked online but can change — confirm before printing.
4. With an ED of ~30–60 staff, even banded demographics can identify people. Treat CSV exports as sensitive, and get ethics/NACOSTI/facility approval before collecting live data.

## AI features (burnout module) and dark mode

Needs the secret `GEMINI_API_KEY` (Google AI Studio). Without it the AI buttons show a clear "not switched on yet" message; everything else works.

| Feature | Where | What it does |
|---|---|---|
| **AI wellbeing coach** | `/burnout.html` → *AI coach* | Chat grounded in the research note (`src/burnout/knowledge.js`): drains vs refuels, stress vs burnout, individual and hospital-level strategies. Uses the person's self-check scores if available. **Crisis messages never go to the model**: the user gets a fixed supportive reply with 1199 / Befrienders / 999 (`CRISIS_RE`, covered by tests). |
| **AI 7-day plan** | after the self-check | Personal plan from the server-scored results (the client cannot inject numbers). Nothing is stored. |
| **AI research assistant** | `/burnout-admin.html` → *AI write-up* | Drafts Results, Discussion, Recommendations/roadmap, county policy brief and abstract from the **aggregated, small-group-suppressed** analytics only. Raw rows and free-text suggestions are never sent. Output is labelled as an AI draft to verify. |
| **Dark mode** | toggle on every page (menu switch on dashboard/admin) | Saved per device in `localStorage` (`bm_theme`), applied before first paint. All colours come from the variables in `public/theme.css`. |

Privacy notes for your ethics form: AI features send only scores (no names, codes or IPs) to Google's Gemini API; the coach is rate-limited per hashed IP; chat messages are not stored.

## Master Research Hub (`/research.html`)

A guided research-writing workspace, built to match the reference app (masterresearchhub.base44.app): Home with three starting paths, a 31-section / 7-milestone workspace with a progress ring, the 11 AI assistance buttons, a Settings screen (AI personalization, preferences, deadline reminders, appearance), Word export and a final review.

- **Database:** run `migrations/0003_research.sql` once (D1 console → paste → run).
- **Outline & milestones:** `src/research/outline.js` (edit titles/guidance here). 5 of 31 sections done = Student Profile, Research Topic, Title Page, Declaration, Dedication, so the next section is Acknowledgement, exactly as in the reference.
- **AI:** needs `GEMINI_API_KEY`. Prompts live in `src/research/ai.js`. Rule enforced in every prompt: build only on the student's own notes and draft, never invent facts or citations; student's custom instructions can change tone/length only.
- **Upload review:** `.docx` and `.txt` are split into sections by their headings (no AI needed) so the student can import them; `.pdf` can be reviewed by the AI but not imported.
- **Deadline reminders:** the daily cron emails students 14, 7, 3 and 1 day before their deadline and on the day (needs Brevo secrets; each reminder is sent once; students can switch it off).
- **Privacy:** every project is private to its owner (other users get 404, covered by tests).
- **Word export:** built in the browser (`public/research-docx.js`): title page, headings, numbered sections, page numbers, a table-of-contents field, highlighted `[ADD: ...]` gaps.

## Security fixes made during the port
- Admin/user tokens were `base64("id:time")` — anyone could forge an admin token. Now HS256 JWTs.
- Default admin credentials removed; admin comparison is constant-time and rate-limited.
- `/api/ai/getkey` handed your Gemini key to every user's browser; AI now goes through `/api/ai/ask` on the server (points are reserved first and refunded if the model fails).
- M-Pesa callback URL now carries a secret and is idempotent; underpayment is rejected.
- OTPs are stored as HMACs, limited to 5 wrong tries; throttling on login, register, reset, support, JuanAI.
- Email HTML is escaped (the old templates injected user text).
- **Paid PDFs**: `/download` now requires a completed purchase. ⚠️ **Preview is still open to everyone** (as before) and returns the whole file — decide if previews of paid items should be limited.

## Limits to know
- Files are stored in Workers KV: **max 24 MB per file** (the old server allowed 100/200 MB), whole-file streaming, and a new upload can take up to a minute to appear in other regions. For bigger files (APKs) create an R2 bucket, add it to `wrangler.jsonc` as binding `FILES`, and the limit becomes 60 MB with Range support.
- Left out of `public/` on purpose (dead/duplicate in the old repo): `xadmin*.html`, `dashboard/`, `login/`, `register/`, `verify/`, `public/js`, `public/server.js`, root `medbot.html`/`inddx.html`. **Your old zip also contained a real `.env`** (database, Gemini and mail credentials) — rotate all of them.

## Research Hub admin update
Admin panel → **Research Hub**: dashboard, cohort oversight, students, supervisors, projects, research areas, programmes, campuses, community suggestions, departments, healthcare facilities, feedback.

**Run before deploying** (once), or the Research Hub will not load:
```bash
npx wrangler d1 migrations apply medical --remote     # or paste migrations/0005_research_hub_admin.sql in the D1 console
npx wrangler d1 execute medical --remote --file scripts/seed-research-hub.sql   # optional starter lists
npx wrangler deploy
```
