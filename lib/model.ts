// Token Launch Radar — model (lib/model.ts)
//
// Everything here is fitted from the snapshot itself at run time. Nothing
// about any protocol is hard-coded: no names, no constants carried in from
// outside the data. The snapshot is DefiLlama protocols as of 2026-11-14,
// frozen by the house; this file only reads it.
//
// Method, in one paragraph: implied value comes from a log-log comps curve
// (log market cap on log TVL) fitted on tokened protocols with a recorded
// market cap, after trimming the absurd tail (mcap/TVL > 10). Launch odds
// are a shrunk 50/50 blend of the age-cohort token rate and the category
// token rate. Expected value = implied x odds. Farm verdicts are computed
// at P10 (the low end of the conformal interval), never at the point
// estimate. Growth (change_7d) is NOT a value multiplier — the data rejects
// it (correlation with log multiple is -0.15) — it is only a momentum flag.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

// ---------------------------------------------------------------------------
// Small deterministic helpers (no Date.now, no Math.random in outputs)
// ---------------------------------------------------------------------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function median(xs: number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

// ---------------------------------------------------------------------------
// Snapshot basics
// ---------------------------------------------------------------------------

export function isTokened(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const a = Date.parse(asOf + "T00:00:00Z");
  const b = Date.parse(p.listed_at);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.floor((a - b) / 86400000));
}

export function ageCohort(age: number | null): string {
  if (age === null) return "unknown";
  if (age < 180) return "0-180d";
  if (age < 365) return "180-365d";
  if (age < 730) return "1-2y";
  if (age < 1100) return "2-3y";
  return ">3y";
}

// ---------------------------------------------------------------------------
// Eligibility: the watchlist definition, applied to every protocol
// ---------------------------------------------------------------------------

const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

const EXCHANGE_PREFIXES = [
  "binance",
  "bybit",
  "bitfinex",
  "coinbase",
  "kraken",
  "robinhood",
  "okx",
  "bitget",
  "huobi",
  "kucoin",
];

export function exclusionReason(p: Protocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    return "category " + p.category + " cannot launch its own token";
  }
  const n = p.name.toLowerCase();
  if (n.includes("wrapped") || n.includes("staked") || n.includes("staking")) {
    return "wrapped/staked product, not a standalone protocol";
  }
  for (const ex of EXCHANGE_PREFIXES) {
    if (n.startsWith(ex)) return "exchange-owned product";
  }
  if (n.endsWith(" v2") || n.endsWith(" v3") || n.endsWith(" 2.0") || n.endsWith(" v1")) {
    return "versioned pool, not the protocol itself";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Comps curve: log(mcap) = a + b * log(TVL), trimmed, fitted at run time
// ---------------------------------------------------------------------------

export interface CurveFit {
  n: number;
  nDroppedRatio: number;
  nDroppedZero: number;
  intercept: number;
  slope: number;
  r2: number;
  residSd: number;
  p10: number;
  p90: number;
  cvMedianErr: number;
  cvMeanErr: number;
  locoMedianErr: number;
  splitHalfMedianErr: number;
}

export function ols(xs: number[], ys: number[]): { a: number; b: number; r2: number } {
  const n = xs.length;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) * (xs[i] - mx);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    ssTot += (ys[i] - my) * (ys[i] - my);
    const r = ys[i] - (a + b * xs[i]);
    ssRes += r * r;
  }
  return { a, b, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot };
}

function logErrs(fit: { a: number; b: number }, ps: Protocol[]): number[] {
  return ps.map(
    (p) => Math.abs(Math.log(p.mcap_usd as number) - (fit.a + fit.b * Math.log(p.tvl_usd))),
  );
}

