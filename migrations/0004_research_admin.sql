-- MASTER RESEARCH HUB — admin-managed reference lists and student feedback.
CREATE TABLE research_programmes (
  _id       TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_programmes_name ON research_programmes(name);

CREATE TABLE research_campuses (
  _id       TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  location  TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_campuses_name ON research_campuses(name);

CREATE TABLE research_suggestions (
  _id       TEXT PRIMARY KEY,
  userId    TEXT NOT NULL,
  message   TEXT NOT NULL,
  status    TEXT NOT NULL DEFAULT 'new',   -- new | reviewed
  createdAt TEXT NOT NULL
);
CREATE INDEX idx_suggestions_status ON research_suggestions(status, createdAt DESC);
