# Cookie Free Analytics Kit

Shannon Eldridge-Kuehn, December 26, 2026 (updated December 29, 2026)

Page views, reading time, plus a private stats page for a static site on Cloudflare Workers, with no cookies, no banner, plus no third-party tracker. This is the analytics setup behind my blog, [Wrong Roads Worth Taking](https://wrongroadsworthtaking.com), with my domain, database, plus Access settings swapped for placeholders you fill in.

The post that explains the whole site is [From Cloudy Musings to Wrong Roads Worth Taking](https://wrongroadsworthtaking.com/post/from-cloudy-musings-to-wrong-roads-worth-taking/). If you're starting from scratch, my guide to [connecting GitHub to Cloudflare](https://wrongroadsworthtaking.com/post/connecting-github-to-cloudflare-the-hugo-site-that-deploys-itself/) gets a Hugo site deploying itself first. This kit picks up from there.

## What you get

- **A small page script** (`beacon.js`) that reports which page someone opened, how long the page was actually in use, plus how far down they scrolled.
- **A collector** (`collect.js`) that runs in front of your site's static files, checks each report came from your own pages, filters out bots, then saves the visit to a [D1](https://developers.cloudflare.com/d1/) database.
- **A private stats page** (`stats.js` plus `stats.html`) on its own address, guarded by [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/). The Worker checks the signed pass Access attaches to every request too, so the page refuses everyone if Access is ever switched off by mistake.
- **An importer** (`import-history.mjs`) that brings view counts over from your old platform, so your all-time favorites still rank correctly after a move.

## How the privacy works

There are no cookies, plus nothing is stored in the browser except an optional "leave me out" flag. No IP addresses get saved. Each visitor gets an anonymous code made from a one-way hash of a random key, the IP address, plus the browser's user agent. The key changes every day, then yesterday's key gets deleted, so the database can count daily visitors without ever following someone from one day to the next.

Page titles come from your site build, never from the browser, so nobody can plant text in your stats. Search words, link addresses, plus code languages get trimmed to a short list of safe characters before they're saved.

## Files

| File | What it does |
|---|---|
| `beacon.js` | Page script. Copy into your site's `static/` folder. |
| `collect.js` | The Worker that saves visits. Your site's Worker runs this for `/api/*` only. |
| `schema.sql` | Creates the tables. Run once per database. |
| `wrangler.jsonc` | Example settings for your site's Worker. |
| `stats.js` | The stats page Worker. |
| `stats.html` | The stats page itself, bundled into `stats.js` when you deploy. |
| `wrangler.stats.jsonc` | Settings for the stats page Worker. |
| `hugo-index.json` | Hugo template that lists every page's title plus topic for the collector. |
| `hugo-snippet.html` | Hugo partial that loads `beacon.js` on live builds only. |
| `import-history.mjs` | Turns a CSV of old view counts into SQL for the `history` table. |
| `history-example.csv` | The CSV layout `import-history.mjs` expects. |

## Before you start

You need four things:

- **A static site deployed as a Cloudflare Worker** with [Static Assets](https://developers.cloudflare.com/workers/static-assets/), on a domain whose DNS lives on Cloudflare.
- **Node.js plus npm** on your computer. `node -v` should print a version number.
- **Wrangler signed in** to your Cloudflare account. Run `npx wrangler login` once.
- **Cloudflare Zero Trust turned on** for the stats page. The free plan covers up to 50 users, which is plenty for one person.

The examples use Hugo, but the collector works with any site generator that can write one JSON file (see Step 3).

## Step 1: Create the database

From your site's folder, create a D1 database:

```bash
npx wrangler d1 create site-analytics
```

Wrangler prints a block with a `database_id`. Copy that ID, since both Workers need the same one.

## Step 2: Create the tables

Copy `schema.sql` into your site's folder, then run:

```bash
npx wrangler d1 execute site-analytics --remote --file=schema.sql
```

The `--remote` flag sends the tables to the real database in Cloudflare. Without the flag, Wrangler only creates them in a local copy for testing. The file uses `IF NOT EXISTS` everywhere, so running the command twice does no harm.

## Step 3: Give the collector a list of your pages

The collector reads `/index.json` from your site to look up each page's title, so it never has to trust a title sent by a browser. The file maps each address to a title, plus a topic for posts:

```json
{
  "/": { "title": "Home" },
  "/about/": { "title": "About" },
  "/post/my-first-post/": { "title": "My First Post", "topic": "homelab" }
}
```

Pages with a topic count as posts in the stats. Pages without one show up under "Other pages."

**On Hugo,** copy `hugo-index.json` to `layouts/home.json` in your site. Then open `hugo.toml`, then add JSON to the home page's outputs:

```toml
[outputs]
  home = ["HTML", "RSS", "JSON"]
```

Run `npx hugo` once, then open `public/index.json` to check the list looks right. The template takes each post's topic from the first entry in its `topics` front matter, falling back to `tags`.

**On another generator,** have the build write the same shape of file to `/index.json`. Any address missing from the list simply isn't counted.

## Step 4: Add the page script

Copy `beacon.js` into your site's `static/` folder, so the build publishes the script at `/beacon.js`. Then load the script on every page.

**On Hugo,** copy `hugo-snippet.html` to `layouts/_partials/analytics.html`, then add this line just before `</body>` in your base template (usually `layouts/baseof.html`):

```go-html-template
{{ partial "analytics.html" . }}
```

The partial only adds the script to production builds, so `hugo server` previews never count. It reads your domain from `baseURL` in `hugo.toml`.

**On another generator,** add the tag yourself, listing every address your site answers on:

```html
<script src="/beacon.js" data-hosts="example.com www.example.com" defer></script>
```

The script stays quiet on any address not in `data-hosts`, which keeps local previews plus `workers.dev` addresses out of your numbers.

## Step 5: Mark up posts for reading time (optional, but worth doing)

The script can count views on any page with no extra markup. To measure reading, add a few attributes to your post template:

| Attribute | Where it goes | What it does |
|---|---|---|
| `data-minutes="7"` | The element wrapping the post, such as `<article>` | Estimated reading time. Hugo gives you `{{ .ReadingTime }}`. |
| `data-read` | The element holding the post's text | Scroll depth is measured against this element. |
| `data-missing` | Any element on your 404 page | Saves the address as a missing page instead of a view. |
| `data-views` | An empty element near the post title | Shows the total views for the page it's on. Set a number, such as `data-views="100"`, to hide counts below that number. |
| `data-views-for="/post/my-first-post/"` | An empty element on a post card | Shows the total views for the post at that address. |
| `data-copy="bash"` | A code block | Saves the language when someone copies code from the block. |
| `id="search"` | Your search box | Saves what people search for, after they stop typing. |

A post counts as read once someone gets 75% of the way down, plus spends at least a quarter of the estimated reading time on the page. The clock pauses while the tab is hidden, or after a minute with no scrolling, typing, or touching.

Here's how a Hugo post template might look:

```go-html-template
<article data-minutes="{{ .ReadingTime }}">
  <h1>{{ .Title }}</h1>
  <p class="meta"><span data-views></span></p>
  <div data-read>{{ .Content }}</div>
</article>
```

To show counts on your home page or post list, add an empty element to each card. The page script fetches every count in one request, no matter how many cards are on the page:

```go-html-template
<article class="card">
  <h3><a href="{{ .RelPermalink }}">{{ .Title }}</a></h3>
  <p class="meta"><span data-views-for="{{ .RelPermalink }}"></span></p>
</article>
```

View counts are never more than about a second old when a page loads. That timing lives in `KEEP` near the top of `collect.js`. Card counts read every saved view each time the second runs out, which adds up on a busy site. If your [D1 usage](https://developers.cloudflare.com/d1/platform/pricing/) climbs, raise `max-age=1` to something like `max-age=300` for five minutes.

Anyone can open `/api/views` or `/api/views-all` and see your view totals. Everything else stays behind the private stats page.

## Step 6: Add the collector to your site's Worker

Copy `collect.js` into your site's folder. Open your existing `wrangler.jsonc`, then merge in the settings from this kit's `wrangler.jsonc`:

- `"main": "collect.js"` points the Worker at the collector.
- Inside `assets`, `"binding": "ASSETS"` lets the collector read `/index.json`, while `"run_worker_first": ["/api/*"]` sends only `/api/*` through the collector. Every page still comes straight from Cloudflare's static files, so the counter never slows a page down.
- The `d1_databases` block connects the database. Paste the `database_id` from Step 1.
- Under `vars`, set `SITE` to your domain without `www`. Set `TIME_ZONE` to the zone your days should follow, such as `America/Chicago` or `Europe/London`. The default is UTC.

Keep your own `name`, `compatibility_date`, plus `routes`. The `name` has to match your Worker in the Cloudflare dashboard.

## Step 7: Deploy, then check a visit

Build the site, then deploy:

```bash
npm run build
npx wrangler deploy
```

If your site deploys through Workers Builds, commit plus push instead. Then open your live site in a normal browser window, read a post for a minute, then switch to another tab so the reading time goes out. Check the database:

```bash
npx wrangler d1 execute site-analytics --remote --command "SELECT day, path, title, read_seconds, percent_read FROM views ORDER BY at DESC LIMIT 5"
```

Your visit should be the top row. If the table is empty, check the troubleshooting table below.

**Leave yourself out.** Open your site once with `?ignore-me` at the end of the address, such as `https://example.com/?ignore-me`, in each browser you use. The script remembers the choice in that browser. `?count-me` turns counting back on.

## Step 8: Put the stats page behind Cloudflare Access

The stats page runs as a second Worker on its own address, such as `stats.example.com`. Set up Access first, so the address is never open to the world.

1. In the Cloudflare dashboard, go to **Zero Trust** > **Access controls** > **Applications**, then select **Create new application**.
2. Choose **Self-hosted and private**. Add a public hostname of `stats.example.com`, using your own domain.
3. Add a policy with the **Allow** action, then a rule for **Emails** listing only your email address. With the default one-time PIN login, Access emails you a code each time you sign in.
4. Save the application. Open it again with **Edit**, then copy the **Application Audience (AUD) Tag** from **Additional settings**.
5. Find your team domain, which ends in `.cloudflareaccess.com`. You'll see it under **Settings** in Zero Trust.

Now copy `stats.js`, `stats.html`, plus `wrangler.stats.jsonc` into your site's folder. Open `wrangler.stats.jsonc`, then fill in:

- `name`: any name for the stats Worker, such as `your-site-stats`.
- `routes`: your stats address.
- `database_id`: the same ID as Step 1.
- `SITE` plus `TIME_ZONE`: the same values as your site's Worker.
- `TEAM_DOMAIN`: your team domain, such as `yourteam.cloudflareaccess.com`, without `https://`.
- `ACCESS_AUD`: the AUD tag from step 4.

Deploy the stats Worker:

```bash
npx wrangler deploy --config wrangler.stats.jsonc
```

Open your stats address. Access asks for your email, sends a code, then shows the page. Anyone else gets Access's sign-in screen, plus the Worker answers `Not allowed` to any request without a valid pass.

If your site builds through Workers Builds, you can connect the stats Worker to the same repo as a second Worker. Use `npx wrangler deploy --config wrangler.stats.jsonc` as its deploy command, then set its build watch paths to `stats.js`, `stats.html`, plus `wrangler.stats.jsonc` so it only rebuilds when those files change.

## Step 9: Bring your old numbers along (optional)

If you moved from another platform, export each post's views into a CSV with this header row:

```text
path,title,topic,published,views,likes,comments
```

Only `path`, `title`, plus `views` are required. Each `path` must match the post's address on your new site exactly, slashes included. `history-example.csv` shows the layout. Then turn the CSV into SQL, then load the SQL:

```bash
node import-history.mjs your-history.csv > history.sql
npx wrangler d1 execute site-analytics --remote --file=history.sql
```

Running the import again replaces rows rather than adding to them, so you can fix the CSV then run both commands again. Imported views show up in the stats page's all-time table, plus in the `data-views` and `data-views-for` counts on your site.

## Try everything on your own computer first

You can run both Workers locally with a local copy of the database:

```bash
npm install
npx wrangler d1 execute site-analytics --local --file=schema.sql
npx wrangler dev
```

For the stats page, create a file named `.dev.vars` next to `wrangler.stats.jsonc` holding one line, `DEV_SKIP_AUTH=local-only`, then run:

```bash
npx wrangler dev --config wrangler.stats.jsonc --port 8788 --local-upstream localhost
```

Open <http://localhost:8788>. The sign-in check is skipped only when both the variable is set plus the address is `localhost`, so the setting can't open the live page. Keep `.dev.vars` out of Git; this kit's `.gitignore` already lists the file.

The page script ignores automated browsers, plus the collector ignores user agents that look like bots, so test visits need a normal browser window.

## Handy queries

Run any of these with `npx wrangler d1 execute site-analytics --remote --command "..."`:

```sql
-- Visits plus page views per day this week
SELECT day, COUNT(DISTINCT session) AS visits, COUNT(*) AS views FROM views
WHERE day >= date('now', '-7 days') GROUP BY day ORDER BY day;

-- Posts people finished reading
SELECT title, COUNT(*) AS opens, SUM(finished) AS finished FROM views
WHERE topic IS NOT NULL GROUP BY path ORDER BY finished DESC LIMIT 10;

-- Where visits came from
SELECT COALESCE(source, referrer, 'direct') AS source, COUNT(*) AS visits FROM sessions
GROUP BY 1 ORDER BY visits DESC LIMIT 10;

-- Missing pages people hit
SELECT path, COUNT(*) AS times FROM actions WHERE kind = 'missing' GROUP BY path ORDER BY times DESC;
```

## When something goes wrong

| What you see | What to check |
|---|---|
| No rows in `views` after a visit | Open the browser's developer tools, then the **Network** tab. Look for a request to `/api/visit`. If there's none, the page's address isn't listed in `data-hosts`, or you opened the site with `?ignore-me` in that browser. |
| `/api/visit` answers 204, but nothing saves | The collector drops reports it can't match. Check that `SITE` matches your domain, then check that `/index.json` loads plus lists the page you visited, slashes included. |
| `/api/visit` answers 404 | `run_worker_first` is missing from `assets`, so the request never reaches the collector. |
| `D1_ERROR: no such table: views` | The tables went into the local copy only. Run Step 2 again with `--remote`. |
| View counts look hours old | Copy the latest `collect.js` and `beacon.js` into your site, then deploy again. Earlier copies let Cloudflare's Browser Cache TTL keep old counts in the browser. |
| A card says "0 views" on a post people have read | The address in `data-views-for` has to match the post's address in `/index.json` exactly, slashes included. |
| Reading time stays at 0 | Reading time goes out when you leave the page or switch tabs. Wait a few seconds after switching, then check again. |
| The stats page says `Not allowed` after you sign in | `ACCESS_AUD` or `TEAM_DOMAIN` doesn't match the Access application. Copy both again, then redeploy the stats Worker. |
| Days look shifted by a few hours | `TIME_ZONE` is unset or different between the two Workers. Set the same zone in both. |

## License

MIT. Use the code however you like, plus change anything that doesn't fit your site.
