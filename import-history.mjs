// Turns a CSV of view counts from your old platform into SQL for the history table.
//   node import-history.mjs history-example.csv > history.sql
//   npx wrangler d1 execute site-analytics --remote --file=history.sql
// The CSV needs a header row: path,title,topic,published,views,likes,comments
// Only path, title, plus views are required. Paths must match your new site's
// addresses exactly, such as /post/my-first-post/.
// Shannon Eldridge-Kuehn, December 26, 2026

import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node import-history.mjs your-history.csv > history.sql");
  process.exit(1);
}

// A small CSV reader that handles quoted fields with commas or doubled quotes inside
function rows(text) {
  const out = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) out.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) out.push(row);
  return out;
}

const [head, ...body] = rows(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const at = Object.fromEntries(head.map((name, i) => [name.trim().toLowerCase(), i]));
for (const need of ["path", "title", "views"]) {
  if (!(need in at)) {
    console.error(`The CSV needs a "${need}" column. Found: ${head.join(", ")}`);
    process.exit(1);
  }
}

const text = (v) => (v === undefined || v.trim() === "" ? "NULL" : `'${v.trim().replace(/'/g, "''")}'`);
const number = (v) => Math.max(0, Math.round(Number(String(v ?? "").replace(/,/g, ""))) || 0);

console.log("-- History imported by import-history.mjs. Safe to run again: rows are replaced, not added.");
let count = 0;
for (const r of body) {
  const path = (r[at.path] || "").trim();
  if (!path.startsWith("/")) {
    console.error(`Skipped a row whose path doesn't start with "/": ${path || "(empty)"}`);
    continue;
  }
  const get = (name) => (name in at ? r[at[name]] : undefined);
  console.log(
    `INSERT OR REPLACE INTO history (path, title, topic, published, views, likes, comments) VALUES (` +
      [text(path), text(get("title")), text(get("topic")), text(get("published")),
        number(get("views")), number(get("likes")), number(get("comments"))].join(", ") + ");",
  );
  count++;
}
console.error(`Wrote ${count} rows.`);