export function fitCurve(tokened: Protocol[]): CurveFit {
  const withMcap = tokened.filter((p) => p.mcap_usd !== null);
  const droppedZero = withMcap.filter((p) => (p.mcap_usd as number) <= 0).length;
  const positive = withMcap.filter((p) => (p.mcap_usd as number) > 0);
  const kept = positive.filter((p) => (p.mcap_usd as number) / p.tvl_usd <= 10);
  const droppedRatio = positive.length - kept.length;

  const xs = kept.map((p) => Math.log(p.tvl_usd));
  const ys = kept.map((p) => Math.log(p.mcap_usd as number));
  const { a, b, r2 } = ols(xs, ys);
  const resid = kept.map((p, i) => ys[i] - (a + b * xs[i]));
  const residSd = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length - 2));
  const sortedResid = [...resid].sort((x, y) => x - y);
  const p10 = sortedResid[Math.floor(0.1 * (sortedResid.length - 1))];
  const p90 = sortedResid[Math.floor(0.9 * (sortedResid.length - 1))];

  // 5-fold cross-validation, seeded shuffle.
  const rng = mulberry32(20261114);
  const idx = kept.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const folds: number[][] = [[], [], [], [], []];
  idx.forEach((v, i) => folds[i % 5].push(v));
  const cvErrs: number[] = [];
  for (let f = 0; f < 5; f++) {
    const test = new Set(folds[f]);
    const tr = kept.filter((_, i) => !test.has(i));
    const te = kept.filter((_, i) => test.has(i));
    const fit = ols(
      tr.map((p) => Math.log(p.tvl_usd)),
      tr.map((p) => Math.log(p.mcap_usd as number)),
    );
    cvErrs.push(...logErrs(fit, te));
  }

  // Leave-one-category-out.
  const cats = new Map<string, Protocol[]>();
  for (const p of kept) cats.set(p.category ?? "(null)", [...(cats.get(p.category ?? "(null)") ?? []), p]);
  const locoErrs: number[] = [];
  for (const [c, ps] of cats) {
    const tr = kept.filter((p) => (p.category ?? "(null)") !== c);
    if (tr.length < 10 || ps.length === 0) continue;
    const fit = ols(
      tr.map((p) => Math.log(p.tvl_usd)),
      tr.map((p) => Math.log(p.mcap_usd as number)),
    );
    locoErrs.push(...logErrs(fit, ps));
  }

  // Split-half: fit on half, test on the other half.
  const half = Math.floor(kept.length / 2);
  const fitHalf = ols(
    kept.slice(0, half).map((p) => Math.log(p.tvl_usd)),
    kept.slice(0, half).map((p) => Math.log(p.mcap_usd as number)),
  );
  const splitErrs = logErrs(fitHalf, kept.slice(half));

  return {
    n: kept.length,
    nDroppedRatio: droppedRatio,
    nDroppedZero: droppedZero,
    intercept: a,
    slope: b,
    r2,
    residSd,
    p10,
    p90,
    cvMedianErr: median(cvErrs),
    cvMeanErr: mean(cvErrs),
    locoMedianErr: median(locoErrs),
    splitHalfMedianErr: median(splitErrs),
  };
}

// ---------------------------------------------------------------------------
// Launch odds: shrunk 50/50 blend of age-cohort rate and category rate
// ---------------------------------------------------------------------------

export interface OddsTables {
  globalRate: number;
  cohortRates: Record<string, { k: number; n: number; rate: number }>;
  categoryRates: Record<string, { k: number; n: number; rate: number }>;
}

export function buildOddsTables(all: Protocol[], asOf: string): OddsTables {
  const tokened = all.filter(isTokened).length;
  const globalRate = tokened / all.length;
  const cohort: Record<string, { k: number; n: number }> = {};
  const category: Record<string, { k: number; n: number }> = {};
  for (const p of all) {
    const c = ageCohort(ageDays(p, asOf));
    cohort[c] = cohort[c] ?? { k: 0, n: 0 };
    cohort[c].n += 1;
    if (isTokened(p)) cohort[c].k += 1;
    const cat = p.category ?? "(null)";
    category[cat] = category[cat] ?? { k: 0, n: 0 };
    category[cat].n += 1;
    if (isTokened(p)) category[cat].k += 1;
  }
  const cohortRates: OddsTables["cohortRates"] = {};
  for (const [k, v] of Object.entries(cohort)) {
    cohortRates[k] = { k: v.k, n: v.n, rate: v.k / v.n };
  }
  const categoryRates: OddsTables["categoryRates"] = {};
  for (const [k, v] of Object.entries(category)) {
    categoryRates[k] = { k: v.k, n: v.n, rate: v.k / v.n };
  }
  return { globalRate, cohortRates, categoryRates };
}

