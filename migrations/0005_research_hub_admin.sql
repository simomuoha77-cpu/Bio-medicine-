-- MASTER RESEARCH HUB admin: departments, areas, facilities, supervisors, community suggestions. Run ONCE.
ALTER TABLE research_programmes ADD COLUMN code TEXT NOT NULL DEFAULT '';
ALTER TABLE research_programmes ADD COLUMN level TEXT NOT NULL DEFAULT '';
ALTER TABLE research_programmes ADD COLUMN department TEXT NOT NULL DEFAULT '';
ALTER TABLE research_programmes ADD COLUMN campuses TEXT NOT NULL DEFAULT '';     -- comma separated; empty = all
ALTER TABLE research_programmes ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE research_campuses ADD COLUMN code TEXT NOT NULL DEFAULT '';
ALTER TABLE research_campuses ADD COLUMN county TEXT NOT NULL DEFAULT '';
ALTER TABLE research_campuses ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
CREATE TABLE research_departments (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, code TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL);
CREATE TABLE research_areas (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL);
CREATE TABLE research_facilities (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, level TEXT NOT NULL DEFAULT '', county TEXT NOT NULL DEFAULT '', subCounty TEXT NOT NULL DEFAULT '', equipment TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL);
CREATE TABLE research_supervisors (_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, email TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', createdAt TEXT NOT NULL);
CREATE TABLE research_community (_id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, status TEXT NOT NULL DEFAULT 'pending', verified INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, UNIQUE(kind, name));
CREATE TABLE research_community_votes (communityId TEXT NOT NULL, userId TEXT NOT NULL, PRIMARY KEY (communityId, userId));
