(root => {
"use strict";

const M = {
 version: "radar-fit-5", ref_tvl: 1e8, ratio_floor: 0.02, ratio_cap: 20,
 growth_floor: -30, growth_cap: 50, odds_ridge: 1,
 peer_float: 0.2, drop_share: 0.1, farm_days: 90, hour_usd: 25, carry_rate: 0.04, target_cover: 2, season_days: 365
};
let FAMILIES, FAM_OF, GAS, GAS0, ACT, PLAYBOOK;
function use(t) {
 ({ families: FAMILIES, gas: GAS, gas_default: GAS0, act: ACT, playbook: PLAYBOOK } = t);
 api.FAMILIES = FAMILIES;
 FAM_OF = Object.fromEntries(FAMILIES.flatMap(([key, , cats]) => cats.map(c => [c, key])));
}
function family(p) { return FAM_OF[p.category] || "infra"; }
function gas(chain) { return GAS[chain] ?? GAS0; }

function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
function quantile(a, t) {
 const i = (a.length - 1) * t, lo = Math.floor(i);
 return a[lo] + (a[Math.ceil(i)] - a[lo]) * (i - lo);
}
function hasToken(p) { return p.gecko_id != null || p.symbol != null || p.mcap_usd != null; }
function trades(p) { return p.mcap_usd != null && p.mcap_usd > 0; }
function ageDays(asOf, listed) {
 if (!listed) return null;
 const d = Math.floor((Date.parse(asOf) - Date.parse(listed)) / 86400000);
 return isFinite(d) ? Math.max(0, d) : null;
}
const PRODUCT_CATS = ["Liquid Staking", "Liquid Restaking", "Restaked BTC"];
const VERSIONED = /\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/;
var WRAPPED = /\b(wrapped|staked|staking)\b/i;
var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
function nameRoots(p) {
 return [p.name, p.slug].map(n => n.toLowerCase().split(/[\s.-]+/)[0]).filter(n => n.length >= 3);
}
function tokenNames(protocols, keep) {
 const names = new Map();
 for (const p of protocols.filter(keep).sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b))) {
  for (const name of nameRoots(p)) if (!names.has(name)) names.set(name, p.name);
 }
 return names;
}
function tokenSibling(p, names) {
 return nameRoots(p).map(name => names.get(name)).find(Boolean);
}
function productOf(p) {
 if (p.category === "CEX") return "exchange";
 if (PRODUCT_CATS.includes(p.category) || /bridge/i.test(p.category || "")) return p.category.toLowerCase();
 if (VERSIONED.test(p.name)) return "versioned pool";
 if (WRAPPED.test(p.name)) return "wrapped or staked";
 if (EXCHANGE.test(p.name)) return "exchange product";
 return null;
}
function bySlug(a, b) { return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0; }

function growthRate(p) { return clamp(p.change_7d ?? 0, M.growth_floor, M.growth_cap) / 100; }
function oddsFeatures(p, a) {
 return [1, Math.log(p.tvl_usd / M.ref_tvl), Math.log1p(a / 365), Math.log1p(growthRate(p))]
  .concat(FAMILIES.slice(0, -1).map(f => family(p) === f[0] ? 1 : 0));
}
function sig(z) { return 1 / (1 + Math.exp(-z)); }
function dot(w, x) { return x.reduce((s, v, i) => s + v * w[i], 0); }
function tokenScore(w, p, a) { return sig(dot(w, oddsFeatures(p, a))); }

function value(p, fit, asOf, ageFallback) {
 const key = family(p), fam = fit.families[key];
 const g = growthRate(p), tvlNext = p.tvl_usd * (1 + g);
 const base = p.tvl_usd * fam.multiple * Math.pow(p.tvl_usd / M.ref_tvl, fit.slope);
 const momentum = (1 + g) ** fit.elasticity, fitted = base * momentum;
 const age = ageDays(asOf, p.listed_at), ageUsed = age ?? ageFallback;
 const timeF = tokenScore(fit.odds.w, p, ageUsed), haircut = tokenScore(fit.odds.w, p, fit.odds.mid);
 const ageFactor = timeF / haircut, scored = fitted * ageFactor * haircut;
 const implied = Math.max(1, Math.round(scored)), apr = dropApr(fitted, tvlNext, ageUsed);
 return { family: key, growth: g * 100, growth_imputed: p.change_7d == null, tvl_next: Math.round(tvlNext),
  trace: { base, momentum, ageFactor, haircut, scored }, fitted: Math.round(fitted), age, age_used: ageUsed, time_factor: timeF, implied,
  low: Math.round(implied * fit.band_low), high: Math.round(implied * fit.band_high), cap_high: Math.round(fitted * fit.band_high), multiple: implied / p.tvl_usd, apr };
}

