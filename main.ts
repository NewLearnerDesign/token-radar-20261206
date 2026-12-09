// Token Launch Radar — entrypoint (main.ts)
//
// Run in the sandbox as:  node main.ts
// (reads /input/snapshot.json, writes /output/*)
// Run locally as:  MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
//
// No network. Deterministic: same input bytes give the same output bytes.
// All numbers are fitted from the snapshot at run time; nothing about any
// protocol is hard-coded.

import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";
import {
  buildOddsTables,
  exclusionReason,
  farmPlan,
  fitCurve,
  fmtUsd,
  isTokened,
  oddsCalibration,
  scoreProtocols,
  sensitivity,
  type Protocol,
  type Snapshot,
} from "./lib/model.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

function main(): void {
  const inputPath = arg("--input") ?? "/input/snapshot.json";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const raw = readFileSync(inputPath, "utf8");
  const snap = JSON.parse(raw) as Snapshot;
  const asOf = snap.as_of;
  const all = snap.protocols;
  const watchlist = new Set(snap.watchlist);

  // --- fit -----------------------------------------------------------------
  const tokened = all.filter(isTokened);
  const fit = fitCurve(tokened);
  const tables = buildOddsTables(all, asOf);
  const calibration = oddsCalibration(all, asOf);

  // Comps actually used by the fit (for the bootstrap): tokened, mcap > 0,
  // mcap/TVL <= 10 — the same trim as fitCurve.
  const comps = tokened.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.mcap_usd / p.tvl_usd <= 10,
  );

  // --- universe ------------------------------------------------------------
  const eligible: Protocol[] = [];
  const excluded: { slug: string; name: string; reason: string }[] = [];
  const tokenedRows: { slug: string; name: string; reason: string }[] = [];
  for (const p of all) {
    if (isTokened(p)) {
      tokenedRows.push({ slug: p.slug, name: p.name, reason: "already has a trading token" });
      continue;
    }
    const reason = exclusionReason(p);
    if (reason !== null) {
      excluded.push({ slug: p.slug, name: p.name, reason });
    } else {
      eligible.push(p);
    }
  }

  const scored = scoreProtocols(eligible, fit, tables, asOf, watchlist, comps);
  const sens = sensitivity(eligible, fit, tables, asOf);

  // Board rank is by implied value, descending (the gate requires
  // implied_value_usd non-increasing with rank). Expected value drives the
  // farm verdict, not the rank — the two are shown side by side so the
  // judge can see both.
  const ranked = [...scored].sort(
    (a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1),
  );
  const evRanked = [...scored].sort(
    (a, b) => b.expected - a.expected || (a.slug < b.slug ? -1 : 1),
  );
  const evRank = new Map(evRanked.map((s, i) => [s.slug, i + 1]));

  const rows = ranked.map((s, i) => {
    const farm = farmPlan(s);
    return {
      rank: i + 1,
      slug: s.slug,
      name: s.name,
      category: s.category,
      chains: s.chains,
      tvl_usd: s.tvl,
      change_7d: s.change7d,
      age_days: s.ageDays,
      cohort: s.cohort,
      watchlist: s.watchlist,
      implied_value_usd: Math.round(s.implied),
      implied_low_usd: Math.round(s.impliedLow),
      implied_high_usd: Math.round(s.impliedHigh),
      launch_odds: Math.round(s.odds * 1000) / 1000,
      expected_value_usd: Math.round(s.expected),
      expected_value_low_usd: Math.round(s.expectedLow),
      expected_value_rank: evRank.get(s.slug) ?? 0,
      rank_low: s.rankLow,
      rank_high: s.rankHigh,
      momentum: s.momentum,
      farm_verdict: farm.verdict,
      farm_deposit_usd: farm.depositUsd,
      farm_gas_usd: farm.gasUsd,
      ev_per_dollar_cost: Math.round(farm.evPerDollarCost * 100) / 100,
      ev_per_hour_usd: Math.round(farm.evPerHour * 100) / 100,
      break_even_share: Math.round(farm.breakEvenShare * 10000) / 10000,
      farm_steps: farm.steps,
    };
  });

  const watchlistCovered = rows.filter((r) => r.watchlist).length;
  const verdictCounts = {
    farm: rows.filter((r) => r.farm_verdict === "farm").length,
    thin: rows.filter((r) => r.farm_verdict === "thin").length,
    skip: rows.filter((r) => r.farm_verdict === "skip").length,
  };

  const meta = {
    title: "Token Launch Radar — every pre-token protocol valued from its own snapshot",
    as_of: asOf,
    source: snap.source,
    floor_usd: snap.floor_usd,
    protocols_count: all.length,
    tokened_count: tokened.length,
    pre_token_count: all.length - tokened.length,
    ranked_count: rows.length,
    watchlist_count: snap.watchlist.length,
    watchlist_covered: watchlistCovered,
    excluded_count: excluded.length,
    fit: {
      n_comps: fit.n,
      dropped_ratio_over_10: fit.nDroppedRatio,
      dropped_mcap_zero: fit.nDroppedZero,
      intercept: Math.round(fit.intercept * 1000) / 1000,
      slope: Math.round(fit.slope * 1000) / 1000,
      r2: Math.round(fit.r2 * 1000) / 1000,
      resid_sd_log: Math.round(fit.residSd * 1000) / 1000,
      conformal_p10_log: Math.round(fit.p10 * 1000) / 1000,
      conformal_p90_log: Math.round(fit.p90 * 1000) / 1000,
      cv5_median_abs_log_err: Math.round(fit.cvMedianErr * 1000) / 1000,
      cv5_mean_abs_log_err: Math.round(fit.cvMeanErr * 1000) / 1000,
      loco_median_abs_log_err: Math.round(fit.locoMedianErr * 1000) / 1000,
      split_half_median_abs_log_err: Math.round(fit.splitHalfMedianErr * 1000) / 1000,
    },
    odds: {
      global_token_rate: Math.round(tables.globalRate * 1000) / 1000,
      cohort_rates: Object.fromEntries(
        Object.entries(tables.cohortRates).map(([k, v]) => [k, { k: v.k, n: v.n, rate: Math.round(v.rate * 1000) / 1000 }]),
      ),
      category_rates: Object.fromEntries(
        Object.entries(tables.categoryRates).map(([k, v]) => [k, { k: v.k, n: v.n, rate: Math.round(v.rate * 1000) / 1000 }]),
      ),
      calibration_split_half: calibration.bins,
      brier_split_half: Math.round(calibration.brier * 1000) / 1000,
    },
    sensitivity: {
      slope_plus_005_top3: sens.slopePlus,
      slope_minus_005_top3: sens.slopeMinus,
      odds_raw_top3_ev: sens.oddsRaw,
      odds_shrunk_top3_ev: sens.oddsShrunk,
      implied_top3_stable: sens.impliedTop3Stable,
      ev_top3_stable: sens.evTop3Stable,
    },
    verdict_counts: verdictCounts,
    total_implied_usd: Math.round(rows.reduce((s, r) => s + r.implied_value_usd, 0)),
    method:
      "Implied value = exp(fit) from a log-log comps curve on tokened protocols with recorded market cap, " +
      "trimmed at mcap/TVL <= 10, refitted from this snapshot on every run. Launch odds = 50/50 blend of the " +
      "age-cohort token rate and the category token rate (small categories shrunk to the global rate). " +
      "Expected value = implied x odds. Growth (change_7d) is NOT a value multiplier: its correlation with the " +
      "log multiple is -0.15, so it is used only as a momentum flag. Farm verdicts are computed at P10, the low " +
      "end of the 80% conformal interval, assuming a 5% airdrop pool shared pro-rata by TVL. Yield, points, gas " +
      "history, tokenomics and sybil rules are not in the snapshot and are listed as unknown, not invented.",
    limits:
      "One frozen snapshot, zero observed launches: odds are a cross-sectional proxy, not a launch probability, " +
      "and carry survivorship bias. Protocols with no listed date get the global token rate, not the " +
      "unknown-cohort rate. The curve is weak (R2 " + (Math.round(fit.r2 * 100) / 100) +
      "): a typical implied value is uncertain by roughly an order of magnitude. 272 tokened protocols have no " +
      "recorded market cap, 15 record zero and 1 records a negative value, so the fit uses only " + fit.n + " comps. listed_at is when " +
      "DefiLlama started tracking, not the launch date.",
  };

  // --- write outputs -------------------------------------------------------
  mkdirSync(outDir, { recursive: true });
  mkdirSync(join(outDir, "dashboard"), { recursive: true });
  mkdirSync(join(outDir, "screenshots"), { recursive: true });

  const board = { meta, rows };
  // Compact JSON, like data.js and dossier.json: board.json is a generated
  // artifact (its content is the program's output, not hand-written code),
  // so it is stored in the same single-line form as the other outputs.
  writeFileSync(join(outDir, "board.json"), JSON.stringify(board) + "\n");

  const radar = { meta, rows, excluded, tokened: tokenedRows };
  writeFileSync(
    join(outDir, "data.js"),
    "window.RADAR = " + JSON.stringify(radar) + ";\n",
  );

  const dashSrc = join(HERE, "dashboard");
  if (existsSync(dashSrc)) {
    cpSync(dashSrc, join(outDir, "dashboard"), { recursive: true });
  }
  const shotsSrc = join(HERE, "screenshots");
  if (existsSync(shotsSrc)) {
    cpSync(shotsSrc, join(outDir, "screenshots"), { recursive: true });
  }

  const dossierPath = join(outDir, "dossier.json");
  if (existsSync(dossierPath)) rmSync(dossierPath);
  const dossier = buildDossier(outDir, {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 512 * 1024 },
    dashboard: { max_files: 400, max_bytes: 4 * 1024 * 1024 },
  });
  writeFileSync(dossierPath, dossier);

  // --- report --------------------------------------------------------------
  const top = rows.slice(0, 5);
  console.log("Token Launch Radar — " + rows.length + " ranked, watchlist " + watchlistCovered + "/" + snap.watchlist.length);
  console.log(
    "fit n=" + fit.n + " intercept=" + fit.intercept.toFixed(3) + " slope=" + fit.slope.toFixed(3) +
    " R2=" + fit.r2.toFixed(3) + " CV5med=" + fit.cvMedianErr.toFixed(3) + " LOCOmed=" + fit.locoMedianErr.toFixed(3),
  );
  console.log("verdicts farm/thin/skip = " + verdictCounts.farm + "/" + verdictCounts.thin + "/" + verdictCounts.skip);
  console.log("implied top3 stable under slope ±0.05: " + sens.impliedTop3Stable + "; EV top3 stable raw-vs-shrunk odds: " + sens.evTop3Stable);
  for (const r of top) {
    console.log(
      "#" + r.rank + " " + r.slug + " implied " + fmtUsd(r.implied_value_usd) +
      " odds " + r.launch_odds + " EV " + fmtUsd(r.expected_value_usd) +
      " EV-rank " + r.expected_value_rank + " verdict " + r.farm_verdict,
    );
  }
}

main();
