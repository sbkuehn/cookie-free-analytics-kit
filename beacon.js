// Counts visits for a static site without cookies. Add to every page with:
//   <script src="/beacon.js" data-hosts="example.com www.example.com" defer></script>
// Reports go to /api/visit on the same site, where collect.js saves them.
// Shannon Eldridge-Kuehn, December 26, 2026
(function () {
  var me = document.currentScript;
  var hosts = ((me && me.dataset.hosts) || "").split(/\s+/).filter(Boolean);

  // Only count on the live domains, never on localhost, previews, or automated browsers
  var visit = (function () {
    if (hosts.indexOf(location.hostname) === -1 || navigator.webdriver) return null;
    try {
      // Open the site once with ?ignore-me to leave yourself out. ?count-me undoes that.
      if (/[?&]ignore-me\b/.test(location.search)) localStorage.setItem("ignore-me", "1");
      if (/[?&]count-me\b/.test(location.search)) localStorage.removeItem("ignore-me");
      if (localStorage.getItem("ignore-me")) return null;
    } catch (e) {}
    return window.crypto && crypto.randomUUID && navigator.sendBeacon ? crypto.randomUUID() : null;
  })();

  function report(kind, details) {
    if (visit) navigator.sendBeacon("/api/visit", JSON.stringify(Object.assign({ id: visit, kind: kind, path: location.pathname }, details)));
  }
  window.reportVisit = report;

  // Optional: total views. An empty element with data-views shows the count for the page it's on.
  // Add data-views-for="/post/my-first-post/" to show another page's count, such as on a post card.
  // Give data-views a number, such as data-views="100", to hide counts below that number.
  function show(line, views) {
    if (views >= (Number(line.dataset.views) || 0)) line.textContent = views.toLocaleString() + (views === 1 ? " view" : " views");
  }
  function counts(address, use) {
    // no-store skips any old count this browser saved earlier
    fetch(address, { cache: "no-store" })
      .then(function (answer) { return answer.ok ? answer.json() : null; })
      .then(function (found) { if (found) use(found); })
      .catch(function () {});
  }
  var line = document.querySelector("[data-views]:not([data-views-for])");
  if (line && window.fetch) {
    counts("/api/views?path=" + encodeURIComponent(location.pathname), function (total) { show(line, total.views); });
  }
  var cards = document.querySelectorAll("[data-views-for]");
  if (cards.length && window.fetch) {
    counts("/api/views-all", function (totals) {
      cards.forEach(function (card) { show(card, totals[card.dataset.viewsFor] || 0); });
    });
  }

  if (!visit) return;

  // A page marked data-missing (your 404 page) is saved as a missing page, not a view
  if (document.querySelector("[data-missing]")) return report("missing");

  // Posts carry data-minutes (estimated reading time) plus data-read on the text itself.
  // A post counts as read at 75% of the way down, after a quarter of its reading time.
  var post = document.querySelector("[data-minutes]");
  var text = post && (post.querySelector("[data-read]") || post);
  var enough = post ? Math.max(20, Math.min(180, Number(post.dataset.minutes) * 15)) : 0;
  var seconds = 0, sent = 0, percent = 0, finished = false, counted = false, lastActive = Date.now(), tick = Date.now();

  // Wait until the page is on screen, so tabs opened in the background don't count early
  function count() {
    if (counted || document.hidden) return;
    counted = true;
    lastActive = Date.now();
    report("view", { referrer: document.referrer, source: new URLSearchParams(location.search).get("utm_source") });
  }
  count();

  ["scroll", "pointermove", "pointerdown", "keydown", "touchstart"].forEach(function (type) {
    addEventListener(type, function () { lastActive = Date.now(); }, { passive: true });
  });

  setInterval(function () {
    // Stop the clock when the tab is hidden or nobody has touched anything for a minute
    var now = Date.now(), passed = Math.min(5, (now - tick) / 1000);
    tick = now;
    if (document.hidden || now - lastActive > 60000) return;
    seconds += passed;
    if (!text) return;
    var box = text.getBoundingClientRect();
    percent = Math.max(percent, Math.min(100, Math.round(((innerHeight - box.top) / box.height) * 100)));
    finished = finished || (percent >= 75 && seconds >= enough);
  }, 1000);

  // Running totals go out whenever the reader leaves or switches tabs
  function save() {
    if (!counted || seconds - sent < 0.5) return;
    sent = seconds;
    report("time", { seconds: Math.round(seconds), percent: percent, finished: finished });
  }
  document.addEventListener("visibilitychange", function () { document.hidden ? save() : count(); });
  addEventListener("pagehide", save);

  // Links that leave the site
  document.addEventListener("click", function (event) {
    var link = event.target.closest && event.target.closest("a[href^=http]");
    if (link && link.hostname !== location.hostname) report("link", { detail: link.hostname + link.pathname });
  });

  // Code copied from a block marked data-copy="language"
  document.addEventListener("copy", function (event) {
    var block = event.target.closest && event.target.closest("[data-copy]");
    if (block) report("copy", { detail: block.dataset.copy || "text" });
  });

  // Searches typed into a box with id="search"
  var box = document.getElementById("search"), timer, last = "";
  if (box) box.addEventListener("input", function (event) {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var words = event.target.value.trim();
      if (words.length > 2 && words !== last) report("search", { detail: (last = words) });
    }, 1500);
  });
})();
