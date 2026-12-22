-- Money is counted in nano-dollars (1e-9 USD) so every sum is a whole number.
CREATE TABLE IF NOT EXISTS spend (key TEXT PRIMARY KEY, nanos INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS visits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS answers (key TEXT PRIMARY KEY, json TEXT NOT NULL, expires INTEGER NOT NULL);
-- One row per paid call. Never holds the question or anything about the visitor.
CREATE TABLE IF NOT EXISTS calls (at INTEGER NOT NULL, kind TEXT NOT NULL, tokens_in INTEGER, tokens_out INTEGER, nanos INTEGER, ms INTEGER, outcome TEXT NOT NULL);