function dropApr(cap, tvl, age) {
 return cap * M.drop_share / (tvl * (Math.min(age, M.season_days) + M.farm_days)) * 365;
}

function peerCohort(protocols, target) {
 const key = family(target), sorted = a => a.sort((a, b) => a - b), familyFloats = {};
 const candidates = protocols.filter(p => p.slug !== target.slug && trades(p) && p.tvl_usd > 0).map(p => {
  const tge = p.tge_tvl_usd > 0, tvl = tge ? p.tge_tvl_usd : p.tvl_usd;
  const f = family(p), observed = p.float_pct > 0 && p.float_pct <= 100 ? p.float_pct / 100 : null;
  if (observed !== null) (familyFloats[f] ??= []).push(observed);
  return { p, f, tge, tvl, observed, distance: Math.abs(Math.log(tvl / target.tvl_usd)) };
 });
 const peers = candidates.sort((a, b) => (b.f === key) - (a.f === key) || a.distance - b.distance || bySlug(a.p, b.p)).slice(0, 5);
 for (const x of peers) {
  const samples = familyFloats[x.f];
  x.float = x.observed ?? (samples ? quantile(sorted(samples), 0.5) : null);
  x.estimated = !(x.p.fdv_usd > 0);
  x.ratio = (x.estimated ? x.p.mcap_usd / (x.float ?? M.peer_float) : x.p.fdv_usd) / x.tvl;
 }
 const ratios = sorted(peers.map(x => x.ratio)), floats = sorted(peers.map(x => x.float).filter(x => x !== null));
 const scenarios = [0.25, 0.5, 0.75].map(q => {
  const ratio = quantile(ratios, q);
  return { ratio, fdv: Math.round(target.tvl_usd * ratio), float: floats.length ? quantile(floats, q) : M.peer_float };
 });
 return { peers, scenarios, hasFloat: floats.length > 0 };
}

function peerStress(r, scenario, float = scenario.float) {
 const { p, v, plan } = r, { fdv } = scenario;
 const apr = dropApr(fdv * float, v.tvl_next, v.age_used);
 return { fdv, plan: farmPlan(p, { ...v, apr }, plan.stake, plan.hour) };
}

function fitPoints(pts, familyFit) {
 const groups = {};
 for (const q of pts) (groups[familyFit ? q.f : "all"] ??= []).push(q);
 let sxy = 0, sxx = 0;
 for (const group of Object.values(groups)) {
  const mean = key => group.reduce((sum, q) => sum + q[key], 0) / group.length;
  const mx = mean("x"), my = mean("y");
  for (const q of group) {
   sxy += (q.x - mx) * (q.y - my);
   sxx += (q.x - mx) * (q.x - mx);
  }
 }
 const b = clamp(sxx > 0 ? sxy / sxx : 0, -0.9, 0.2);
 const intercept = a => a.reduce((sum, q) => sum + (q.y - b * q.x), 0) / a.length;
 const all = intercept(pts), fams = {};
 for (const [key] of FAMILIES) {
  const ln = groups[key]?.length ? intercept(groups[key]) : all;
  fams[key] = { ln, multiple: Math.exp(ln) };
 }
 return { b, all, fams };
}

