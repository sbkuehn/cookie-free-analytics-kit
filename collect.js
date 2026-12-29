// Saves page views plus reading time to your own D1 database. No cookies, and no IP
// addresses are stored. Pages are still served straight from Cloudflare's static assets;
// only requests to /api/* run this script. Shannon Eldridge-Kuehn, December 26, 2026
//
// Settings (vars in wrangler.jsonc):
//   SITE       your domain without www, such as example.com
//   TIME_ZONE  the time zone your days are counted in, such as America/Chicago

const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|fetch|curl|wget|python|axios|scrapy/i;
const ID = /^[0-9a-f-]{36}$/;
// What each action may save: letters, numbers, plus a few symbols, up to a set length
const ACTIONS = new Map([
  ["search", { drop: /[^a-z0-9 .+#_-]/g, length: 60 }],
  ["copy", { drop: /[^a-z0-9+#-]/g, length: 20 }],
  ["link", { drop: /[^a-z0-9./_-]/g, length: 120 }],
  ["missing", { drop: /./g, length: 0 }],
]);
// How long view counts are reused before the database is asked again. One second keeps them
// close to live. On a busy site, raise max-age (300 is five minutes) to read the database less.
const KEEP = { "Cache-Control": "public, max-age=1" };
let pages; // path -> title plus topic, read from /index.json in your site build

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/views") return countViews(request, env, ctx, url);
    if (url.pathname === "/api/views-all") return countAllViews(request, env, ctx, url);
    if (url.pathname !== "/api/visit") return env.ASSETS.fetch(request);
    if (request.method !== "POST") return reply(405);

    // Only count reports sent by your own pages, from real browsers
    const agent = request.headers.get("User-Agent") || "";
    if (!fromSite(request, env) || !agent || BOTS.test(agent)) return reply(204);

    let sent;
    try {
      const text = await request.text();
      if (text.length > 2000) return reply(413);
      sent = JSON.parse(text);
    } catch {
      return reply(400);
    }
    if (!sent || !ID.test(sent.id)) return reply(400);

    // Readers are often leaving as this arrives, so keep saving after they disconnect
    ctx.waitUntil(save(sent, request, env, url, agent));
    return reply(204);
  },
};

// Total views for one page: imported history plus views counted here, reused for as long as KEEP says
async function countViews(request, env, ctx, url) {
  if (request.method !== "GET") return reply(405);
  const path = url.searchParams.get("path") || "";
  await loadPages(env, url);
  if (!Object.hasOwn(pages, path)) return reply(404);

  const key = new Request(`${url.origin}/api/views?path=${encodeURIComponent(path)}`);
  const saved = await caches.default.match(key);
  if (saved) return fresh(saved);
  try {
    const views = await env.DB.prepare(
      `SELECT COALESCE((SELECT views FROM history WHERE path = ?1), 0)
            + (SELECT COUNT(*) FROM views WHERE path = ?1) AS views`,
    ).bind(path).first("views");
    const answer = Response.json({ views }, { headers: KEEP });
    ctx.waitUntil(caches.default.put(key, answer.clone()));
    return fresh(answer);
  } catch (error) {
    console.error("Views not counted:", error.message);
    return reply(503);
  }
}

// Total views for every page at once, for post cards on a home page or post list.
// Same numbers as /api/views, in one request.
async function countAllViews(request, env, ctx, url) {
  if (request.method !== "GET") return reply(405);
  const key = new Request(`${url.origin}/api/views-all`);
  const saved = await caches.default.match(key);
  if (saved) return fresh(saved);
  try {
    await loadPages(env, url);
    const { results } = await env.DB.prepare(
      `SELECT path, SUM(views) AS views FROM (
         SELECT path, views FROM history
         UNION ALL
         SELECT path, COUNT(*) FROM views GROUP BY path
       ) GROUP BY path`,
    ).all();
    const totals = {};
    for (const row of results) if (Object.hasOwn(pages, row.path)) totals[row.path] = row.views;
    const answer = Response.json(totals, { headers: KEEP });
    ctx.waitUntil(caches.default.put(key, answer.clone()));
    return fresh(answer);
  } catch (error) {
    console.error("Views not counted:", error.message);
    return reply(503);
  }
}

// Browsers never keep a count. Cloudflare can stretch a short max-age to your zone's Browser
// Cache TTL (four hours by default) on reused answers, so the header is replaced here.
function fresh(answer) {
  const copy = new Response(answer.body, answer);
  copy.headers.set("Cache-Control", "no-store");
  return copy;
}

async function loadPages(env, url) {
  pages ??= await (await env.ASSETS.fetch(new URL("/index.json", url))).json();
}

async function save(sent, request, env, url, agent) {
  try {
    if (sent.kind === "view") await saveView(sent, request, env, url, agent);
    else if (sent.kind === "time") await saveTime(sent, env);
    else await saveAction(sent, env);
  } catch (error) {
    console.error("Visit not saved:", error.message);
  }
}

const reply = (status) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

const ownHost = (host, env) => host === env.SITE || host === "www." + env.SITE;

function fromSite(request, env) {
  try {
    return ownHost(new URL(request.headers.get("Origin")).hostname, env);
  } catch {
    return false;
  }
}

async function saveView(sent, request, env, url, agent) {
  // Titles come from the site build, never from the browser, so nobody can plant text here
  await loadPages(env, url);
  const page = Object.hasOwn(pages, sent.path) ? pages[sent.path] : null;
  if (!page) return;

  const { day, now, gap } = clock(env);
  const ip = request.headers.get("CF-Connecting-IP") || "";
  // The IP address only goes into a one-way hash with today's random key, then gets dropped
  const visitor = await anonymous(`${await dailyKey(env, day)}|${ip}|${agent}`);
  const open = await env.DB.prepare(
    "SELECT session FROM views WHERE visitor = ? AND last_seen > ? ORDER BY last_seen DESC LIMIT 1",
  ).bind(visitor, gap).first("session");

  await env.DB.prepare(
    `INSERT OR IGNORE INTO views (id, day, at, last_seen, session, visitor, path, title, topic, referrer, source, country, device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    sent.id, day, now, now, open || sent.id, visitor, sent.path, page.title, page.topic || null,
    referrer(sent.referrer, env), clean(sent.source, /[^a-z0-9_.-]/g, 40),
    request.cf?.country || null, device(agent),
  ).run();
}

// The browser sends running totals, so a repeated or late report can't count twice
async function saveTime(sent, env) {
  const { now } = clock(env);
  await env.DB.prepare(
    `UPDATE views SET
       last_seen = ?1,
       read_seconds = MAX(read_seconds, MIN(?2, unixepoch(?1) - unixepoch(at) + 5)),
       percent_read = MAX(percent_read, ?3),
       finished = MAX(finished, ?4)
     WHERE id = ?5 AND at > datetime(?1, '-1 day')`,
  ).bind(now, whole(sent.seconds, 7200), whole(sent.percent, 100), sent.finished ? 1 : 0, sent.id).run();
}

async function saveAction(sent, env) {
  const rule = ACTIONS.get(sent.kind);
  if (!rule) return;
  const { day, now } = clock(env);
  await env.DB.prepare("INSERT INTO actions (day, at, view_id, kind, path, detail) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(day, now, sent.id, sent.kind, clean(sent.path, /[^a-z0-9./%_-]/g, 200) || "/", clean(sent.detail, rule.drop, rule.length)).run();
}

// A random key per day. Yesterday's key is deleted, so visitor codes can't be traced back.
async function dailyKey(env, day) {
  const read = () => env.DB.prepare("SELECT value FROM daily_key WHERE day = ?").bind(day).first("value");
  const saved = await read();
  if (saved) return saved;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM daily_key WHERE day < ?").bind(day),
    env.DB.prepare("INSERT OR IGNORE INTO daily_key (day, value) VALUES (?, ?)")
      .bind(day, crypto.randomUUID() + crypto.randomUUID()),
  ]);
  return read();
}

async function anonymous(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function clock(env) {
  const utc = (date) => date.toISOString().slice(0, 19).replace("T", " ");
  const date = new Date();
  return {
    now: utc(date),
    gap: utc(new Date(date - 30 * 60 * 1000)), // a visit ends after 30 quiet minutes
    day: new Intl.DateTimeFormat("en-CA", { timeZone: env.TIME_ZONE || "UTC" }).format(date),
  };
}

function referrer(value, env) {
  try {
    const host = new URL(value).hostname;
    return ownHost(host, env) ? null : clean(host, /[^a-z0-9.-]/g, 80);
  } catch {
    return null;
  }
}

const clean = (value, drop, length) =>
  String(value ?? "").toLowerCase().replace(drop, "").trim().slice(0, length) || null;

const whole = (value, most) => Math.max(0, Math.min(most, Math.round(Number(value)) || 0));

const device = (agent) =>
  /ipad|tablet|android(?!.*mobile)/i.test(agent) ? "tablet" : /mobi|iphone/i.test(agent) ? "mobile" : "desktop";
