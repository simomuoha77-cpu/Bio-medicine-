-- MASTER RESEARCH HUB: guided research-writing workspace.
CREATE TABLE research_projects (
  _id          TEXT PRIMARY KEY,
  userId       TEXT NOT NULL,
  path         TEXT NOT NULL DEFAULT 'topic',      -- discover | topic | document
  title        TEXT NOT NULL DEFAULT '',
  profile      TEXT NOT NULL DEFAULT '{}',         -- JSON: student profile
  topic        TEXT NOT NULL DEFAULT '{}',         -- JSON: { title, confirmed, objectives[] }
  deadline     TEXT,                               -- YYYY-MM-DD
  createdAt    TEXT NOT NULL,
  updatedAt    TEXT NOT NULL
);
CREATE INDEX idx_rp_user ON research_projects(userId, updatedAt DESC);

CREATE TABLE research_sections (
  projectId  TEXT NOT NULL,
  sectionId  TEXT NOT NULL,
  notes      TEXT NOT NULL DEFAULT '',
  draft      TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'empty',        -- empty | draft | complete
  words      INTEGER NOT NULL DEFAULT 0,
  updatedAt  TEXT NOT NULL,
  PRIMARY KEY (projectId, sectionId)
);

CREATE TABLE research_settings (
  userId    TEXT PRIMARY KEY,
  data      TEXT NOT NULL DEFAULT '{}',
  updatedAt TEXT NOT NULL
);

CREATE TABLE research_reminders (
  projectId  TEXT NOT NULL,
  offsetDays INTEGER NOT NULL,
  sentAt     TEXT NOT NULL,
  PRIMARY KEY (projectId, offsetDays)
);