function usd(n) {
 const a = Math.abs(n);
 if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
 if (a >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
 if (a >= 1e4) return "$" + Math.round(n / 1e3) + "K";
 if (a >= 100) return "$" + Math.round(n).toLocaleString("en-US");
 return "$" + n.toFixed(2);
}
function mins(m) { return m < 60 ? m + " min" : (m / 60).toFixed(m % 60 ? 1 : 0) + " h"; }
function capitalUsd(n) { return "$" + n.toLocaleString("en-US"); }


const WEEKLY = { dex: [0.0005, 1], deriv: [0.001, 2], predict: [0.01, 2], infra: [0, 2] };

function farmPlan(p, v, dep, hour = M.hour_usd) {
 const main = p.chains.slice(0, 3);
 const chain = main.reduce((best, c) => gas(c) < gas(best) ? c : best, main[0] || "its main chain");
 const kind = p.category === "Prediction Market" ? "predict" : v.family;
 const asset = /^(Bitcoin|Lightning)/.test(chain) ? "BTC" : "USDC";
 const tx = gas(chain), weeks = Math.round(M.farm_days / 7), act = ACT[kind];
 const weekly = WEEKLY[kind];
 const side = stake => Math.round(stake / 4);
 const capital = stake => stake + side(stake);
 const tranches = stake => kind === "vault" ? [[stake, 0], [side(stake), 1]] : [[stake, kind === "rwa" ? 2 : 0]];
 const earn = stake => tranches(stake).reduce((sum, [amount, day]) => sum + amount * (M.farm_days - day), 0) * v.apr / 365;
 const minutes = [5, 15, 15, kind === "rwa" ? 30 : 10, weekly ? weeks * 10 : 10, weeks * 5, 15, 15];
 const handsOn = minutes.reduce((a, b) => a + b, 0), time_usd = handsOn / 60 * hour;
 const costs = (stake, gas) => [0, 0, 1 + gas, 2 * gas,
  weekly ? weeks * (side(stake) * weekly[0] + weekly[1] * gas) : 2 * gas, weeks * gas, 2 * gas, 2 * gas];
 const total = (stake, gas) => costs(stake, gas).reduce((a, b) => a + b, 0);
 const verdictAt = (drop, cost) => drop >= M.target_cover * cost ? "farm" : drop >= cost ? "marginal" : "skip";
 function threshold(cover, limit) {
  const pays = units => earn(400 * units) >= cover * (total(400 * units, tx) + time_usd);
  if (!pays(limit)) return 0;
  let lo = 1, hi = limit;
  while (lo < hi) {
   const mid = (lo + hi) >> 1;
   if (pays(mid)) hi = mid; else lo = mid + 1;
  }
  return hi * 500;
 }
 const auto = threshold(M.target_cover, 50), suggested = auto || 25000;
 const stake = Math.round((dep || suggested) / 1.25), principal = capital(stake);
 const cost = total(stake, tx), all_in = cost + time_usd, drop = earn(stake);
 const verdict = verdictAt(drop, all_in), need_share = drop ? M.drop_share * M.target_cover * all_in / drop : null;
 const break_even = threshold(1, 2000), pay_cap = auto || threshold(M.target_cover, 2000);
 const fill = t => t.replace(/USDC/g, asset).replace(/\{S\}/g, capitalUsd(stake)).replace(/\{s\}/g, capitalUsd(side(stake)))
  .replace(/\{N\}/g, () => p.name).replace(/\{C\}/g, () => chain);
 const share = need_share === null ? "unreachable" : (need_share * 100).toFixed(1) + "%";
 const vars = {
  capital: capitalUsd(principal), drop: usd(drop), cost: usd(all_in), multiple: (drop / all_in).toFixed(2),
  share, cover: M.target_cover, allocation: M.drop_share * 100, verify: fill(act[3]), quote: usd(0.1 * drop),
  asset, chain, weeks, unwind: act[2], exit: usd(p.tvl_usd * 0.75), high: usd(v.cap_high), protocol: p.name
 };
 const text = line => line.replace(/\{(\w+)\}/g, (literal, k) => vars[k] ?? literal);
 const week = `Weeks 1–${weeks}`;
 const at = ["Before you start", "Day 0", "Day 0", kind === "rwa" ? "Days 0–2" : "Day 0",
  weekly ? week : "Day 1", week, `Day ${M.farm_days}`, "At launch"];
 const expense = costs(stake, tx);
 const steps = PLAYBOOK.deploy.map((line, i) => ({
  act: line == null ? fill(act[i - 3]) : text(line), when: at[i], usd: expense[i], min: minutes[i]
 }));
 if (verdict === "skip") steps.splice(1, 7, ...PLAYBOOK.research.map(([when, min, line]) =>
  ({ when, min, usd: 0, act: text(line).replace("{preflight}", steps[1].act) })));
 const [stress, loss] = act[4];
 const fees = [0.5, 3].map(m => {
  const fee = total(stake, tx * m), all = fee + time_usd;
  return [m, fee, drop - all, verdictAt(drop, all)];
 });
 return { stress, stress_usd: principal * loss, carry: principal * M.carry_rate * M.farm_days / 365,
  hour, chain, fees, suggested, capped: !auto, stake: principal, tranches: tranches(stake), steps, cost, minutes: handsOn, all_in,
  days: M.farm_days, drop, net: drop - all_in, break_even, pay_cap, verdict };
}
function stepText(s) {
 var t = s.when + ": " + s.act + ". Cost: about " + usd(s.usd) + ". Time: " + mins(s.min) + ".";
 return t.length > 600 ? t.slice(0, 597) + "..." : t;
}

function build(snap, fit) {
 const watch = new Set(snap.watchlist), trading = tokenNames(snap.protocols, trades);
 const recorded = tokenNames(snap.protocols, p => hasToken(p) && !trades(p));
 const pre = [], products = [];
 const account = { watch: 0, outside: 0, siblings: 0, products: 0, trading: 0, recorded: 0 };
 for (const p of snap.protocols) {
  if (hasToken(p)) { account[trades(p) ? "trading" : "recorded"]++; continue; }
  const sibling = tokenSibling(p, trading);
  const match = !watch.has(p.slug) && tokenSibling(p, recorded);
  const reason = p.tvl_usd <= 0 ? "No positive TVL" : !watch.has(p.slug) && productOf(p);
  if (sibling || match || reason) {
   products.push({ p, kind: sibling ? "Trading sibling of " + sibling : reason || "Name match to " + match + " (token on record)" });
   account[sibling ? "siblings" : "products"]++;
  } else {
   pre.push(p);
   account[watch.has(p.slug) ? "watch" : "outside"]++;
  }
 }
 products.sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || bySlug(a.p, b.p));
 const ages = pre.map(p => ageDays(snap.as_of, p.listed_at)).filter(a => a != null).sort((a, b) => a - b);
 const ageFallback = ages[ages.length >> 1] ?? 365;
 const rows = pre.map(p => {
  const v = value(p, fit, snap.as_of, ageFallback);
  return { p, v, plan: farmPlan(p, v), cohort: peerCohort(snap.protocols, p), alt: {}, watch: watch.has(p.slug), below: p.tvl_usd < snap.floor_usd };
 });
 rows.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p, b.p));
 rows.forEach((r, i) => { r.rank = i + 1; });
  const ALT = {
  "without momentum": r => r.v.fitted / r.v.trace.momentum * tokenScore(fit.odds.w, { ...r.p, change_7d: 0 }, r.v.age_used),
  "score without age": r => r.v.fitted * tokenScore(fit.odds.w, r.p, fit.odds.mid),
  "if launched": r => r.v.fitted };
 const byScore = score => rows.map(r => ({ r, s: score(r) }))
  .sort((a, b) => b.s - a.s || bySlug(a.r.p, b.r.p));
 for (const [key, score] of Object.entries(ALT)) byScore(score).forEach(({ r }, i) => { r.alt[key] = i + 1; });
 for (const r of rows) r.draws = [];
 for (const { curve, weights } of fit.draws) {
  byScore(({ p, v }) => v.tvl_next * Math.exp(curve.fams[v.family].ln + curve.b * Math.log(v.tvl_next / M.ref_tvl)) *
   tokenScore(weights, p, v.age_used)).forEach(({ r }, i) => r.draws.push(i + 1));
 }
 for (const r of rows) {
  const d = r.draws.sort((a, b) => a - b);
  r.rlo = d[4]; r.rhi = d[35]; r.boot = d.filter(rank => rank <= 20).length / d.length;
  delete r.draws;
 }
 const quartiles = [0.25, 0.75].map(t => ages[Math.floor((ages.length - 1) * t)]);
 for (const r of rows) {
  r.stable = r.rank <= 20 && Object.values(r.alt).every(rank => rank <= 20);
  if (r.v.age == null) r.ageRanks = quartiles.map(age => {
   const val = r.v.fitted * tokenScore(fit.odds.w, r.p, age);
   return 1 + rows.filter(o => o !== r && o.v.implied > val).length;
  });
 }
 return { model: M, fit, rows, live: fit.live, products, account };
}