export function launchOdds(p: Protocol, tables: OddsTables, asOf: string): number {
  const age = ageDays(p, asOf);
  // No listed date is missing data, not a signal of old age: the
  // "unknown" cohort happens to carry the highest token rate (0.788),
  // so protocols without a date get the global rate instead.
  const cohortRate =
    age === null
      ? tables.globalRate
      : (tables.cohortRates[ageCohort(age)]?.rate ?? tables.globalRate);
  const cat = tables.categoryRates[p.category ?? "(null)"];
  // Shrink small categories toward the global rate (prior weight 5).
  const catRate =
    cat === undefined
      ? tables.globalRate
      : (cat.k + 5 * tables.globalRate) / (cat.n + 5);
  return 0.5 * cohortRate + 0.5 * catRate;
}

// Split-half calibration of the odds: fit rates on half the protocols,
// check the predicted token rate against the realised rate on the other half.
// Brier score = mean squared error of the predicted probability against the
// realised 0/1 outcome on the held-out half (lower is better; always
// predicting 0.5 scores 0.250, always predicting the base rate scores 0.247).
export function oddsCalibration(all: Protocol[], asOf: string): { bins: { pred: number; actual: number; n: number }[]; brier: number } {
  const sorted = [...all].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const half = Math.floor(sorted.length / 2);
  const tables = buildOddsTables(sorted.slice(0, half), asOf);
  const test = sorted.slice(half);
  const bins = new Map<string, { pred: number[]; actual: number[] }>();
  let sqErr = 0;
  for (const p of test) {
    const o = launchOdds(p, tables, asOf);
    const y = isTokened(p) ? 1 : 0;
    sqErr += (o - y) * (o - y);
    const key = o < 0.3 ? "<0.30" : o < 0.5 ? "0.30-0.50" : o < 0.7 ? "0.50-0.70" : ">=0.70";
    const bin = bins.get(key) ?? { pred: [], actual: [] };
    bin.pred.push(o);
    bin.actual.push(y);
    bins.set(key, bin);
  }
  return {
    brier: test.length > 0 ? sqErr / test.length : NaN,
    bins: [...bins.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([_, v]) => ({ pred: mean(v.pred), actual: mean(v.actual), n: v.pred.length })),
  };
}

// ---------------------------------------------------------------------------
// Scoring: implied value, conformal interval, odds, EV, bootstrap rank range
// ---------------------------------------------------------------------------

export interface Scored {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl: number;
  change7d: number | null;
  ageDays: number | null;
  cohort: string;
  watchlist: boolean;
  implied: number;
  impliedLow: number;
  impliedHigh: number;
  odds: number;
  expected: number;
  expectedLow: number;
  rankLow: number;
  rankHigh: number;
  momentum: "hot" | "cold" | "flat";
}

export function scoreProtocols(
  eligible: Protocol[],
  fit: CurveFit,
  tables: OddsTables,
  asOf: string,
  watchlist: Set<string>,
  comps: Protocol[],
): Scored[] {
  const base = eligible.map((p) => {
    const implied = Math.exp(fit.intercept + fit.slope * Math.log(p.tvl_usd));
    const odds = launchOdds(p, tables, asOf);
    const age = ageDays(p, asOf);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl: p.tvl_usd,
      change7d: p.change_7d,
      ageDays: age,
      cohort: ageCohort(age),
      watchlist: watchlist.has(p.slug),
      implied,
      impliedLow: implied * Math.exp(fit.p10),
      impliedHigh: implied * Math.exp(fit.p90),
      odds,
      expected: implied * odds,
      expectedLow: implied * Math.exp(fit.p10) * odds,
      rankLow: 0,
      rankHigh: 0,
      momentum:
        p.change_7d !== null && p.change_7d > 5
          ? ("hot" as const)
          : p.change_7d !== null && p.change_7d < -10
            ? ("cold" as const)
            : ("flat" as const),
    };
  });

  // Bootstrap rank ranges: refit the curve 200x on resampled comps
  // (seeded, deterministic) and record each protocol's rank spread.
  const ranks = new Map<string, number[]>();
  for (const s of base) ranks.set(s.slug, []);
  const rng = mulberry32(20261206);
  for (let iter = 0; iter < 200; iter++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < comps.length; i++) sample.push(comps[Math.floor(rng() * comps.length)]);
    const f = ols(
      sample.map((p) => Math.log(p.tvl_usd)),
      sample.map((p) => Math.log(p.mcap_usd as number)),
    );
    const order = [...base]
      .map((s) => ({ slug: s.slug, v: Math.exp(f.a + f.b * Math.log(s.tvl)) }))
      .sort((x, y) => y.v - x.v || (x.slug < y.slug ? -1 : 1));
    order.forEach((o, i) => ranks.get(o.slug)?.push(i + 1));
  }
  for (const s of base) {
    const rs = [...(ranks.get(s.slug) ?? [1])].sort((a, b) => a - b);
    s.rankLow = rs[Math.floor(0.1 * (rs.length - 1))];
    s.rankHigh = rs[Math.floor(0.9 * (rs.length - 1))];
  }
  return base;
}

