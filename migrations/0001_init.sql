-- MASTER BIOMEDS — core schema (replaces the MongoDB collections).
-- Column names intentionally mirror the old Mongoose fields (including `_id`)
-- so the existing frontend keeps working without changes.

CREATE TABLE users (
  _id              TEXT PRIMARY KEY,
  username         TEXT NOT NULL,
  email            TEXT NOT NULL UNIQUE,
  password         TEXT NOT NULL,
  role             TEXT NOT NULL DEFAULT 'user',
  status           TEXT NOT NULL DEFAULT 'active',
  aiPoints         INTEGER NOT NULL DEFAULT 5,
  aiPointsResetAt  TEXT NOT NULL,
  aiUsageCount     INTEGER NOT NULL DEFAULT 0,
  purchasedPdfs    TEXT NOT NULL DEFAULT '[]',          -- JSON array of pdf ids
  resetOtp         TEXT,                                -- HMAC of the code, never the code itself
  resetOtpExpiry   TEXT,
  emailVerified    INTEGER NOT NULL DEFAULT 1,
  verifyOtp        TEXT,
  verifyOtpExpiry  TEXT,
  otpAttempts      INTEGER NOT NULL DEFAULT 0,
  createdAt        TEXT NOT NULL,
  lastLogin        TEXT NOT NULL
);

CREATE TABLE categories (
  _id        TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  pdfCount   INTEGER NOT NULL DEFAULT 0,
  createdAt  TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_categories_name ON categories(name);

CREATE TABLE pdfs (
  _id          TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL,                           -- categories._id
  subject      TEXT NOT NULL DEFAULT '',
  semester     TEXT NOT NULL DEFAULT '',
  department   TEXT NOT NULL DEFAULT '',
  access       TEXT NOT NULL DEFAULT 'public',
  price        REAL NOT NULL DEFAULT 0,
  fileId       TEXT,                                    -- R2 object key
  thumbnailId  TEXT,                                    -- R2 object key
  filename     TEXT NOT NULL DEFAULT '',
  originalName TEXT NOT NULL DEFAULT '',
  fileSize     INTEGER NOT NULL DEFAULT 0,
  fileType     TEXT NOT NULL DEFAULT 'pdf',
  thumbnail    TEXT NOT NULL DEFAULT '',
  downloads    INTEGER NOT NULL DEFAULT 0,
  views        INTEGER NOT NULL DEFAULT 0,
  uploadedBy   TEXT,
  uploadedAt   TEXT NOT NULL,
  updatedAt    TEXT NOT NULL
);
CREATE INDEX idx_pdfs_category ON pdfs(category);
CREATE INDEX idx_pdfs_uploaded ON pdfs(uploadedAt DESC);

CREATE TABLE activity_logs (
  _id       TEXT PRIMARY KEY,
  type      TEXT,
  message   TEXT,
  userId    TEXT,
  details   TEXT NOT NULL DEFAULT '{}',
  timestamp TEXT NOT NULL
);
CREATE INDEX idx_logs_ts ON activity_logs(timestamp DESC);
CREATE INDEX idx_logs_type ON activity_logs(type);

CREATE TABLE notifications (
  _id        TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  message    TEXT NOT NULL,
  type       TEXT NOT NULL DEFAULT 'announcement',
  sentBy     TEXT,
  recipients INTEGER NOT NULL DEFAULT 0,
  sentAt     TEXT NOT NULL
);
CREATE INDEX idx_notif_sent ON notifications(sentAt DESC);

CREATE TABLE ai_chats (
  _id       TEXT PRIMARY KEY,
  userId    TEXT NOT NULL,
  question  TEXT NOT NULL,
  answer    TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE INDEX idx_aichats_user ON ai_chats(userId, createdAt DESC);

CREATE TABLE settings (
  key       TEXT PRIMARY KEY,
  value     TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE payments (
  _id                TEXT PRIMARY KEY,
  userId             TEXT NOT NULL,
  pdfId              TEXT NOT NULL,
  pdfTitle           TEXT,
  amount             REAL NOT NULL,
  phone              TEXT NOT NULL,
  checkoutRequestId  TEXT,
  merchantRequestId  TEXT,
  status             TEXT NOT NULL DEFAULT 'pending',
  mpesaReceiptNumber TEXT NOT NULL DEFAULT '',
  createdAt          TEXT NOT NULL,
  completedAt        TEXT
);
CREATE INDEX idx_pay_user ON payments(userId, status);
CREATE UNIQUE INDEX idx_pay_checkout ON payments(checkoutRequestId);

CREATE TABLE schedules (
  _id         TEXT PRIMARY KEY,
  userId      TEXT NOT NULL,
  title       TEXT NOT NULL,
  day         TEXT NOT NULL,
  time        TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  completed   INTEGER NOT NULL DEFAULT 0,
  completedAt TEXT,
  createdAt   TEXT NOT NULL
);
CREATE INDEX idx_sched_user ON schedules(userId);

-- Fixed-window rate limiter (login, OTP, survey access codes ...)
CREATE TABLE rate_limits (
  key     TEXT PRIMARY KEY,
  count   INTEGER NOT NULL,
  resetAt INTEGER NOT NULL                              -- unix seconds
);

INSERT INTO categories (_id, name, department, createdAt) VALUES
  ('000000000000000000000001', 'Nursing',                'Nursing',     strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('000000000000000000000002', 'Biomedical Engineering', 'Biomedical',  strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('000000000000000000000003', 'Radiography',            'Radiography', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('000000000000000000000004', 'EMT',                    'EMT',         strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('000000000000000000000005', 'Clinical',               'Clinical',    strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('000000000000000000000006', 'Past Papers',            'Exams',       strftime('%Y-%m-%dT%H:%M:%fZ','now'));