function digest(row) {
 const data = JSON.stringify(row);
 let hash = 2166136261;
 for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
 return (hash >>> 0).toString(16).padStart(8, "0");
}

function boardRows(radar) {
 return radar.rows.map(r => ({ rank: r.rank, slug: r.p.slug, name: r.p.name, implied_value_usd: r.v.implied,
   farm_steps: r.plan.steps.map(stepText),
   token_status: "pre-token", on_watchlist: r.watch, implied_low_usd: r.v.low, implied_high_usd: r.v.high,
   peer_fdv_usd: r.cohort.scenarios.map(s => s.fdv),
   farm: { capital_usd: r.plan.stake, cost_usd: +r.plan.cost.toFixed(2), minutes: r.plan.minutes, drop_usd: +r.plan.drop.toFixed(2), stress_usd: +r.plan.stress_usd.toFixed(2), verdict: r.plan.verdict } }));
}

const api = { use, digest, MODEL: M, productOf, family, value, farmPlan, peerCohort, peerStress, build, boardRows, usd, mins, capitalUsd, fitPoints, growthRate, oddsFeatures, tokenScore, sig, dot, clamp, quantile, ageDays, bySlug, trades, hasToken };
if (typeof module === "object" && module.exports) module.exports = api; else root.RadarModel = api;
})(globalThis);