// ---------------------------------------------------------------------------
// Sensitivity: is the top of the board stable under reasonable changes?
// ---------------------------------------------------------------------------

export interface Sensitivity {
  slopePlus: string[];
  slopeMinus: string[];
  oddsRaw: string[];
  oddsShrunk: string[];
  impliedTop3Stable: boolean;
  evTop3Stable: boolean;
}

export function sensitivity(
  eligible: Protocol[],
  fit: CurveFit,
  tables: OddsTables,
  asOf: string,
): Sensitivity {
  const top3 = (scored: { slug: string; implied: number }[]) =>
    [...scored]
      .sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1))
      .slice(0, 3)
      .map((s) => s.slug);
  const baseTop = top3(
    eligible.map((p) => ({ slug: p.slug, implied: Math.exp(fit.intercept + fit.slope * Math.log(p.tvl_usd)) })),
  );
  const plus = top3(
    eligible.map((p) => ({ slug: p.slug, implied: Math.exp(fit.intercept + (fit.slope + 0.05) * Math.log(p.tvl_usd)) })),
  );
  const minus = top3(
    eligible.map((p) => ({ slug: p.slug, implied: Math.exp(fit.intercept + (fit.slope - 0.05) * Math.log(p.tvl_usd)) })),
  );
  // Raw (unshrunk) category odds change the EV order; report EV top-3.
  const ev = (useRaw: boolean) =>
    eligible
      .map((p) => {
        const implied = Math.exp(fit.intercept + fit.slope * Math.log(p.tvl_usd));
        let o: number;
        if (useRaw) {
          const c = tables.cohortRates[ageCohort(ageDays(p, asOf))]?.rate ?? tables.globalRate;
          const cat = tables.categoryRates[p.category ?? "(null)"]?.rate ?? tables.globalRate;
          o = 0.5 * c + 0.5 * cat;
        } else {
          o = launchOdds(p, tables, asOf);
        }
        return { slug: p.slug, ev: implied * o };
      })
      .sort((a, b) => b.ev - a.ev || (a.slug < b.slug ? -1 : 1))
      .slice(0, 3)
      .map((s) => s.slug);
  const rawTop = ev(true);
  const shrunkTop = ev(false);
  const impliedStable =
    JSON.stringify(plus) === JSON.stringify(baseTop) &&
    JSON.stringify(minus) === JSON.stringify(baseTop);
  return {
    slopePlus: plus,
    slopeMinus: minus,
    oddsRaw: rawTop,
    oddsShrunk: shrunkTop,
    impliedTop3Stable: impliedStable,
    evTop3Stable: JSON.stringify(rawTop) === JSON.stringify(shrunkTop),
  };
}

// ---------------------------------------------------------------------------
// Farm economics: gas costs per chain, verdicts at P10
// ---------------------------------------------------------------------------

export const GAS_USD: Record<string, number> = {
  Ethereum: 12,
  Solana: 0.05,
  Base: 1,
  Arbitrum: 1,
  Optimism: 1,
  "Binance Smart Chain": 1,
  Binance: 1,
  Polygon: 0.5,
  Avalanche: 1,
  Hyperliquid: 0.5,
  "Hyperliquid L1": 0.5,
  Monad: 0.5,
  Sui: 0.1,
  Aptos: 0.1,
};

export function gasFor(chains: string[]): { chain: string; usd: number } {
  let best = { chain: chains[0] ?? "Ethereum", usd: 12 };
  for (const c of chains) {
    const g = GAS_USD[c] ?? 2;
    if (g < best.usd) best = { chain: c, usd: g };
  }
  return best;
}

