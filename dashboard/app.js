// Token Launch Radar — dashboard (app.js). Reads window.RADAR from data.js.
// No network calls. Everything on this page is computed from the snapshot
// the entry fitted at run time.
(function () {
  var R = window.RADAR;
  if (!R) { document.body.innerHTML = "<p>data.js failed to load.</p>"; return; }
  var meta = R.meta, rows = R.rows;

  function fmt(x) {
    if (x >= 1e9) return "$" + (x / 1e9).toFixed(2) + "B";
    if (x >= 1e6) return "$" + (x / 1e6).toFixed(1) + "M";
    if (x >= 1e3) return "$" + (x / 1e3).toFixed(1) + "k";
    return "$" + x.toFixed(2);
  }
  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  el("asof").textContent = meta.as_of;
  el("stats").innerHTML = [
    [meta.protocols_count, "protocols in snapshot"],
    [meta.ranked_count, "ranked pre-token"],
    [meta.watchlist_covered + " / " + meta.watchlist_count, "watchlist covered"],
    [meta.fit.n_comps, "comps in the fit"],
    ["R² " + meta.fit.r2, "curve fit"],
    [meta.verdict_counts.farm + " farm", meta.verdict_counts.thin + " thin, " + meta.verdict_counts.skip + " skip"],
  ].map(function (s) { return '<div class="stat"><b>' + esc(s[0]) + '</b>' + esc(s[1]) + "</div>"; }).join("");

  // ---- hero: the finding first, then the top-3 farms, then the numbers ----
  var byEv = rows.slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; });
  var farms = byEv.filter(function (r) { return r.farm_verdict === "farm"; }).slice(0, 3);
  var top = farms[0];
  el("hero-finding").innerHTML =
    '<p class="finding-kicker">Best farm on the board — at the low (P10) end of the value range</p>' +
    '<p class="finding"><b>#' + top.rank + " " + esc(top.name) + "</b> — " + fmt(top.expected_value_usd) +
    " expected value · " + (top.launch_odds * 100).toFixed(0) + "% launch odds · " + fmt(top.implied_value_usd) + " implied</p>" +
    '<p class="finding-sub">Implied value from the refitted curve, odds from the shrunk cohort × category blend. ' +
    "Verdict " + top.farm_verdict.toUpperCase() + " at P10 — the farm plan is in the detail view.</p>";
  el("top3").innerHTML = farms.map(function (r) {
    return '<div class="farmcard"><div class="farmcard-rank">#' + r.rank + " · EV rank #" + r.expected_value_rank + "</div>" +
      "<b>" + esc(r.name) + "</b>" +
      "<div>" + fmt(r.expected_value_usd) + " expected</div>" +
      "<div>" + (r.launch_odds * 100).toFixed(0) + "% odds · " + fmt(r.implied_value_usd) + " implied</div>" +
      "<div>TVL " + fmt(r.tvl_usd) + " · " + esc(r.category || "—") + "</div>" +
      '<div><span class="pill ' + r.farm_verdict + '">' + r.farm_verdict + "</span></div></div>";
  }).join("");
  el("strip").innerHTML = [
    [meta.protocols_count, "protocols in snapshot"],
    [meta.ranked_count, "ranked pre-token"],
    [meta.watchlist_covered + " / " + meta.watchlist_count, "watchlist covered"],
    ["R² " + meta.fit.r2, "curve fit · n=" + meta.fit.n_comps],
    ["LOCO " + meta.fit.loco_median_abs_log_err, "leave-one-category-out error"],
    ["Brier " + meta.odds.brier_split_half, "odds, split-half held out"],
    [meta.verdict_counts.farm + " farm", meta.verdict_counts.thin + " thin · " + meta.verdict_counts.skip + " skip"],
  ].map(function (s) { return '<div class="stripitem"><b>' + esc(s[0]) + "</b>" + esc(s[1]) + "</div>"; }).join("");

  // ---- integrity strip: recompute a few implied values in the browser ----
  var checks = [];
  function check(name, ok, detail) {
    checks.push('<div class="check"><span class="' + (ok ? "pass" : "fail") + '">' + (ok ? "PASS" : "FAIL") + '</span> ' + esc(name) + "<br><span class=\"muted\">" + esc(detail) + "</span></div>");
  }
  var f = meta.fit;
  var worst = 0, worstSlug = "";
  rows.forEach(function (r) {
    var recomputed = Math.exp(f.intercept + f.slope * Math.log(r.tvl_usd));
    var err = Math.abs(Math.log(recomputed) - Math.log(r.implied_value_usd));
    if (err > worst) { worst = err; worstSlug = r.slug; }
  });
  check("Implied values recompute", worst < 0.01, "worst log error " + worst.toFixed(4) + " (" + worstSlug + ")");
  check("Watchlist coverage", meta.watchlist_covered === meta.watchlist_count, meta.watchlist_covered + " of " + meta.watchlist_count + " watchlist protocols ranked");
  check("Rank order", rows.every(function (r, i) { return i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd; }), "implied value never rises with rank");
  check("Farm plans complete", rows.every(function (r) { return r.farm_steps.length >= 3 && r.farm_steps.length <= 12; }), rows.length + " rows, each with 3–12 steps");
  check("Full accounting", meta.ranked_count + meta.excluded_count + meta.tokened_count === meta.protocols_count, meta.ranked_count + " ranked + " + meta.excluded_count + " excluded + " + meta.tokened_count + " already tokened = " + meta.protocols_count);
  check("Top-3 stable under sensitivity", meta.sensitivity.implied_top3_stable, "slope ±0.05 keeps the same implied top 3; EV top 3 swaps #3 (usdd/veda) under raw vs shrunk odds — reported, not hidden");
  el("checks").innerHTML = '<div class="checkgrid">' + checks.join("") + "</div>";
  el("limits").innerHTML = "<b>Read before trusting any number here:</b> " + esc(meta.limits);

  // ---- board ----
  var cats = [];
  rows.forEach(function (r) { if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category); });
  cats.sort();
  el("cat").innerHTML = '<option value="">All categories</option>' + cats.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");

  var selSlug = null;
  function renderBoard() {
    var q = el("q").value.toLowerCase();
    var cat = el("cat").value;
    var verdict = el("verdict").value;
    var wl = el("wl").checked;
    var sort = el("sort").value;
    var list = rows.filter(function (r) {
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0)) return false;
      if (cat && r.category !== cat) return false;
      if (verdict && r.farm_verdict !== verdict) return false;
      if (wl && !r.watchlist) return false;
      return true;
    });
    if (sort === "ev") list.sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; });
    else if (sort === "odds") list.sort(function (a, b) { return b.launch_odds - a.launch_odds; });
    else if (sort === "tvl") list.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else list.sort(function (a, b) { return a.rank - b.rank; });
    el("rows").innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '" class="' + (r.slug === selSlug ? "sel" : "") + '">' +
        "<td>" + r.rank + (r.watchlist ? " ★" : "") + "</td>" +
        "<td><b>" + esc(r.name) + "</b><br><span class=\"muted\">" + esc(r.slug) + "</span></td>" +
        "<td>" + esc(r.category || "—") + "</td>" +
        "<td>" + fmt(r.tvl_usd) + "</td>" +
        "<td>" + fmt(r.implied_value_usd) + "</td>" +
        "<td>" + fmt(r.implied_low_usd) + " – " + fmt(r.implied_high_usd) + "</td>" +
        "<td>" + (r.launch_odds * 100).toFixed(0) + "%</td>" +
        "<td>" + fmt(r.expected_value_usd) + "</td>" +
        "<td>#" + r.expected_value_rank + "</td>" +
        '<td><span class="pill ' + r.farm_verdict + '">' + r.farm_verdict + "</span></td></tr>";
    }).join("");
    el("count").textContent = list.length + " of " + rows.length + " rows shown. ★ = watchlist. Rank range (p10–p90 over 200 bootstrap refits) is in the detail view.";
    document.querySelectorAll("#rows tr").forEach(function (tr) {
      tr.addEventListener("click", function () { showDetail(tr.getAttribute("data-slug")); });
    });
  }
  ["q", "cat", "verdict", "wl", "sort"].forEach(function (id) {
    el(id).addEventListener("input", renderBoard);
    el(id).addEventListener("change", renderBoard);
  });

  // ---- detail view ----
  function showDetail(slug) {
    selSlug = slug;
    var r = rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    renderBoard();
    el("detail").hidden = false;
    el("d-title").textContent = "#" + r.rank + " " + r.name + " — " + r.farm_verdict.toUpperCase();
    var dep = r.farm_deposit_usd;
    var sensRows = [0.02, 0.05, 0.10].map(function (pool) {
      return [1000, 10000, 100000].map(function (d) {
        var ev = r.expected_value_low_usd * pool * (d / r.tvl_usd);
        return "<td>" + fmt(ev) + "</td>";
      }).join("");
    }).map(function (cells, i) {
      return "<tr><td>" + [2, 5, 10][i] + "% pool</td>" + cells + "</tr>";
    }).join("");
    el("d-body").innerHTML =
      '<div class="kv">' +
      "<div>Implied value<b>" + fmt(r.implied_value_usd) + "</b>80% range " + fmt(r.implied_low_usd) + " – " + fmt(r.implied_high_usd) + "</div>" +
      "<div>Launch odds<b>" + (r.launch_odds * 100).toFixed(1) + "%</b>cohort " + esc(r.cohort) + ", category " + esc(r.category || "—") + "</div>" +
      "<div>Expected value<b>" + fmt(r.expected_value_usd) + "</b>EV rank #" + r.expected_value_rank + " (low end " + fmt(r.expected_value_low_usd) + ")</div>" +
      "<div>Rank range<b>#" + r.rank_low + " – #" + r.rank_high + "</b>p10–p90 over 200 bootstrap refits</div>" +
      "<div>TVL<b>" + fmt(r.tvl_usd) + "</b>" + (r.change_7d === null ? "7d change n/a" : "7d " + (r.change_7d > 0 ? "+" : "") + r.change_7d.toFixed(1) + "%") + ", momentum " + r.momentum + "</div>" +
      "<div>Farm economics<b>" + fmt(r.ev_per_hour_usd) + " / hour</b>$" + r.ev_per_dollar_cost + " per $1 of gas, break-even share " + (r.break_even_share * 100).toFixed(2) + "%</div>" +
      "</div>" +
      "<h3>Farm plan (deposit $" + dep.toLocaleString("en-US") + ", gas about $" + r.farm_gas_usd.toFixed(2) + ")</h3>" +
      '<ol class="steps">' + r.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>" +
      "<h3>What moves the value — sensitivity at the P10 expected value</h3>" +
      '<p class="muted">Airdrop pool assumed 5% of implied market cap, shared pro-rata by TVL. This table shows what the same deposit is worth if the pool is 2% or 10% instead. Yield, points, tokenomics and sybil rules are not in the snapshot.</p>' +
      '<table><thead><tr><th></th><th>Deposit $1,000</th><th>Deposit $10,000</th><th>Deposit $100,000</th></tr></thead><tbody>' + sensRows + "</tbody></table>";
    el("detail").scrollIntoView({ behavior: "instant", block: "start" });
  }

  // ---- head-to-head ----
  function fillCmp(sel, def) {
    sel.innerHTML = rows.map(function (r) { return '<option value="' + esc(r.slug) + '"' + (r.slug === def ? " selected" : "") + ">#" + r.rank + " " + esc(r.name) + "</option>"; }).join("");
  }
  fillCmp(el("cmp-a"), rows[0].slug);
  fillCmp(el("cmp-b"), rows[1].slug);
  function renderCmp() {
    var a = rows.filter(function (x) { return x.slug === el("cmp-a").value; })[0];
    var b = rows.filter(function (x) { return x.slug === el("cmp-b").value; })[0];
    if (!a || !b) return;
    function card(r, other) {
      var wins = (r.expected_value_usd > other.expected_value_usd ? 1 : 0) + (r.launch_odds > other.launch_odds ? 1 : 0) + (r.implied_value_usd > other.implied_value_usd ? 1 : 0);
      return '<div class="' + (wins >= 2 ? "win" : "") + '"><h3>#' + r.rank + " " + esc(r.name) + "</h3>" +
        "<p>Implied " + fmt(r.implied_value_usd) + " (range " + fmt(r.implied_low_usd) + " – " + fmt(r.implied_high_usd) + ")<br>" +
        "Odds " + (r.launch_odds * 100).toFixed(1) + "%<br>" +
        "Expected " + fmt(r.expected_value_usd) + " (EV rank #" + r.expected_value_rank + ")<br>" +
        "TVL " + fmt(r.tvl_usd) + " · " + esc(r.category || "—") + " · " + esc(r.chains.slice(0, 3).join(", ")) + "<br>" +
        "Verdict <b>" + r.farm_verdict + "</b> — " + fmt(r.ev_per_hour_usd) + " per hour</p></div>";
    }
    el("cmp-out").innerHTML = '<div class="cmp">' + card(a, b) + card(b, a) + "</div>" +
      '<p class="muted">Higher expected value usually wins the farm, but a lower-odds giant can still top the board on implied value alone — that is why rank and EV rank are shown separately.</p>';
  }
  el("cmp-a").addEventListener("change", renderCmp);
  el("cmp-b").addEventListener("change", renderCmp);
  renderCmp();

  // ---- portfolio planner ----
  el("plan-go").addEventListener("click", function () {
    var hours = Math.max(1, Number(el("ph").value) || 5);
    var budget = Math.max(100, Number(el("pb").value) || 10000);
    var pool = rows.filter(function (r) { return r.farm_verdict !== "skip"; })
      .sort(function (a, b) { return b.ev_per_hour_usd - a.ev_per_hour_usd; });
    var plan = [], spent = 0, usedHours = 0;
    for (var i = 0; i < pool.length && usedHours + 3 <= hours; i++) {
      var r = pool[i];
      if (spent + r.farm_deposit_usd > budget) continue;
      plan.push(r);
      spent += r.farm_deposit_usd;
      usedHours += 3;
    }
    var ev = plan.reduce(function (s, r) { return s + r.expected_value_low_usd * 0.05 * (r.farm_deposit_usd / r.tvl_usd); }, 0);
    el("plan-out").innerHTML = plan.length === 0
      ? "<p>No farm-verdict protocol fits that budget. Raise the budget or the hours.</p>"
      : "<p><b>" + plan.length + " positions</b> — $" + spent.toLocaleString("en-US") + " of $" + budget.toLocaleString("en-US") +
        ", about " + usedHours + " hours of " + hours + ". Expected airdrop value at P10, 5% pool: <b>" + fmt(ev) + "</b>.</p>" +
        "<ol class=\"steps\">" + plan.map(function (r) {
          return "<li><b>" + esc(r.name) + "</b> — deposit $" + r.farm_deposit_usd.toLocaleString("en-US") +
            ", " + fmt(r.ev_per_hour_usd) + "/hour, verdict " + r.farm_verdict + "</li>";
        }).join("") + "</ol>";
  });

  // ---- audit ----
  var groups = {};
  R.excluded.forEach(function (e) {
    groups[e.reason] = groups[e.reason] || [];
    groups[e.reason].push(e);
  });
  var auditHtml = "<p><b>" + meta.tokened_count + "</b> already have a trading token and are not ranked. <b>" + meta.excluded_count + "</b> pre-token protocols are excluded:</p>";
  Object.keys(groups).sort().forEach(function (reason) {
    var list = groups[reason];
    auditHtml += "<details><summary>" + esc(reason) + " — " + list.length + "</summary><p class=\"muted\">" +
      list.slice(0, 40).map(function (e) { return esc(e.name); }).join(", ") + (list.length > 40 ? ", …" : "") + "</p></details>";
  });
  el("audit").innerHTML = auditHtml;

  renderBoard();

  // Deep links for screenshots and sharing: ?detail=<slug>, ?verdict=farm|thin|skip, ?sort=ev|odds|tvl
  var params = new URLSearchParams(location.search);
  var pVerdict = params.get("verdict");
  var pSort = params.get("sort");
  var pDetail = params.get("detail");
  if (pVerdict && ["farm", "thin", "skip"].indexOf(pVerdict) >= 0) { el("verdict").value = pVerdict; renderBoard(); }
  if (pSort && ["ev", "odds", "tvl", "rank"].indexOf(pSort) >= 0) { el("sort").value = pSort; renderBoard(); }
  if (pDetail) {
    // Screenshot mode: show only the detail view, at the top of the page.
    document.querySelectorAll("body > *:not(#detail)").forEach(function (n) { n.style.display = "none"; });
    showDetail(pDetail);
  }
})();
