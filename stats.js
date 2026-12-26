// Private stats page for your site, served on its own address such as stats.example.com.
// Cloudflare Access sits in front and only lets you in. This Worker also checks the
// signed pass Access adds to every request, so nothing leaks if Access is ever
// switched off by mistake. Shannon Eldridge-Kuehn, December 26, 2026
//
// Settings (vars in wrangler.stats.jsonc):
//   SITE         your domain without www, so post links on the page point at your site
//   TIME_ZONE    the same time zone collect.js uses
//   TEAM_DOMAIN  your Access team domain, such as yourteam.cloudflareaccess.com
//   ACCESS_AUD   the Application Audience (AUD) tag of the Access application

import PAGE from "./stats.html";

let certs = { at: 0, keys: [] };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const who = await signedInAs(request, env, url);
    if (!who) return new Response("Not allowed", { status: 403, headers: { "Cache-Control": "no-store" } });

    if (url.pathname === "/api/summary") {
      // 0 means all time, since the first visit was counted
      const days = [0, 7, 30, 90, 365].includes(Number(url.searchParams.get("days")))
        ? Number(url.searchParams.get("days")) : 30;
      return Response.json(await summary(env, days), { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/") {
      return new Response(PAGE, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex",
          "Content-Security-Policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'",
        },
      });
    }
    return new Response("Not found", { status: 404 });
  },
};

// ---------- who is asking ----------

async function signedInAs(request, env, url) {
  // Local testing only: wrangler dev on localhost with DEV_SKIP_AUTH set
  if (env.DEV_SKIP_AUTH === "local-only" && url.hostname === "localhost") return "local";
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  try {
    const [head, body, sig] = token.split(".");
    const { kid, alg } = JSON.parse(text64(head));
    if (alg !== "RS256") return null;
    const key = (await accessKeys(env)).find((k) => k.kid === kid);
    if (!key) return null;
    const cryptoKey = await crypto.subtle.importKey("jwk", key, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, bytes64(sig), new TextEncoder().encode(`${head}.${body}`));
    if (!good) return null;
    const pass = JSON.parse(text64(body));
    const audiences = Array.isArray(pass.aud) ? pass.aud : [pass.aud];
    const now = Date.now() / 1000;
    if (!audiences.includes(env.ACCESS_AUD) || pass.exp < now || (pass.nbf && pass.nbf > now + 60) || pass.iss !== `https://${env.TEAM_DOMAIN}`) return null;
    return pass.email || "signed in";
  } catch {
    return null;
  }
}

async function accessKeys(env) {
  if (Date.now() - certs.at < 3600_000 && certs.keys.length) return certs.keys;
  const res = await fetch(`https://${env.TEAM_DOMAIN}/cdn-cgi/access/certs`);
  certs = { at: Date.now(), keys: (await res.json()).keys || [] };
  return certs.keys;
}

const bytes64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const text64 = (s) => new TextDecoder().decode(bytes64(s));

// ---------- the numbers ----------

function localDay(env, offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: env.TIME_ZONE || "UTC" }).format(d);
}

async function summary(env, days) {
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const end = localDay(env);
  const firstDay = (await q("SELECT MIN(day) AS d FROM views").first("d")) || end;
  // How far back the data goes decides whether "All time" is offered
  const span = Math.round((Date.parse(end) - Date.parse(firstDay)) / 86400_000) + 1;
  if (days === 0) days = span;
  const start = localDay(env, -(days - 1));
  const prevStart = localDay(env, -(2 * days - 1));
  const prevEnd = localDay(env, -days);

  const totals = `SELECT COUNT(DISTINCT session) AS visits, COUNT(DISTINCT visitor || day) AS visitors,
    COUNT(*) AS views, COALESCE(SUM(read_seconds), 0) AS seconds, COALESCE(SUM(finished), 0) AS finished,
    COALESCE(SUM(topic IS NOT NULL), 0) AS post_opens FROM views WHERE day BETWEEN ?1 AND ?2`;

  const results = await env.DB.batch([
    q(totals, start, end),
    q(totals, prevStart, prevEnd),
    q(`SELECT day, COUNT(DISTINCT session) AS visits, COUNT(*) AS views, COALESCE(SUM(read_seconds), 0) AS seconds
       FROM views WHERE day BETWEEN ?1 AND ?2 GROUP BY day ORDER BY day`, start, end),
    q(`SELECT path, title, topic, COUNT(*) AS opens, SUM(finished) AS finished,
       ROUND(AVG(read_seconds)) AS avg_seconds, ROUND(AVG(percent_read)) AS avg_percent
       FROM views WHERE day BETWEEN ?1 AND ?2 AND topic IS NOT NULL
       GROUP BY path ORDER BY opens DESC, finished DESC LIMIT 25`, start, end),
    q(`SELECT title, path, COUNT(*) AS views FROM views WHERE day BETWEEN ?1 AND ?2 AND topic IS NULL
       GROUP BY path ORDER BY views DESC LIMIT 10`, start, end),
    q(`SELECT COALESCE(source, referrer, 'direct or unknown') AS source, COUNT(*) AS visits
       FROM sessions WHERE day BETWEEN ?1 AND ?2 GROUP BY 1 ORDER BY visits DESC LIMIT 12`, start, end),
    q(`SELECT topic, COUNT(*) AS opens, SUM(finished) AS finished FROM views
       WHERE day BETWEEN ?1 AND ?2 AND topic IS NOT NULL GROUP BY topic ORDER BY opens DESC`, start, end),
    q(`SELECT device, COUNT(*) AS visits FROM sessions WHERE day BETWEEN ?1 AND ?2 GROUP BY device ORDER BY visits DESC`, start, end),
    q(`SELECT COALESCE(country, '??') AS country, COUNT(*) AS visits FROM sessions
       WHERE day BETWEEN ?1 AND ?2 GROUP BY 1 ORDER BY visits DESC LIMIT 10`, start, end),
    q(`SELECT kind, CASE WHEN kind = 'missing' THEN path ELSE detail END AS item, COUNT(*) AS times
       FROM actions WHERE day BETWEEN ?1 AND ?2 GROUP BY 1, 2 ORDER BY times DESC LIMIT 200`, start, end),
    q(`SELECT MAX(title) AS title, path, SUM(old_views) AS old_views, SUM(new_views) AS new_views,
       SUM(likes) AS likes, SUM(comments) AS comments FROM (
         SELECT path, title, views AS old_views, 0 AS new_views, likes, comments FROM history
         UNION ALL
         SELECT path, MAX(title), 0, COUNT(*), 0, 0 FROM views WHERE topic IS NOT NULL GROUP BY path
       ) GROUP BY path ORDER BY SUM(old_views) + SUM(new_views) DESC LIMIT 15`),
    q(`SELECT (SELECT COALESCE(SUM(views), 0) FROM history) AS old_views, (SELECT COUNT(*) FROM views) AS new_views,
       (SELECT MIN(day) FROM views) AS first_day`),
  ]);
  const rows = (i) => results[i].results;
  const actions = { search: [], link: [], copy: [], missing: [] };
  for (const a of rows(9)) if (actions[a.kind] && actions[a.kind].length < 12) actions[a.kind].push(a);

  return {
    site: env.SITE || null, days, span, firstDay, start, end, prevStart, prevEnd,
    now: rows(0)[0], before: rows(1)[0], daily: rows(2), posts: rows(3), pages: rows(4),
    sources: rows(5), topics: rows(6), devices: rows(7), countries: rows(8),
    actions, allTime: rows(10), lifetime: rows(11)[0],
  };
}
