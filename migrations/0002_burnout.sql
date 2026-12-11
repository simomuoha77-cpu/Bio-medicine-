-- Burnout & Wellbeing research module (Kajiado County Hospital study).
--
-- ANONYMITY BY DESIGN
--   * survey_responses has NO reference to survey_codes, users, IPs or devices.
--   * Access codes are stored only as salted hashes; "used" is a flag, not a link.
--   * Timestamps are coarsened to the week so a response can't be matched to
--     the moment a code was redeemed.

CREATE TABLE survey_codes (
  codeHash  TEXT PRIMARY KEY,
  isPilot   INTEGER NOT NULL DEFAULT 0,
  issuedOn  TEXT NOT NULL,          -- ISO week start (YYYY-MM-DD)
  expiresOn TEXT NOT NULL,          -- YYYY-MM-DD
  usedWeek  TEXT                    -- ISO week start, NULL until redeemed
);

CREATE TABLE survey_responses (
  _id             TEXT PRIMARY KEY,
  submittedWeek   TEXT NOT NULL,
  isPilot         INTEGER NOT NULL DEFAULT 0,
  instrumentVer   TEXT NOT NULL,

  -- profile (individual factors)
  cadre           TEXT NOT NULL,
  ageBand         TEXT NOT NULL,
  experienceBand  TEXT NOT NULL,
  hoursBand       TEXT NOT NULL,
  nightsBand      TEXT NOT NULL,

  -- computed scores
  exhaustion      REAL NOT NULL,    -- 0-4
  mentalDistance  REAL NOT NULL,    -- 0-4
  lowEfficacy     REAL NOT NULL,    -- 0-4 (reverse-scored efficacy)
  burnoutTotal    REAL NOT NULL,    -- 0-4
  who5            REAL NOT NULL,    -- 0-100
  demands         REAL NOT NULL,    -- 1-5
  resources       REAL NOT NULL,    -- 1-5
  copingActive    REAL NOT NULL,    -- 0-4
  copingAvoidant  REAL NOT NULL,    -- 0-4

  -- raw answers (item id -> number) for reliability analysis and re-scoring
  answers         TEXT NOT NULL,
  strategies      TEXT NOT NULL,
  suggestion      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_resp_pilot ON survey_responses(isPilot);