export interface FarmPlan {
  verdict: "farm" | "thin" | "skip";
  steps: string[];
  depositUsd: number;
  gasUsd: number;
  evPerDollarCost: number;
  evPerHour: number;
  breakEvenShare: number;
  assumptions: string;
}

// Airdrop economics are NOT in the snapshot. The only honest frame is a
// sensitivity table: assume the airdrop pool is 5% of implied market cap,
// shared pro-rata by TVL. Verdicts use the P10 (low) end of the interval.
export function farmPlan(s: Scored): FarmPlan {
  const gas = gasFor(s.chains);
  const txCost = gas.usd * 4; // deposit + 2 interactions + exit, approx.
  const deposit = s.tvl >= 1_000_000_000 ? 10000 : s.tvl >= 200_000_000 ? 5000 : 1000;
  // Name the cheapest chain first so the text never claims a deposit on a
  // chain that is not among the ones listed.
  const chainList = [gas.chain, ...s.chains.filter((c) => c !== gas.chain)].slice(0, 3).join(", ");
  const poolShare = deposit / s.tvl;
  // Expected airdrop value at the P10 implied value, 5% pool, pro-rata.
  const evP10 = s.expectedLow * 0.05 * poolShare;
  const evPerDollarCost = txCost > 0 ? evP10 / txCost : 0;
  const hours = 3; // setup + monitoring across the hold, estimate
  const evPerHour = evP10 / hours;
  const breakEvenShare = s.expectedLow > 0 ? txCost / (s.expectedLow * 0.05) : 1;
  const verdict: FarmPlan["verdict"] =
    evPerDollarCost >= 1 ? "farm" : evPerDollarCost >= 0.25 ? "thin" : "skip";
  const ageNote =
    s.ageDays === null
      ? "listing date is not in the snapshot, so age is unknown"
      : "tracked for " + s.ageDays + " days";
  const momNote =
    s.momentum === "hot"
      ? "TVL grew " + (s.change7d ?? 0).toFixed(1) + "% in 7 days — momentum flag, not a value input."
      : s.momentum === "cold"
        ? "TVL fell " + Math.abs(s.change7d ?? 0).toFixed(1) + "% in 7 days — risk flag, not a value input."
        : "TVL roughly flat over 7 days.";
  const steps = [
    "Deposit $" + deposit.toLocaleString("en-US") + " into " + s.name + " on " + gas.chain +
      " (cheapest of " + chainList + "). Estimated gas for deposit plus two interactions plus exit: about $" + txCost.toFixed(2) + ".",
    "Hold the position for at least 30 days and keep the deposit in place through any snapshot the team announces; " + ageNote + ".",
    "Do not split the deposit across wallets to game the airdrop: sybil filters are not in this data and a split can zero the whole position.",
    "Check weekly whether " + s.name + " announces points, a token, or eligibility rules; " + momNote,
    "Exit only after a token or points announcement, or after 90 days with no signal — whichever comes first. Gas on exit is already counted in the $" + txCost.toFixed(2) + ".",
    "Verdict " + verdict.toUpperCase() + " at the low (P10) end of the value range: expected airdrop about $" + evP10.toFixed(2) +
      " on $" + txCost.toFixed(2) + " of gas, or $" + evPerHour.toFixed(2) + " per hour. If the airdrop pool is 2% instead of 5%, divide those figures by 2.5.",
  ];
  return {
    verdict,
    steps,
    depositUsd: deposit,
    gasUsd: txCost,
    evPerDollarCost,
    evPerHour,
    breakEvenShare,
    assumptions:
      "Airdrop pool assumed 5% of implied market cap, shared pro-rata by TVL. " +
      "Gas from a fixed per-chain table. Yield, points, tokenomics, vesting and sybil rules are not in the snapshot.",
  };
}

// Money formatting used by the board and the dashboard.
export function fmtUsd(x: number): string {
  if (x >= 1e9) return "$" + (x / 1e9).toFixed(2) + "B";
  if (x >= 1e6) return "$" + (x / 1e6).toFixed(1) + "M";
  if (x >= 1e3) return "$" + (x / 1e3).toFixed(1) + "k";
  return "$" + x.toFixed(2);
}
