-- Tables for cookie-free-analytics-kit. Apply once with:
--   npx wrangler d1 execute site-analytics --remote --file=schema.sql
-- Shannon Eldridge-Kuehn, December 26, 2026

-- One row is one page opened by one reader
CREATE TABLE IF NOT EXISTS views (
  id           TEXT PRIMARY KEY,
  day          TEXT NOT NULL,               -- date in your TIME_ZONE, such as 2026-12-26
  at           TEXT NOT NULL,               -- start time in UTC
  last_seen    TEXT NOT NULL,               -- last time this page reported in, UTC
  session      TEXT NOT NULL,               -- one visit: pages opened with no gap over 30 minutes
  visitor      TEXT NOT NULL,               -- anonymous code that changes every day
  path         TEXT NOT NULL,
  title        TEXT NOT NULL,
  topic        TEXT,                        -- set for posts only, from index.json
  referrer     TEXT,                        -- site that sent them, such as www.google.com
  source       TEXT,                        -- utm_source from a link you shared
  country      TEXT,
  device       TEXT NOT NULL,               -- desktop, mobile, or tablet
  read_seconds INTEGER NOT NULL DEFAULT 0,  -- time the page was on screen and in use
  percent_read INTEGER NOT NULL DEFAULT 0,  -- how far down the post they got
  finished     INTEGER NOT NULL DEFAULT 0   -- 1 when a post was really read, not just opened
);
CREATE INDEX IF NOT EXISTS views_by_day ON views (day);
CREATE INDEX IF NOT EXISTS views_by_visitor ON views (visitor, last_seen);
CREATE INDEX IF NOT EXISTS views_by_path ON views (path);

-- Smaller things readers do: search, copy code, click a link out, hit a missing page
CREATE TABLE IF NOT EXISTS actions (
  day     TEXT NOT NULL,
  at      TEXT NOT NULL,
  view_id TEXT NOT NULL,                    -- matches views.id, except for missing pages
  kind    TEXT NOT NULL,                    -- search, copy, link, or missing
  path    TEXT NOT NULL,                    -- page they were on
  detail  TEXT                              -- search words, code language, or link address
);
CREATE INDEX IF NOT EXISTS actions_by_day ON actions (day);

-- Random value behind the visitor codes. Old days are deleted, so codes can't be traced back.
CREATE TABLE IF NOT EXISTS daily_key (day TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Optional totals carried over from your old platform (Wix, WordPress, Medium).
-- Fill it with import-history.mjs, or leave it empty.
CREATE TABLE IF NOT EXISTS history (
  path      TEXT PRIMARY KEY,
  title     TEXT NOT NULL,
  topic     TEXT,
  published TEXT,
  views     INTEGER NOT NULL DEFAULT 0,
  likes     INTEGER NOT NULL DEFAULT 0,
  comments  INTEGER NOT NULL DEFAULT 0
);

-- One row per visit, worked out from "views" whenever it is asked for
CREATE VIEW IF NOT EXISTS sessions AS
SELECT session,
       MIN(day)               AS day,
       MIN(at)                AS started,
       MAX(visitor)           AS visitor,
       COUNT(*)               AS pages,
       SUM(read_seconds)      AS seconds,
       SUM(finished)          AS posts_read,
       MAX(CASE WHEN id = session THEN path END)     AS landed_on,
       MAX(CASE WHEN id = session THEN referrer END) AS referrer,
       MAX(CASE WHEN id = session THEN source END)   AS source,
       MAX(country)           AS country,
       MAX(device)            AS device
FROM views
GROUP BY session;
