#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
case "${1:-}" in
  --layout-only)
    build="${2:?Specify a rendered build directory}"
    shift 2
    exec node tools/shoot.mjs "$build" --check-layout "$@"
    ;;
esac
node --expose-internals --disable-warning=ExperimentalWarning ./tools/check-compat.mjs
input="${1:-/input/snapshot.json}"
if [[ $# -eq 0 && ! -f "$input" ]]; then input=/work/kit/input/snapshot.json; fi
mkdir -p /work/.tmp
scratch=$(mktemp --directory /work/.tmp/radar-verify.XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT

MAKEFUN_OUTPUT_DIR="$scratch/first" node main.ts --input "$input"
MAKEFUN_OUTPUT_DIR="$scratch/second" node main.ts --input "$input"
diff -r -- "$scratch/first" "$scratch/second"
projector="${VERIFY_PROJECTOR:-/work/.tmp/judge/project.mjs}"
node "$projector" "$scratch/first/dossier.json" "$scratch/view" | tee "$scratch/projection.json"
node --input-type=module - "$scratch/first" "$input" <<'JS'
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import model from './dashboard/model.js';
import value from './dashboard/1-value.js';
import farmModel from './dashboard/2-farm.js';
import { launchOddsModel } from './dashboard/1-launch.js';
import accounting from './lib/accounting.js';
import { recountCap } from './tools/recount-cap.mjs';
import { buildDossier, PLAIN_NAME, TEXT_FILE } from './vendor/makefun-board.ts';

const [, , output, input] = process.argv;
const refresh = sandbox => runInContext('render()', sandbox);
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const snapshot = json(input);
const boardPath = join(output, 'board.json');
const { rows } = json(boardPath);
const protocols = new Map(snapshot.protocols.map(protocol => [protocol.slug, protocol]));
const seen = new Set();
assert(lstatSync(boardPath).size <= 8 * 1024 * 1024, 'Board byte cap');
assert(rows.length >= 100 && rows.length <= 4000, 'Board row count');
for (const [index, row] of rows.entries()) {
  assert(/^[^\s]{1,128}$/u.test(row.slug) && protocols.has(row.slug) && !seen.has(row.slug), 'Invalid slug: ' + row.slug);
  seen.add(row.slug);
  assert.equal(row.name, protocols.get(row.slug).name);
  assert(row.name.trim(), 'Empty name');
  assert.equal(row.rank, index + 1, 'Rank sequence');
  assert.equal(row.token_status, 'no-token-record', 'Board row token record status');
  const value = row.implied_value_usd;
  assert(Number.isInteger(value) && value > 0 && value <= 100_000_000_000_000, 'Invalid value: ' + row.slug);
  assert(index === 0 || value <= rows[index - 1].implied_value_usd, 'Monotone values');
  assert(Array.isArray(row.farm_steps) && row.farm_steps.length >= 3 && row.farm_steps.length <= 12, 'Step count: ' + row.slug);
  assert(row.farm_steps.every(step => typeof step === 'string' && step.trim().length >= 20 &&
    step.trim().length <= 600), 'Step length: ' + row.slug);
}
assert(rows[0].implied_value_usd > rows.at(-1).implied_value_usd, 'Board must rank by different values');
assert(snapshot.watchlist.every(slug => seen.has(slug)), 'Watchlist coverage');
await import(pathToFileURL(join(output, 'data.js')));
const page = globalThis.radarData;
assert.deepEqual(page.snapshot, snapshot, 'Page snapshot parity');
assert.deepEqual(page.board.rows, rows, 'Shipped board parity');
assert.equal(page.digest, model.digest(rows), 'Shipped board digest');
model.use(page.tables);
const radar = model.build(snapshot);
assert.deepEqual(rows, model.boardRows(radar), 'Board model parity');
{
  const peer = (actual, heldOut, tvl = 400) => Object.freeze({ actual, heldOut, tvl });
  const fixture = Object.freeze([peer(200, 160), peer(200, 50), peer(200, 400),
    peer(200, null), peer(0, 100), peer(200, 160, Infinity)]);
  assert.deepEqual(model.capWins(fixture), { n: 3, wins: 1 },
    'Count smaller fold errors, keep ties in the denominator, and skip unscored peers');
  assert.deepEqual(model.capWins(fixture.slice().reverse()), { n: 3, wins: 1 });
  assert.deepEqual(model.capWins([]), { n: 0, wins: 0 });
}
{
  const peer = (slug, actual, heldOut, tvl) => Object.freeze({ p: Object.freeze({ slug }), actual, heldOut, tvl });
  const shared = Array.from({ length: 18 }, (_, i) => peer('shared-' + i, 100 + i, 100 + i, 100 + i));
  const eligible = [...shared, peer('charlie', 30, 30, 10), peer('bravo', 30, 20, 30), peer('alpha', 40, 10, 20)];
  const fixture = Object.freeze([...eligible, peer('no-holdout', 200, null, 200),
    peer('no-cap', 0, 200, 200), peer('no-tvl', 200, 200, Infinity)]);
  const expected = { n: 21, modelHits: 19, tvlHits: 20 };
  assert.equal(value.valueBacktest(eligible.slice(1), 20), null, 'The sample must exceed the top-20 cutoff');
  assert.deepEqual(value.valueBacktest(fixture, 20), expected, 'Counts top-20 overlap on common eligible peers, with slug tie-breaking');
  assert.deepEqual(value.valueBacktest(Object.freeze(fixture.slice().reverse()), 20), expected, 'Input order does not affect top-20 hits');
}
{
  const { factorAblation } = model;
  const ranked = (slug, rank, tvl_usd, drift, fam_multiple, size_mult, score, rankScale, haircut, anchor) =>
    Object.freeze({ rank, p: Object.freeze({ slug, tvl_usd }),
      v: Object.freeze({ drift, fam_multiple, size_mult, score, rankScale, haircut, anchor }) });
  const fixture = Object.freeze([ranked('alpha', 2, 150, 1, 2, .5, .5, 2, 1),
    ranked('bravo', 1, 80, 2, 1, 2, .8, 1, .65), ranked('charlie', 3, 100, 1, 1, 1, 1, 1, 1)]);
  const expected = [['TVL', 1], ['7d drift', 0], ['Family', 1], ['TVL power', 0],
    ['Token score', 0], ['Calibration', 1], ['Haircut', 1]];
  assert.deepEqual(factorAblation(fixture, 1, 100, 0), expected, 'Neutralize each multiplier one at a time');
  assert.deepEqual(factorAblation(fixture.slice().reverse(), 1, 100, 0), expected, 'Input order does not change overlap');
  assert.deepEqual(factorAblation(fixture, 3, 100, 0), [], 'The cutoff must leave a challenger');
  const blended = Object.freeze([ranked('bravo', 1, 100, 1, 1, 1, 1, 1, 1, 100),
    ranked('alpha', 2, 100, 1, 1, 1, 1, 1, .5, 50)]);
  assert.deepEqual(factorAblation(blended, 1, 100, .5).map(([, kept]) => kept), [1, 1, 1, 1, 1, 1, 0],
    'Haircut removal affects both legs of the blend and resulting ties break by slug');
}
const rankRecount = { hold: 0, challengers: 0 };
for (const { slug, rank } of rows) {
  const [csvRank, low, high] = page.evidence.csv[slug];
  assert.equal(csvRank, rank, 'Refit CSV rank matches the shipped board');
  if (rank <= 20 && high <= 20) rankRecount.hold++;
  if (rank >= 21 && low <= 20) rankRecount.challengers++;
}
{
  const { rankStability } = model;
  const ranked = (rank, rlo, rhi) => Object.freeze({ rank, rlo, rhi });
  const fixture = Object.freeze([ranked(19, 12, 21), ranked(20, 13, 20), ranked(21, 20, 25), ranked(22, 21, 33)]);
  const expected = { hold: 1, challengers: 1 };
  assert.deepEqual(rankStability([], 20), { hold: 0, challengers: 0 });
  assert.deepEqual(rankStability([fixture[1]], 20), { hold: 1, challengers: 0 });
  assert.deepEqual(rankStability(fixture, 20), expected, 'Rank and band endpoints at the cutoff count as inside');
  assert.deepEqual(rankStability(fixture, 20), expected, 'Repeated calls with frozen inputs');
  assert.deepEqual(rankStability(fixture.slice().reverse(), 20), expected, 'Rank stability is independent of row order');
  assert.deepEqual(rankStability(fixture, 0), { hold: 0, challengers: 0 });
  assert.deepEqual(rankStability(fixture, 33), { hold: 4, challengers: 0 });
  assert.deepEqual(rankStability(radar.rows, 20), rankRecount, 'Direct recount from board ranks and exported refit bands');
  console.log('Top 20 cutoff, determinism and direct recount:', rankRecount.hold, 'hold and', rankRecount.challengers, 'in reach.');
}
const mixRecount = new Map();
for (const { slug, implied_value_usd } of rows) {
  const { category } = protocols.get(slug);
  const family = page.tables.families.find(([, , categories]) => categories.includes(category))?.[0] ?? 'infra';
  const prior = mixRecount.get(family) ?? { count: 0, value: 0 };
  mixRecount.set(family, { count: prior.count + 1, value: prior.value + implied_value_usd });
}
{
  const { valueMix } = model;
  const ranked = (family, implied) => Object.freeze({ v: Object.freeze({ family, implied }) });
  assert.deepEqual(valueMix([]), { total: 0, groups: [] });
  const vault = ranked('vault', 1);
  assert.deepEqual(valueMix([vault]), { total: 1, groups: [{ family: 'vault', count: 1, value: 1 }] });
  const fixture = Object.freeze([vault, ranked('dex', 8), ranked('vault', 7), ranked('lend', 10)]);
  const expected = { total: 26, groups: [
    { family: 'lend', count: 1, value: 10 },
    { family: 'dex', count: 1, value: 8 },
    { family: 'vault', count: 2, value: 8 }
  ] };
  assert.deepEqual(valueMix(fixture), expected);
  assert.deepEqual(valueMix(fixture), expected, 'Value mix is deterministic with frozen inputs');
  assert.deepEqual(valueMix(fixture.slice().reverse()), expected, 'Equal family totals break ties by family key');
  const live = valueMix(radar.rows);
  assert.deepEqual(new Map(live.groups.map(({ family, count, value }) => [family, { count, value }])), mixRecount,
    'Family totals match a direct recount of shipped values and snapshot categories');
  assert.equal(live.groups.reduce((sum, group) => sum + group.count, 0), rows.length);
  assert.equal(live.groups.reduce((sum, group) => sum + group.value, 0), live.total);
  assert.equal(live.total, rows.reduce((sum, row) => sum + row.implied_value_usd, 0));
  console.log('Value mix boundaries, ties and direct recount:', live.total, 'USD across', live.groups.length, 'families.');
}
const verdictRecount = {
  farm: rows.filter(row => row.farm.verdict === 'farm').length,
  marginal: rows.filter(row => row.farm.verdict === 'marginal').length,
  skip: rows.filter(row => row.farm.verdict === 'skip').length
};
{
  const { farmTally } = model;
  assert.deepEqual(farmTally([]), { farm: 0, marginal: 0, skip: 0 });
  const farm = Object.freeze({ verdict: 'farm' });
  const marginal = Object.freeze({ verdict: 'marginal' });
  const skip = Object.freeze({ verdict: 'skip' });
  assert.deepEqual(farmTally([farm]), { farm: 1, marginal: 0, skip: 0 });
  assert.deepEqual(farmTally([marginal]), { farm: 0, marginal: 1, skip: 0 });
  assert.deepEqual(farmTally([skip]), { farm: 0, marginal: 0, skip: 1 });
  const fixture = Object.freeze([farm, marginal, skip, marginal, skip, skip]);
  const expected = { farm: 1, marginal: 2, skip: 3 };
  assert.deepEqual(farmTally(fixture), expected);
  assert.deepEqual(farmTally(fixture), expected, 'Farm verdicts are deterministic with frozen plans');
  assert.deepEqual(farmTally(fixture.slice().reverse()), expected, 'Plan order does not affect the verdict totals');
  assert.deepEqual(farmTally(radar.rows.map(row => row.plan)), verdictRecount, 'Verdict totals match a direct recount of the shipped board');
  assert.equal(verdictRecount.farm + verdictRecount.marginal + verdictRecount.skip, rows.length);
  console.log('Farm verdict boundaries, determinism and direct recount:', rows.length, 'rows', verdictRecount);
}
const rankedProtocols = rows.map(row => protocols.get(row.slug));
const radarWindowStart = new Date(snapshot.as_of + 'T00:00:00Z');
radarWindowStart.setUTCDate(radarWindowStart.getUTCDate() - 30);
const earliestTracked = radarWindowStart.toISOString().slice(0, 10);
const radarRecount = {
  recent: rankedProtocols.filter(p => p.listed_at >= earliestTracked && p.listed_at <= snapshot.as_of).length,
  up: rankedProtocols.filter(p => Number.isFinite(p.change_7d) && p.change_7d >= 25).length,
  down: rankedProtocols.filter(p => Number.isFinite(p.change_7d) && p.change_7d <= -25).length
};
{
  const fixtureDate = '2026-11-14';
  const radarBoundaryCases = [
    ['2026-11-14', 25, 1, 1, 0], ['2026-10-15', -25, 1, 0, 1],
    ['2026-10-14', 24.99, 0, 0, 0], ['2026-11-15', -24.99, 0, 0, 0],
    [null, 25.01, 0, 1, 0], [undefined, -25.01, 0, 0, 1],
    ['invalid', '25', 0, 0, 0], [null, null, 0, 0, 0], [null, Infinity, 0, 0, 0],
    [null, -Infinity, 0, 0, 0]
  ];
  const fixture = Object.freeze(radarBoundaryCases.map(([listed_at, change_7d, recent, up, down]) => {
    const row = Object.freeze({ p: Object.freeze({ listed_at, change_7d }) });
    assert.deepEqual(model.radarSignals([row], fixtureDate), { recent, up, down },
      `Radar boundary: listed ${listed_at}, 7d change ${change_7d}`);
    return row;
  }));
  const expected = { recent: 2, up: 2, down: 2 };
  assert.deepEqual(model.radarSignals(fixture, fixtureDate), expected);
  assert.deepEqual(model.radarSignals(fixture, fixtureDate), expected, 'Radar is deterministic with frozen inputs');
  assert.deepEqual(model.radarSignals(fixture.slice().reverse(), fixtureDate), expected, 'Radar is independent of row order');
  assert.deepEqual(model.radarSignals(fixture, '2026-12-15'), { recent: 1, up: 2, down: 2 },
    'Changing the snapshot date moves the tracking window and leaves measured TVL changes intact');
  assert.deepEqual(model.radarSignals([], fixtureDate), { recent: 0, up: 0, down: 0 });
  assert.deepEqual(model.radarSignals(radar.rows, snapshot.as_of), radarRecount, 'Radar matches a direct recount of every ranked snapshot row');
  console.log('Snapshot radar thresholds, UTC date boundaries, missing values and deterministic recount:', rows.length, 'rows', radarRecount);
}
const modelRows = new Map(radar.rows.map(entry => [entry.p.slug, entry]));
const { fit: capFit, model: config } = radar;
const exact = amount => Number(amount.toFixed(2)) || 0;
{
  const { delayCost, farmPlan } = farmModel;
  for (const row of radar.rows) {
    const { plan } = row;
    const weeks = Array.from({ length: 1 + Math.ceil(plan.days / 7) }, (_, i) => i);
    const { scenarios, flip } = delayCost(plan, row, weeks);
    assert.deepEqual(scenarios[0], { week: 0, net: plan.net, verdict: plan.verdict }, row.p.slug + ': zero delay');
    assert(scenarios.every(({ net }, i) => i === 0 || net <= scenarios[i - 1].net), row.p.slug + ': monotone net');
    assert.deepEqual(flip, plan.verdict === 'farm' ? scenarios.find(s => s.verdict !== 'farm') : null,
      row.p.slug + ': first FARM flip');
  }
  const p = { name: 'Delay fixture', category: 'Yield', chains: ['Solana'], tvl_usd: 5_851_280 };
  const v = { family: 'vault', age_used: 60, drift: 1, apr: .3, cap_high: 12_387_654, fitted: 10e6, launch_odds: .75 };
  const row = { p, v };
  const share = .2;
  const plan = farmPlan(p, v, 50_000, 10, 'Solana', share);
  const weeks = [0, 1, 2, 4];
  const at = week => {
    const remaining = Math.max(0, plan.days - 7 * week);
    const eligible = 40_000 * remaining + 10_000 * Math.max(0, remaining - 1);
    const pool = v.apr * plan.tvlDays / (365 * config.drop_share);
    const drop = exact(share * pool * eligible / (plan.tvlDays + eligible));
    const expected = exact(drop * v.launch_odds);
    const net = exact(expected - plan.all_in);
    return { week, net, verdict: net < 0 ? 'skip' : expected >= config.target_cover * plan.all_in ? 'farm' : 'marginal' };
  };
  const expectedFlip = Array.from({ length: Math.ceil(plan.days / 7) }, (_, i) => at(i + 1))
    .find(s => s.verdict !== 'farm');
  assert.equal(plan.verdict, 'farm');
  assert(expectedFlip && expectedFlip.week > 1);
  const result = delayCost(plan, row, weeks);
  assert.deepEqual(result, { scenarios: weeks.map(at), flip: expectedFlip }, 'Shorten tranche accrual with fixed odds and all-in costs');
  assert.deepEqual(delayCost(plan, row, weeks), result, 'Delay cost is deterministic');
  const cautioned = { p, v: { ...v, caution: 'Check eligibility' } };
  assert.equal(delayCost(farmPlan(p, cautioned.v), cautioned, weeks).flip, null, 'A plan blocked from FARM has no FARM flip');
  console.log('Verified monotone delay costs, zero-delay parity, the first FARM flip, fixed plan costs and determinism.');
}
{
  const row = (family, slug, implied, verdict) => ({ p: { slug, name: slug }, v: { family, implied }, plan: { verdict } });
  const fixture = [
    row('vault', 'zulu', 40, 'farm'), row('lend', 'borrow', 9, 'skip'),
    row('vault', 'low', 10, 'marginal'), row('lend', 'earn', 16, 'farm'),
    row('vault', 'alpha', 40, 'skip'), row('vault', 'mid', 21, 'farm'),
    row('lend', 'lend', 12, 'skip')
  ];
  const expected = [
    { family: 'lend', count: 3, farmCount: 1, medianValue: 12, top: { slug: 'earn', name: 'earn' } },
    { family: 'vault', count: 4, farmCount: 2, medianValue: 30.5, top: { slug: 'alpha', name: 'alpha' } }
  ];
  const original = structuredClone(fixture);
  assert.deepEqual(model.familySummary(fixture), expected, 'Family counts, odd/even medians and leader tie by slug');
  assert.deepEqual(model.familySummary(fixture.toReversed()), expected, 'Deterministic family summary for reordered rows');
  assert.deepEqual(fixture, original, 'Family summary leaves input untouched');
  assert.deepEqual(model.familySummary([]), []);
  console.log('Family summary verified against fixed counts, medians, leader ties and determinism.');
}
{
  const subject = (slug, verdict, autoCap) => ({ p: { slug, name: slug }, plan: { verdict, autoCap } });
  const fixture = [subject('alpha', 'farm', 15_000), subject('beta', 'farm', 12_400),
    subject('gamma', 'marginal', 6_000), subject('skip', 'skip', 100_000)];
  const gains = { alpha: [0, 12, 19, 20], beta: [0, 10, 18], gamma: [0, 9] };
  const budget = 22_500;
  const opts = { pins: new Set(['gamma', 'skip']), price: ({ p }, capital) => ({ net: gains[p.slug][capital / 5000], all_in: 3 }) };
  const { allocateCapital } = farmModel;
  const original = structuredClone(fixture);
  const result = allocateCapital(fixture, budget, opts);
  assert.deepEqual(result, allocateCapital(fixture, budget, opts), 'Capital allocation is deterministic');
  assert.deepEqual(fixture, original, 'Allocation leaves the ranked input untouched');
  assert.deepEqual(result.allocation.map(({ slug, capital }) => [slug, capital]),
    [['gamma', 5000], ['alpha', 5000], ['beta', 10_000]], 'Eligible pins precede ranked FARM plans');
  assert.equal(result.capital, result.allocation.reduce((sum, { capital }) => sum + capital, 0));
  assert(result.capital <= budget && result.allocation.every(({ capital, cap }) => capital <= cap && capital % 5000 === 0));
  assert.equal(result.allIn, 9);
  let optimum = 0;
  for (const [a, alpha] of gains.alpha.entries()) {
    for (const [b, beta] of gains.beta.entries()) {
      for (const [c, gamma] of gains.gamma.entries()) {
        if ((a + b + c) * 5000 <= budget) optimum = Math.max(optimum, alpha + beta + gamma);
      }
    }
  }
  assert.equal(result.expectedNet, optimum, 'Greedy allocation matches the exhaustive concave fixture');
  assert.deepEqual(allocateCapital(fixture, 5000, { ...opts, pins: new Set(), price: () => ({ net: 12, all_in: 3 }) })
    .allocation.map(({ slug, capital }) => [slug, capital]), [['alpha', 5000], ['beta', 0]], 'Unpinned FARM ties follow rank');
  assert.equal(allocateCapital(fixture, 100_000, { ...opts, price: () => ({ net: -1, all_in: 3 }) }).capital, 0);

  const live = allocateCapital(radar.rows);
  assert(live.capital <= 100_000);
  for (const { slug, capital, expectedNet, allIn, cap } of live.allocation) {
    const { p, v, plan } = modelRows.get(slug);
    assert.equal(cap, plan.autoCap);
    assert(capital <= cap);
    if (!capital) continue;
    const fixed = model.farmPlan(p, v, capital, plan.hour, plan.chain);
    assert.deepEqual([expectedNet, allIn], [fixed.net, fixed.all_in], 'Allocator reuses the capital sensitivity model');
  }
  console.log('Capital split verified against budget, caps, exhaustive fixture, determinism and live plans.');
}
assert.equal(config.carry_rate, .0423, 'Pinned 13-week Treasury bill rate');
function verdictOf(plan, caution) {
  if (plan.expected_reward < plan.all_in) return 'skip';
  return !caution && plan.expected_reward >= config.target_cover * plan.all_in ? 'farm' : 'marginal';
}
function verifyWaterfall(plan) {
  const { execution, stake, days, hour, minutes, drop, launch_odds } = plan;
  assert.equal(execution.length, 8, 'Full execution plan');
  assert.equal(minutes, execution.reduce((sum, step) => sum + step.min, 0), 'Hands-on minutes');
  const fees = exact(execution.reduce((sum, step) => sum + step.usd, 0));
  const labor = exact(minutes / 60 * hour);
  const carry = exact(stake * days * .0423 / 365);
  const cost = exact(fees + labor + carry);
  assert(launch_odds >= 0 && launch_odds <= 1);
  const reward = exact(launch_odds * drop), net = exact(reward - cost);
  assert.deepEqual([plan.cost, plan.labor, plan.carry, plan.all_in, plan.expected_reward, plan.net_if_rewarded, plan.net, plan.net_per_hour],
    [fees, labor, carry, cost, reward, exact(drop - cost), net, exact(net / (minutes / 60))], 'Waterfall arithmetic to the cent');
  assert.equal(plan.break_even_odds, drop > 0 ? cost / drop : null, 'Break-even odds at fixed plan capital');
  if (plan.break_even_odds != null) {
    assert(Math.abs(exact(plan.break_even_odds * drop) - cost) <= .01, 'Expected net at break-even odds agrees within one cent');
  }
  assert(plan.verdict !== 'farm' || net >= 0, 'FARM headline requires nonnegative net');
  return { cost, net, odds: drop > 0 ? cost / drop : null };
}
function verifyCapital({ p, v, plan }) {
  const cap = Math.max(.01, Math.min(100_000, Math.floor(p.tvl_usd) / 100));
  assert.equal(plan.autoCap, cap, `${p.slug}: Auto search cap`);
  assert.equal(plan.capital, plan.stake, `${p.slug}: total plan capital matches the legacy stake field`);
  const capitals = [Math.min(500, cap)];
  for (let capital = 2500; capital < cap; capital += 2500) capitals.push(capital);
  if (cap > 500) capitals.push(cap);
  const grid = capitals.map(capital => model.farmPlan(p, v, capital));
  grid.sort((a, b) => b.net - a.net || a.stake - b.stake);
  assert.deepEqual(plan, grid[0], `${p.slug}: maximum cent-rounded grid net, smallest capital on ties`);

  const kind = p.category === 'Prediction Market' ? 'predict' : /^(Liquid )?Restaking$/.test(p.category) ? 'restake' : v.family;
  const reserve = Math.round(plan.stake * 20) / 100, principal = exact(plan.stake - reserve);
  const tranches = kind === 'vault' ? [[principal, 0], [reserve, 1]] : [[principal, kind === 'rwa' ? 2 : 0]];
  const eligible = tranches.reduce((sum, [amount, day]) => sum + amount * (plan.days - day), 0);
  const tvlDays = p.tvl_usd * v.drift * (Math.min(v.age_used, config.season_days) + plan.days);
  const gross = v.apr / 365 * eligible / (1 + eligible / tvlDays);
  assert.deepEqual(plan.tranches, tranches, `${p.slug}: eligible capital split and timing`);
  assert.equal(plan.drop, exact(gross), `${p.slug}: pro-rata reward includes new deposit in the denominator`);
  const money = model.dollars;
  assert.deepEqual(plan.execution.slice(0, 4).map(step => step.amount.split(' ')[0]),
    [money(plan.stake), '$0', money(plan.stake), money(principal)], `${p.slug}: execution uses chosen capital`);
  const [, follow] = page.tables.act[kind];
  const sideAmount = follow[1].includes('{s}') ? money(reserve) : money(principal);
  assert(plan.execution[4].amount.includes(sideAmount), `${p.slug}: follow-up uses the cent-rounded split`);
  assert(plan.execution[6].amount.startsWith(money(kind === 'vault' ? plan.stake : principal)), `${p.slug}: exit amount`);
}
const verdictCounts = { farm: 0, marginal: 0, skip: 0 };
for (const row of rows.values()) {
  const modelRow = modelRows.get(row.slug), { plan, v } = modelRow;
  verifyWaterfall(plan);
  verifyCapital(modelRow);
  const verdict = verdictOf(plan, v.caution);
  verdictCounts[verdict]++;
  const { farm } = row;
  assert.equal(farm.verdict, verdict, `${row.slug}: all-in FARM/MARGINAL/SKIP thresholds`);
  const expectedFarm = {
    capital_usd: plan.stake,
    cost_usd: exact(plan.cost),
    round_trip_usd: exact(plan.round_trip),
    all_in_cost_usd: exact(plan.cost + plan.labor + plan.carry),
    drop_usd: exact(plan.drop), net_usd: exact(exact(plan.drop * v.launch_odds) - plan.all_in),
    launch_odds: radar.launch.predict(modelRow.p), expected_reward_usd: exact(plan.drop * v.launch_odds),
    break_even_odds: plan.break_even_odds, farm_odds: plan.farm_odds,
    net_if_rewarded_usd: exact(plan.drop - plan.all_in),
    stress_usd: exact(plan.stress_usd), net_apr_if_launched: plan.conditional_apr, minutes: plan.minutes, days: config.farm_days
  }; // Compare every exported farm field at its published precision.
  for (const [field, expected] of Object.entries(expectedFarm)) {
    assert.equal(farm[field], expected, `${row.slug}: ${field}`);
  }
  assert(row.farm_steps[0].includes(`${(100 * v.launch_odds).toFixed(1)}% launch odds`));
  assert(row.farm_steps[0].includes(`Modeled drop ${model.dollars(farm.drop_usd)} if rewarded`));
  assert(row.farm_steps[0].includes(`No-reward cost ${model.dollars(farm.all_in_cost_usd)}`));
  assert.equal(new Set(plan.steps.map(step => step.action)).size, row.farm_steps.length, row.slug + ': distinct step labels');
  const execution = plan.execution.map(step => step.condition);
  const quote = exact(plan.drop * 0.1);
  const trip = farm.round_trip_usd;
  const lead = trip >= quote
    ? `at most ${model.dollars(trip)} (modeled fees before claim)`
    : `below ${model.dollars(quote)} (10% of modeled drop if rewarded)`;
  assert(execution[1].includes(`Quote entry, upkeep and exit ${lead}`), row.slug + ': preflight fee threshold');
  assert.match(execution[1], /^Fund only if /);
  assert(execution.at(-2).includes(`Exit early if TVL < ${model.usd(protocols.get(row.slug).tvl_usd * .75)}`));
  assert(execution.at(-2).includes('or the team reports an incident'));
  assert(execution.at(-1).includes("Use only the protocol's own app."));
  const claim = execution.at(-1);
  const fittedCap = model.usd(v.fitted), upperCap = model.usd(v.cap_high);
  assert(claim.includes('Fitted conditional cap ' + fittedCap));
  assert(claim.includes(`Sell if opening circulating market cap exceeds ${upperCap} (${config.cap_coverage * 100}% diagnostic band high)`));
}
console.log('Verified pro-rata rewards, exact capital splits and grid optimality for', rows.length, 'plans.', verdictCounts);
function previousFloat(value) {
  const float = new Float64Array([value]);
  new BigUint64Array(float.buffer)[0]--;
  return float[0];
}
let farmReachable = 0;
for (const { p, v, plan } of radar.rows) {
  const atOdds = launch_odds => model.farmPlan(p, { ...v, launch_odds }, plan.stake);
  const { farm_odds: odds } = plan;
  if (odds == null) {
    assert.notEqual(atOdds(1).verdict, 'farm', p.slug + ': FARM unreachable even at 100%');
    continue;
  }
  farmReachable++;
  assert(odds >= 0 && odds <= 1, p.slug + ': FARM threshold is reachable');
  assert.equal(atOdds(odds).verdict, 'farm', p.slug + ': verdict at FARM threshold');
  if (odds > 0) assert.notEqual(atOdds(previousFloat(odds)).verdict, 'farm', p.slug + ': verdict just below FARM threshold');
}
const eligible = radar.rows.find(({ plan }) => plan.farm_odds != null);
if (eligible) {
  const { p, v, plan } = eligible;
  const cautioned = model.farmPlan(p, { ...v, launch_odds: 1, caution: 'Check rewards' }, plan.stake);
  assert.equal(cautioned.farm_odds, null, 'Caution blocks an otherwise reachable FARM threshold');
  assert.equal(cautioned.break_even_odds, plan.break_even_odds, 'Caution leaves the zero-net threshold intact');
}
console.log('FARM threshold and preceding float verified for', farmReachable, 'plans;', rows.length - farmReachable, 'unreachable at 100%.');
const breakEven = radar.rows.map(({ p, v, plan }) => {
  const odds = plan.break_even_odds;
  if (odds == null) return Infinity;
  const atThreshold = model.farmPlan(p, { ...v, launch_odds: odds }, plan.stake);
  assert(Math.abs(atThreshold.net) <= .01, p.slug + ': expected net at break-even odds');
  return odds;
});
assert(radar.launch.fitted || radar.rows.every(({ plan }) => plan.launch_odds === .5), '50% scenario default');
if (snapshot.as_of === '2026-11-14' && rows.length === 235 && !radar.launch.n) {
  assert.deepEqual(verdictCounts, { farm: 1, marginal: 8, skip: 226 });
}
breakEven.sort((a, b) => a - b);
const medianOdds = (breakEven[Math.floor((breakEven.length - 1) / 2)] + breakEven[Math.floor(breakEven.length / 2)]) / 2;
console.log('Break-even agreement within one cent.', JSON.stringify({
  plans: breakEven.length, median: Number.isFinite(medianOdds) ? medianOdds : 'never', atOrBelow50: breakEven.filter(p => p <= .5).length,
  never: breakEven.filter(p => p > 1).length
}));
const vault = radar.rows.find(({ v, p }) => v.family === 'vault' && !['Restaking', 'Liquid Restaking'].includes(p.category));
if (vault) {
  const p = { ...vault.p, tvl_usd: 5_000_000 }, days = config.farm_days;
  const eligiblePerDollar = days - .2;
  const dilution = 1 + 25_000 * eligiblePerDollar / (p.tvl_usd * days);
  const v = { ...vault.v, age_used: 0, drift: 1, launch_odds: 1, apr: config.carry_rate * days / eligiblePerDollar * dilution ** 2 };
  assert.equal(model.farmPlan(p, v).stake, 25_000, 'Search can select an interior optimum');
  assert.equal(model.farmPlan({ ...p, tvl_usd: 10_000 }, v).stake, 100, 'TVL cap below ordinary minimum');
} // Vault fixture
const oddsFixture = [];
const date = day => new Date(Date.UTC(2020, 0, 1 + day)).toISOString().slice(0, 10);
for (let cohort = 0; cohort < 4; cohort++) {
  const start = cohort * 91;
  const protocols = Array.from({ length: 10 }, (_, i) => ({
    slug: `cohort${cohort}-${i}`, name: `C${cohort}I${i}`, category: 'Yield',
    listed_at: date(start - 100), tvl_usd: i < 5 ? 5_000_000 : 500_000_000, change_7d: i < 5 ? -20 : 40
  }));
  oddsFixture.push({ as_of: date(start), protocols }, {
    as_of: date(start + 90), protocols: protocols.map((p, i) => i < 5 ? p : { ...p, symbol: 'Record' + i })
  });
}
const latest = { as_of: date(400), protocols: [], history: oddsFixture };
const launchFit = launchOddsModel(latest, radar.families);
assert.equal(launchFit.n, 40, 'Only mature observations without token records have a horizon label');
assert(launchFit.fitted);
assert.deepEqual(launchOddsModel({ ...latest, history: [...oddsFixture].reverse() }, radar.families).check, launchFit.check,
  'Chronology and grouped splits are deterministic');
assert(launchFit.predict(oddsFixture[0].protocols.at(-1)) > launchFit.predict(oddsFixture[0].protocols[0]));
assert.equal(launchFit.check.holdout.n, 40);
assert.equal(launchFit.check.forward.n, 30, 'First cohort has no earlier resolved outcomes');
for (const s of Object.values(launchFit.check)) {
  assert.equal(s.positives, s.n / 2);
  assert.equal(s.auc, 1);
  assert(s.brier < s.baseline);
  assert.equal(s.fifths.reduce((n, bin) => n + bin.n, 0), s.n);
  assert.equal(s.fifths.reduce((n, bin) => n + bin.n * bin.observed, 0), s.positives);
}
const immature = launchOddsModel({ ...latest, as_of: date(89) }, radar.families);
assert.equal(immature.n, 0);
assert.deepEqual(immature.check, { holdout: null, forward: null });
assert.equal(immature.predict(oddsFixture[0].protocols[0]), .5);
console.log('Launch odds checked on dated fixture and live plan inputs.', JSON.stringify({ n: radar.launch.n, ...radar.launch.check }));

const { segments, aside } = accounting.account(page.snapshot, radar);
const [[, watch], [, outside], [, fit], [, unused]] = segments;
assert.equal(segments.reduce((sum, [, n]) => sum + n, 0), snapshot.protocols.length, 'Snapshot accounting');
assert.equal(watch, snapshot.watchlist.length, 'Accounting watchlist count');
assert.equal(watch + outside, rows.length, 'Accounting ranked count');
const fitMembers = radar.priced.reduce((sum, {members}) => sum + members, 0);
assert.equal(fit, fitMembers, 'Calibration protocol count');
assert.equal(watch + outside + fit + unused + aside.length, snapshot.protocols.length, 'Exclusion count');
const evidence = page.evidence;
const { ablation, bands, pooling, scores } = evidence;
const valueCoverage = radar.model.value_coverage;
const capCoverage = radar.model.cap_coverage;
const valueCoveragePercent = valueCoverage * 100;
for (const term of ablation.slice(1)) {
  assert(term.values.every(Number.isFinite), 'Finite miss factors');
  const improvements = term.change.reduce((count, delta) => count + Number(delta < 0), 0);
  assert.equal(term.wins, improvements, term.name);
  assert.equal(term.kept, improvements >= 2, term.name);
}
assert.equal(ablation.length, 6, 'Six terms in the value ablation');
assert.equal(ablation.filter(term => term.name.startsWith('PLACEBO')).length, 1, 'Exactly one placebo trial');
assert.equal(pooling.kept, ablation.at(-1).kept, 'Pooling verdict');
assert.equal(pooling.adopt, ablation.at(-1).wins === scores.length, 'Pooling must win all three splits');
assert.equal(scores.length, 3, 'Three odds holdout splits');
scores.forEach(({ n, auc, brier, flatAuc, flatBrier, win }) => {
  assert(n > 0, 'Odds split has observations');
  assert([auc, brier].every(Number.isFinite), 'Finite odds metrics');
  assert.equal(win, flatAuc < auc && flatBrier > brier, 'Odds baseline comparison');
});
assert.deepEqual(bands.map(({ level }) => level), Array.from(new Set([capCoverage, valueCoverage])), 'Band levels');
for (const band of bands) {
  assert(band.counts.every(({ inside, n }) => n > 0 && inside >= 0 && inside <= n), 'Coverage counts');
  for (const [index, split] of [[0, 'LOO'], [2, 'Family']]) {
    assert.equal(band.counts[index].n, radar.priced.length, split + ' coverage sample');
  }
}

const dashboard = join(output, 'dashboard');
const indexFile = join(dashboard, 'index.html');
const index = readFileSync(indexFile, 'utf8');
const scriptTags = html => [...html.matchAll(/^<script defer src=([^ >]+)><\/script>$/gm)];
const scripts = scriptTags(index).map(([, name]) => [name, readFileSync(join(dashboard, name), 'utf8')]);
function pageContext(hash, name) {
  const listeners = new Map();
  const view = { events: listeners,
    addEventListener: (name, handler) => listeners.set(name, handler),
    querySelectorAll: () => []
  }; // Mock DOM listeners are keyed by event for direct dispatch.
  const stamp = {}, tabs = {};
  const location = { hash, href: 'file:///dashboard/index.html' + hash };
  const events = new Map();
  const context = createContext({
    URL, URLSearchParams, location, history: { replaceState(state, title, hash) { location.hash = hash; } },
    document: { querySelector: selector => ({ '#stamp': stamp, '#tabs': tabs })[selector] || view,
      documentElement: { dataset: {} }, activeElement: { dataset: {} } },
    window: { addEventListener(type, listener) { events.set(type, listener); } },
    scrollTo() {}, events
  }, { name });
  const masthead = { stamp, tabs };
  return [view, context, masthead];
}

async function checkProjectedGlobals(projection) {
  const sections = new Map(projection.split(/^### /m).slice(1).map(section => {
    const heading = section.indexOf('\n');
    return [section.slice(0, heading).split(' ')[0], section.slice(heading + 1)];
  }));
  assert.deepEqual(scriptTags(sections.get('index.html') || '').map(([tag]) => tag), scriptTags(index).map(([tag]) => tag),
    'Projection shows every deferred script in browser order');

  const inspector = new Session();
  inspector.connect();
  try {
    const name = 'projected dashboard';
    let contextId;
    inspector.on('Runtime.executionContextCreated', ({ params: { context } }) => {
      if (context.name === name) contextId = context.id;
    });
    await inspector.post('Runtime.enable');
    const [, context] = pageContext('#tab=board', name);
    assert(contextId, 'Projection verification VM context');
    const globals = new Set(Object.keys(context));
    const definitions = [];
    for (const [file, source] of scripts) {
      runInContext(source, context, { filename: file });
      const { names } = await inspector.post('Runtime.globalLexicalScopeNames', { executionContextId: contextId });
      for (const identifier of [...Object.keys(context), ...names]) {
        if (globals.has(identifier)) continue;
        globals.add(identifier);
        const escaped = identifier.replaceAll('$', '\\$');
        const definition = new RegExp('^(?:(?:var|let|const|function|class) ' + escaped +
          '|globalThis\\.' + escaped + ')(?=[ =({])', 'm');
        assert.match(sections.get(file) || '', definition, `Projection defines ${identifier} in ${file}`);
        definitions.push(`${identifier} (${file})`);
      }
    }
    assert.equal(context.document.documentElement.dataset.ready, 'true', 'Projected script order boots the dashboard');
    console.log('Projected globals:', definitions.join(', '));
  } finally {
    inspector.disconnect();
  }
}

const percentage = String.raw`(\d+(?:\.\d+)?)\s*(?:%|percent\b)`;
const coverageLabel = '(?:bands?|ranges?|intervals?|coverage(?: levels?)?)';
const prefix = new RegExp(String.raw`\b${percentage}\s+(?!held-out\b)((?:[\w-]+\s+){0,4}?)${coverageLabel}\b`, 'gi');
const suffix = new RegExp(String.raw`\b((?:diagnostic\s+)?${coverageLabel})\s*(?:[:(]\s*|(?:of|at|level)\s+)${percentage}(?!\s+held-out\b)`, 'gi');
function checkValueCoverage(text, source) {
  const lines = text.replace(/&nbsp;|&#160;/gi, ' ').replaceAll('&#37;', '%').split('\n');
  const diagnostic = /(?:^|\s)diagnostic(?:\s|$)/i;
  const checkLabel = (label, percent, description) => assert(
    Number(percent) === valueCoveragePercent || diagnostic.test(description),
    `${source}: ${JSON.stringify(label)} must use ${valueCoveragePercent}% coverage or be labelled diagnostic`);
  for (const textLine of lines) {
    for (const [label, percent, description] of textLine.matchAll(prefix)) checkLabel(label, percent, description);
    for (const [label, description, percent] of textLine.matchAll(suffix)) checkLabel(label, percent, description);
  }
} // Coverage labels can put the percentage before or after the subject.
function checkPageCoverage(html, source) {
  const tags = /<(?:(?:"[^"]*"|'[^']*')|[^'">])*>/g;
  const attributes = /\s(?:title|aria-label|alt)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  const blocks = /^<\/?(?:td|th|p|li|div|section|br|h[1-6]|option|title)\b/i;
  const replaceTag = tag => {
    for (const match of tag.matchAll(attributes)) {
      checkValueCoverage(match[1] ?? match[2] ?? match[3], `${source} tooltip or label`);
    }
    return blocks.test(tag) ? '\n' : '';
  };
  const plainText = html.replace(/\s+/g, ' ').replace(tags, replaceTag);
  checkValueCoverage(plainText, source);
} // Preserve separators between labels and check accessible text separately.
checkPageCoverage(index, 'Index page');
const readmeSource = readFileSync('README.md', 'utf8');
checkValueCoverage(readmeSource, 'README');
assert(readmeSource.includes(`FARM needs odds-adjusted reward ≥ ${config.target_cover}× all-in cost and no caution. MARGINAL meets all-in cost without qualifying for FARM. SKIP falls below all-in cost.`));
assert(page.evidence.report.boardAssumptions.includes(`FARM requires odds-adjusted reward ≥ ${config.target_cover}× all-in cost and no caution. MARGINAL meets all-in cost without qualifying for FARM. SKIP falls below all-in cost.`));
const [, captions] = readmeSource.match(/^## Dashboard guide(?: ##)?\n([^]*?)^## Build$/m);
const guide = `## Dashboard guide\n\n${captions.trim()}\n`;
const shippedGuide = readFileSync(join(dashboard, '0-captures.md'), 'utf8');
assert.equal(shippedGuide, guide, 'README captions shipped with dashboard source');
const viewDir = join(dirname(output), 'view');
{
  const projection = readFileSync(join(viewDir, 'text.md'), 'utf8');
  const { entry_tokens, image_tokens, text_bytes_out } = json(join(dirname(output), 'projection.json'));
  assert(Number.isSafeInteger(entry_tokens) && Number.isSafeInteger(image_tokens) && entry_tokens > image_tokens,
    'Kit projector reports a positive text budget');
  assert.equal(Buffer.byteLength(projection), text_bytes_out, 'Projection text matches kit byte count');
  // Kit RULES.txt:39 caps UTF-8 text at 65,536 B. Keep 16 B below the builder's full-text boundary.
  assert(Buffer.byteLength(json(join(output, 'dossier.json')).text) < 65_520, 'Dossier text is below 65,520 bytes');
  // The kit charges three escaped UTF-8 bytes per estimated text token, excluding the JSON string quotes.
  const budget = (entry_tokens - image_tokens) * 3;
  const escapedBytes = Buffer.byteLength(JSON.stringify(projection)) - 2;
  assert(escapedBytes <= budget, 'Kit escaped projection text budget');
  const stylesheetPaths = [...projection.matchAll(/^<link\s+([^>\n]+)>$/gm)]
    .map(([, tag]) => Object.fromEntries(
      [...tag.matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s]+))/g)]
        .map(([, key, doubleQuoted, singleQuoted, bare]) => [key, doubleQuoted ?? singleQuoted ?? bare])))
    .filter(({ rel }) => rel === 'stylesheet')
    .map(({ href }) => href);
  assert.deepEqual(stylesheetPaths, ['../base.css', 'style.css'], 'Both stylesheet links are visible in cascade order');
  assert.match(projection, /function impliedValue\([^]*?\n const age=trackedDays\(asOf,p\.listed_at\);\n const ageUsed=age\?\?medianAge;\n const score=fit\.score\.F\(p,ageUsed\);/,
    'Projection shows the immutable age and score bindings');
  const valueSource = readFileSync(join(dashboard, '1-value.js'), 'utf8');
  const classifier = valueSource.match(/^function classifyTokenRecord\([^]*?^\}/m);
  assert(classifier && projection.includes(classifier[0]), 'Projection contains the complete classifyTokenRecord');
  assert.match(projection, /^const rankedProtocols\s*=.*classifyTokenRecord\(p\)\s*===\s*'no-token-record'/m,
    'Projection shows the classifier gating the ranked board');
  assert(projection.includes("const pricedPeer=p=>classifyTokenRecord(p)==='priced-token-record'"),
    'Projection shows the classifier gating trading fit peers');
  for (const sort of ['[...dates].sort(([a], [b]) => a - b)', 'tests.sort((a, b) => a.p - b.p)',
    'points.map(q => q.group))].sort()', '.sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b))',
    '.sort((a, b) => a.priority - b.priority || bySlug(a.row.p, b.row.p))',
    '.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p, b.p))',
    'radarLabels, sortRows, boardHeaders', 'const sorters = {', 'quantile(a.sort(asc), 0.5)', 'quantile(values.sort(asc), .5)']) {
    assert(projection.includes(sort), 'Projection shows baseline sort: ' + sort);
  }
  assert(projection.includes(guide), 'Projected capture guide matches the README captions');
  assert(projection.split('\n').includes(' if (on && chains.includes(on)) chain = on;'),
    'The supported-chain override is present in the projection');
  assert.match(projection, /function rowDecision\(row, plan\) \{\n[^]*?thresholdOdds\(plan\.break_even_odds\)[^]*?return `\$\{verb\} · \$\{threshold\} · \$\{cue\}`;\n\}/,
    'Projection contains the complete row decision and its fixed-capital break-even input');
  for (const name of ['impliedValue', 'farmPlan', 'proRataReward', 'optimalCapital', 'planWaterfall', 'farmThreshold',
    'launchOddsModel', 'launchOddsCheck', 'modelCheck', 'walkForwardCheck', 'termCheck', 'coverageLedger', 'watchlistChecklist',
    'rankByValue', 'farmSensitivity', 'radarAlerts', 'alertAction', 'rowDecision', 'portfolioPlan', 'allocateBudget',
    'budgetSchedule', 'budgetStress', 'valueInterval', 'valueBreakdown', 'valueDrivers', 'growthSensitivity', 'fitLaunchOdds', 'viewToHash', 'hashToView',
    'compareProtocols', 'togglePin', 'pinnedFirst', 'planToIcs', 'parseRule', 'evaluateRules', 'calibrationPoints', 'stepProgress', 'allocateCapital',
    'familySummary', 'exitTriggers', 'portfolioExitWatch', 'portfolioSchedule', 'portfolioExposure', 'fundedWork', 'delayCost', 'radarSignals', 'farmTally', 'valueMix', 'rankStability', 'valueBacktest', 'capWins', 'vaultWins']) {
    assert.match(projection, new RegExp(`^\\s*(?:function )?${name}\\([^\\n]*\\) \\{`, 'm'), 'Projection declares ' + name);
  }
  assert(projection.includes('RadarFarm.compareProtocols(compareInput(a), compareInput(b))'), 'Projection shows the detail comparison call');
  assert(projection.includes('`RRULE:FREQ=WEEKLY;COUNT=${count}`'), 'Projection shows the calendar recurrence rule');
  const farmSource = readFileSync(join(dashboard, '2-farm.js'), 'utf8');
  for (const name of ['portfolioPlan', 'compareProtocols']) {
    const source = farmSource.match(new RegExp(`^function ${name}\\([^]*?^\\}`, 'm'));
    assert(source && projection.includes(source[0]), 'Projection contains the complete ' + name);
  }
  const appSource = readFileSync(join(dashboard, 'app.js'), 'utf8');
  const runtimeSource = readFileSync(join(dashboard, '0-runtime.js'), 'utf8');
  for (const name of ['togglePin', 'pinnedFirst']) {
    const source = runtimeSource.match(new RegExp(`^function ${name}\\([^]*?^\\}`, 'm'));
    assert(source && projection.includes(source[0]), 'Projection contains the complete ' + name);
  }
  for (const name of ['compareParts', 'compareInput']) {
    const source = appSource.match(new RegExp(`^const ${name} = .+;`, 'm'));
    assert(source && projection.includes(source[0]), 'Projection contains the complete ' + name);
  }
  assert(projection.includes('const byYield = (a, b) => b.net / b.capital - a.net / a.capital;'),
    'Projection shows the capital budget ranking');
  assert.match(projection, /function planWaterfall\([^\n]+\n[^]*?expected_reward = cents\(launch_odds \* drop\), net = cents\(expected_reward - all_in\)/,
    'Projection includes all waterfall calculations');
  assert(projection.includes('const break_even_odds = drop > 0 ? all_in / drop : null;'),
    'Projection shows the fixed-capital break-even calculation');
  assert.match(projection, /function proRataReward\([^\n]+\n return pool \* eligibleDays \/ \(tvlDays \+ eligibleDays\);/);
  assert.match(projection, /function optimalCapital\([^]*?plan\.net > best\.net[^]*?return end\.net > best\.net \? end : best;/,
    'Projection includes the capital search and endpoint comparison');
  assert(projection.includes('const autoCap = max(.01, floor(min(10_000_000, tvl))/100);'),
    'Projection shows the capped Auto search bound');
  assert(projection.includes(' : optimalCapital(autoCap, position);'), 'Projection shows the farmPlan optimizer call');
  assert(projection.includes('...planWaterfall(share*reward, cost, minutes, hr, capital, days, launch_odds)'),
    'Projection shows farmPlan passing launch odds into the waterfall');
  assert.match(projection, /function radarAlerts\([^]*?add\('farm'[^]*?add\('watch'[^]*?add\('tvl'[^]*?add\('age'[^]*?\.slice\(0, 2\)/,
    'Projection shows all four alert rules and their per-rule limit');
  assert(projection.includes('getPlan(row, { watchOdds, watchShare })'), 'Projection shows named watch overrides');
  assert.match(projection, /function farmSensitivity\([^]*?const \{ capital \} = farmPlan\(p, v, 0, hour, chain\);\s+return \[\.5, 1, 2\]\.map\(scale => \[\.25, \.5, \.75\]\.map\(launch_odds =>\s+farmPlan\(p, \{ \.\.\.v, launch_odds \}, capital \* scale, hour, chain\)/,
    'Projection shows sensitivity scaling Auto total capital at each launch odds scenario');
  assert(projection.includes('predict: p => fit ? fit.predict(launchInputs(p, snap.as_of, families)) : .5'),
    'Projection shows the fitted odds and the scenario fallback');
  assert(projection.includes('q.end <= date && !held.has(q.group)'), 'Projection shows time and group separation');
  assert(projection.includes('baseline: mean(tests, q => (q.rate - q.y)**2)'), 'Projection shows baseline Brier arithmetic');
  assert(projection.includes('scenario (no dated history in snapshot)'), 'Projection labels the sealed-snapshot scenario');
  await checkProjectedGlobals(projection);
  checkValueCoverage(projection, 'Dossier projection');
  console.log('Projected text:', escapedBytes, '/', budget, 'escaped B; declarations and README captions verified.');
} // Dossier projection checks
function openPage(data, hash) {
  const [view, context, masthead] = pageContext(hash);
  for (const [name, source] of scripts) {
    if (name === 'app.js') {
      // Open the app's private scope for the per-row parity checks below.
      assert(source.startsWith('(() => {\n') && source.endsWith('})();\n'));
      Object.assign(context.radarData, data, { page: context.radarData.page });
      runInContext(source.slice('(() => {\n'.length, -'})();\n'.length), context, { filename: name });
      continue;
    }
    runInContext(source, context, { filename: name });
  }
  return [view, context, masthead];
}
const [pageView, context] = openPage(page, '#tab=model');
{ // Check linear and logarithmic widths independently of the rendered board.
  const width = runInContext('page.barPercent', context);
  const widthFixtures = [
    { samples: [-1, 0, .25, .5, .75, 1, 2], expected: [0, 0, 25, 50, 75, 100, 100] },
    { samples: [0, 1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7], range: Object.freeze([1e2, 1e6]),
      expected: [0, 0, 0, 0, 25, 50, 75, 100, 100] },
    { samples: [100], range: [100, 100], expected: [0] }
  ];
  for (const { samples, range, expected } of widthFixtures) {
    const measure = () => samples.map(value => width(value, range));
    assert.deepEqual(measure(), expected, 'Bar widths clamp to the range and use equal steps per TVL decade');
    assert.deepEqual(measure(), expected, 'Repeated bar widths use the same limits');
  } // Each fixture is checked twice.
  console.log('Verified deterministic score and TVL bars, including equal TVLs.');
} // Exercise edge inputs without having to select a ranked protocol.
const viewStates = [
  page.defaults,
  { ...page.defaults, q: 'A&B + 100% = 東京', scope: 'watch', verdict: 'marginal', dir: 'desc', sort: 'name' },
  { ...page.defaults, q: '', selected: rows[0].slug, deposit: '25000', odds: '0', hour: '0', capitalBudget: '0' },
  { ...page.defaults, selected: rows[0].slug, compare: rows[1].slug, section: 'steps', odds: '87.5', watchOdds: '0', watchShare: '100' },
  { ...page.defaults, scope: 'top', family: page.filters.family[1][0], chain: page.filters.chain[1][0], budget: '25000', capitalBudget: '1234.56' },
  { ...page.defaults, ...Object.fromEntries(new URLSearchParams(page.captures.filtered.slice(1))) },
  { ...page.defaults, ...Object.fromEntries(new URLSearchParams(page.captures.detail)) },
  { ...page.defaults, ...Object.fromEntries(new URLSearchParams(page.captures.board.slice(1))), pinnedOnly: '1' },
  { ...page.defaults, pins: '' }
];
for (const fixture of viewStates) {
  context.viewFixture = Object.freeze(fixture);
  const roundTrip = runInContext('JSON.stringify(hashToView(viewToHash(viewFixture), viewDefaults))', context);
  assert.deepEqual(JSON.parse(roundTrip), { state: fixture, invalid: [] }, 'View hash round-trip');
}
{
  const [view, test] = openPage(page, '#scope=watch');
  const bad = ['scope=missing', 'verdict=missing', 'family=missing', 'sort=missing', 'dir=missing',
    'selected=missing', 'compare=missing', 'deposit=NaN', 'odds=101', 'hour=-1', 'budget=1234',
    'capitalBudget=1.001', 'watchOdds=Infinity', 'watchShare=0x10', 'farmWindow=-2', 'tvlMove=-3',
    'tab=missing', 'section=missing', 'q=%E0%A4', 'chain=missing', 'extra=x', '__proto__=x', 'pinnedOnly=2'];
  test.location.hash = '#' + bad.join('&');
  const readView = () => JSON.parse(runInContext('JSON.stringify(hashToView(location.hash, viewDefaults))', test));
  assert.deepEqual(readView(), { state: page.defaults, invalid: bad.map(pair => pair.split('=')[0]) });
  const slug = rows[0].slug;
  for (const pins of ['missing', `${slug} missing`, `${slug} ${slug}`, `${slug} `]) {
    test.location.hash = '#' + new URLSearchParams({ pins });
    assert.deepEqual(readView(), { state: page.defaults, invalid: ['pins'] });
    test.pinFixture = { pins };
    assert.equal(runInContext('viewToHash(pinFixture)', test), '#tab=board');
  }
  for (const selected of ['', slug]) {
    test.location.hash = '#' + new URLSearchParams({ selected, compare: slug });
    assert.deepEqual(readView(), { state: { ...page.defaults, selected }, invalid: ['compare'] });
    test.invalidPair = { selected, compare: slug };
    assert(!new URLSearchParams(runInContext('viewToHash(invalidPair).slice(1)', test)).has('compare'));
  }
  test.location.hash = '#scope=watch&scope=below&odds=0&q=%25&extra=x';
  assert.deepEqual(readView(), { state: { ...page.defaults, odds: '0', q: '%' }, invalid: ['scope', 'extra'] });
  test.events.get('hashchange')();
  assert.match(view.innerHTML, /Ignored link fields · scope, extra/);
  assert.match(view.innerHTML, /data-field=q type=search value="%"/);
  test.location.hash = page.captures.filtered;
  test.events.get('hashchange')();
  assert(!view.innerHTML.includes('Ignored link fields'), 'The next valid view clears the invalid-field report');
  const shown = view.innerHTML.match(/<small id=view-fragment>(.*?)<\/small>/)?.[1];
  assert.equal(shown?.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&'), 'View link · ' + test.location.hash,
    'Rendered caption is the loaded fragment');
  assert.match(view.innerHTML, /Export shown rows \(CSV\)<\/a><button type=button id=copy-view>Copy view link<\/button>/);

  const feedback = { replaceChildren(field) { this.field = field; } };
  const expectedHash = runInContext('url({})', test);
  const expectedUrl = new URL(expectedHash, test.location.href).href;
  view.querySelector = selector => selector === '#view-feedback' ? feedback : undefined;
  let copied;
  test.navigator = { clipboard: { async writeText(url) { copied = url; } } };
  const click = () => view.onclick({ target: { id: 'copy-view' } });
  await click();
  assert.equal(copied, expectedUrl);
  assert.equal(feedback.textContent, 'Link copied');
  test.document.createElement = type => {
    assert.equal(type, 'textarea');
    return { setAttribute() {}, focus() { this.focused = true; }, select() { this.selected = true; } };
  };
  test.navigator.clipboard = { async writeText() { throw new Error('Clipboard denied'); } };
  await click();
  assert.equal(feedback.field.value, expectedUrl);
  assert(feedback.field.readOnly && feedback.field.focused && feedback.field.selected, 'Fallback URL is visible and selected');
  const [restoredBudget] = openPage(page, page.captures.filtered + '&capitalBudget=1234.56');
  assert.match(restoredBudget.innerHTML, /id=capital-budget [^>]*value=1234\.56>/);
  console.log('Verified view hash round trips, invalid fields, pin IDs and comparison pairs, loading and hashchange, and both clipboard paths.');
}
checkPageCoverage(pageView.innerHTML, 'Model checks view');
const modelOdds = JSON.parse(runInContext('JSON.stringify({ n: launch.n, ...launch.check })', context));
assert.deepEqual(modelOdds, { n: radar.launch.n, ...radar.launch.check }, 'Live launch checks agree with the build');
if (!radar.launch.n) assert(pageView.innerHTML.includes('LAUNCH ODDS CHECK</b> · unavailable: 0 dated observations</small>'));

const trackingDates = capFit.points.map(point => point.p.listed_at).filter(Boolean).sort();
const firstHoldout = Math.floor(0.6 * trackingDates.length);
const testDates = Array.from(new Set(trackingDates.slice(firstHoldout)));
const capTestRange = `${testDates[0]} to ${testDates.at(-1)}`;
const capTestLabel = `${radar.priced.length} priced token groups · Cap holdouts on ${testDates.length} tracking dates · ${capTestRange}`;
assert(pageView.innerHTML.includes(capTestLabel), 'Walk-forward cap test date window');
const evidenceChecks = page.evidence.heldOut.reduce((n, fold) => n + fold.expected.length, 0);
const parityLabel = `${evidenceChecks}/${evidenceChecks}`;
assert(evidenceChecks >= 15 && pageView.innerHTML.includes('Holdout metric matches: ' + parityLabel), 'Holdout metric parity');
assert.match(pageView.innerHTML, /In-browser self-checks · 11\/11/, 'Page self-checks');
if (page.evidence.farmTrap) assert.equal(pageView.innerHTML.split(page.evidence.farmTrap.note).length, 2, 'Single traced case in checks');
console.log(`Holdout metric parity matches ${parityLabel} build values.`);
const auditTabs = ['audit', 'aside', 'trading'];
for (const auditTab of auditTabs) {
  context.location.hash = `#tab=${auditTab}`;
  refresh(context);
  checkPageCoverage(pageView.innerHTML, auditTab);
} // Coverage in the evidence tabs

const [cover, coverContext, masthead] = openPage(page, '#tab=board');
const { stamp, tabs } = masthead;
function screenProtocol(p, token) {
  if (p.category === 'CEX' || p.category === 'Restaked BTC' || /bridge/i.test(p.category) ||
      (token && /^Liquid (Staking|Restaking)$/.test(p.category))) return p.category;
  if (token && /\s(?:v\d+(?:\.\d+)?|\d+\.\d+)$/i.test(p.name)) return 'Versioned pool';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'Wrapped or staked';
  if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(p.name)) return 'Exchange product';
}
const tradingKeys = new Set();
const accounted = (() => {
  const watchlist = new Set(snapshot.watchlist);
  const counted = new Map([['Watchlist ranked', 0], ['Outside list ranked', 0], ['Trading fit', 0], ['Other token records', 0]]);
  for (const p of snapshot.protocols) {
    const token = [p.gecko_id, p.symbol, p.mcap_usd].some(field => field != null);
    const watch = watchlist.has(p.slug), reason = screenProtocol(p, token);
    const trading = p.mcap_usd > 0;
    assert.equal(value.classifyTokenRecord(p), trading ? 'priced-token-record' : token ? 'token-record' : 'no-token-record',
      `${p.slug}: snapshot token record classification`);
    if (trading && p.tvl_usd > 0 && !reason) tradingKeys.add(p.gecko_id || p.symbol || p.slug);
    const ranked = !token && p.tvl_usd > 0 && (watch || !reason);
    assert.equal(seen.has(p.slug), ranked, `${p.slug}: rank eligibility independently recounted`);
    const label = ranked ? (watch ? 'Watchlist ranked' : 'Outside list ranked') : reason ||
      (token ? p.tvl_usd > 0 && p.mcap_usd > 0 ? 'Trading fit' : 'Other token records' : 'No positive TVL');
    counted.set(label, (counted.get(label) || 0) + 1);
  }
  const strip = /<div class="account callout wash inset">.*?<\/div><\/div>/s.exec(cover.innerHTML)?.[0];
  assert(strip?.includes(`${snapshot.protocols.length} of ${snapshot.protocols.length} protocols accounted for`));
  const fitted = counted.get('Trading fit'), other = counted.get('Other token records');
  const screened = snapshot.protocols.length - seen.size - fitted - other;
  assert(strip.includes(`${seen.size} ranked · ${fitted} trading fit · ${other} other unscreened token records · ${screened} board or fit screens`));
  const legend = [...strip.matchAll(/<span><i style="color:[^"]*"><\/i>([^<]+) <b>(\d+)<\/b><\/span>/g)]
    .map(([, label, count]) => [label, +count]);
  assert.equal(legend.length, counted.size);
  assert.deepEqual(new Map(legend), counted, 'Accounting legend agrees with raw snapshot eligibility and screen precedence');
  assert.deepEqual([...strip.matchAll(/;flex:(\d+)/g)].map(([, size]) => +size), legend.map(([, count]) => count),
    'Each stacked bar segment uses its legend count');
  const total = legend.reduce((sum, [, count]) => sum + count, 0);
  assert.equal(total, snapshot.protocols.length);
  return total;
})();
assert.deepEqual(new Set(radar.priced.map(({ p }) => p.gecko_id || p.symbol || p.slug)), tradingKeys,
  'Priced trading peers match the independently screened and deduplicated snapshot');
function verifyTokenCohorts(html) {
  const heading = /<section class=board-heading>(.*?)<\/section>/s.exec(html)?.[1];
  assert(heading, 'Board shows token status cohorts at the heading');
  assert(heading.includes(`<h1>${seen.size} without token records, by implied value</h1>`), 'Title identifies the ranked cohort');
  assert.match(heading, /<a href="#tab=trading(?:&amp;[^"]*)?"><span id=trading-cohort>/,
    'Trading cohort links to the priced tokens view');
  assert(heading.includes(`<b>${tradingKeys.size} priced token groups</b> (cap holdouts)`),
    'Trading cohort count matches the independent recount');
  assert(heading.includes('<small>No record ≠ no token: status is inferred from snapshot fields</small>'),
    'Board explains what missing snapshot fields can establish');
}
verifyTokenCohorts(cover.innerHTML);
console.log(`Token status independently recounted: ${seen.size} protocols without token records ranked, ${tradingKeys.size} priced token groups in cap holdouts.`);
{
  const [view, browser] = openPage(page, page.captures.board);
  function summary() {
    const match = view.innerHTML.match(/<small id=rank-stability [^>]*><b>Top 20<\/b> · ([^<]+)<\/small>/);
    return match ? match[1] : undefined;
  }
  const { hold, challengers } = rankRecount;
  const expected = hold >= 2 && challengers >= 2 ? `${hold} hold · ${challengers} in reach` : undefined;
  assert.equal(summary(), expected, 'Rank stability uses both qualifying counts');
  browser.location.hash = page.captures.board + '&pinnedOnly=1';
  refresh(browser);
  assert.equal(summary(), expected, 'The rank-band line retains the whole-board basis with pins');
  browser.location.hash = page.captures.filtered;
  refresh(browser);
  assert.equal(summary(), undefined, 'The filtered view omits the whole-board rank-band line');
  browser.location.hash = page.captures.board;
  for (const sparse of [{ hold: 1, challengers: 2 }, { hold: 2, challengers: 1 }]) {
    browser.RadarModel.rankStability = () => sparse;
    refresh(browser);
    assert.equal(summary(), undefined, 'A singleton suppresses the paired rank-band summary');
  }
}
{
  const [view, browser] = openPage(page, page.captures.board);
  const line = () => view.innerHTML.match(/<span id=value-mix\b[^>]*><b>Value mix<\/b> · ([^<]+)<\/span>/)?.[1];
  const total = rows.reduce((sum, row) => sum + row.implied_value_usd, 0);
  const expected = line();
  if (mixRecount.size >= 3 && [...mixRecount.values()].every(group => group.count >= 2)) {
    const [first, second] = [...mixRecount.values()].map(group => group.value).sort((a, b) => b - a);
    const labels = [first, second, total - first - second].map(value => (100 * (value / total)).toFixed(0) + '%');
    assert.deepEqual(expected?.match(/\d+%/g), labels, 'The board shows the full value split from the direct recount');
    assert(expected.endsWith('Other ' + labels[2]));
  }
  browser.location.hash = page.captures.board + '&pinnedOnly=1';
  runInContext('render()', browser);
  assert.equal(line(), expected, 'Value mix still covers all ranked rows in pins-only mode');
  browser.location.hash = page.captures.filtered;
  runInContext('render()', browser);
  assert.equal(line(), undefined, 'The filtered view omits the all-ranks value mix');
  browser.location.hash = page.captures.board;
  browser.RadarModel.valueMix = () => ({ total: 100, groups: [
    { family: 'vault', count: 1, value: 70 },
    { family: 'lend', count: rows.length - 3, value: 20 },
    { family: 'dex', count: 2, value: 10 }
  ] });
  runInContext('render()', browser);
  assert.equal(line(), 'Lend. 20% · Other 80%', 'A singleton is grouped with the smaller qualifying family');
}
{
  const [view, browser] = openPage(page, page.captures.board);
  const verdictLine = () => [...view.innerHTML.matchAll(/<span id=farm-verdicts\b[^>]*><b>Farm verdicts<\/b> · ([^<]+)<\/span>/g)]
    .map(([, text]) => text);
  const { farm, marginal, skip } = verdictRecount;
  const positive = farm === 1 || marginal === 1
    ? [[farm + marginal, 'FARM/MARGINAL']]
    : [[farm, 'FARM'], [marginal, 'MARGINAL']];
  const labels = [...positive, [skip, 'SKIP']].filter(([count]) => count >= 2).map(pair => pair.join(' '));
  const expected = labels.length ? [labels.join(' · ')] : [];
  assert.deepEqual(verdictLine(), expected, 'Board verdict line agrees with the shipped plans');
  browser.location.hash = page.captures.board + '&pinnedOnly=1';
  runInContext('render()', browser);
  assert.deepEqual(verdictLine(), expected, 'The board verdict line still covers all ranks in pins-only mode');
  browser.location.hash = page.captures.filtered;
  runInContext('render()', browser);
  assert.deepEqual(verdictLine(), [], 'The filtered board omits the all-ranks verdict line');
  if (!radar.launch.fitted) {
    browser.location.hash = page.captures.board + '&odds=0';
    runInContext('render()', browser);
    assert.deepEqual(verdictLine(), [`${rows.length} SKIP`], 'Verdicts follow the active launch scenario even when no FARM plan remains');
  }
}
{
  const [view, browser] = openPage(page, page.captures.board);
  const radarLine = () => [...view.innerHTML.matchAll(/<small id=radar-signals\b[^>]*><b>Radar<\/b> · ([^<]+)<\/small>/g)]
    .map(([, text]) => text);
  const qualifies = count => count >= 2 && count < rows.length;
  const movers = [[radarRecount.up, '↑'], [radarRecount.down, '↓']]
    .filter(([count]) => qualifies(count)).map(([count, arrow]) => arrow + count);
  const expected = [qualifies(radarRecount.recent) && `${radarRecount.recent} new in 30d`,
    movers.length && `7d TVL move ≥25% · ${movers.join(' ')}`].filter(Boolean);
  const summary = expected.length ? [expected.join(' · ')] : [];
  assert.deepEqual(radarLine(), summary, 'Ranked board shows one summary of the full population');
  browser.location.hash = page.captures.board + '&pinnedOnly=1';
  runInContext('render()', browser);
  assert.deepEqual(radarLine(), summary, 'Showing only pins still counts the full population');
  browser.location.hash = page.captures.board;
  const radarSignals = browser.RadarModel.radarSignals;
  browser.RadarModel.radarSignals = () => ({ recent: 1, up: 2, down: rows.length });
  runInContext('render()', browser);
  assert.deepEqual(radarLine(), ['7d TVL move ≥25% · ↑2'], 'Radar omits singleton and whole-population signals');
  browser.RadarModel.radarSignals = () => ({ recent: 0, up: 1, down: 0 });
  runInContext('render()', browser);
  assert.deepEqual(radarLine(), [], 'Radar omits the summary when no signals qualify');
  browser.RadarModel.radarSignals = radarSignals;
  runInContext('render()', browser);
  const split = () => view.innerHTML.match(/<section id=capital-split[^]*?<\/section>/)?.[0];
  assert.match(split(), /Split \$100K/);
  assert.match(split(), /type=number data-field=splitBudget aria-label="Split budget in USD"/);
  const before = split();
  view.events.get('change')({ target: { dataset: { field: 'splitBudget' }, validity: { valid: true }, value: '5000' } });
  browser.events.get('hashchange')();
  const pins = new Set(new URLSearchParams(page.captures.board.slice(1)).get('pins').split(' '));
  const { capital } = farmModel.allocateCapital(radar.rows, 5000, { pins });
  assert(split().includes(`<th scope=row>Total</th><td>${browser.radarData.page.capital(capital)}</td>`));
  assert.match(split(), /value="5000"/);
  assert.notEqual(split(), before, 'Editing the split budget recomputes the panel');
  const fixture = [
    { slug: 'fixture-farm', name: 'Farm Example', apr: .5 },
    { slug: 'fixture-watch', name: 'Fixture & Co.', apr: .23 }
  ].map(({ slug, name, apr }) => {
    const p = { category: 'CDP', tvl_usd: 5800000, chains: ['Ethereum'], slug, name };
    const v = { family: 'lend', drift: 1, age_used: 3, launch_odds: .52, fitted: 1e6, cap_high: 2e6, apr };
    const plan = farmModel.farmPlan(p, v, 0);
    return { p, v, plan };
  });
  const renderFixture = odds => browser.radarData.page.capitalSplit(fixture,
    { splitBudget: 1e5, capitalBudget: 1e5 }, entry => entry.plan, new Set(), {}, odds);
  const notePattern = /<span class=split-note title="([^"]+)">([^<]+)<\/span>/;
  const renderedNote = notePattern.exec(renderFixture(72));
  assert.deepEqual(renderedNote?.slice(1), [
    'First $5K at 52% launch odds yields -$63.77 expected net',
    'Fixture &amp; Co. −$64/$5K at 52%, funded at 72% in Portfolio.'
  ], 'Funding a watch plan shows its excluded first tranche and expected loss');
  assert.equal(renderFixture(52).includes('class=split-note'), false, 'No note for an unfunded watch plan');
}
const [, fetched] = /fetched (\S+)$/.exec(snapshot.source) ?? [];
assert(fetched?.startsWith(snapshot.as_of), 'Fetch timestamp is on the snapshot date');
assert.equal(new Date(fetched).toISOString(), fetched, 'Fetch timestamp is canonical ISO 8601');
const timeTag = `<time datetime="${snapshot.as_of}" title="${snapshot.source}">Snapshot ${snapshot.as_of}</time>`;
assert.equal(stamp.innerHTML, timeTag + `<small>${config.version}</small>`,
  'Masthead shows snapshot provenance');
console.log(`Snapshot verified: ${snapshot.as_of} · fetched ${fetched} · ${config.version}`);
checkPageCoverage(cover.innerHTML, 'Ranked board');
const ledger = cover.innerHTML.match(/<small id=coverage-ledger><b>COVERAGE LEDGER<\/b> · (.*?)<\/small>/s)?.[1]
  .replace(/<[^>]+>/g, '').replaceAll(/\s+/g, ' ');
const coveragePattern = /^(\d+) protocols = (\d+) ranked \((\d+) watchlist \+ (\d+) others\) \+ (\d+) token records \+ (\d+) product screens \((.+)\)(?: \+ (\d+) without positive TVL)?$/;
const parts = ledger?.match(coveragePattern);
assert(parts, 'Rendered coverage ledger');
const [total, ranked, listed, more, recorded, screened] = parts.slice(1, 7).map(Number);
const noTvl = Number(parts[8] || 0);
const productCounts = parts[7].split(' · ').map(segment => Number(/ (\d+)$/.exec(segment)?.[1]));
assert.equal(total, snapshot.protocols.length, 'Ledger snapshot total');
assert.equal(ranked, rows.length, 'Ledger ranked count matches board rows');
assert.equal(listed, watch, 'Ledger ranked watchlist count');
assert.equal(listed + more, ranked, 'Ledger ranked split');
assert.equal(recorded, snapshot.protocols.filter(accounting.hasRecord).length, 'Ledger token records');
assert.equal(productCounts.reduce((sum, n) => sum + n, 0), screened, 'Ledger product-screen split');
assert.equal(ranked + recorded + screened + noTvl, total, 'Ledger sums to snapshot total');
const recordedScreens = aside.filter(entry => accounting.hasRecord(entry.p)).length;
const boardScreens = aside.length - recordedScreens;
assert.equal(boardScreens, screened + noTvl, 'Board and fit screen scopes');
assert.equal(recorded, fit + unused + recordedScreens, 'Token records reconcile with screen and fit counts');
assert(tabs.innerHTML.includes(`Screens ${boardScreens + recordedScreens}`), 'Screens tab shows all exclusions');
assert(tabs.innerHTML.includes('Priced tokens ' + radar.priced.length));
if (!radar.launch.fitted) {
  assert.match(cover.innerHTML, /data-field=odds type=number min=0 max=100 step=any value=50/);
  for (const [odds, expected] of [['0', 0], ['37.5', .375], ['100', 1], ['101', .5], ['invalid', .5]]) {
    const [board, planContext] = openPage(page, '#odds=' + odds);
    assert(board.innerHTML.includes(`data-field=odds type=number min=0 max=100 step=any value=${100 * expected}>`));
    const plan = runInContext('planFor(rows[0])', planContext);
    assert.equal(plan.launch_odds, expected);
    assert.equal(plan.expected_reward, exact(expected * plan.drop));
    assert.equal(plan.net, exact(plan.expected_reward - plan.all_in));
    assert.equal(plan.verdict, verdictOf(plan, radar.rows[0].v.caution));
  }
}
const screenSummary = `${aside.length} exclusions: ${screened + noTvl} board exclusions and ${recordedScreens} trading-fit exclusions`;
assert(page.evidence.tables.aside[0].startsWith(screenSummary));
const fitBand = [capFit.band_low, capFit.band_high].map(bound => bound.toFixed(2));
assert.deepEqual(bands[0].multipliers.map(bound => bound.toFixed(2)), fitBand, 'Diagnostic cap band matches the report');
console.log('Coverage ledger verified:', ledger);

// Refit without the test records, then recompute points, quantiles, coverage and ranks independently.
const groups = new Map();
for (const p of snapshot.protocols) {
  if (p.gecko_id == null && p.symbol == null && p.mcap_usd == null) continue;
  const key = (p.symbol || p.gecko_id || p.slug).toLowerCase();
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(p);
}
const partitions = Array.from({ length: 5 }, () => new Set());
[...groups.values()].forEach((group, i) => group.forEach(p => partitions[i % partitions.length].add(p)));
assert.equal(partitions.reduce((n, fold) => n + fold.size, 0), recorded, 'Model check cohort matches ledger');
const age = p => p.listed_at ? Math.max(0, Math.floor((Date.parse(snapshot.as_of) - Date.parse(p.listed_at)) / 86400000)) : null;
const ages = radar.rows.filter(({ p, watch }) => watch || !value.productOf(p)).map(({ p }) => age(p))
  .filter(age => age != null).sort((a, b) => a - b);
const medianAge = ages[Math.floor(ages.length / 2)] ?? 365;
const familyByCategory = new Map(page.tables.families.flatMap(([key, , categories]) => categories.map(c => [c, key])));
const scoreFamilies = page.tables.families.slice(0, -1).map(([key]) => key);
function refit(outer, inner = new Set(), chronological = false, fallback = chronological ? 365 : medianAge) {
  const protocols = snapshot.protocols.filter(p => !outer.has(p) && !inner.has(p));
  const fit = model.calibrate({ ...snapshot, protocols }, fallback, [], true, chronological);
  assert(fit.k === Infinity || fit.k === 4, 'Family intercepts use shrinkage');
  const families = page.tables.families.map(([key]) => key);
  const penalty = [0, ...families.map(() => 5), 64, 64];
  const dimensions = penalty.length;
  const gram = penalty.map((d, i) => penalty.map((_, j) => i === j ? d : 0));
  const target = Array(dimensions).fill(0);
  assert.equal(config.rank_ridge, 5, 'Rank family calibration ridge');
  assert.equal(config.rank_feature_ridge, 64, 'Rank feature calibration ridge');
  for (const { p, tc, mcap } of fit.points) {
    const { family, cap, score } = factors(p, fit, tc, fallback);
    const x = [1, ...families.map(key => Number(family === key)), ...rankFeatures(p)];
    const residual = Math.log(mcap) - Math.log(cap * score);
    for (let j = 0; j < dimensions; j++) {
      target[j] += x[j] * residual;
      for (let k = 0; k < dimensions; k++) gram[j][k] += x[j] * x[k];
    }
  }
  const [base, ...weights] = value.solve(gram, target);
  const scales = new Map(families.map((family, i) => [family, Math.exp(base + weights[i])]));
  const coefficients = weights.slice(families.length);
  for (const [family, scale] of scales) {
    assert(Math.abs(fit.rankScale(family) / scale - 1) < 1e-12, 'Group ridge factor for ' + family);
  }
  for (const { p, f } of fit.points) {
    const factor = rankFactor(p, f, { scales, coefficients });
    assert(Math.abs(fit.rankScale(f, p) / factor - 1) < 1e-12, 'Rank feature factor for ' + p.slug);
  }
  const ridge = independentRidge(fit.points, fallback);
  const weight = independentBlendWeight(protocols, chronological, fallback);
  assert.equal(fit.blendWeight, weight, 'Blend weight comes from inner predictions on training rows');
  return { fit, scales, coefficients, ridge, weight, fallback };
}
function rankFeatures(p) {
  const growth = Math.max(-25, Math.min(40, p.change_7d ?? 0));
  return [Number(p.chains.length >= 2), 3 * Math.log1p(growth * .01)];
}
function factors(p, fit, carried, fallback) {
  const family = familyByCategory.get(p.category) || 'infra';
  const drift = 1 + Math.max(-30, Math.min(50, p.change_7d ?? 0)) / 100;
  const tvl = carried ?? p.tvl_usd * drift;
  const inputs = [1, Math.log(p.tvl_usd / 1e8), Math.log(1 + (age(p) ?? fallback) / 365), Math.log(drift),
    ...scoreFamilies.map(key => Number(key === family))];
  const logOdds = fit.score.w.reduce((sum, weight, i) => sum + inputs[i] * weight, 0);
  const score = 1 / (1 + Math.exp(-logOdds));
  const haircut = /^Liquid (Staking|Restaking)$/.test(p.category) || /\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/.test(p.name) ? .65 : 1;
  return { family, cap: tvl * fit.families[family].multiple * (tvl / 1e8) ** fit.slope, score, haircut };
}
function rankFactor(p, family, { scales, coefficients }) {
  const logFactor = rankFeatures(p).reduce((sum, x, i) => sum + x * coefficients[i], 0);
  return scales.get(family) * Math.exp(logFactor);
}
function independentRidge(points, fallback) {
  const familyKeys = page.tables.families.map(([key]) => key);
  const features = (p, tvl = p.tvl_usd) => {
    const family = familyByCategory.get(p.category) || 'infra';
    const change = Math.max(-30, Math.min(50, p.change_7d ?? 0));
    return [1, Math.log(tvl / 1e8), ...familyKeys.map(k => Number(k === family)),
      3 * Math.log1p(change / 100), Number(p.chains.length > 1), Math.log(1 + (age(p) ?? fallback) / 365)];
  };
  const diag = [0, points.length, ...familyKeys.map(() => 20), 40, 40, 40];
  const gram = diag.map((d, i) => diag.map((_, j) => i === j ? d : 0));
  const rhs = diag.map(() => 0);
  for (const { p, tvl, mcap } of points) {
    const x = features(p, tvl);
    const y = Math.max(-3, Math.min(3, Math.log(mcap / (tvl / 4))));
    x.forEach((xi, i) => {
      rhs[i] += y * xi;
      x.forEach((xj, j) => { gram[i][j] += xi * xj; });
    });
  }
  const w = value.solve(gram, rhs);
  return (p, haircut) => p.tvl_usd / 4 * Math.exp(features(p).reduce((n, x, i) => n + x * w[i], 0)) * haircut;
}
function independentBlendWeight(protocols, chronological, fallback) {
  const token = p => p.gecko_id || p.symbol || p.slug;
  const ticker = p => (p.symbol || token(p)).toLowerCase();
  const priced = p => p.mcap_usd > 0 && p.tvl_usd > 0;
  let splits;
  if (chronological) {
    const dated = protocols.filter(p => p.listed_at);
    const prices = dated.filter(priced).sort((a, b) => Date.parse(a.listed_at) - Date.parse(b.listed_at));
    const cuts = [...[1/4, 1/2, 2/3, 5/6].map(q => Date.parse(prices[Math.floor(q * prices.length)]?.listed_at)), Infinity];
    splits = cuts.slice(0, 4).map((cut, i) => {
      const test = prices.filter(p => Date.parse(p.listed_at) >= cut && Date.parse(p.listed_at) < cuts[i + 1]);
      return [test, dated.filter(p => Date.parse(p.listed_at) < cut && !test.some(q =>
        token(q) === token(p) || (p.symbol && q.symbol?.toLowerCase() === p.symbol.toLowerCase())))];
    });
  } else {
    const groups = [...new Set(protocols.filter(accounting.hasRecord).map(ticker))];
    const fold = p => accounting.hasRecord(p) ? groups.indexOf(ticker(p)) % 5 : -1;
    splits = Array.from({ length: 5 }, (_, i) => [
      protocols.filter(p => priced(p) && fold(p) === i), protocols.filter(p => fold(p) !== i)
    ]);
  }
  const points = splits.flatMap(([test, train]) => {
    if (!test.length || !train.some(p => priced(p) && !value.productOf(p))) return [];
    const fit = model.calibrate({ ...snapshot, protocols: train }, fallback, ['tvlBlend'], false);
    const anchor = independentRidge(fit.points, fallback);
    return test.map(p => {
      const { cap, score, family, haircut } = factors(p, fit, undefined, fallback);
      return { cap: p.mcap_usd, a: cap * score * fit.rankScale(family, p) * haircut, b: anchor(p, haircut) };
    });
  });
  if (!points.length) return 0;
  let chosen = 0, loss = Infinity;
  for (let i = 0; i <= 8; i++) {
    const w = i / 8;
    const errors = points.map(({ cap, a, b }) => Math.abs(Math.log(roundValue(a, b, w) / cap)));
    const objective = midpoint(errors);
    if (objective < loss) { chosen = w; loss = objective; }
  }
  return chosen;
}
function roundValue(base, anchor, weight) {
  return Math.max(1, Math.round(Math.exp(Math.log(base) * (1 - weight) + Math.log(anchor) * weight)));
}
function predict(p, refit) {
  const { fit, fallback, ridge, weight } = refit;
  const { family, cap, score, haircut } = factors(p, fit, undefined, fallback);
  const base = cap * score * rankFactor(p, family, refit) * haircut;
  return weight ? roundValue(base, ridge(p, haircut), weight) : Math.max(1, Math.round(base));
}
const priced = partitions.map(fold => [...fold].filter(p => p.mcap_usd > 0));
const logError = (p, fit) => Math.log(p.mcap_usd) - Math.log(predict(p, fit));
function multipliers(errors) {
  if (!errors.length) return [1, 1];
  const center = midpoint(errors);
  const distances = errors.map(error => Math.abs(error - center)).sort((a, b) => a - b);
  const rank = Math.min(Math.ceil(valueCoverage * (errors.length + 1)), errors.length);
  return [-1, 1].map(sign => Math.exp(center + sign * distances[rank - 1]));
}
function midpoint(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}
let hits = 0;
const caps = [], predictions = [], misses = [], residuals = [];
const groupedForecasts = new Map();
const bandResults = new Map();
for (const [i, fold] of partitions.entries()) {
  const fit = refit(fold);
  const errors = partitions.flatMap((inner, j) => {
    if (inner === fold) return [];
    const innerFit = refit(fold, inner);
    return priced[j].map(p => logError(p, innerFit));
  });
  assert.equal(errors.length + priced[i].length, priced.flat().length, 'Inner coverage uses only non-test folds');
  const [lower, upper] = multipliers(errors);
  for (const p of priced[i]) {
    const implied = predict(p, fit);
    const low = Math.round(implied * lower), high = Math.round(implied * upper);
    assert(Number.isFinite(implied) && implied > 0 && low <= high, `Held-out value and range for ${p.slug}`);
    caps.push(p.mcap_usd);
    predictions.push(implied);
    groupedForecasts.set(p.slug, implied);
    residuals.push(Math.log(p.mcap_usd) - Math.log(implied));
    misses.push(implied >= p.mcap_usd ? implied / p.mcap_usd : p.mcap_usd / implied);
    const hit = p.mcap_usd >= low && p.mcap_usd <= high;
    bandResults.set(p.slug, hit);
    hits += Number(hit);
  }
}
function midranks(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return values.map(x => (sorted.indexOf(x) + sorted.lastIndexOf(x)) / 2);
}
const n = caps.length, center = (n - 1) / 2;
const x = midranks(predictions), y = midranks(caps);
let covariance = 0, varianceX = 0, varianceY = 0;
for (const [i, rankX] of x.entries()) {
  const dx = rankX - center, dy = y[i] - center;
  covariance += dx * dy;
  varianceX += dx ** 2;
  varianceY += dy ** 2;
}
misses.sort((a, b) => a - b);
const medianMiss = n ? (misses[Math.floor((n - 1) / 2)] + misses[Math.floor(n / 2)]) / 2 : null;
const share = n ? hits / n : null;
const rho = varianceX && varianceY ? covariance / Math.sqrt(varianceX * varianceY) : null;
const computed = runInContext('valueCheck', context);
assert.equal(computed.n, n, 'Model check scored records');
assert.equal(computed.total, recorded, 'Model check total records');
for (const [metric, expected] of Object.entries({ miss: medianMiss, inside: share, rho })) {
  assert(expected == null ? computed[metric] === null : Math.abs(computed[metric] - expected) < 1e-12, 'Model check ' + metric);
}
const bounds = multipliers(residuals);
assert(bounds.every((bound, i) => Math.abs(computed.band[i] - bound) < 1e-12), 'Live range multipliers');
const calibration = model.calibrationPoints(radar.priced);
const fitTokens = new Map(capFit.points.map(({ p, mcap }) => [p.slug, [p.name, mcap]]));
assert.equal(calibration.length, fitTokens.size, 'One point per priced fit token');
assert.equal(new Set(calibration.map(p => p.slug)).size, fitTokens.size, 'Unique calibration points');
const outOfFoldLabel = 'grouped five-fold out-of-fold';
for (const { slug, name, actual, implied, basis } of calibration) {
  assert.deepEqual([name, actual], fitTokens.get(slug), slug + ': fit token observed cap');
  assert(implied > 0 && Number.isFinite(implied), slug + ': positive model value');
  assert.equal(implied, groupedForecasts.get(slug), slug + ': independently refitted grouped prediction');
  assert.equal(basis, outOfFoldLabel, slug + ': explicit prediction basis');
}
const unscored = Object.freeze({ p: Object.freeze({ slug: 'sample', name: 'Sample' }), actual: 20, inSample: 15 });
assert.deepEqual(model.calibrationPoints(Object.freeze([unscored])),
  [{ slug: 'sample', name: 'Sample', actual: 20, implied: 15, basis: 'in-sample' }], 'Pure, labelled fallback');
const chartRecords = [...fitTokens].map(([slug, [, actual]]) => ({ slug, actual, implied: groupedForecasts.get(slug) }));
const chartMiss = midpoint(chartRecords.map(({ actual, implied }) => Math.abs(Math.log10(implied) - Math.log10(actual))));
const chartHits = chartRecords.filter(({ actual, implied }) =>
  actual >= Math.round(implied * bounds[0]) && actual <= Math.round(implied * bounds[1])).length;
const caption = `n=${fitTokens.size} · median |log10 miss| ${chartMiss.toFixed(3)} · ${(100 * chartHits / fitTokens.size).toFixed(1)}% inside pooled ${valueCoveragePercent}% band`;
const fullFit = refit(new Set());
const refitRanks = (() => {
  // Reuse the fitting primitives and replay sampling, scoring and rank cutoffs outside the board builder.
  const sandbox = createContext({ RadarValue: value, RadarFarm: farmModel, RadarLaunch: { launchOddsModel } });
  const source = readFileSync(join(dashboard, 'model.js'), 'utf8');
  runInContext(source.replace('return{closestPeers,use,', 'return{fitCurve,fitRankScale,closestPeers,use,'), sandbox);
  const { fitCurve, fitRankScale, use } = sandbox.RadarModel;
  use(page.tables);
  const { fit, weight } = fullFit;
  const candidates = radar.rows.map(({ p }) => {
    const { family, haircut } = factors(p, fit, undefined, medianAge);
    const drift = 1 + Math.max(-30, Math.min(50, p.change_7d ?? 0)) / 100;
    return { p, family, haircut, tvl: p.tvl_usd * drift, tracked: age(p) ?? medianAge, places: [] };
  });
  let seed = 7;
  const random = () => {
    seed = (16_807 * seed) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  for (let draw = 0; draw < config.rank_refits; draw++) {
    const sample = Array.from(fit.points, () => fit.points[Math.floor(random() * fit.points.length)]);
    const curve = fitCurve(sample, fit.k, true);
    const score = fit.score.boot(random);
    const scale = fitRankScale(sample, curve, score, snapshot.as_of, medianAge, []);
    const ridge = weight ? independentRidge(sample, medianAge) : null;
    const ranked = candidates.map(candidate => {
      const { p, family, haircut, tvl, tracked } = candidate;
      const cap = tvl * curve.fams[family].multiple * (tvl / config.ref_tvl) ** curve.b;
      const base = cap * score(p, tracked) * scale(family, p) * haircut;
      const implied = weight ? Math.exp((1 - weight) * Math.log(base) + weight * Math.log(ridge(p, haircut))) : base;
      return { candidate, implied };
    }).sort((a, b) => b.implied - a.implied || value.bySlug(a.candidate.p, b.candidate.p));
    ranked.forEach(({ candidate }, i) => candidate.places.push(i + 1));
  }
  return new Map(candidates.map(({ p, places }) => {
    places.sort((a, b) => a - b);
    const tail = Math.floor(places.length * .1);
    return [p.slug, [places[tail], places[places.length - tail - 1]]];
  }));
})();
const valuePartsBySlug = new Map();
const compareTerms = new Map();
function strongest(parts, sign) {
  return parts.map((amount, index) => ({ index, amount })).filter(({ amount }) => sign * amount > 0)
    .sort((a, b) => sign * (b.amount - a.amount) || a.index - b.index)[0] ?? null;
}
for (const row of rows) {
  const { slug: rowId } = row;
  const p = protocols.get(rowId);
  const projectedValue = predict(p, fullFit);
  assert.equal(row.implied_value_usd, projectedValue, row.slug + ': point value');
  assert.equal(row.implied_low_usd, Math.round(projectedValue * bounds[0]), row.slug + ': range low');
  assert.equal(row.implied_high_usd, Math.round(projectedValue * bounds[1]), row.slug + ': range high');
  const reference = { ...p, tvl_usd: 1e8, change_7d: 0, listed_at: snapshot.as_of, category: '', chains: [] };
  const tvl = Object.assign({}, reference, { tvl_usd: p.tvl_usd });
  const growth = Object.assign({}, tvl, { change_7d: p.change_7d });
  const tracked = Object.assign({}, growth, { listed_at: p.listed_at });
  const family = Object.assign({}, tracked, { category: p.category });
  const { fit: trialFit, fallback: trialFallback, ridge: trialRidge, weight: trialWeight } = fullFit;
  const valueAtStage = candidate => {
    const { family, cap, score } = factors(candidate, trialFit, undefined, trialFallback);
    const adjusted = cap * score * rankFactor(candidate, family, fullFit);
    return trialWeight ? roundValue(adjusted, trialRidge(candidate, 1), trialWeight) : Math.max(1, Math.round(adjusted));
  };
  const stages = [reference, tvl, growth, tracked, family, p].map(valueAtStage);
  const parts = stages.concat(projectedValue).map((value, i) => value - (i ? stages[i - 1] : 0));
  assert(parts.every(Number.isSafeInteger), `${rowId}: integer USD parts`);
  const sum = parts.reduce((total, amount) => total + amount, 0);
  assert.equal(sum, projectedValue, `${rowId}: independently reconciled total`);
  const inputRow = modelRows.get(row.slug);
  const inputModel = { fit: capFit, asOf: snapshot.as_of };
  assert.deepEqual(model.valueBreakdown(inputRow, inputModel),
    { total: projectedValue, parts }, `${rowId}: individual value contributions and total`);
  assert.deepEqual(model.valueDrivers(inputRow, inputModel), {
    parts, total: projectedValue, positive: strongest(parts, 1), negative: strongest(parts, -1)
  }, row.slug + ': driver parts, implied value and both signs');
  valuePartsBySlug.set(rowId, parts.concat(projectedValue));

  const neutralStages = [reference, tvl, growth, tracked, family, p, p].map((q, i) => {
    const { weight, ridge, fallback, fit } = fullFit;
    const { family, cap, haircut } = factors(q, fit, undefined, fallback);
    const adjustment = i === 6 ? haircut : 1;
    const base = cap * rankFactor(q, family, fullFit) * adjustment;
    return weight ? roundValue(base, ridge(q, adjustment), weight) : Math.max(1, Math.round(base));
  });
  const [start, size, drift, aged, , , neutral] = neutralStages;
  compareTerms.set(row.slug, {
    'Base & other': start + neutral - aged,
    TVL: size - start, '7d growth': drift - size, Age: aged - drift, 'Token score': projectedValue - neutral
  });
} // Independent value-driver recount.
console.log('Reconciled value drivers for', valuePartsBySlug.size, 'board rows.');
{
  const asOf = '2026-11-14';
  const p = Object.freeze({ tvl_usd: config.ref_tvl * 2, change_7d: 7, listed_at: '2024-01-01',
    category: 'Derivatives', chains: Object.freeze(['First', 'Second']) });
  const row = Object.freeze({ p, v: Object.freeze({ age_used: 365, haircut: 1 }) });
  const families = Object.freeze(Object.fromEntries(radar.families.map(([key]) => [
    key, Object.freeze({ key, multiple: 1 / config.ref_tvl })
  ])));
  const fixture = values => Object.freeze({
    asOf,
    fit: Object.freeze({
      families, dropped: Object.freeze([]), growth: () => 0, rankScale: () => 1, slope: 0,
      score: Object.freeze({ F(q) {
        const stage = q.chains.length > 1 ? 5 : q.category ? 4 : q.listed_at !== asOf ? 3 :
          q.change_7d ? 2 : q.tvl_usd === p.tvl_usd ? 1 : 0;
        return values[stage] * config.ref_tvl / q.tvl_usd;
      } })
    })
  });
  const tied = fixture([50, 120, 190, 150, 110, 110]);
  const expected = { parts: [50, 70, 70, -40, -40, 0, 0], total: 110,
    positive: { index: 1, amount: 70 }, negative: { index: 3, amount: -40 } };
  assert.deepEqual(model.valueDrivers(row, tied), expected, 'Value driver ties favor the first detail term');
  const flat = fixture([50, 50, 50, 50, 50, 50]);
  assert.deepEqual(model.valueDrivers(row, flat), { parts: [50, 0, 0, 0, 0, 0, 0], total: 50,
    positive: { index: 0, amount: 50 }, negative: null }, 'Reference contributes positively and zero has no sign');
  assert.deepEqual(model.valueDrivers(row, tied), expected, 'Value driver results are deterministic with frozen inputs');
}
console.log('Verified value driver selection for all ranked rows, ties in detail order, zero deltas and determinism.');
assert(cover.innerHTML.includes('token-record score × rank calibration × haircut'), 'Board formula includes rank calibration');
const holdoutTitle = '<b>HOLDOUT CHECK</b> · 5 folds';
const expectedModelCheck = `${holdoutTitle} · ${n} priced / ${recorded} token records · ${medianMiss?.toFixed(1) ?? '—'}× median miss · ` +
  `${share == null ? '—' : (100 * share).toFixed(1) + '%'} hit (${valueCoveragePercent}% band) · Spearman ${rho?.toFixed(2) ?? '—'} · TVL ridge blend · inner median log miss`;
const renderedModelCheck = html => /<small[^>]*>(<b>HOLDOUT CHECK<\/b>[^<]*)<\/small>/.exec(html)?.[1];
assert.equal(renderedModelCheck(cover.innerHTML), expectedModelCheck, 'Board model check display');
console.log('Model check verified:', expectedModelCheck.replace(/<\/?b>/g, ''));
const bandRange = bounds.map(bound => `${bound.toPrecision(4)}×`).join('–');
console.log(`Range verified: ${hits}/${n} held out; ${bandRange} each board point.`);

function scoreWindows(windows, column) {
  const held = windows.flatMap(({ test }) => test);
  const factors = held.map(row => Math.max(row.cap / row[column], row[column] / row.cap)).sort((a, b) => a - b);
  const found = windows.reduce((total, { test, prior }) => {
    if (!prior.length) return total;
    const [lo, hi] = multipliers(prior.map(row => Math.log(row.cap) - Math.log(row[column])));
    return total + test.filter(row => row.cap >= Math.round(lo * row[column]) && row.cap <= Math.round(hi * row[column])).length;
  }, 0);
  const ranks = key => midranks(held.map(row => row[key])).map(rank => rank - (held.length - 1) / 2);
  const a = ranks('cap'), b = ranks(column);
  const product = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0);
  return { n: held.length, miss: (factors[Math.floor((held.length - 1) / 2)] + factors[Math.floor(held.length / 2)]) / 2,
    inside: found / held.length, rho: product(a, b) / Math.sqrt(product(a, a) * product(b, b)) };
}
const flatPoint = p => ({ cap: p.mcap_usd, flat: Math.max(1, Math.round(p.tvl_usd / 4)) });
const flatFolds = priced.map(fold => fold.map(flatPoint));
const foldBaseline = scoreWindows(flatFolds.map((test, i) => ({ test, prior: flatFolds.flatMap((fold, j) => i === j ? [] : fold) })), 'flat');
const datedPrices = snapshot.protocols.filter(p => p.listed_at && p.mcap_usd > 0 && p.tvl_usd > 0)
  .sort((a, b) => Date.parse(a.listed_at) - Date.parse(b.listed_at));
const cutAt = fraction => Date.parse(datedPrices[Math.floor(datedPrices.length * fraction)].listed_at);
const cutoffs = [cutAt(1/4), cutAt(1/2), cutAt(2/3), cutAt(5/6), Infinity];
const datedFolds = cutoffs.slice(0, -1).map((start, i) => {
  const group = datedPrices.filter(p => Date.parse(p.listed_at) >= start && Date.parse(p.listed_at) < cutoffs[i + 1]);
  const sharesToken = p => group.some(q => (q.gecko_id || q.symbol || q.slug) === (p.gecko_id || p.symbol || p.slug) ||
    (p.symbol && q.symbol?.toLowerCase() === p.symbol.toLowerCase()));
  const excluded = new Set(snapshot.protocols.filter(p => !(Date.parse(p.listed_at) < start) || sharesToken(p)));
  return { group, excluded, sharesToken };
});
function forwardWindows(predictFold) {
  const forward = [], past = [];
  for (const [i, { group, excluded, sharesToken }] of datedFolds.entries()) {
    const predict = predictFold(excluded);
    const test = group.map(p => ({ ...flatPoint(p), model: predict(p), date: p.listed_at }));
    if (i) forward.push({ test, prior: past.filter(({ p }) => !sharesToken(p)).map(({ point }) => point) });
    past.push(...group.map((p, j) => ({ p, point: test[j] })));
  }
  return forward;
}
const forward = forwardWindows(excluded => { const fit = refit(excluded, new Set(), true); return p => predict(p, fit); });
const forwardModel = scoreWindows(forward, 'model'), forwardBaseline = scoreWindows(forward, 'flat');
const forwardDates = forward.filter(window => window.prior.length).flatMap(window => window.test.map(point => point.date)).sort();
assert.deepEqual([computed.walkForward.start, computed.walkForward.end], [forwardDates[0], forwardDates.at(-1)],
  'Walk-forward value error uses the actual scored first-tracked window');
for (const [label, actual, expected] of [
  ['Grouped baseline', computed.baseline, foldBaseline],
  ['Walk-forward model', computed.walkForward, forwardModel],
  ['Walk-forward baseline', computed.walkForward.baseline, forwardBaseline]
]) {
  for (const [metric, number] of Object.entries(expected)) {
    assert(Math.abs(actual[metric] - number) < 1e-12, `${label} ${metric}`);
  }
}
const checkFigures = ({ miss, inside, rho }) => `${miss.toFixed(2)}×/${(100 * inside).toFixed(1)}%/${rho.toFixed(2)}`;
const walkDisplay = `<b>WALK-FORWARD</b> (${forwardModel.n}) · Median miss / ${valueCoveragePercent}% hit / Spearman · ` +
  `Model ${checkFigures(forwardModel)} · 0.25× TVL ${checkFigures(forwardBaseline)} · Holdout TVL ${checkFigures(foldBaseline)}`;
const shownWalk = html => html.match(/<small class=walk-check\b[^>]*>(.*?)<\/small>/)?.[1];
assert.equal(shownWalk(cover.innerHTML), walkDisplay, 'Board walk-forward and baseline display');
context.location.hash = '#' + 'tab=model';
refresh(context);
assert.equal(renderedModelCheck(pageView.innerHTML), expectedModelCheck, 'Model section grouped check display');
assert.equal(shownWalk(pageView.innerHTML), walkDisplay, 'Model section walk-forward and baseline display');
console.log('Walk-forward and baselines verified:', walkDisplay.replace(/<\/?b>/g, ''));

{
  const pooledTvl = new Map();
  for (const p of snapshot.protocols) {
    if (!(p.mcap_usd > 0 && p.tvl_usd > 0) || screenProtocol(p, true)) continue;
    const key = p.gecko_id || p.symbol || p.slug;
    pooledTvl.set(key, (pooledTvl.get(key) || 0) + p.tvl_usd);
  }
  const peers = [...fitTokens].map(([slug, [, cap]]) => {
    const p = protocols.get(slug);
    return { cap, model: groupedForecasts.get(slug), flat: pooledTvl.get(p.gecko_id || p.symbol || slug) / 4 };
  }).filter(({ cap, model, flat }) => [cap, model, flat].every(x => Number.isFinite(x) && x > 0));
  const groupedModel = scoreWindows([{ test: peers, prior: [] }], 'model');
  const groupedBaseline = scoreWindows([{ test: peers, prior: [] }], 'flat');
  const diagnostic = recountCap(capFit.points, config.ref_tvl, capFit.k, bands.map(band => band.level));
  for (const [i, term] of ablation.entries()) {
    const values = diagnostic.values[i], wins = diagnostic.wins[i];
    assert(term.values.every((value, j) => Math.abs(value - values[j]) < 1e-11), `${term.name}: independent cap refits`);
    assert.equal(term.wins ?? null, wins, `${term.name}: independent win count`);
    assert.equal(term.kept, wins == null ? null : wins >= 2, `${term.name}: independent keep rule`);
  }
  assert.deepEqual(diagnostic.coverage, bands.map(band => band.counts), 'Diagnostic coverage independently refit on all three splits');
  const placebo = ablation.findIndex(term => term.name.startsWith('PLACEBO'));
  assert(diagnostic.wins[placebo] < 2, 'Placebo rejected in the independent refits');
  const multiple = value => `${value.toFixed(2)}×`;
  const strip = /<div id=validation-strip\b[^>]*>(.*?)<\/div>/s.exec(cover.innerHTML)?.[1];
  assert(strip, 'Validation strip is on the unfiltered board');
  const shown = [...strip.matchAll(/<span>(.*?)<\/span>/g)].map(([, item]) => item.replace(/<\/?b>/g, ''));
  assert.deepEqual(shown, [
    `Walk-forward miss ${multiple(forwardModel.miss)} vs TVL/4 ${multiple(forwardBaseline.miss)}`,
    `Token-group cap miss ${multiple(groupedModel.miss)} vs TVL/4 ${multiple(groupedBaseline.miss)}`,
    `Band hits ${(100 * hits / n).toFixed(1)}% vs ${valueCoveragePercent}% target`,
    `${accounted}/${snapshot.protocols.length} protocols accounted`,
    'Placebo rejected'
  ], 'Validation strip matches independent forecast, band, accounting and placebo recounts');
  console.log('Validation strip independently verified:', shown.join(' · '));
}

const audit = JSON.parse(runInContext('JSON.stringify(radar.termCheck)', context));
assert.deepEqual(audit, JSON.parse(JSON.stringify(radar.termCheck)), 'Browser and build agree on all term checks');
assert(!cover.innerHTML.includes('held-out term checks'), 'Term audit stays off the board');
const predictOmission = (excluded, id, dated) => {
  const fallback = dated ? 365 : medianAge;
  const protocols = snapshot.protocols.filter(p => !excluded.has(p));
  const fit = model.calibrate({ ...snapshot, protocols }, fallback, [id], false, dated);
  return p => value.impliedValue(p, fit, snapshot.as_of, fallback, value.productFlag(p) ? config.product_haircut : 1).implied;
};
assert.deepEqual(audit.terms.map(t => t.id), [
  'slope', 'drift', 'capFamily', 'score', 'scoreTvl', 'age', 'scoreGrowth', 'scoreFamily',
  'rank', 'rankFamily', 'multichain', 'rankGrowth', 'haircut', 'tvlBlend'
]);
const assertNear = (actual, expected, label) => assert(Math.abs(actual - expected) < 1e-12, label);
const displayDelta = (n, unit = '') => (n > 0 ? '+' : '') + n.toFixed(3) + unit;
for (const term of audit.terms) {
  const grouped = partitions.flatMap((excluded, i) => {
    const predict = predictOmission(excluded, term.id, false);
    return priced[i].map(p => ({ cap: p.mcap_usd, model: predict(p) }));
  });
  const later = forwardWindows(excluded => predictOmission(excluded, term.id, true));
  const scores = [scoreWindows([{ test: grouped, prior: [] }], 'model'), scoreWindows(later, 'model')];
  const deltas = scores.map(({ miss, rho }, i) => {
    const [baseMiss, baseRho] = i ? [forwardModel.miss, forwardModel.rho] : [medianMiss, computed.rho];
    return [miss - baseMiss, rho - baseRho];
  });
  term.deltas.forEach((pair, i) => pair.forEach((delta, j) => assertNear(delta, deltas[i][j], term.id + ' ablation ' + i + '/' + j)));
  assert(pageView.innerHTML.includes('<td>' + [term.label, ...deltas.map(([miss, rho]) =>
    displayDelta(miss, '×') + ' / ' + displayDelta(rho))].join('<td>')), term.id + ' live term table row');
}
assert.equal(audit.after.grouped.miss, computed.miss);
assert.deepEqual(audit.after.forward, JSON.parse(JSON.stringify(computed.walkForward)));
const auditFigures = ({ miss, inside, rho }) => `${miss.toFixed(3)}× / ${(100 * inside).toFixed(1)}% / ${rho.toFixed(4)}`;
assert(pageView.innerHTML.includes('<td>Grouped<td>' + auditFigures(computed) + '<td>' + auditFigures(foldBaseline)));
assert(pageView.innerHTML.includes('<td>Walk-forward<td>' + auditFigures(forwardModel) + '<td>' + auditFigures(forwardBaseline)));
console.log('Term check agreement:', audit.terms.length, 'browser/build rows and independently scored refits.');

assert(cover.innerHTML.includes('rebuilt rows = embedded board.json rows'));
assert.deepEqual([9_700_000, 50_000_000, 1_300_000_000, 999_990].map(amount => model.usd(amount)),
  ['$9.7M', '$50M', '$1.3B', '$1M'], 'Dollar units stay compact');
assert.deepEqual([5, 60, 65, 135].map(duration => model.mins(duration)),
  ['5m', '1h', '1h 5m', '2h 15m'], 'Hands-on durations include minute remainders');
const rankOneValue = model.usd(rows[0].implied_value_usd);
assert(cover.innerHTML.includes(`<b>${rankOneValue}</b> implied`), 'Cover valuation matches rank 1');
const rankOneTvl = model.usd(radar.rows[0].p.tvl_usd);
assert(cover.innerHTML.includes(`${rankOneTvl} snapshot TVL`), 'Cover TVL matches rank 1');
const watchlistFloor = snapshot.floor_usd;
const floorLabel = `TVL below ${model.usd(watchlistFloor)}`;
const belowFloor = radar.rows.filter(({ p }) => p.tvl_usd < watchlistFloor).length;
assert(cover.innerHTML.includes(`${belowFloor} with ${floorLabel}`), 'Below-floor count matches the watchlist threshold');
assert.equal(cover.innerHTML.match(/<option value="below">([^<]+)/)?.[1], floorLabel, 'The TVL filter uses the watchlist threshold');
assert(!page.evidence.farmTrap || !cover.innerHTML.includes(page.evidence.farmTrap.note), 'Traced case stays in checks');
assert.deepEqual(page.columns.map(([key]) => key), ['rank', 'name', 'family', 'tvl', 'growth', 'breakEven', 'value', 'score', 'apr', 'net'], 'Board columns');
const breakEvenHeading = /<th title="Break-even launch odds for \$0 expected net"[^>]*><a[^>]*>Odds to<br>break even<\/a>/;
assert.match(cover.innerHTML, breakEvenHeading, 'Rendered launch odds column names the zero-net threshold');
assert(cover.innerHTML.includes('>TVL<small>Tracked</small></a>'), 'Board labels tracked age');
const rowPattern = /<tr data-row>([^]*?)(?=<tr|<\/tbody>)/g;
const bodyRows = Array.from(cover.innerHTML.matchAll(rowPattern));
assert.equal(bodyRows.length, rows.length, 'Rendered board row count');
for (const [, row] of bodyRows) {
  assert.equal(row.match(/<td[ >]/g)?.length ?? 0, page.columns.length, 'Rendered cells per board row');
}
const usdExact = amount => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
function oddsText(odds) {
  if (odds == null || odds > 1) return 'never';
  const points = Math.floor(odds * 10_000);
  const displayed = points / 100 / 100 < odds ? points + 1 : points;
  return (displayed / 100).toFixed(2) + '%';
}
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => value.replace(/[&<>"']/g, symbol => htmlEntities[symbol]);
function expectedDecision(plan, { caution }, { cost, net, odds } = verifyWaterfall(plan)) {
  if (!caution && net >= (config.target_cover - 1) * cost) {
    return `Farm · ${usdExact(plan.capital)} at ${Number((plan.launch_odds * 100).toFixed(2))}%`;
  }
  const reachable = odds != null && odds <= 1;
  const verb = caution || net >= 0 || reachable ? 'Watch' : 'Skip';
  const threshold = reachable ? `${oddsText(odds)} to break even` : 'never at 100%';
  const cue = caution ? 'verify token status' : `${usdExact(plan.drop)} if rewarded`;
  return `${verb} · ${threshold} · ${cue}`;
}
const csvFields = ('rank,rank_range_low,rank_range_high,protocol,slug,' +
  'on_watchlist,category,chains,family,tvl_usd,tvl_change_7d_pct,tracked_days,' +
  'implied_value_usd,implied_low_usd,implied_high_usd,token_record_score,drop_apr_fraction,verdict,' +
  'capital_usd,net_if_rewarded_usd,net_apr_fraction,drop_if_rewarded_usd,all_in_cost_usd,mechanism,risk,' +
  'round_trip_usd,plan_chain,hour_value_usd_per_hour,gas_and_fees_usd,hands_on_cost_usd,opportunity_cost_usd,net_usd_per_hands_on_hour,launch_odds,break_even_odds,expected_reward_usd,expected_net_usd,' +
  'radar_farm_window_pp,radar_min_7d_tvl_move_pct,radar_watch_launch_odds_pct,radar_watch_depositor_share_pct,decision,' +
  'walk_forward_value_low_usd,walk_forward_value_high_usd,' +
  'value_reference_usd,value_tvl_delta_usd,value_growth_delta_usd,value_age_delta_usd,' +
  'value_family_delta_usd,value_chains_delta_usd,value_token_separation_delta_usd,value_reconciled_usd,' +
  'implied_at_zero_growth_usd,observed_vs_zero_growth_usd,observed_vs_zero_growth_pct,' +
  'decision_at_zero_growth,decision_depends_on_7d_growth,pinned').split(',');

const zeroGrowth = new Map(rows.filter(row => Number.isFinite(protocols.get(row.slug).change_7d)).map(row => {
  const p = { ...protocols.get(row.slug), change_7d: 0 };
  const zero = predict(p, fullFit), delta = row.implied_value_usd - zero;
  return [row.slug, { zero, delta, percent: 100 * delta / zero }];
}));
const growthResults = new WeakMap();
function expectedGrowthMove(row, plan, deposit) {
  const { p, v } = row;
  const values = zeroGrowth.get(p.slug);
  if (!values) return null;
  if (growthResults.has(plan)) return growthResults.get(plan);
  const flat = { ...p, change_7d: 0 };
  const { cap: pool, family } = factors(flat, fullFit.fit, undefined, fullFit.fallback);
  const kind = p.category === 'Prediction Market' ? 'predict' : /^(Liquid )?Restaking$/.test(p.category) ? 'restake' : family;
  const days = config.farm_days;
  const others = p.tvl_usd * (Math.min(age(p) ?? medianAge, config.season_days) + days);
  const limit = Math.max(.01, Math.min(100_000, Math.floor(p.tvl_usd) / 100));
  const capitals = deposit ? [plan.capital] : [Math.min(500, limit)];
  for (let amount = 2500; !deposit && amount < limit; amount += 2500) capitals.push(amount);
  if (!deposit && limit > 500) capitals.push(limit);
  const best = capitals.map(capital => {
    const costs = capital === plan.capital ? plan : model.farmPlan(p, v, capital, plan.hour, plan.chain);
    const fees = exact(costs.execution.reduce((sum, step) => sum + step.usd, 0));
    const cost = exact(fees + exact(costs.minutes / 60 * plan.hour) + exact(capital * .0423 * days / 365));
    const reserve = Math.round(capital * 20) / 100;
    const principal = exact(capital - reserve);
    const eligible = principal * (days - (kind === 'rwa' ? 2 : 0)) + (kind === 'vault' ? reserve * (days - 1) : 0);
    const drop = exact(pool * config.drop_share * eligible / (others + eligible));
    const net = exact(exact(plan.launch_odds * drop) - cost);
    return { drop, capital, launch_odds: plan.launch_odds, cost, net, odds: drop > 0 ? cost / drop : null };
  }).sort((a, b) => b.net - a.net || a.capital - b.capital)[0];
  const zeroDecision = expectedDecision(best, v, best);
  const action = expectedDecision(plan, v).match(/^\w+/)[0];
  const zeroAction = zeroDecision.match(/^\w+/)[0];
  const changed = zeroAction !== action;
  const transition = changed ? `${action} → ${zeroAction}` : '';
  const move = { ...values, zeroDecision, changed, transition };
  growthResults.set(plan, move);
  return move;
}

const defaultMoves = radar.rows.flatMap(row => {
  const move = expectedGrowthMove(row, row.plan, 0);
  return move ? [{ slug: row.p.slug, ...move }] : [];
}).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || (a.slug < b.slug ? -1 : 1));
const liveMoves = farmModel.growthSensitivity(radar.rows, { fit: capFit, asOf: snapshot.as_of });
assert.deepEqual(liveMoves.map(({ row, ...move }) => ({ slug: row.p.slug, ...move })), defaultMoves,
   'Mover order and fixed-fit values agree with the independent recount');
const moverPanel = cover.innerHTML.match(/<section id=biggest-movers[^>]*>(.*?)<\/section>/s)?.[1];
const topMoves = defaultMoves.slice(0, 4);
const flips = defaultMoves.filter(({ changed }) => changed);
assert.equal(Boolean(moverPanel), Boolean(topMoves.length), 'Biggest movers shows only with measurements');
if (moverPanel) {
   assert(moverPanel.includes('Implied value at measured (clipped) 7d growth' +
     '<br>minus value at 0%, as % of the 0% value'));
   const pattern = /<li data-mover="([^"]+)"><a[^>]+>([^<]+)<\/a> 7d (\S+) → <span title="([^"]+)">([^<]+)<\/span>(.*?)<\/li>/g;
   const actual = Array.from(moverPanel.matchAll(pattern), match => match.slice(1));
   assert.equal(actual.length, topMoves.length, 'Mover count');
   const wholeDollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
   const compact = new Intl.NumberFormat('en-US', { currency: 'USD', style: 'currency', maximumFractionDigits: 2, notation: 'compact' });
   const sign = amount => amount < 0 ? '−' : amount > 0 ? '+' : '';
   const pctText = amount => `${sign(amount)}${Math.abs(amount).toFixed(1)}%`;
   const expected = topMoves.map(({ slug, delta, percent, transition }) => {
     const { name, change_7d } = protocols.get(slug);
     const magnitude = Math.abs(delta), prefix = sign(delta);
     const value = `${prefix}${compact.format(magnitude)} (${pctText(percent)})`;
     const badge = transition ? ` <b>${transition}</b>` : '';
     return [slug, escapeHtml(name), pctText(change_7d), prefix + wholeDollars.format(magnitude), value, badge];
   });
   assert.deepEqual(actual, expected, 'Mover HTML matches observed growth, signed values and transitions');
   assert(moverPanel.includes(`<small>${flips.length} of ${zeroGrowth.size} board actions change at 0% growth</small>`));
   const growthWeight = fullFit.fit.score.w[3];
   const printedWeight = growthWeight.toFixed(2).replace('-', '−');
   assert(moverPanel.includes(`(${printedWeight} × log(1+g))`), 'Movers show the fitted growth coefficient');
   const testPositiveWeight = `{
     const weights = fit.score.w;
     const saved = weights[3];
     weights[3] = 0.375;
     try { boardView(); } finally { weights[3] = saved; }
   }`;
   const positiveWeight = runInContext(testPositiveWeight, coverContext);
   assert(positiveWeight.includes('Falling TVL lowers token-record score (0.38 × log(1+g))'),
     'Mover explanation follows a positive growth weight');
   if (flips.length > 0) {
     const testFlip = `{
       const inputs = { fit, asOf: snapshot.as_of };
       const mover = RadarFarm.growthSensitivity(rows, inputs).find(entry => entry.changed);
       page.biggestMovers([mover], protocol, fit.score.w[3]);
     }`;
     const withFlip = runInContext(testFlip, coverContext);
     assert(withFlip.includes(`<b>${flips[0].transition}</b>`), 'Both verdicts are shown for a mover that flips');
   } // One-row transition fixture
}
console.log('Biggest movers independently verified for', defaultMoves.length, 'measured protocols;',
   flips.length, 'changed verdicts. Ranked movers:', JSON.stringify(topMoves));
function unroundedReward(p, v, plan) {
  const eligible = plan.tranches.reduce((days, [amount, start]) => days + amount * (plan.days - start), 0);
  const others = p.tvl_usd * v.drift * (Math.min(v.age_used, config.season_days) + plan.days);
  return v.apr / 365 * eligible / (1 + eligible / others);
}
function verifyValueInterval(row, plan) {
  const { p, v } = row;
  const base = v.implied;
  const low = Math.max(1, Math.round(base / forwardModel.miss));
  const high = Math.round(base * forwardModel.miss);
  const verdict = value => {
    const drop = exact(unroundedReward(p, v, plan) / base * value);
    const expected_reward = exact(plan.launch_odds * drop);
    return verdictOf({ expected_reward, all_in: plan.all_in }, v.caution);
  };
  const expected = { low, base, high, lowDecision: verdict(low), highDecision: verdict(high) };
  assert.deepEqual(farmModel.valueInterval(row, { error: computed.walkForward.miss, plan }), expected,
    `${p.slug}: independently recomputed value endpoints and farm decisions`);
  return expected;
}
assert.deepEqual(farmModel.valueInterval(radar.rows[0], { error: null }),
  { low: null, base: radar.rows[0].v.implied, high: null }, 'Unavailable error stays unavailable');
const defaultRadar = { farmWindow: 5, tvlMove: 0, watchOdds: undefined, watchShare: 100 * config.drop_share };
const captureRadar = { farmWindow: 3, tvlMove: 200, watchOdds: 70, watchShare: 20 };
function recomputePortfolio({ hour = config.hour_usd, deposit = 0, chain, odds, scenarioPercent }) {
  const selected = { farm: [], watch: [] };
  for (const entry of radar.rows) {
    const { p, v } = entry;
    const cap = Math.max(.01, Math.min(100_000, Math.floor(p.tvl_usd) / 100));
    const capitals = [deposit ? Math.min(deposit, cap) : Math.min(500, cap)];
    if (!deposit && cap > 500) {
      for (let candidate = 2500; candidate < cap; candidate += 2500) capitals.push(candidate);
      capitals.push(cap);
    }
    const compute = (launch_odds, grid = capitals) => {
      const plans = grid.map(capital => model.farmPlan(p, { ...v, launch_odds }, capital, hour, chain));
      plans.sort((a, b) => {
        const net = plan => exact(exact(plan.launch_odds * plan.drop) - plan.all_in);
        return net(b) - net(a) || a.capital - b.capital;
      });
      const plan = plans[0];
      return { plan, decision: expectedDecision(plan, v).split(' · ')[0] };
    };
    const active = odds ?? v.launch_odds;
    const base = compute(active, deposit > cap ? [deposit] : capitals);
    let group, plan;
    if (base.decision === 'Farm') {
      group = selected.farm;
      plan = deposit > cap ? compute(active).plan : base.plan;
    } else if (base.decision === 'Watch' && scenarioPercent / 100 !== active) {
      const scenario = compute(scenarioPercent / 100);
      if (scenario.decision !== 'Farm') continue;
      group = selected.watch;
      plan = scenario.plan;
    } else continue;
    assert(plan.capital <= cap, p.slug + ': portfolio allocation stays within the protocol cap');
    const { cost } = verifyWaterfall(plan);
    group.push({ slug: p.slug, capital: plan.capital, cost, minutes: plan.minutes,
      net: exact(exact(v.launch_odds * plan.drop) - cost) });
  }
  const sum = (plans, key) => plans.reduce((total, plan) => total + plan[key], 0);
  return Object.fromEntries(Object.entries(selected).map(([label, plans]) => {
    const allIn = exact(sum(plans, 'cost'));
    return [label, { slugs: plans.map(p => p.slug), capital: exact(sum(plans, 'capital')), allIn,
      modelNet: exact(sum(plans, 'net')), hours: sum(plans, 'minutes') / 60, noDropLoss: allIn }];
  }));
}
function recomputeBudget(budget, settings, groups) {
  const positions = [];
  let remaining = Math.max(0, Math.round(budget * 100));
  const price = (p, v, amount) => {
    const plan = model.farmPlan(p, v, amount, settings.hour, settings.chain);
    const { cost, net } = verifyWaterfall(plan);
    return { cost, net, rawNet: unroundedReward(p, v, plan) * v.launch_odds - cost };
  };
  for (const group of ['farm', 'watch']) {
    const candidates = radar.rows.filter(({ p }) => groups[group].slugs.includes(p.slug)).map(row => {
      const { p, v } = row;
      const cap = Math.max(1, Math.min(10_000_000, Math.floor(p.tvl_usd)));
      const amount = Math.min(settings.deposit ? Math.round(settings.deposit * 100) : cap, cap);
      return { row, amount, score: price(p, v, amount / 100).net / (amount / 100) };
    });
    candidates.sort((a, b) => b.score - a.score);
    for (const { row, amount } of candidates) {
      const { p, v } = row;
      if (!remaining) break;
      const allocated = Math.min(remaining, amount);
      const capital = allocated / 100;
      const decisionOdds = group === 'farm' ? settings.odds ?? v.launch_odds : settings.scenarioPercent / 100;
      const decision = model.farmPlan(p, { ...v, launch_odds: decisionOdds }, capital, settings.hour, settings.chain);
      const { cost, net, rawNet } = price(p, v, capital);
      if (net <= 0 || verdictOf(decision, v.caution) !== 'farm') continue;
      positions.push({ protocol: p.name, capital, expectedNet: net, cost, row, rawNet });
      remaining -= allocated;
    }
  }
  const sum = field => exact(positions.reduce((total, position) => total + position[field], 0));
  return { funded: positions.map(({ cost, rawNet, ...funded }) => funded),
    unfunded: remaining / 100, expectedNet: sum('rawNet'), noDropLoss: sum('cost') };
}
function verifyBudgetBlock(html, budget, { funded, unfunded, expectedNet, noDropLoss }) {
  const amounts = [budget - unfunded, unfunded, expectedNet, noDropLoss].map(usdExact);
  const more = funded.length > 2 ? ` · ${funded.length - 2} more protocols in CSV` : '';
  const totals = `Funded ${amounts[0]} · Unfunded ${amounts[1]} · Expected net at base odds ${amounts[2]} · No-airdrop loss ${amounts[3]}${more}`;
  const names = funded.slice(0, 2).map(({ protocol, capital, expectedNet }) =>
    `${escapeHtml(protocol)} · ${usdExact(capital)} capital · ${usdExact(expectedNet)} expected net`);
  assert.deepEqual([...html.matchAll(/<small>([^<]*)<\/small>/g)].map(match => match[1]), [totals, ...names]);
}
function budgetCSV(budget, { funded, unfunded, expectedNet, noDropLoss }) {
  const money = amount => amount.toFixed(2);
  return [
    ['budget_total', funded.length, '', money(budget - unfunded), '', '', money(expectedNet), money(noDropLoss), '', money(budget), money(unfunded)].join(','),
    ...funded.map(({ protocol, capital, expectedNet }) => {
      const safeName = /^[\s]*[=+@-]|^[\t\r\n]/.test(protocol) ? "'" + protocol : protocol;
      return ['budget_funded', '', '', money(capital), '', '', money(expectedNet), '', '"' + safeName.replaceAll('"', '""') + '"', '', ''].join(',');
    })
  ].map(row => row + ',,,,,');
}
function recomputeStress(funded, { hour, chain }) {
  const positions = funded.map(({ row: { p, v }, capital }) => {
    const plan = model.farmPlan(p, v, capital, hour, chain);
    const { cost } = verifyWaterfall(plan);
    const reward = unroundedReward(p, v, plan);
    return { reward, costCents: Math.round(cost * 100), modelOdds: v.launch_odds };
  });
  const prices = [-50, 0, 50], odds = [25, null, 75];
  function netAt(price, chance) {
    const gross = positions.reduce((total, { reward, modelOdds }) => total + reward * (chance ?? modelOdds), 0);
    return gross * (100 + price) / 100 - positions.reduce((total, p) => total + p.costCents, 0) / 100;
  }
  const grid = odds.map(pct => prices.map(price => exact(netAt(price, pct == null ? null : pct / 100))));
  let breakEvenPct = '';
  if (positions.length) {
    for (let basisPoints = 0; basisPoints <= 10_000; basisPoints++) {
      if (netAt(0, (basisPoints / 100) / 100) < 0) continue;
      breakEvenPct = (basisPoints / 100).toFixed(2);
      break;
    }
  }
  return { prices, odds, grid, breakEvenPct, netAt };
}
function checkBudgetStress(funded, settings, expected, expectedNet) {
  const { breakEvenOdds, ...grid } = farmModel.budgetStress(funded, settings);
  assert.deepEqual(grid, { prices: expected.prices, odds: expected.odds, grid: expected.grid },
    'All nine stress cells match fixed-position net rounded after summation');
  assert.equal(grid.grid[1][1], expectedNet, 'Model odds at base price match funded budget net');
  if (expected.breakEvenPct === '') assert.equal(breakEvenOdds, null);
  else {
    assert(breakEvenOdds >= 0 && breakEvenOdds <= 1 && Math.abs(expected.netAt(0, breakEvenOdds)) < 1e-8,
      'Base price breaks even at the returned common odds');
    if (breakEvenOdds > 0) assert(expected.netAt(0, Math.max(0, breakEvenOdds - 1e-8)) < 0,
      'Odds just below the unrounded threshold leave a loss');
    assert.equal(oddsText(breakEvenOdds), expected.breakEvenPct + '%', 'First displayed odds at break-even');
  }
}
function stressCSV({ prices, odds, grid, breakEvenPct }) {
  return [
    ...grid.flatMap((row, i) => row.map((net, j) =>
      ['budget_stress', ...Array(10).fill(''), i === 1 ? 'model_per_plan' : 'fixed', odds[i], prices[j], net.toFixed(2), ''].join(','))),
    ['budget_break_even', ...Array(14).fill(''), breakEvenPct].join(',')
  ];
}
function verifyStressBlock(html, { grid, breakEvenPct }) {
  assert(html.includes('Funded budget stress') && html.includes('Expected net (USD) by airdrop token price'));
  const trs = [...html.matchAll(/<tr>(.*?)<\/tr>/gs)].map(([, tr]) =>
    [...tr.matchAll(/<(?:th|td) [^>]+>([^<]+)/g)].map(([, cell]) => cell));
  assert.deepEqual(trs, [
    ['Launch odds', '-50%', 'Base (0%)', '+50%'],
    ...grid.map((nets, i) => [['25%', 'Base per plan', '75%'][i], ...nets.map(usdExact)])
  ], 'Funded budget stress cells, axes and units');
  const threshold = breakEvenPct === '' ? '—' : breakEvenPct + '%';
  assert(html.includes(`id=stress-break-even>Break-even launch odds at base price · <b>${threshold}</b>`));
}
function recomputeSchedule(funded, { hour, chain }) {
  const dated = new Map();
  const conditional = [];
  for (const { protocol, capital, row: { p, v } } of funded) {
    const plan = model.farmPlan(p, v, capital, hour, chain);
    const { odds } = verifyWaterfall(plan);
    let scheduledCents = 0, scheduledMinutes = 0;
    for (const step of plan.execution) {
      const { action, amount, when, usd, min } = step;
      let days;
      if (when.startsWith('Weeks ')) {
        const lastWeek = Number(when.split('-').at(-1));
        days = Array.from({ length: lastWeek }, (_, index) => Math.min((index + 1) * 7 - 1, plan.days));
      } else if (when.startsWith('Day')) days = [parseInt(when.split(' ')[1], 10)];
      else days = [when === 'Pre-fund' ? 0 : null];
      const checkpoints = {
        Review: `Fund at ≥${oddsText(plan.farm_odds)} launch odds`,
        Monitor: `Exit review below ${oddsText(odds)} odds`
      };
      const checkpoint = checkpoints[action] ?? '';
      let remaining = Math.round(exact(usd) * 100);
      for (const [i, day] of days.entries()) {
        const cost = Math.ceil(remaining / (days.length - i));
        remaining -= cost;
        const minutes = min / days.length;
        scheduledCents += cost;
        scheduledMinutes += minutes;
        const week = day === null ? null : Math.ceil((day + 1) / 7);
        const entry = { protocol, slug: p.slug, action, amount, when, day, week, cost: cost / 100, minutes, checkpoint };
        if (day === null) conditional.push(entry);
        else {
          if (!dated.has(day)) dated.set(day, []);
          dated.get(day).push(entry);
        }
      }
    }
    assert.equal(scheduledCents / 100, plan.cost, `${p.slug}: action costs match the full plan`);
    assert.equal(scheduledMinutes, plan.minutes, `${p.slug}: scheduled minutes match the full plan`);
  }
  const actions = [...dated.keys()].sort((a, b) => a - b).flatMap(day => dated.get(day)).concat(conditional);
  const weeks = [...new Set(actions.map(action => action.week))].map(week => {
    const group = actions.filter(action => action.week === week);
    const cost = group.reduce((sum, action) => sum + Math.round(action.cost * 100), 0) / 100;
    const hours = group.reduce((sum, action) => sum + action.minutes, 0) / 60;
    return { week, cost, hours };
  });
  return { actions, weeks };
}
function verifyScheduleBlock(html, { actions, weeks }) {
  const encoded = html.match(/download=schedule.csv href="data:text\/csv;charset=utf-8,([^"]+)"/);
  assert(encoded && html.includes('>Schedule CSV</a>'), 'Separate Schedule CSV download');
  const csv = decodeURIComponent(encoded[1]);
  const records = csv.match(/(?:"(?:[^"]|"")*"|[^"\r\n])+/g).map(record =>
    [...record.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, value]) => quoted?.replaceAll('""', '"') ?? value));
  const safeCell = text => /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  assert.deepEqual(records, [
    'kind,day_offset_days,week,protocol,action,amount_with_unit,cost_usd,hands_on_minutes,hands_on_hours,plan_timing,checkpoint'.split(','),
    ...actions.map(a => ['action', a.day, a.week, safeCell(a.protocol), safeCell(a.action), safeCell(a.amount),
      a.cost.toFixed(2), a.minutes, '', a.when, a.checkpoint].map(value => String(value ?? ''))),
    ...weeks.map(w => [w.week == null ? 'claim_total' : 'week_total', '', String(w.week ?? ''), '', '', '',
      w.cost.toFixed(2), '', w.hours.toFixed(6), '', ''])
  ], 'Action dates, costs, hands-on minutes, break-even checkpoints and weekly totals in CSV');
  if (!actions.length) assert(html.includes('<small>No funded positions</small>'));
  for (const slug of [...new Set(actions.map(action => action.slug))].slice(0, 2)) {
    const group = actions.filter(action => action.slug === slug);
    const name = `<small><b>${escapeHtml(group[0].protocol)}</b>`;
    const column = html.split(name)[1]?.split('</div>')[0];
    assert(column, `${slug}: funded schedule preview`);
    for (const action of group) {
      assert(column.includes(escapeHtml(action.action)), `${slug}: ${action.action} shown`);
      if (action.action === 'Fund') assert(column.includes(escapeHtml(action.amount)), `${slug}: funded capital shown`);
      if (action.checkpoint) assert(column.includes(escapeHtml(action.checkpoint)), `${slug}: funded break-even review shown`);
    }
  }
  const totals = [...html.matchAll(/(?:Week (\d+)|Weeks (\d+)–(\d+) each|(If rewarded)) (\$[\d,.]+) \/ ([\d.]+) h/g)];
  const shown = totals.flatMap(([, single, start, end, conditional, cost, hours]) => {
    const range = start ? Array.from({ length: +end - +start + 1 }, (_, i) => +start + i) : [conditional ? null : +single];
    return range.map(week => [week, cost, hours]);
  });
  assert.deepEqual(shown, weeks.slice(0, shown.length).map(w => [w.week, usdExact(w.cost), w.hours.toFixed(2)]), 'Visible weekly totals agree');
  assert(shown.length === weeks.length || html.includes('More in Schedule CSV'), 'The preview accounts for all dated work');
  return csv;
}
function verifyFundedWork(html, { funded, expectedNet }, settings, { actions }) {
  const plans = new Map(funded.map(({ row: { p, v }, capital }) =>
    [p.slug, farmModel.farmPlan(p, v, capital, settings.hour, settings.chain)]));
  const minutes = actions.reduce((sum, action) => sum + action.minutes, 0);
  const fees = actions.reduce((sum, action) => sum + Math.round(action.cost * 100), 0) / 100;
  const netPerHour = minutes ? exact(expectedNet / (minutes / 60)) : null;
  assert.deepEqual(farmModel.fundedWork(plans, expectedNet), { minutes, fees, netPerHour },
    'Funded workload matches a direct recount of all executed and conditional plan actions');
  const result = html.match(/<span id=funded-work[^>]*>(.*?)<\/span>/)?.[1];
  if (funded.length) {
    const rate = netPerHour === null ? '—' : usdExact(netPerHour);
    assert.equal(result, `<strong>Full-plan workload</strong> · ${farmModel.mins(minutes)} hands-on · ${usdExact(fees)} gas &amp; fees · ${rate} expected net/h`);
  } else {
    assert.equal(result, undefined, 'An empty funded schedule has no workload line');
  }
  return { minutes, fees, netPerHour };
}
function checkPortfolio(html, settings, expected, allocation, stress) {
  const panel = html.match(/<aside class="panel" id=portfolio[^>]*>(.*?)<\/aside>/s)?.[1];
  assert(panel && html.indexOf('id=portfolio ') > html.indexOf('aria-labelledby=radar-alerts'), 'Portfolio below radar alerts');
  const trs = [...panel.split('</table>')[0].matchAll(/<tr>(.*?)<\/tr>/gs)].map(([, tr]) =>
    [...tr.matchAll(/<(?:th|td)(?: [^>]*)?>([^<]+)/g)].map(([, cell]) => cell));
  assert.deepEqual(trs[0], [`Decision · Farm needs expected reward ≥ ${config.target_cover}× all-in`,
    'Capital', 'All-in cost', 'Hands-on', 'Net at base odds', 'No-airdrop loss']);
  const order = ['farm', 'watch'];
  const groups = order.map(key => expected[key]);
  assert.deepEqual(trs.slice(1), groups.map(({ slugs, capital, allIn, hours, modelNet, noDropLoss }, i) =>
    [`${i ? 'Watch → Farm at ' + settings.scenarioPercent + '%' : 'Farm'} · ${slugs.length} ${slugs.length === 1 ? 'protocol' : 'protocols'}`,
      usdExact(capital), usdExact(allIn), hours.toFixed(2) + ' h', usdExact(modelNet), usdExact(noDropLoss)]));
  const encoded = panel.match(/download=portfolio.csv href="data:text\/csv;charset=utf-8,([^"]+)"/)?.[1];
  assert(encoded, 'Portfolio has a separate CSV export');
  assert(panel.includes('Capital budget (USD)<input id=capital-budget type=number min=0 step=.01 value=100000>'),
    'Portfolio capital budget defaults to $100,000 USD');
  const stressStart = '<section class=stress id=stress-result';
  verifyBudgetBlock(panel.split('<div id=budget-result>')[1].split(stressStart)[0], 100_000, allocation);
  const watch = panel.match(/<small id=portfolio-exit-watch role=status[^>]*>(.*?)<\/small>/)?.[1];
  verifyPortfolioExitSummary(watch, allocation.funded, settings);
  const nextWeeks = panel.match(/<small id=portfolio-schedule role=status>(.*?)<\/small>/)?.[1];
  verifyPortfolioScheduleLine(nextWeeks, allocation.funded, settings);
  const exposure = panel.match(/id=portfolio-schedule[^>]*>.*?<\/small>\s*<small id=portfolio-exposure role=status>(.*?)<\/small>/)?.[1];
  verifyPortfolioExposureLine(exposure, allocation.funded, settings);
  verifyPortfolioExitPills(panel, allocation.funded, settings, groups);
  verifyStressBlock(panel.split(stressStart)[1].split('</section>')[0], stress);
  assert.deepEqual(decodeURIComponent(encoded).trimEnd().split('\r\n'), [
    'group,protocols,scenario_launch_odds_pct,capital_usd,all_in_cost_usd,hands_on_hours,expected_net_at_model_odds_usd,no_airdrop_loss_usd,protocol,budget_usd,unfunded_usd,stress_odds_basis,stress_launch_odds_pct,airdrop_token_price_change_pct,stress_expected_net_usd,base_price_break_even_odds_pct',
    ...groups.map(({ slugs, capital, allIn, hours, modelNet, noDropLoss }, i) =>
      [i ? 'watch_to_farm' : 'farm', slugs.length, i ? settings.scenarioPercent : '', capital.toFixed(2), allIn.toFixed(2),
        hours.toFixed(6), modelNet.toFixed(2), noDropLoss.toFixed(2), '', '', ''].join(',') + ',,,,,'),
    ...budgetCSV(100_000, allocation), ...stressCSV(stress)
  ], 'Portfolio CSV and rendered numbers agree with the independent sums');
  return trs;
}

function verifyPortfolioExitSummary(html, funded, settings) {
  const plans = new Map(funded.map(({ row: { p, v }, capital }) =>
    [p.slug, farmModel.farmPlan(p, v, capital, settings.hour, settings.chain)]));
  const fundedRows = funded.map(({ row }) => row);
  const watch = farmModel.portfolioExitWatch(plans, fundedRows, snapshot);
  const { ok, near, hit } = watch.counts;
  assert(html?.startsWith(`<b>Exit watch</b> · ${funded.length} funded ${funded.length === 1 ? 'plan' : 'plans'} · ${ok} ok · ${near} near · ${hit} hit`),
    'The portfolio line shows counts for the funded positions');
  for (const { slug, triggers } of watch.positions) {
    const row = fundedRows.find(({ p }) => p.slug === slug);
    assert.deepEqual(triggers, farmModel.exitTriggers(plans.get(slug), row, snapshot), `${slug}: funded thresholds match exitTriggers`);
  }
  if (watch.nearest) {
    const { slug, protocol, trigger: { name } } = watch.nearest;
    assert(html.includes(` · nearest ${escapeHtml(protocol)} ${name === 'tvl' ? 'TVL' : name} `));
    assert(html.includes(` vs ${plans.get(slug).exit[name]} `), 'The line shows the nearest funded plan’s published threshold');
  } else {
    assert(!html.includes('nearest'), 'An empty watch has no nearest reading');
  }
}

function verifyPortfolioExitPills(html, funded, settings, groups) {
  const statuses = funded.map(({ row, capital }) => {
    const { p, v } = row;
    const plan = farmModel.farmPlan(p, v, capital, settings.hour, settings.chain);
    return { slug: p.slug, readings: farmModel.exitTriggers(plan, row, snapshot) };
  });
  for (const [i, { slugs }] of groups.entries()) {
    const match = html.match(new RegExp(`<span data-exit-group=${i}>(?: <span class="exit-pill (ok|near|hit)"[^>]*>\\1</span>)?</span>`));
    assert(match, 'The group pill is scoped to the portfolio table');
    const readings = statuses.filter(({ slug }) => slugs.includes(slug)).flatMap(({ readings }) => readings);
    const worst = ['hit', 'near', 'ok'].find(status => readings.some(reading => reading.status === status));
    assert.equal(match[1], worst, 'The pill shows the worst funded status for its group');
  }
}

function verifyPortfolioScheduleLine(html, funded, settings) {
  const plans = new Map(funded.map(({ row: { p, v }, capital }) =>
    [p.slug, farmModel.farmPlan(p, v, capital, settings.hour, settings.chain)]));
  const { weeks, firstExit, minutes } = farmModel.portfolioSchedule(plans, snapshot.as_of);
  assert(html?.startsWith('<b>Next 4 weeks</b> · wk1'), 'The four-week schedule follows the exit watch');
  assert(html.endsWith(` · hands-on ${farmModel.mins(minutes)}`));
  assert.equal(html.includes('first exit'), firstExit !== null);
  if (firstExit) assert(html.includes(` · first exit ${firstExit}`));
  if (!funded.length) assert.equal(html, '<b>Next 4 weeks</b> · wk1–4 each clear · hands-on 0m');
  else {
    const capital = funded.reduce((sum, position) => sum + position.capital, 0);
    const amount = usdExact(capital).replace(/\.00$/, '');
    const deposits = weeks[0].filter(step => step.action === 'Deposit').length;
    const deposit = deposits > 1 ? ` + deposit ×${deposits}` : deposits ? ' + deposit' : '';
    assert(html.includes(`wk1 fund ${amount}${deposit} (${weeks[0].length} actions,`), 'Funding and workload reflect the budget');
  }
}
function verifyPortfolioExposureLine(html, funded, settings) {
  if (!funded.length) {
    assert.equal(html, '<b>Exposure</b> · No funded capital');
    return;
  }
  const capital = funded.reduce((sum, position) => sum + position.capital, 0);
  const names = { vault: 'Vaults', lend: 'Lend.', dex: 'DEX', deriv: 'Deriv.', stable: 'Stable',
    rwa: 'RWA', stake: 'Stake', infra: 'Infra' };
  const chainAmounts = new Map(), familyAmounts = new Map();
  const share = (name, amount) => `${escapeHtml(name)} ${+(100 * amount / capital).toFixed(1)}%`;
  for (const { row: { p, v }, capital: amount } of funded) {
    const { chain } = farmModel.farmPlan(p, v, amount, settings.hour, settings.chain);
    const family = names[v.family];
    const chainName = chain === 'its main chain' ? 'Chain unreported' : chain;
    chainAmounts.set(chainName, (chainAmounts.get(chainName) || 0) + amount);
    familyAmounts.set(family, (familyAmounts.get(family) || 0) + amount);
    assert(html.includes(share(p.name, amount)));
  }
  for (const [name, amount] of [...chainAmounts, ...familyAmounts]) assert(html.includes(share(name, amount)));
  const largest = [...funded].sort((a, b) => b.capital - a.capital || (a.row.p.slug < b.row.p.slug ? -1 : 1))[0];
  const amount = '$' + (capital >= 1000 && capital % 250 === 0 ? capital / 1000 + 'K' : capital.toLocaleString('en-US'));
  assert(html.startsWith(`<b>Exposure</b> · ${amount} funded · `));
  assert(html.includes('largest ' + share(largest.row.p.name, largest.capital)));
  assert(html.endsWith(`<span title="50% single-position cap">${largest.capital > capital / 2 ? 'Concentrated' : 'Within cap'}</span>`));
}
function verifyCSV(html, entries, { farmWindow, tvlMove, watchOdds, watchShare } = defaultRadar, deposit = 0, pins = new Set()) {
  const encoded = /href="data:text\/csv;charset=utf-8,([^"]+)"/.exec(html)?.[1];
  const csv = decodeURIComponent(encoded ?? '');
  const csvLine = /(?:"(?:[^"]|"")*"|[^"\r\n])+/g;
  const csvCell = /(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g;
  const [header, ...records] = Array.from(csv.matchAll(csvLine), ([line]) =>
    Array.from(line.matchAll(csvCell), ([, quoted, unquoted]) =>
      quoted === undefined ? unquoted : quoted.split('""').join('"')));
  assert.deepEqual(header, csvFields, 'CSV header includes the expected names and units');
  assert.equal(records.length, entries.length, 'One CSV record per expected entry');
  const familyNames = new Map(radar.families);
  const format = amount => exact(amount).toFixed(2);
  entries.forEach(([slug, plan], index) => {
    const waterfall = verifyWaterfall(plan);
    const row = modelRows.get(slug), { p, v, rlo, rhi, rank, watch } = row;
    const { low, high } = verifyValueInterval(row, plan);
    const move = expectedGrowthMove(row, plan, deposit);
    assert.equal(plan.verdict, verdictOf(plan, v.caution), `${slug}: current plan verdict`);
    const fields = [rank, rlo, rhi, p.name, slug, watch, p.category, p.chains.join(', '), familyNames.get(v.family),
      p.tvl_usd, p.change_7d, v.age, v.implied, v.low, v.high,
      v.score, v.apr, plan.verdict,
      plan.stake, format(plan.net_if_rewarded), plan.conditional_apr, format(plan.drop), format(plan.all_in), plan.mechanism, plan.risk,
      format(plan.round_trip), plan.chain, plan.hour,
      ...[plan.cost, plan.labor, plan.carry, plan.net_per_hour].map(format),
      plan.launch_odds, waterfall.odds, format(plan.expected_reward), format(plan.net), farmWindow, tvlMove,
      watchOdds ?? plan.launch_odds * 100, watchShare,
      expectedDecision(plan, v, waterfall), low, high,
      ...valuePartsBySlug.get(slug), move?.zero, move?.delta, move?.percent, move?.zeroDecision,
      move?.changed, pins.has(slug)].map(value => value == null ? '' : String(value));
    assert.deepEqual(records[index], fields, `${slug}: CSV order and values at exported precision`);
  });
} // verifyCSV
const rankedPlans = rows.map(({ slug }) => [slug, modelRows.get(slug).plan]);
verifyCSV(cover.innerHTML, rankedPlans);
{
  const [pinnedBoard, pinContext] = openPage(page, page.captures.board);
  const [a, b, c, d] = rows.slice(0, 4).map(row => row.slug);
  const pins = new Set([c, a, b]);
  const rowOrder = () => [...pinnedBoard.innerHTML.matchAll(/data-pin="([^"]+)"/g)].map(([, id]) => id);
  pinContext.pinFixture = Object.freeze([c, a]);
  pinContext.orderFixture = Object.freeze([d, c, b, a]);
  const { added, removed, original, order } = JSON.parse(runInContext(`(() => {
    const input = new Set(pinFixture);
    const added = [...togglePin(input, ${JSON.stringify(b)})];
    const removed = [...togglePin(input, pinFixture[0])];
    const order = pinnedFirst(Object.freeze(orderFixture.map(id => bySlug.get(id))), input).map(r => r.p.slug);
    return JSON.stringify({ added, removed, original: [...input], order });
  })()`, pinContext));
  assert.deepEqual(added, [c, a, b]);
  assert.deepEqual(removed, [a]);
  assert.deepEqual(original, [c, a]);
  assert.deepEqual(order, [a, c, d, b]);
  assert.match(pinnedBoard.innerHTML, /id=pinned-filter aria-pressed=false>Pinned 3/);
  assert.equal((pinnedBoard.innerHTML.match(/aria-pressed=true>★/g) || []).length, pins.size);
  const storage = new Map();
  const focus = [];
  pinContext.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  pinContext.document.getElementById = id => pinnedBoard.innerHTML.includes('id=' + id) || pinnedBoard.innerHTML.includes(`id="${id}"`)
    ? { focus: () => focus.push(id) } : null;
  const click = (id, dataset) => pinnedBoard.onclick({ target: { id, dataset } });
  click('pinned-filter', {});
  assert.deepEqual(rowOrder(), [a, b, c]);
  assert.match(pinnedBoard.innerHTML, /id=pinned-filter aria-pressed=true>Pinned 3/);
  verifyCSV(pinnedBoard.innerHTML, [a, b, c].map(slug => [slug, modelRows.get(slug).plan]), defaultRadar, 0, pins);
  click('pin-' + b, { pin: b });
  assert.deepEqual(rowOrder(), [a, c]);
  assert.deepEqual(focus, ['pinned-filter', 'pinned-filter']);
  assert.equal(new URLSearchParams(pinContext.location.hash.slice(1)).get('pins'), `${a} ${c}`);
  pinContext.location.hash = '#tab=board';
  runInContext('render()', pinContext);
  assert.deepEqual(rowOrder().slice(0, 4), [a, c, b, d], 'Reload without a pins field uses saved pins');
  pinContext.location.hash = '#pins=';
  runInContext('render()', pinContext);
  assert.match(pinnedBoard.innerHTML, /id=pinned-filter aria-pressed=false>Pinned 0/);
  pinContext.localStorage = { getItem() { throw Error(); }, setItem() { throw Error(); } };
  click('pin-' + d, { pin: d });
  assert.equal(new URLSearchParams(pinContext.location.hash.slice(1)).get('pins'), d);
  click('pin-' + d, { pin: d });
  assert.equal(new URLSearchParams(pinContext.location.hash.slice(1)).get('pins'), '');
  console.log('Verified pure pin toggles and rank order, capture pin states, pinned-only CSV, keyboard focus, storage fallback and blocked storage.');
}
const fixtures = runInContext(`rows.map(entry => [entry.p.slug, planFor(entry)])`, coverContext);
assert.equal(fixtures.length, rows.length, 'One page plan per exported row');
const tvlValues = rows.map(entry => protocols.get(entry.slug).tvl_usd);
const [minTvl, maxTvl] = [Math.min(...tvlValues), Math.max(...tvlValues)];
assert.deepEqual(page.tvlRange, [minTvl, maxTvl], 'TVL scale covers every ranked protocol');
const decisions = [];
for (const [i, [, html]] of bodyRows.entries()) {
  const entry = rows[i];
  const { slug, farm } = entry, low = entry.implied_low_usd, high = entry.implied_high_usd;
  const rangeTitle = `${valueCoveragePercent}% residual band · ${usdExact(low)}–${usdExact(high)}`;
  assert(html.includes(`<td class=value title="${rangeTitle} · `), slug + ': rendered exact range');
  const [pageSlug, pagePlan] = fixtures[i];
  const boardNet = Number(pagePlan.net.toFixed(2)) || 0;
  assert.deepEqual([pageSlug, pagePlan.verdict, boardNet], [slug, farm.verdict, farm.net_usd], slug + ': page plan parity');
  const badgeAndNet = /<span class="badge (farm|marginal|skip)">\1<\/span> <b class="[^"]*">([^<]+)<\/b>/;
  assert.deepEqual(badgeAndNet.exec(html)?.slice(1), [farm.verdict, usdExact(farm.net_usd)], slug + ': visible plan parity');
  const { p, v, plan } = modelRows.get(slug);
  const [primaryChain, ...otherChains] = p.chains;
  const chainSummary = escapeHtml(primaryChain || 'Chain unreported') + (otherChains.length ? ` +${otherChains.length}` : '');
  assert(html.includes(`· ${chainSummary}</span>`), slug + ': board chain summary');
  const compact = html.replaceAll(/<span class=unit>([BMK])<\/span>/g, '$1');
  const days = v.age == null ? '—' : `${v.age}d`;
  const age = v.age >= 365 ? `${(v.age / 365).toFixed(1)}y` : days;
  const scale = Math.log(maxTvl) - Math.log(minTvl);
  const position = scale === 0 ? 0 : (Math.log(p.tvl_usd) - Math.log(minTvl)) / scale;
  const tvlInput = `<td class=tvl style="--bar:${Math.round(100 * position)}%">${model.usd(p.tvl_usd)}`;
  const trackedCell = tvlInput + `<small title="Time tracked: ${days}">${age}</small>`;
  assert(compact.includes(trackedCell), slug + ': TVL bar uses log scale and labels the age');
  const growth = compact.slice(compact.indexOf(trackedCell) + trackedCell.length).match(/^<td class="[^"]*">([^<]+)/)?.[1];
  const reported = p.change_7d?.toFixed(1);
  const expectedGrowth = reported == null ? '—' : (Number(reported) > 0 ? '+' : '') + reported + '%';
  assert.equal(growth, expectedGrowth, slug + ': board reports the same snapshot growth as movers and CSV');
  const waterfall = verifyWaterfall(plan);
  assert(html.includes(`<td>${oddsText(waterfall.odds)}\n  <td class=value`), slug + ': board break-even odds');
  assert(compact.includes(`>${model.usd(v.implied)}</b>`), slug + ': compact implied value');
  assert(compact.includes(`>${model.usd(low)}–${model.usd(high)}</small>`), slug + ': compact residual band');
  const tokenScore = 100 * v.score, dropApr = (100 * v.apr).toFixed(1);
  const tokenCell = `<td style="--bar:${Math.round(tokenScore)}%">${tokenScore.toFixed(1)}%`;
  assert(html.includes(tokenCell + `<td>${dropApr}%`), slug + ': board score bar and APR');
  const costLabel = plan.research ? 'If run' : 'All-in';
  assert(html.includes(`<small>${costLabel} ${usdExact(farm.all_in_cost_usd)} · ${model.mins(farm.minutes)}</small>`),
    `${slug}: board all-in cost and time`);
  const decision = expectedDecision(plan, v, waterfall);
  const [verb, ...cue] = decision.split(' · ');
  const decisionTitle = `<small class=decision title="${usdExact(plan.capital)} plan capital">`;
  const decisionText = `<span><b class=decision-${verb}>${verb}</b> · ${escapeHtml(cue.join(' · '))}</span>`;
  assert(html.includes(decisionTitle + decisionText + '</small>'),
    slug + ': board decision, threshold, fixed capital and verb emphasis');
  if (waterfall.odds != null && waterfall.odds <= 1) {
    const displayed = Number.parseFloat(oddsText(waterfall.odds)) / 100;
    assert(displayed >= waterfall.odds && displayed - waterfall.odds <= .0001 + Number.EPSILON, slug + ': first sufficient displayed odds');
    assert(model.farmPlan(p, { ...v, launch_odds: displayed }, plan.capital).net >= 0, slug + ': displayed odds cover costs at the same capital');
  } else {
    assert(model.farmPlan(p, { ...v, launch_odds: 1 }, plan.capital).net < 0, slug + ': 100% odds leave a loss at the same capital');
  }
  decisions.push(decision);
}
console.log(`Verified CSV columns, board values, verdicts, costs and nets for all ${rows.length} rows.`);
const decisionCounts = Map.groupBy(decisions, text => text.split(' · ')[0]);
console.log('Independently verified decisions and break-even odds for', decisions.length, 'rows:',
  JSON.stringify(Object.fromEntries([...decisionCounts].map(([action, group]) => [action, group.length]))));
for (const [i, decision] of decisions.slice(0, 15).entries()) console.log(`${i + 1}. ${rows[i].name} · ${decision}`);
const [sortedByBreakEven] = openPage(page, '#sort=breakEven');
const reachable = rows.filter(({ farm }) => oddsText(farm.break_even_odds) !== 'never')
  .sort((a, b) => a.farm.break_even_odds - b.farm.break_even_odds || a.rank - b.rank);
verifyCSV(sortedByBreakEven.innerHTML, [...reachable, ...rows.filter(({ farm }) => oddsText(farm.break_even_odds) === 'never')]
  .map(({ slug }) => [slug, modelRows.get(slug).plan]));
const changed = structuredClone(page);
changed.board.rows[0].farm.cost_usd++;
const previousDigest = model.digest(changed.board.rows);
changed.board.rows[1].implied_high_usd += 1;
assert.notEqual(model.digest(changed.board.rows), previousDigest, 'Board digest covers the exact range');
const removed = changed.board.rows.pop();
const [broken] = openPage(changed, '#tab=board');
const expectedMatches = `${rows.length - 3}/${rows.length} rows matched`;
assert(broken.innerHTML.includes('rebuilt rows ≠ embedded board.json rows · ' + expectedMatches), 'Parity reports all mismatches');
assert(broken.innerHTML.includes(`Row 1 (${rows[0].slug}): farm.cost_usd`), 'Parity names a changed field');
assert(broken.innerHTML.includes(`Row ${removed.rank} (${removed.slug}): missing from board.json`), 'Parity identifies a missing row');

context.location.hash = '#verdict=farm';
refresh(context);
const farmCount = runInContext(`rows.filter(row => planFor(row).verdict === 'farm').length`, context);
assert(pageView.innerHTML.includes(`<strong>${farmCount} FARM</strong>`), 'FARM KPI counts page verdicts');
assert.equal((pageView.innerHTML.match(/<tr data-row>/g) || []).length, farmCount, 'FARM filter counts page verdicts');
assert.equal(runInContext(`rows.some(row => row.v.caution && planFor(row).verdict === 'farm')`, context), false,
  'Cautioned plans never receive a FARM recommendation');
const cacheInputs = runInContext(`(function checkPlanCache() {
  const row = rows.find(({ p, v }) => p.chains.length > 1 && !v.caution);
  const base = planFor(row, { deposit: 10000, share: .1 });
  return [
    planFor(row, { deposit: 25000, share: .1 }).stake === 25000,
    Math.abs(planFor(row, { deposit: 10000, share: .05 }).drop - base.drop / 2) <= .01,
    (settings.hour += 10, planFor(row, { deposit: 10000, share: .1 }).hour === base.hour + 10),
    (state.chain = row.p.chains.find(chain => chain !== base.chain), planFor(row, { deposit: 10000, share: .1 }).chain === state.chain)
  ];
}())`, context);
assert(cacheInputs.every(Boolean), 'Plan cache distinguishes deposit, time, chain and share');

function sliderFromMarkup(form, name) {
  const input = new RegExp(`<input name=${name} type=range [^>]+>`).exec(form);
  assert(input, `Missing ${name} slider`);
  const limits = Object.fromEntries(Array.from(input[0].matchAll(/ (min|max|step)=([.\d]+)/g),
    ([, key, number]) => [key, Number(number)]));
  let displayed;
  const slider = { max: limits.max, previousElementSibling: {} };
  Object.defineProperty(slider, 'value', {
    get: () => displayed,
    set(requested) {
      // A DOM range snaps to its closest allowed step even on assignment.
      const { min, step } = limits;
      const last = Math.floor((Number(slider.max) - min) / step + 1e-9);
      const nearest = Math.round((requested - min) / step);
      const index = Math.max(0, Math.min(last, nearest));
      displayed = String(Number((min + step * index).toPrecision(15)));
    },
    enumerable: true,
    configurable: true
  });
  return slider;
} // Use browser-style snapping in the slider fixture.
let scenarioForm;
function mountScenarioForm(selector) {
  assert.strictEqual(selector, '.what-if');
  const form = /<form class=what-if>[\s\S]*?<\/form>/.exec(this.innerHTML);
  assert(form, 'Scenario form is present');
  const sliders = ['deposit', 'share'].map(name => sliderFromMarkup(form[0], name));
  scenarioForm = { elements: sliders.concat({}) };
  return scenarioForm;
}
pageView.querySelector = mountScenarioForm;
const plain = markup => markup.replace(/<[^>]+>/g, '').trim();
function auditItems(html, id) {
  const block = html.match(new RegExp(`<div id=${id} [^>]*>(.*?)</div>\\s*</div>`, 's'))?.[1];
  assert(block, `Rendered audit ${id}`);
  return [...block.matchAll(/<span\b[^>]*>(.*?)<\/span>/gs)].map(([, text]) => plain(text));
}
function verifyRankAudit(html, { p, plan }) {
  const { family, score, haircut } = factors(p, fullFit.fit, undefined, fullFit.fallback);
  const drift = 1 + Math.max(-30, Math.min(50, p.change_7d ?? 0)) / 100;
  const multiplier = value => `×${value.toFixed(3)}`;
  const [low, high] = refitRanks.get(p.slug);
  const { cost, odds } = verifyWaterfall(plan);
  const shown = auditItems(html, 'rank-audit');
  assert.deepEqual(shown, [
    'Why this rank', `TVL ${model.usd(p.tvl_usd)}`, `7d drift ${multiplier(drift)}`,
    `Fit ${multiplier(fullFit.fit.families[family].multiple)}`,
    `Size ${multiplier((p.tvl_usd * drift / config.ref_tvl) ** fullFit.fit.slope)}`,
    `Token-record score ${(100 * score).toFixed(1)}%`,
    `Calibration ${multiplier(rankFactor(p, family, fullFit))}`, `Haircut ${multiplier(haircut)}`,
    ...(fullFit.weight ? [`TVL ridge ${model.usd(fullFit.ridge(p, haircut))} at ${100 * fullFit.weight}% log weight`] : []),
    `Refit ranks ${low}–${high} · ${config.rank_refits} draws`,
    `Held-out ${valueCoveragePercent}% band hits ${n ? `${(100 * hits / n).toFixed(1)}% (${hits}/${n})` : 'unavailable'}`,
    `Break-even odds ${oddsText(odds)}`, `All-in cost ${usdExact(cost)}`
  ], `${p.slug}: rank audit reconciles with the snapshot, refits, grouped bands and active plan`);
  return shown;
}
function verifyIntervalBlock(html, row, plan) {
  const expected = verifyValueInterval(row, plan);
  const money = value => '$' + value.toLocaleString('en-US');
  const title = `<div id=value-interval><div><small title="Walk-forward median miss ${forwardModel.miss}×.`;
  const start = html.indexOf(title);
  assert(start >= 0, `${row.p.slug}: detail labels the measured error`);
  const block = html.slice(start).split('</div></div>')[0];
  const values = `Low ${money(expected.low)} · Base ${money(expected.base)} · High ${money(expected.high)}`;
  const basis = `Walk-forward ~${forwardModel.miss.toFixed(2)}× median miss · ${forwardModel.n} priced records`;
  const decision = ['low', 'high'].flatMap(end => {
    const verdict = expected[end + 'Decision'];
    return verdict === plan.verdict ? [] : [`Flips to ${verdict.toUpperCase()} at the ${end} end`];
  }).join(' · ') || 'Decision holds across the range';
  const window = `First-tracked ${forwardDates[0]} to ${forwardDates.at(-1)} · ${decision}`;
  assert.equal(plain(block).replace(/\s+/g, ' '), `${values} · ${basis} ${window}`, `${row.p.slug}: rendered value interval`);
  return { values, basis, window };
}
const stepHead = '<th>Action<th>Amount<th>When<th>Fee<th>Condition';
const stepRows = html => [...html.matchAll(/<tr>(?:<td class=step-check><input[^>]+><\/td>)?<th scope=row>([^<]+)<td>([^<]+)<td>([^<]+(?:<br>[^<]+)?)<td>([^<]+)<td>(.*?)(?=<tr|<\/tbody>)/g)];
function verifySteps(html, farm, steps, prefix, exportedSteps, limit) {
  const header = plain(html.match(/<small><b>([^<]+ over \d+d · <b[^>]+>[^<]+<\/b> expected net)<\/b><\/small>/)?.[1] ?? '');
  assert.equal(header, `${prefix} ${usdExact(farm.all_in_cost_usd)} · ${model.mins(farm.minutes)} over ${farm.days}d · ${usdExact(farm.net_usd)} expected net`);
  assert(html.includes(stepHead), 'Shared ordered farm step headings');
  const rendered = stepRows(html);
  assert.equal(rendered.length, limit ?? steps.length, 'Rendered farm step count');
  for (const [i, match] of rendered.entries()) {
    const [, action, amount, when, fee, condition] = match;
    const step = steps[i];
    assert.match(amount, /\d/, 'Concrete amount');
    assert.equal(action, escapeHtml(step.action));
    assert.equal(amount, escapeHtml(step.amount));
    const fullTiming = [escapeHtml(step.when), model.mins(step.min)].join(' · ');
    const timingLabel = limit ? `${escapeHtml(step.when)} · ${step.min} minutes` : fullTiming;
    assert.equal(when, timingLabel);
    assert.equal(fee, model.dollars(step.usd));
    const folded = limit && step.preview;
    assert.equal(condition, folded ? `<details><summary>${escapeHtml(folded)}</summary>${escapeHtml(step.condition)}</details>` : escapeHtml(step.condition));
    if (exportedSteps) {
      const expected = [action, amount, fullTiming, fee + ' fee', escapeHtml(step.condition)].join(' | ');
      assert.equal(escapeHtml(exportedSteps[i]), expected);
    }
  }
}
const exported = new Map(rows.map(row => [row.slug, row]));
function verifyFeatured(html, top) {
  const featured = html.match(/<section class="[^"]*\bfeatured\b[^"]*">(.*?)<\/section>/s)?.[1];
  assert(featured, 'Featured farm plan');
  assert(featured.includes(escapeHtml(top.p.name)));
  const { farm, farm_steps } = exported.get(top.p.slug);
  verifySteps(featured, farm, top.plan.steps, 'All-in', farm_steps, 4);
}
verifyFeatured(cover.innerHTML, radar.rows.filter(({ plan }) => plan.verdict === 'farm')
  .sort((a, b) => exact(b.plan.net) - exact(a.plan.net) || a.rank - b.rank)[0]);
const chipRows = new Map([0, 1, 4].map(i => [rows[i].slug, bodyRows[i][1]]));
function selectProtocol(browser, slug, inputs) {
  const query = new URLSearchParams(inputs || []);
  query.set('selected', slug);
  browser.location.hash = '#' + query.toString();
}

let chipsVerified = 0;
for (const entry of rows) {
  const { slug, farm, farm_steps } = entry;
  selectProtocol(context, slug);
  refresh(context);
  const [deposit, share, result] = scenarioForm.elements;
  checkPageCoverage(pageView.innerHTML, `${slug} detail`);
  const row = modelRows.get(slug);
  const interval = verifyIntervalBlock(pageView.innerHTML, row, row.plan);
  const detailHtml = pageView.innerHTML;
  const rankAudit = verifyRankAudit(detailHtml, row);
  const breakdown = /<div id=value-breakdown[^>]*><small>(.*?)<\/small>\s*<small>(.*?)<\/small><\/div>/s.exec(detailHtml);
  assert(breakdown, `${slug}: missing rendered value breakdown`);
  const [reference, tvl, growth, tracked, family, chainDelta, haircut, total] = valuePartsBySlug.get(slug);
  const money = amount => `$${Math.abs(amount).toLocaleString('en-US')}`;
  const delta = amount => `${amount < 0 ? '−' : amount > 0 ? '+' : ''}${money(amount)}`;
  const labels = ['TVL', '7d growth', 'Age', 'Family', 'Chains', 'Token separation'];
  const amounts = [tvl, growth, tracked, family, chainDelta, haircut];
  const drivers = [`Reference ${money(reference)}`, ...labels.map((label, i) => `${label} ${delta(amounts[i])}`)].join(' · ');
  const reconciliation = `Parts reconcile to ${money(total)} · ` +
    'Inputs applied in order from $100M TVL, 0% growth, 0d age, infrastructure, single-chain.';
  assert.deepEqual(breakdown.slice(1).map(plain), [drivers, reconciliation], `${slug}: value contributions match CSV and the board`);
  if (chipRows.has(slug)) {
    const terms = plain(breakdown[1]).split(' · ').map(text => {
      const [, label, sign, amount] = text.match(/^(.+) ([+−]?)\$([\d,]+)$/);
      return { label, amount: Number(amount.replaceAll(',', '')) * (sign === '−' ? -1 : 1) };
    });
    const shortLabels = { Reference: 'Ref.', '7d growth': '7d', 'Token separation': 'Token' };
    const strongestTerm = sign => terms[strongest(terms.map(({ amount }) => amount), sign)?.index];
    const [up, down] = [strongestTerm(1), strongestTerm(-1)];
    const short = term => term ? shortLabels[term.label] ?? term.label : '—';
    const describe = (term, sign) => term ? `Largest ${sign} contribution: ${term.label} ${delta(term.amount)}` : `No ${sign} contribution`;
    const chip = chipRows.get(slug).match(/<small class=value-drivers><span role=img aria-label="([^"]+)">([^<]+)<\/span><\/small>/);
    assert.deepEqual(chip?.slice(1), [
      `${describe(up, 'positive')} · ${describe(down, 'negative')}`, `↑${short(up)} ↓${short(down)}`
    ], slug + ': board driver labels and amounts match the rendered detail decomposition');
    chipsVerified++;
  }
  const detailSlug = new URLSearchParams(page.captures.detail).get('selected');
  if (detailSlug === slug) {
    console.log('Detail range:', interval);
    console.log('Detail drivers:', drivers, '\n' + reconciliation);
    console.log('Detail rank audit verified:', rankAudit.join(' · '));
  } // Record the captured detail's decomposition.
  checkPageCoverage(result.innerHTML, `${slug} what-if`);
  farm_steps.forEach(step => checkValueCoverage(step, `${slug} exported farm step`));
  const decision = pageView.innerHTML.match(/<h2>From value to farm decision<\/h2>\s*<p>([^<]+)<small>([^<]+)<\/small><\/p>\s*<p>Net APR if rewarded <b>([^<]+)<\/b><\/p>/);
  assert(decision, 'Missing farm decision for ' + slug);
  const [, dropLabel, band, netApr] = decision;
  const { drop_usd, net_usd, all_in_cost_usd } = farm;
  const { p, v, plan, rlo, rhi } = modelRows.get(slug);
  assert.equal(netApr, (100 * plan.conditional_apr).toFixed(1) + '%');
  assert.deepEqual([rlo, rhi], refitRanks.get(slug), slug + ': board refit ranks agree with the replay');
  const trackedSince = p.listed_at || 'unreported';
  assert(pageView.innerHTML.includes(`Tracked since ${trackedSince}</small>`), slug + ': tracking date');
  const chainNames = p.chains.join(', ');
  const chainList = (chainNames || 'Chain unreported').replace(/[&<>]/g, escapeHtml);
  assert(pageView.innerHTML.includes(`<p>${chainList}</div>`), slug + ': full detail chain list');
  const impliedValue = model.usd(v.implied);
  assert(pageView.innerHTML.includes(`<strong>${impliedValue}</strong>`), slug + ': detail and board rank value');
  const residualBand = `${model.usd(v.low)} – ${model.usd(v.high)}`;
  assert(pageView.innerHTML.includes(residualBand + ` · ${valueCoveragePercent}% residual band`));
  assert(pageView.innerHTML.includes(`<small>Rank calibration</small><b>×${rankFactor(protocols.get(slug), v.family, fullFit).toFixed(3)}</b>`),
    slug + ': detail formula uses the independently fitted rank factor');
  const tokenScore = (v.score * 100).toFixed(1) + '%';
  assert(pageView.innerHTML.includes('<b>Token-record score</b> ' + tokenScore));
  assert(pageView.innerHTML.includes('Fees before claim ' + usdExact(farm.round_trip_usd)));
  const noRewardNet = usdExact(-farm.all_in_cost_usd);
  assert(pageView.innerHTML.includes(`No-reward net <b class="loss">${noRewardNet}</b>`));
  assert(pageView.innerHTML.includes(`Net waterfall <span class="badge ${farm.verdict}">${farm.verdict}</span> · ${escapeHtml(plan.chain)}`),
    slug + ': waterfall verdict and chain match the board');
  assert(pageView.innerHTML.includes(`Plan capital <b>${usdExact(plan.stake)}</b> · ${plan.days} days`), slug + ': visible plan capital');
  assert.equal(pageView.innerHTML.includes(`Break-even at ${plan.days}d · ${usdExact(all_in_cost_usd / farm.launch_odds)} reward for $0.00 net`),
    farm.verdict === 'skip', slug + ': SKIP reward needed to break even');
  const waterfall = pageView.innerHTML.match(/<table class=net-waterfall[^>]*><tbody>(.*?)<\/tbody>/s)?.[1];
  assert(waterfall, 'Missing waterfall for ' + slug);
  const waterfallRow = /<tr><th[^>]*>([^<]+)<td(?: class="(?:gain|loss)?")?>(.+)/g;
  const waterfallRows = Array.from(waterfall.matchAll(waterfallRow), ([, label, amount]) => [label, plain(amount)]);
  assert.deepEqual(waterfallRows, [
    ['Reward value if received', usdExact(farm.drop_usd)],
    [`× Launch odds · ${radar.launch.fitted ? 'fitted' : snapshot.history?.length ? 'scenario (fit unavailable)' : 'scenario (no dated history in snapshot)'}`, (100 * farm.launch_odds).toFixed(2) + '%'],
    ['Expected reward', usdExact(farm.expected_reward_usd)], ['Gas &amp; fees', model.dollars(-plan.cost)],
    ['Hands-on time', model.dollars(-plan.labor)], ['Capital carry · T-bill 4.23%/yr', model.dollars(-plan.carry)],
    ['Net if rewarded', usdExact(farm.net_if_rewarded_usd)], ['Expected net', usdExact(farm.net_usd)], ['Expected net per hands-on hour', usdExact(plan.net_per_hour)]
  ], slug + ': waterfall matches header, board and CSV amounts');
  const threshold = oddsText(farm.break_even_odds);
  const instruction = threshold === 'never' ? 'Breaks even · never' : `Breaks even at launch odds ≥ ${threshold}`;
  const farmThreshold = oddsText(farm.farm_odds);
  const farmInstruction = farmThreshold === 'never' ? 'FARM · never' : `FARM at launch odds ≥ ${farmThreshold}`;
  const sensitivity = [.25, .5, .75].map(odds => `${100 * odds}% ${usdExact(exact(exact(odds * drop_usd) - all_in_cost_usd))}`).join(' / ');
  const afterWaterfall = pageView.innerHTML.split('</tbody></table>').find(block => block.includes(instruction));
  assert(afterWaterfall?.includes(farmInstruction), slug + ': FARM threshold follows the zero-net threshold');
  assert(afterWaterfall && plain(afterWaterfall).includes(`Expected net · ${sensitivity}`), slug + ': fixed-capital scenario sensitivity');
  assert(pageView.innerHTML.includes(`FARM needs ${model.dollars(config.target_cover * plan.all_in)} expected reward (${config.target_cover}× cost)`));
  const stressAmount = /\(plan\)<td><b class="[^"]*">([^<]+)<\/b>/;
  const baselineStress = stressAmount.exec(pageView.innerHTML)?.[1];
  assert.equal(baselineStress, usdExact(farm.net_if_rewarded_usd), slug + ': baseline stress net');
  assert.equal(dropLabel,
    `${share.previousElementSibling.textContent} depositor share · ${usdExact(+deposit.value)} capital`,
    `Slider defaults for ${slug}`);
  const sliderLines = Array.from(result.innerHTML.matchAll(/<small>(.*?)<\/small>/g), match => plain(match[1]));
  assert.deepEqual(sliderLines,
    [band, `${usdExact(all_in_cost_usd)} all-in · ${usdExact(net_usd)} expected net`, `Break-even reward · ${usdExact(all_in_cost_usd / farm.launch_odds)}`,
      `Break-even odds · ${threshold}`], slug + ': slider default results');
  assert.equal(plain(result.innerHTML.split('<small>')[0]), `${usdExact(drop_usd)} drop if rewarded`, slug + ': slider default drop');
  const execution = pageView.innerHTML.match(/<section class=panel id=steps>(.*?)<\/section>/s)?.[1];
  verifySteps(execution, farm, plan.execution, plan.research ? 'If run' : 'All-in', plan.research ? null : farm_steps);
  if (plan.verdict === 'skip') {
    assert(pageView.innerHTML.includes(`<b>Research only</b> · ${usdExact(plan.research.cost)} fees · ${model.mins(plan.research.min)} · ${usdExact(plan.research.all)} all-in`), slug + ': research totals');
    assert.equal(plan.research.min, plan.steps.reduce((sum, step) => sum + step.min, 0), slug + ': research minutes');
    assert.deepEqual(stepRows(pageView.innerHTML.replace(execution, '')).map(row => row[1]),
      plan.steps.map(step => escapeHtml(step.action)), slug + ': research remains available alongside the execution estimate');
  }
} // Check the rendered details and slider defaults for every exported row.
assert.equal(chipsVerified, 3, 'Verified three board chips against rendered detail decompositions');
console.log('Verified three board chips against rendered detail decompositions.');
console.log(`Verified the initial scenario sliders against all ${rows.length} farm decisions.`);
const farmKind = ({ p, v }) => p.category === 'Prediction Market' ? 'predict'
  : /^(Liquid )?Restaking$/.test(p.category) ? 'restake' : v.family;
function checkSensitivity({ p, v }, { odds = v.launch_odds, hour = config.hour_usd, chain, deposit } = {}) {
  const { gas, gas_default, weekly } = page.tables;
  const fee = name => gas[name] ?? gas_default;
  const tx = fee(chain ?? p.chains.slice(0, 3).sort((a, b) => fee(a) - fee(b))[0]);
  const kind = farmKind({ p, v }), days = config.farm_days, weeks = Math.round(days / 7);
  const activity = weekly[kind];
  const minutes = 65 + (v.family === 'rwa' ? 30 : 10) + (activity ? 10 * weeks : 10) + 5 * weeks;
  const labor = exact(hour * minutes / 60);
  const tvlDays = p.tvl_usd * v.drift * (Math.min(v.age_used, config.season_days) + days);
  function evaluate(capital, launchOdds) {
    const reserve = Math.round(capital * 20) / 100, principal = exact(capital - reserve);
    const eligible = principal * (days - (kind === 'rwa' ? 2 : 0)) + (kind === 'vault' ? reserve * (days - 1) : 0);
    const reward = exact(v.apr * eligible / (365 * (1 + eligible / tvlDays)));
    const follow = activity ? weeks * (reserve * activity[0] + activity[1] * tx) : kind === 'restake' ? 0 : 2 * tx;
    const fees = exact([1 + tx, 2 * tx, follow, weeks * tx, 2 * tx, 2 * tx].reduce((a, b) => a + b));
    const cost = exact(fees + labor + exact(capital * config.carry_rate * days / 365));
    const expected = exact(launchOdds * reward), net = exact(expected - cost);
    const verdict = net < 0 ? 'SKIP' : !v.caution && expected >= config.target_cover * cost ? 'FARM' : 'MARGINAL';
    return { net, verdict };
  }
  const cap = Math.max(.01, Math.min(100_000, Math.floor(p.tvl_usd) / 100));
  const candidates = [Math.min(500, cap)];
  for (let amount = 2500; amount < cap; amount += 2500) candidates.push(amount);
  if (cap > 500) candidates.push(cap);
  const [optimum] = candidates.map(amount => [amount, evaluate(amount, odds).net])
    .sort(([a, x], [b, y]) => y - x || a - b)[0];
  const capital = [optimum / 2, optimum, 2 * optimum].map(amount => Math.max(.01, exact(amount)));
  const rates = [.25, .5, .75];
  const grid = rates.map(rate => capital.map(amount => evaluate(amount, rate)));
  const modelGrid = model.farmSensitivity(p, { ...v, launch_odds: odds }, hour, chain);
  assert.deepEqual(modelGrid.map(column => column.map(cell => cell.capital)), capital.map(amount => rates.map(() => amount)),
    p.slug + ': every cell uses the specified total capital');
  const params = new URLSearchParams({ selected: p.slug, hour });
  if (!radar.launch.fitted) params.set('odds', odds * 100);
  if (chain) params.set('chain', chain);
  if (deposit) params.set('deposit', deposit);
  context.location.hash = '#' + params;
  refresh(context);
  const plan = model.farmPlan(p, { ...v, launch_odds: odds }, deposit, hour, chain);
  verifyIntervalBlock(pageView.innerHTML, modelRows.get(p.slug), plan);
  const panel = pageView.innerHTML.match(/<section class="panel plan" id=sensitivity>(.*?)<\/section>/s)?.[1];
  assert(panel, p.slug + ': sensitivity panel');
  const labels = ['½× Auto', 'Auto', '2× Auto'];
  assert.deepEqual([...panel.matchAll(/<th>([^<]+)/g)].map(([, label]) => label),
    ['Launch odds', ...capital.map((amount, i) => labels[i] + ' · ' + usdExact(amount) + (amount > cap ? ' †' : ''))],
    p.slug + ': Auto total capital scenarios and above-cap marker');
  const basis = `Auto picks the highest tested net at ${(100 * odds).toFixed(2)}% odds. Cap ${usdExact(cap)} (lower of 1% of TVL and $100K).`;
  assert(panel.includes(basis + (capital[2] > cap ? ' † Above Auto cap.' : '') + '</small>'), p.slug + ': Auto objective and cap note');
  const lines = [...panel.matchAll(/<tr><td>(\d+)%((?:<td>[^]*?<\/span>){3})/g)];
  assert.deepEqual(lines.map(([, percent]) => +percent / 100), rates, p.slug + ': launch odds scenarios');
  const scenarioCell = /<span title="(\w+)"><b class="[^"]*">([^<]+)<\/b>( <i>✓<\/i>)?<\/span>/g;
  const verdicts = lines.map(([, , cells]) =>
    Array.from(cells.matchAll(scenarioCell), ([, verdict, money, mark]) => [verdict, money, Boolean(mark)]));
  assert.deepEqual(verdicts,
  grid.map(line => line.map(({ net, verdict }) => [verdict, usdExact(net), net >= 0])),
  p.slug + ': independently recomputed net, verdict and break-even marker');
  let oddsChanges = 0, capitalChanges = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    if (i > 0 && grid[i][j].verdict !== grid[i - 1][j].verdict) oddsChanges++;
    if (j > 0 && grid[i][j].verdict !== grid[i][j - 1].verdict) capitalChanges++;
  }
  const driver = oddsChanges === capitalChanges
    ? oddsChanges ? `Both inputs change the verdict equally (${oddsChanges} each).` : 'Verdict holds across the grid.'
    : `Most verdict changes come from ${oddsChanges > capitalChanges ? 'launch odds' : 'capital'} (${Math.max(oddsChanges, capitalChanges)} vs ${Math.min(oddsChanges, capitalChanges)}).`;
  assert(panel.includes(driver), p.slug + ': verdict-change summary');
}
const detailSlug = new URLSearchParams(page.captures.detail).get('selected');
const sensitivityRows = [modelRows.get(detailSlug)];
for (const match of [row => page.tables.weekly[farmKind(row)]?.[0] > 0, row => farmKind(row) === 'rwa']) {
  const others = radar.rows.filter(row => !sensitivityRows.includes(row));
  sensitivityRows.push(others.find(match) ?? others[0]);
}
for (const row of sensitivityRows) {
  checkSensitivity(row);
  checkSensitivity(row, { odds: radar.launch.fitted ? row.v.launch_odds : .65, hour: 40, chain: row.p.chains[0], deposit: 10000 });
}
console.log('Farm sensitivity independently agrees for', sensitivityRows.map(({ p }) => p.slug).join(', '), 'at default and edited settings.');

{
  const { p, plan } = sensitivityRows[0];
  const offset = (date, days) => {
    const day = new Date(date + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  };
  const start = offset(snapshot.as_of, 1);
  const fixture = { ...p, name: 'Vault, Inc.; \\Test\r\n' + '日🙂'.repeat(30) };
  const calendar = farmModel.planToIcs(plan, fixture, start);
  assert.equal(calendar, farmModel.planToIcs(structuredClone(plan), { ...fixture }, start), 'Calendar is deterministic');
  assert(calendar.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:') && calendar.endsWith('END:VCALENDAR\r\n'));
  assert(!/[\r\n]/.test(calendar.replaceAll('\r\n', '')), 'Calendar exclusively uses CRLF');
  const physical = calendar.split('\r\n');
  assert(physical.some(line => line.startsWith(' ')), 'Long multibyte content is folded');
  assert(physical.every(line => Buffer.byteLength(line) <= 75), 'Every physical line is at most 75 octets');
  const unfolded = calendar.replaceAll('\r\n ', '');
  const events = [...unfolded.matchAll(/BEGIN:VEVENT\r\n([\s\S]+?)\r\nEND:VEVENT\r\n/g)].map(([, event]) => event);
  const expected = plan.execution.filter(({ action }) => action !== 'Preflight' && action !== 'Claim');
  assert.equal(events.length, 6, 'One event component for each exported farm step');
  const uids = events.map(event => event.match(/^UID:(.+)$/m)?.[1]);
  assert(uids.every(Boolean) && new Set(uids).size === 6, 'UIDs are present and distinct');
  const stamp = snapshot.as_of.replaceAll('-', '') + 'T000000Z';
  for (const [i, event] of events.entries()) {
    assert(event.includes(`DTSTAMP:${stamp}\r\n`), 'DTSTAMP is the snapshot date at 00:00 UTC');
    assert(event.includes('SUMMARY:Vault\\, Inc.\\; \\\\Test\\n' + '日🙂'.repeat(30) + ' · ' + expected[i].action),
      'Escaped punctuation and Unicode survive unfolding');
    const { when } = expected[i];
    const day = when === 'Pre-fund' ? -1 : when.startsWith('Weeks') ? 6 : parseInt(when.split(' ')[1], 10);
    assert(event.includes(`DTSTART;VALUE=DATE:${offset(start, day).replaceAll('-', '')}\r\n`));
  }
  const monitor = events[expected.findIndex(({ action }) => action === 'Monitor')];
  assert.match(monitor, /(?:^|\r\n)RRULE:FREQ=WEEKLY;COUNT=13$/);
  const exit = expected.at(-1);
  assert.equal(exit.action, 'Exit');
  assert(events.at(-1).includes(`DESCRIPTION:${exit.amount.replaceAll(',', '\\,')} · ${exit.condition.replaceAll(',', '\\,')}`),
    'Exit description retains the plan trigger and action');

  const [detail, browser] = openPage(page, '#tab=board');
  detail.querySelector = mountScenarioForm;
  browser.location.hash = '#' + page.captures.detail;
  runInContext('render()', browser);
  assert(detail.innerHTML.includes('Add plan to calendar (.ics)</button>'));
  assert(detail.innerHTML.includes(`6 events · first ${snapshot.as_of} Review · last ${offset(start, 90)} Exit · weekly monitor ×13`));
  let blob, clicked, revoked;
  const link = { click() { clicked = true; } };
  Object.assign(browser, { Blob, TextEncoder, setTimeout: callback => callback(), URL: class extends URL {
    static createObjectURL(value) { blob = value; return 'blob:calendar'; }
    static revokeObjectURL(value) { revoked = value; }
  } });
  browser.document.createElement = tag => { assert.equal(tag, 'a'); return link; };
  detail.events.get('click')({ target: { id: 'plan-calendar' } });
  assert(clicked && revoked === link.href, 'Blob download clicks its link and releases the URL');
  assert.equal(link.download, `${p.slug}-farm-plan.ics`);
  assert.equal(blob.type, 'text/calendar;charset=utf-8');
  assert.equal(await blob.text(), farmModel.planToIcs(plan, p, start), 'Detail downloads the selected plan');
  console.log('Farm calendar dates, component count, weekly recurrence, UTF-8 folding, escaping, deterministic bytes and Blob download verified.');
}

{
  const p = Object.freeze({ slug: 'exit-fixture', name: 'Exit fixture', category: 'Yield', chains: ['Solana'], tvl_usd: 5_851_280 });
  const v = Object.freeze({ family: 'vault', age_used: 60, drift: 1, apr: .12, cap_high: 12_387_654, fitted: 10e6, launch_odds: .5 });
  const plan = Object.freeze(farmModel.farmPlan(p, v, 50_000, 10));
  const schedule = farmModel.budgetSchedule([{ protocol: p.name, capital: plan.capital, row: { p, v } }], { hour: plan.hour });
  const monitor = schedule.actions.find(({ action }) => action === 'Monitor');
  const exit = plan.execution.find(({ action }) => action === 'Exit');
  const claim = plan.execution.find(({ action }) => action === 'Claim');
  const watch = (tvl_usd, launch_odds, mcap_usd) => farmModel.exitTriggers(plan,
    Object.freeze({ p, v: Object.freeze({ ...v, launch_odds }) }),
    { protocols: [Object.freeze({ slug: 'other', tvl_usd: 1 }), Object.freeze({ slug: p.slug, tvl_usd, mcap_usd })] });
  const [tvl, odds, cap] = watch(p.tvl_usd, .5, null);
  assert.match(exit.condition, /Exit early if TVL < \$4\.4M\b/);
  assert.match(claim.condition, /Sell if opening circulating market cap exceeds \$12\.4M\b/);
  assert.equal(tvl.threshold, 4_400_000);
  assert.equal(cap.threshold, 12_400_000);
  assert.equal(odds.threshold, +monitor.checkpoint.match(/Exit review below (\d+\.\d+)% odds/)[1] / 100);
  assert.deepEqual(tvl, { name: 'tvl', threshold: 4_400_000, current: p.tvl_usd, headroom: 1_451_280, status: 'ok' });
  assert.deepEqual(cap, { name: 'cap', threshold: 12_400_000, current: null, headroom: null, status: 'ok' });
  const status = readings => readings.map(trigger => trigger.status);
  assert.deepEqual(status(watch(tvl.threshold * 1.11, odds.threshold * 1.11, cap.threshold * .89)), ['ok', 'ok', 'ok']);
  assert.deepEqual(status(watch(tvl.threshold * 1.1, odds.threshold * 1.1, cap.threshold * .9)), ['near', 'near', 'near']);
  assert.deepEqual(status(watch(tvl.threshold, odds.threshold, cap.threshold)), ['near', 'near', 'near']);
  assert.deepEqual(status(watch(tvl.threshold - 1, odds.threshold - .0001, cap.threshold + 1)), ['hit', 'hit', 'hit']);
  assert.equal(watch(tvl.threshold, odds.threshold, cap.threshold + 1)[2].headroom, -1);
  console.log('Verified exit watch threshold parity, missing cap, and ok, near and hit for each trigger.');
}

{
  const specs = [
    ['delta', 1250, .5, null], ['excluded', 1000, .25, 500], ['charlie', 980, .5, 400],
    ['beta', 1200, .2525, null], ['alpha', 1050, .5, null]
  ];
  const rows = specs.map(([slug, , launch_odds]) => Object.freeze({
    p: Object.freeze({ slug, name: slug }), v: Object.freeze({ launch_odds })
  }));
  const snapshot = Object.freeze({ protocols: Object.freeze(specs.map(([slug, tvl_usd, , mcap_usd]) =>
    Object.freeze({ slug, tvl_usd, mcap_usd }))) });
  const plan = Object.freeze({ exit: Object.freeze({ tvl: '$1,000', odds: '25.00%', cap: '$500' }) });
  const plans = new Map(['beta', 'charlie', 'delta', 'alpha'].map(slug => [slug, plan]));
  Object.freeze(rows);
  const watch = farmModel.portfolioExitWatch(plans, rows, snapshot);
  assert.deepEqual(watch.counts, { ok: 1, near: 2, hit: 1 });
  assert.deepEqual(watch.positions.map(({ slug, status }) => [slug, status]),
    [['alpha', 'near'], ['beta', 'near'], ['charlie', 'hit'], ['delta', 'ok']]);
  for (const { slug, triggers } of watch.positions) {
    assert.deepEqual(triggers, farmModel.exitTriggers(plans.get(slug), rows.find(({ p }) => p.slug === slug), snapshot));
  }
  assert.deepEqual(watch.nearest, { slug: 'beta', protocol: 'beta', trigger: watch.positions[1].triggers[1] },
    'Compare normalized distance across dollars and odds and skip missing marks');
  const tied = rows.map(row => row.p.slug === 'alpha' ? { ...row, v: { launch_odds: .2525 } } : row);
  assert.equal(farmModel.portfolioExitWatch(plans, tied, snapshot).nearest.slug, 'alpha', 'Equal distances break by slug');
  const crossed = { protocols: snapshot.protocols.map(p => p.slug === 'charlie' ? { ...p, mcap_usd: 503 } : p) };
  const { nearest } = farmModel.portfolioExitWatch(plans, rows, crossed);
  assert.equal(nearest.slug, 'charlie');
  assert.equal(nearest.trigger.name, 'cap');
  assert.equal(nearest.trigger.status, 'hit', 'A crossed threshold can be the nearest');
  assert.deepEqual(farmModel.portfolioExitWatch(new Map(), rows, snapshot),
    { counts: { ok: 0, near: 0, hit: 0 }, nearest: null, positions: [] });
  assert.deepEqual(farmModel.portfolioExitWatch(plans, rows, snapshot), watch);
  assert.deepEqual(farmModel.portfolioExitWatch(new Map([...plans].reverse()), [...rows].reverse(), snapshot), watch);
  assert.deepEqual([...plans.keys()], ['beta', 'charlie', 'delta', 'alpha']);
  console.log('Portfolio exit counts, nearest trigger, ties, per-plan parity, empty portfolio and determinism verified.');
}

{
  const { portfolioExposure } = farmModel;
  const entries = [
    ['beta', 'Beta Vault', 'Ethereum', 'vault', 20],
    ['alpha', 'Alpha Vault', 'Solana', 'vault', 60],
    ['gamma', 'Gamma', 'Ethereum', 'lend', 20],
    ['zero', 'Unfunded', 'Bitcoin', 'infra', 0]
  ];
  const rows = entries.map(([slug, name, , family]) => ({ p: { slug, name }, v: { family } }));
  const plans = new Map(entries.map(([slug, , chain, , capital]) => [slug, { chain, capital }]));
  const result = portfolioExposure(plans, rows);
  assert.equal(result.capital, 100);
  assert.deepEqual(result.chains, [{ name: 'Solana', share: 60 }, { name: 'Ethereum', share: 40 }]);
  assert.deepEqual(result.families, [{ name: 'vault', share: 80 }, { name: 'lend', share: 20 }]);
  assert.deepEqual(result.protocols.map(({ slug, share }) => [slug, share]), [['alpha', 60], ['beta', 20], ['gamma', 20]]);
  for (const group of [result.chains, result.families, result.protocols]) {
    assert(Math.abs(group.reduce((sum, { share }) => sum + share, 0) - 100) < 1e-10, 'Funded shares sum to 100%');
  }
  assert.deepEqual(result.largest, { slug: 'alpha', name: 'Alpha Vault', share: 60 });
  assert.equal(result.concentrated, true);
  assert.equal(result.cap, 50);
  const single = portfolioExposure(new Map([['beta', plans.get('beta')]]), rows);
  assert.equal(single.capital, 20);
  assert.equal(single.chains[0].share, 100);
  assert.equal(single.families[0].share, 100);
  assert.deepEqual(single.largest, { slug: 'beta', name: 'Beta Vault', share: 100 });
  assert.equal(single.concentrated, true);
  assert.deepEqual(portfolioExposure(new Map([['beta', { capital: 20, chain: 'its main chain' }]]), rows).chains,
    [{ name: 'Chain unreported', share: 100 }]);
  const tied = portfolioExposure(new Map([['gamma', plans.get('gamma')], ['beta', plans.get('beta')]]), rows);
  assert.equal(tied.largest.slug, 'beta');
  assert.equal(tied.largest.share, 50);
  assert.equal(tied.concentrated, false, 'The largest share must exceed the cap');
  assert.deepEqual(portfolioExposure(new Map(), rows), {
    capital: 0, chains: [], families: [], protocols: [], largest: null, cap: 50, concentrated: false
  });
  assert.deepEqual(portfolioExposure(new Map([...plans].reverse()), [...rows].reverse()), result);
  assert.deepEqual(portfolioExposure(structuredClone(plans), structuredClone(rows)), result);
  console.log('Portfolio exposure verified for funded shares, a single plan, empty plans, ties and determinism.');
}

{
  const { portfolioSchedule, planToIcs, stepProgress } = farmModel;
  const asOf = '2027-02-25';
  const offset = (date, days) => {
    const day = new Date(date + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  };
  const step = (action, when, amount, min, usd) => Object.freeze({ action, when, amount, min, usd, condition: 'Check' });
  const alpha = Object.freeze({ capital: 100, days: 14, execution: Object.freeze([
    step('Review', 'Pre-fund', '$100 plan', 5, 0), step('Preflight', 'Day 0', '$0 funded', 15, 0),
    step('Fund', 'Day 0', '$100 USDC', 15, 1.25), step('Deposit', 'Day 5', '$80 USDC', 10, 2),
    step('Monitor', 'Weeks 1-2', '1 check/wk', 10, 3.01), step('Exit', 'Day 26', '$80 USDC', 15, 2),
    step('Claim', 'If rewarded', '$25 est.', 15, 2)
  ]) });
  const beta = Object.freeze({ startDate: asOf, capital: 40, days: 28, execution: Object.freeze([
    step('Review', 'Pre-fund', '$40 plan', 5, 0), step('Fund', 'Day 7', '$40 USDC', 15, 1),
    step('Check route', 'Day 13', '$32 USDC', 7, 0.5), step('Deposit', 'Day 14', '$32 USDC', 10, 0.5),
    step('Check depth', 'Day 20', '$8 USDC', 7, 0.5), step('Adjust', 'Day 21', '$8 USDC', 10, 0.5),
    step('Exit', 'Day 28', '$40 USDC', 15, 2)
  ]) });
  const plans = new Map([['beta', beta], ['alpha', alpha]]);
  const result = portfolioSchedule(plans, asOf);
  const { weeks, firstExit, minutes, cost } = result;
  assert.deepEqual(weeks.map(steps => steps.map(({ date }) => date).sort()), [
    [0, 1, 1, 6], [7, 8, 13], [14, 15, 20], [21, 27]
  ].map(days => days.map(day => offset(asOf, day))), 'Week starts are inclusive and week ends are exclusive');
  assert.equal(firstExit, offset(asOf, 27));
  assert.equal(portfolioSchedule(new Map([['beta', beta]]), asOf).firstExit, offset(asOf, 28), 'First exit can fall after week four');
  const quietPlan = Object.freeze({ ...alpha, execution: Object.freeze([alpha.execution[0], alpha.execution[5]]) });
  assert.deepEqual(portfolioSchedule(new Map([['quiet', quietPlan]]), asOf).weeks.map(steps => steps.length), [1, 0, 0, 1]);
  assert.deepEqual(portfolioSchedule(new Map(), asOf), { weeks: [[], [], [], []], firstExit: null, cost: 0, minutes: 0 });
  assert.deepEqual(portfolioSchedule(new Map([...plans].reverse()), asOf), result, 'Plan insertion order does not affect the schedule');
  assert.deepEqual(portfolioSchedule(structuredClone(plans), asOf), result, 'Equal plans produce equal schedules');
  assert.deepEqual([...plans.keys()], ['beta', 'alpha']);

  const steps = weeks.flat();
  const scheduled = alpha.execution.slice(0, -1).concat(beta.execution.slice(1, -1));
  assert.equal(minutes, scheduled.reduce((sum, step) => sum + step.min, 0));
  assert.equal(cost, exact(scheduled.reduce((sum, step) => sum + step.usd, 0)));
  assert.equal(minutes, steps.reduce((sum, step) => sum + step.min, 0));
  assert.equal(cost, exact(steps.reduce((sum, step) => sum + step.usd, 0)));
  assert.deepEqual(steps.filter(step => step.action === 'Monitor').map(({ usd, min }) => [usd, min]), [[1.51, 5], [1.50, 5]]);
  assert.equal(steps.reduce((sum, step) => sum + step.capital, 0), 140, 'Fund amounts are counted once');

  const icsSteps = [];
  for (const [slug, plan] of plans) {
    const start = plan.startDate ?? offset(asOf, 1);
    const calendar = planToIcs(plan, { slug, name: slug }, start).replaceAll('\r\n ', '');
    for (const [, event] of calendar.matchAll(/BEGIN:VEVENT\r\n(.*?)\r\nEND:VEVENT/gs)) {
      const [, year, month, day] = event.match(/DTSTART;VALUE=DATE:(\d{4})(\d{2})(\d{2})/);
      const action = event.match(/SUMMARY:.*? · ([^\r\n]+)/)[1];
      const amount = event.match(/DESCRIPTION:(.*?) · /)[1];
      const repeats = Number(event.match(/RRULE:FREQ=WEEKLY;COUNT=(\d+)/)?.[1] ?? 1);
      for (let i = 0; i < repeats; i++) {
        const date = offset(`${year}-${month}-${day}`, 7 * i);
        if (date >= asOf && date < offset(asOf, 28)) icsSteps.push([slug, action, date, amount]);
      }
    }
    const progress = stepProgress({ ...plan, startDate: start }, [], asOf);
    for (const step of steps.filter(step => step.slug === slug && step.action === 'Preflight')) {
      assert.equal(step.date, progress.steps.find(step => step.id === 'Preflight').date);
    }
  }
  assert.equal(steps.filter(step => step.action === 'Preflight').length, 1);
  assert.deepEqual(steps.filter(step => step.action !== 'Preflight')
    .map(({ slug, action, date, amount }) => [slug, action, date, amount]).sort(), icsSteps.sort());
  console.log('Portfolio schedule boundaries, empty weeks, funded-plan totals, determinism and calendar parity verified.');
}

{
  const { p, v, plan } = modelRows.get(detailSlug);
  const today = snapshot.as_of;
  const startDate = farmModel.addDays(today, 1);
  const scheduled = Object.freeze({ ...plan, startDate, execution: plan.execution.map(step => Object.freeze({ ...step })) });
  const progress = (ids, date = today) => farmModel.stepProgress(scheduled, Object.freeze(ids), date);
  const initial = progress([]);
  assert.equal(initial.next.id, 'Review');
  assert.equal(initial.next.status, 'due');
  assert.equal(initial.next.date, today);
  assert.equal(initial.overdue, 0);
  assert.equal(initial.remaining, plan.capital);
  assert.equal(initial.steps[1].date, startDate);
  assert.equal(initial.steps[1].status, 'upcoming');
  assert.equal(initial.steps.at(-1).date, null, 'Conditional claim has no due date');
  const dates = [...farmModel.planToIcs(plan, p, startDate).matchAll(/DTSTART;VALUE=DATE:(\d{8})/g)].map(([, date]) => date);
  assert.deepEqual(initial.steps.filter(step => !['Preflight', 'Claim'].includes(step.id)).map(step => step.date.replaceAll('-', '')), dates);
  const baseline = progress(['Review', 'Preflight']);
  assert.equal(baseline.done, 2);
  assert.deepEqual(baseline.steps.slice(0, 2).map(step => step.status), ['done', 'done']);
  assert.equal(baseline.next.id, 'Fund');
  assert.equal(baseline.remaining, plan.capital);
  const nextDay = progress(['Fund'], startDate);
  assert.equal(nextDay.next.status, 'overdue');
  assert.equal(nextDay.steps[1].status, 'due');
  assert.equal(nextDay.overdue, 1);
  const late = progress(['Review', 'Preflight', 'Fund'], farmModel.addDays(today, 2));
  assert.equal(late.next.id, 'Deposit');
  assert.equal(late.next.status, 'overdue');
  assert.equal(late.overdue, 1);
  assert.equal(late.remaining, plan.capital, 'Wallet funding leaves both vault deployments pending');
  const partlyDeployed = progress(['Review', 'Preflight', 'Fund', 'Deposit']);
  assert.equal(partlyDeployed.next.id, 'Diversify');
  assert.equal(partlyDeployed.remaining, plan.tranches[1][0]);
  const allIds = initial.steps.map(step => step.id);
  assert.equal(progress(allIds.slice(0, -1)).remaining, 0);
  assert.equal(progress(allIds.slice(0, -1)).next.id, 'Claim');
  assert.equal(progress(allIds, farmModel.addDays(today, 180)).overdue, 0);
  assert.equal(progress(allIds).next, null);

  const [view, browser] = openPage(page, '#tab=board');
  view.querySelector = mountScenarioForm;
  browser.location.hash = '#' + page.captures.detail;
  runInContext('render()', browser);
  const peer = new URLSearchParams(page.captures.detail).get('compare');
  const doneParam = () => new URLSearchParams(browser.location.hash.slice(1)).get('done');
  const checked = () => [...view.innerHTML.matchAll(/data-step-id="([^"]+)"[^>]+ checked>/g)].map(([, id]) => id);
  assert.equal(doneParam(), `${p.slug}:Review,Preflight`);
  assert.equal((view.innerHTML.match(/<input type=checkbox id=step-done-[^>]+ aria-label="[^"]+"/g) || []).length, 8);
  assert.deepEqual(checked(), ['Review', 'Preflight']);
  assert(view.innerHTML.includes(`Progress 2/8</b> · next: Fund due ${startDate} · ${model.dollars(plan.capital)} still to deploy · 0 overdue`));
  const { scenarios, flip } = farmModel.delayCost(plan, { p, v }, [1, 2, 4]);
  const delay = scenarios.map(({ week, net }) => `+${week} wk ${model.dollars(net - plan.net)}`).join(' · ');
  const verdict = flip ? `${flip.verdict.toUpperCase()} at +${flip.week} wk` : 'no FARM flip';
  assert(view.innerHTML.includes(`<small id=delay-cost><b>Delay cost</b> · ${delay} · ${verdict}</small><table`));
  assert.match(view.innerHTML, /id=step-progress[^<]*><b>Progress 2\/8<\/b>[^<]*<\/small><small id=exit-watch role=status><b>Exit watch<\/b> · TVL [^<]+ · odds [^<]+ · cap n\/a until token<\/small><small id=delay-cost>/);

  const hash = state => '#' + new URLSearchParams(state);
  for (const value of [`${p.slug}:Unknown`, `${p.slug}:Review,Review`, `${p.slug}:Review,`, `${peer}:Review`, `${p.slug}:Review:Fund`]) {
    browser.progressHash = hash({ selected: p.slug, done: value });
    const parsed = JSON.parse(runInContext('JSON.stringify(hashToView(progressHash, viewDefaults))', browser));
    assert(!Object.hasOwn(parsed.state, 'done'));
    assert.deepEqual(parsed.invalid, ['done']);
  }
  browser.progressHash = hash({ done: `${p.slug}:Review`, selected: p.slug });
  assert.equal(runInContext('hashToView(progressHash, viewDefaults).state.done', browser), `${p.slug}:Review`);
  browser.progressHash += '&done=' + encodeURIComponent(`${p.slug}:Fund`);
  assert.equal(runInContext('hashToView(progressHash, viewDefaults).state.done', browser), undefined);
  assert.equal(runInContext(`new URLSearchParams(url({selected:${JSON.stringify(peer)}}).slice(1)).get('done')`, browser), null);

  const storage = new Map();
  browser.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  const focus = [];
  browser.document.getElementById = id => ({ focus: () => focus.push(id) });
  const toggle = (step, index, checked) => view.events.get('change')({
    target: { dataset: { stepId: step }, checked, id: `step-done-${index}` }
  });
  toggle('Fund', 2, true);
  assert.equal(doneParam(), `${p.slug}:Review,Preflight,Fund`);
  assert.deepEqual(checked(), ['Review', 'Preflight', 'Fund']);
  assert.deepEqual(focus, ['step-done-2']);
  const open = state => {
    browser.location.hash = hash(state);
    runInContext('render()', browser);
  };
  const fixedDeposit = page.filters.deposit.find(([value]) => {
    if (+value === 0) return false;
    const odds = farmModel.farmPlan(p, v, +value).break_even_odds;
    return odds > 0 && odds <= 1;
  });
  if (!radar.launch.fitted && fixedDeposit) {
    open({ selected: p.slug, deposit: fixedDeposit[0], odds: '0' });
    const watch = view.innerHTML.match(/<small id=exit-watch[^>]*>.*?<\/small>/)?.[0];
    assert.match(watch ?? '', /odds 0% vs [^<]+ hit · cap n\/a until token/);
  }
  open({ selected: peer });
  assert.deepEqual(checked(), []);
  toggle('Review', 0, true);
  open({ selected: p.slug });
  assert.deepEqual(checked(), ['Review', 'Preflight', 'Fund']);
  open({ selected: p.slug, done: `${p.slug}:` });
  assert.deepEqual(checked(), [], 'Explicit empty hash overrides saved progress');
  browser.localStorage = { getItem() { throw Error(); }, setItem() { throw Error(); } };
  toggle('Review', 0, true);
  assert.equal(doneParam(), `${p.slug}:Review`);
  assert.deepEqual(checked(), ['Review']);
  toggle('Review', 0, false);
  assert.equal(doneParam(), `${p.slug}:`);
  assert.deepEqual(checked(), []);
  console.log('Verified farm checklist dates, states, next action, deployable capital, accessible controls, hash validation and per-protocol persistence.');
}

if (page.captures.detail) {
  const params = new URLSearchParams(page.captures.detail);
  const slug = params.get('selected'), target = params.get('compare');
  const watchFarms = rows.filter(row => row.farm.verdict === 'farm')
    .sort((a, b) => Number(b.on_watchlist) - Number(a.on_watchlist) || b.farm.net_usd - a.farm.net_usd || a.rank - b.rank);
  assert.equal(slug, (watchFarms[0] ?? rows.find(row => row.slug === 'keyrock' && row.on_watchlist) ?? rows.find(row => row.on_watchlist)).slug,
    'Detail capture uses the top watchlist FARM, top FARM overall, or Keyrock fallback');
  context.location.hash = '#' + page.captures.detail;
  refresh(context);
  const selected = rows.find(row => row.slug === slug);
  assert.equal(target, (rows[selected.rank] ?? rows[selected.rank - 2]).slug, 'Capture compares against an adjacent rank');
  function verifyComparison(first, second, options = {}) {
    const plan = ({ p, v }) => Object.keys(options).length
      ? model.farmPlan(p, { ...v, launch_odds: options.odds ?? v.launch_odds }, options.deposit, options.hour)
      : modelRows.get(p.slug).plan;
    const entries = [first, second].map(slug => {
      const row = modelRows.get(slug);
      return Object.freeze({ parts: Object.freeze([...page.evidence.details[slug].compareParts]), implied: row.v.implied, plan: Object.freeze({ ...plan(row) }) });
    });
    const actual = farmModel.compareProtocols(...entries);
    const terms = [compareTerms.get(first), compareTerms.get(second)];
    for (const [i, side] of [actual.left, actual.right].entries()) {
      const { implied, plan } = entries[i];
      assert.equal(Object.values(side.terms).reduce((sum, term) => sum + term, 0), implied, 'Comparison terms sum to implied value');
      assert.deepEqual(side, { terms: terms[i], implied, verdict: plan.verdict, odds: plan.break_even_odds,
        cost: plan.all_in, reward: plan.expected_reward, net: plan.net });
    }
    const gaps = Object.entries(terms[1]).map(([term, amount]) => [term, amount - terms[0][term]]);
    const largest = gaps.slice().sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    assert.deepEqual(actual.gaps, gaps, 'Comparison deltas subtract the left protocol');
    assert.deepEqual(actual.largest, largest, 'Largest comparison difference by magnitude');
    const html = pageView.innerHTML.match(/<section id=compare [^>]*>([\s\S]*?)<\/section>/)?.[1];
    assert.ok(html, 'Detail includes the comparison table');
    const headings = [...html.matchAll(/<th scope=col[^>]*>([^<]+)/g)].map(([, text]) => text);
    const expectedHeading = slug => {
      const { rank, p } = modelRows.get(slug);
      return escapeHtml(`#${rank} ${p.name}`);
    };
    assert.deepEqual(headings, ['Value &amp; plan', expectedHeading(first), expectedHeading(second) + ' (Δ)']);
    const comparisonRow = /<tr><th scope=row>(.*?)<td(?: class="(?:gain|loss)?")?>(.*?)<td(?: class="(?:gain|loss)?")?>(.*?)(?=<tr|<\/tbody>)/gs;
    const rendered = Array.from(html.matchAll(comparisonRow), ([, ...cells]) => cells.map(plain));
    const left = entries[0], right = entries[1];
    const gap = right.implied - left.implied; // The right column is the comparison target.
    const whole = amount => usdExact(amount).replace(/\.00$/, '');
    const withSign = amount => (amount > 0 ? '+' : '') + whole(amount);
    const renderedParts = rendered.slice(0, gaps.length);
    assert.deepEqual(renderedParts, gaps.map(([label, delta]) =>
      [escapeHtml(label), whole(terms[0][label]), `${whole(terms[1][label])} (${withSign(delta)})`]));
    assert.deepEqual(rendered[gaps.length], ['Implied value', whole(left.implied), `${whole(right.implied)} (${withSign(gap)})`]);
    const renderedDeltas = renderedParts.map(([, , cell]) =>
      Number(cell.match(/\(([^)]+)\)$/)[1].replace(/[$,]/g, '')));
    const renderedGap = renderedDeltas.reduce((sum, delta) => sum + delta, 0);
    assert.equal(renderedGap, gap, 'Displayed comparison deltas sum exactly to the implied-value gap');

    const signed = amount => withSign(amount).replace(/^-/, '−');
    const gain = gaps.filter(([, delta]) => delta > 0).sort((a, b) => b[1] - a[1])[0];
    const offset = gaps.filter(([, delta]) => delta < 0).reverse().sort((a, b) => a[1] - b[1])[0];
    const drivers = [gain, offset].filter(Boolean).map(([label, delta]) => `${escapeHtml(label)} ${signed(delta)}`).join(' against ');
    const value = gap === 0 ? 'Implied values match' : `${escapeHtml(modelRows.get(second).p.name)} is worth ${gap > 0 ? signed(gap) + ' more' : whole(-gap) + ' less'}`;
    const notes = pageView.innerHTML.match(/<aside id=compare-notes [^>]*>(.*?)<\/aside>/s)?.[1];
    assert(notes, 'Comparison notes are rendered');
    const sentence = plain(notes.match(/<small id=compare-driver>(.*?)<\/small>/)[1]);
    assert.equal(sentence, `${value}${drivers ? `, led by ${drivers}` : ''}. Deltas sum to ${signed(renderedGap)}.`);

    const verdict = notes.match(/<small id=compare-verdict>(.*?)<\/small>/)?.[1];
    const plans = entries.map(entry => entry.plan);
    const decisions = plans.map(plan => plan.verdict);
    if (decisions[0] === decisions[1]) {
      assert.equal(verdict, undefined, 'Equal verdicts omit the comparison reason');
    } else {
      const hasSkip = decisions.includes('skip');
      const marginalIndex = decisions.indexOf('marginal');
      const cutoff = hasSkip ? 1 : config.target_cover;
      const cover = plans.map(({expected_reward, all_in}) => {
        const ratio = expected_reward / all_in;
        const rounded = ratio.toFixed(2);
        const label = Number(rounded) === cutoff && ratio < cutoff ? `&lt;${cutoff}` : rounded;
        return label + '×';
      });
      const row = modelRows.get(marginalIndex === 0 ? first : marginalIndex === 1 ? second : undefined);
      const reason = hasSkip ? 'break-even 1×' : `FARM cutoff ${cutoff}×`;
      const marginalPlan = plans[marginalIndex];
      const caution = !hasSkip && row.v.caution && marginalPlan.expected_reward >= cutoff * marginalPlan.all_in;
      const expectedReason = caution
        ? `Caution blocks FARM for ${escapeHtml(row.p.name)}.`
        : `Expected reward is ${cover.join(' vs ')} cost (${reason}).`;
      assert.equal(verdict, expectedReason, 'Verdict reason follows the active reward-to-cost threshold or caution');
    }
    for (const [label, key] of [['All-in cost', 'cost'], ['Expected reward', 'reward'], ['Expected net', 'net']]) {
      const matched = rendered.find(cells => cells[0] === label);
      assert(matched, `Comparison has the ${label} row`);
      const [, firstAmount, secondAmount] = matched;
      assert.equal(firstAmount, usdExact(actual.left[key]));
      assert(secondAmount.startsWith(`${usdExact(actual.right[key])} (`));
    }
    return { headings, sentence, verdict, rows: rendered };
  }
  assert.match(pageView.innerHTML, /Compare with<select data-field=compare>/);
  console.log('Rendered comparison:', JSON.stringify(verifyComparison(slug, target)));
  assert(!pageView.innerHTML.includes('held-out term checks'), 'Term audit stays off the detail capture');
  assert.equal(renderedModelCheck(pageView.innerHTML), expectedModelCheck, 'Detail model check display');
  assert.equal(stepRows(pageView.innerHTML.match(/<section class=panel id=steps>(.*?)<\/section>/s)[1]).length, 8, 'Detail capture step count');
  const detailRange = pageView.innerHTML.match(/([\d.]+)% residual band<small>[^<]+<\/small><\/div><\/div><div class=detail-checks>/)?.[1];
  assert.equal(+detailRange, valueCoveragePercent, 'Detail and model check use the same value range');
  const peerSection = pageView.innerHTML.match(/<section class=closest>(.*?)<\/section>/s)?.[1];
  assert.ok(peerSection, 'Detail shows the closest priced peers section');
  const peerRows = peerSection.match(/<tr><td>[^<]+(?:<td>[^<]+){4}/g) || [];
  const peerLimit = Math.min(4, radar.priced.length);
  assert.equal(peerRows.length, peerLimit, 'Number of displayed peers');
  assert(peerSection.includes('<small>Same family first, then nearest TVL.'));
  const odds = modelRows.get(slug).v.score;
  const tokenScore = (odds * 100).toFixed(1);
  assert(peerSection.includes(`<b>Token-record score</b> ${tokenScore}%`), 'Token-record score matches model');
  const figure = pageView.innerHTML.match(/<figure id=value-calibration>(.*?)<\/figure>/s)?.[1];
  assert(figure, 'Detail capture includes calibration');
  assert.match(figure, /role=img\s+aria-label="Grouped 5-fold out-of-fold implied value by observed market cap, log-log\./);
  assert.match(figure, /<title>Implied value vs observed market cap<\/title>/);
  assert(figure.includes('Pooled board band'), 'Coverage definition identifies the displayed band');
  assert.equal(figure.match(/<figcaption id=calibration-stats>([^<]+)/)?.[1], caption, 'Independent chart caption statistics');
  const axisValues = chartRecords.flatMap(p => [p.actual, p.implied]).concat(selected.implied_value_usd);
  const axisLo = Math.floor(Math.log10(Math.min(...axisValues)));
  const axisHi = Math.max(axisLo + 1, Math.ceil(Math.log10(Math.max(...axisValues))));
  assert.deepEqual(figure.match(/data-low="([^"]+)" data-high="([^"]+)"/)?.slice(1).map(Number),
    [10 ** axisLo, 10 ** axisHi], 'Shared decade-rounded log axis bounds include every point and the selected value');
  const chartMarks = [...figure.matchAll(/<circle data-token="([^"]+)"( data-peer)? cx="([^%]+)%" cy="([^"]+)"/g)];
  assert.equal(chartMarks.length, fitTokens.size, 'Rendered scatter point count');
  const marked = new Map(chartMarks.map(([, slug, peer, x, y]) => [slug, [Boolean(peer), +x, +y]]));
  const peersOnTable = new Set(peerRows.map(tr => tr.split('<td>')[1]));
  const normalized = value => (Math.log10(value) - axisLo) / (axisHi - axisLo);
  for (const { slug, actual, implied } of chartRecords) {
    const [peer, x, y] = marked.get(escapeHtml(slug)) ?? [];
    assert.equal(peer, peersOnTable.has(escapeHtml(fitTokens.get(slug)[0])), slug + ': closest-peer highlight');
    assert(Math.abs(x - (22 + 72 * normalized(actual))) < 1e-9, slug + ': observed cap log coordinate');
    assert(Math.abs(y - (61 - 55 * normalized(implied))) < 1e-9, slug + ': implied value log coordinate');
  }
  assert.equal(chartMarks.filter(([, , peer]) => peer).length, peerRows.length, 'Each listed peer is highlighted');
  const selectedTick = figure.match(/<line data-selected[^>]*y1="([^"]+)" y2="([^"]+)"/);
  const tickY = 61 - 55 * normalized(selected.implied_value_usd);
  assert(selectedTick && selectedTick.slice(1).every(value => Math.abs(+value - tickY) < 1e-9), 'Horizontal tick shows the selected protocol value');
  console.log('Value calibration independently verified:', caption, '· USD axes', 10 ** axisLo, 'to', 10 ** axisHi);
  const changeTarget = value => pageView.events.get('change')({ target: { dataset: { field: 'compare' }, value, validity: { valid: true } } });
  changeTarget(rows[0].slug);
  assert.equal(new URLSearchParams(context.location.hash.slice(1)).get('compare'), rows[0].slug);
  context.events.get('hashchange')();
  verifyComparison(slug, rows[0].slug);
  changeTarget('');
  context.events.get('hashchange')();
  assert(!pageView.innerHTML.includes('<section id=compare '), 'Clearing comparison removes the table');
  assert(!pageView.innerHTML.includes('<aside id=compare-notes '), 'Clearing comparison removes the notes');
  const matching = rows.find(({slug: candidate, farm}) => candidate !== slug && farm.verdict === selected.farm.verdict);
  if (matching) {
    changeTarget(matching.slug);
    context.events.get('hashchange')();
    verifyComparison(slug, matching.slug);
  }
  context.location.hash = '#' + new URLSearchParams({ selected: target, compare: slug, deposit: '10000', hour: '40', odds: '65' });
  refresh(context);
  verifyComparison(target, slug, { deposit: 10000, hour: 40, odds: radar.launch.fitted ? undefined : .65 });
  {
    const row = modelRows.get(target);
    const v = radar.launch.fitted ? row.v : { ...row.v, launch_odds: .65 };
    verifyRankAudit(pageView.innerHTML, { ...row, plan: model.farmPlan(row.p, v, 10000, 40) });
  }
  context.location.hash = '#' + page.captures.detail;
  refresh(context);

  runInContext(`(function injectPeer() {
    const selectedRow = bySlug.get(state.selected);
    const tvl = selectedRow.p.tvl_usd;
    const peer = {name:'Snapshot peer check', category:'Test'};
    priced.unshift({p:peer, tvl, actual:tvl, family:selectedRow.v.family});
    selectedRow.v.score = 1 / 8;
    return render();
  }())`, context);
  const changedPeers = /<section class=closest>(.*?)<\/section>/s.exec(pageView.innerHTML)?.[1];
  const insertedPeerRow = /<\/thead>\s*<tr><td>Snapshot peer check<td>Test<td>[^<]+<td>[^<]+<td>×1\.0/;
  assert.match(changedPeers, insertedPeerRow);
  assert(changedPeers.includes('<b>Token-record score</b> 12.5%'), 'Detail recomputes peer table and score');
}
const [filteredCapture, filteredContext] = openPage(page, page.captures.filtered);
verifyTokenCohorts(filteredCapture.innerHTML);
{
  const peers = radar.priced.filter(p => [p.actual, p.heldOut, p.tvl].every(x => x > 0 && Number.isFinite(x)));
  const medianRatio = predict => {
    const ratios = peers.map(p => predict(p) / p.actual).sort((a, b) => a - b);
    return ((ratios[Math.floor((ratios.length - 1) / 2)] + ratios[Math.floor(ratios.length / 2)]) / 2).toFixed(2);
  };
  const biasLine = /<small id=cap-bias-holdout [^>]+><b>Cap bias holdout<\/b> · ([^<]+)<\/small>/;
  const expectedBias = peers.length
    ? `Model ${medianRatio(p => p.heldOut)}×, TVL/4 ${medianRatio(p => 0.25 * p.tvl)}× (n=${peers.length}) · 1× is ideal`
    : undefined;
  assert.equal(cover.innerHTML.match(biasLine)?.[1], expectedBias, 'Ranked board shows the direct held-out cap bias recount');
  assert.doesNotMatch(filteredCapture.innerHTML, biasLine);
  console.log('Cap bias holdout verified:', expectedBias);
  const medianFactor = predict => {
    const factors = peers.map(p => Math.exp(Math.abs(Math.log(predict(p) / p.actual)))).sort((a, b) => a - b);
    return ((factors[Math.floor((factors.length - 1) / 2)] + factors[Math.floor(factors.length / 2)]) / 2).toFixed(2);
  };
  const missLine = /<small id=cap-error-holdout [^>]+><b>Median cap miss<\/b> · ([^<]+)<\/small>/;
  const expectedMiss = peers.length
    ? `Model ${medianFactor(p => p.heldOut)}×, TVL/4 ${medianFactor(p => 0.25 * p.tvl)}× (n=${peers.length}) · lower wins`
    : undefined;
  assert.equal(cover.innerHTML.match(missLine)?.[1], expectedMiss, 'Ranked board shows the direct held-out median cap miss recount');
  assert.doesNotMatch(filteredCapture.innerHTML, missLine);
  console.log('Cap error holdout verified:', expectedMiss);
  const wins = peers.filter(({ actual, heldOut, tvl }) =>
    Math.abs(Math.log(heldOut / actual)) < Math.abs(Math.log(tvl / (4 * actual)))).length;
  const comparison = /<span id=cap-comparison [^>]+> · <b>Cap holdout<\/b> · ([^<]+)<\/span>/;
  assert.equal(filteredCapture.innerHTML.match(comparison)?.[1],
    peers.length ? `${wins}/${peers.length} closer than 0.25× TVL` : undefined, 'Filtered board shows the direct holdout recount');
  assert.doesNotMatch(cover.innerHTML, comparison);
  const vaults = peers.filter(peer => peer.family === 'vault');
  const vaultWins = vaults.filter(({ actual, heldOut, tvl }) =>
    Math.abs(Math.log(heldOut / actual)) < Math.abs(Math.log(tvl / (4 * actual)))).length;
  const vaultLine = /<span id=vault-cap [^>]+> · <b>Vault cap holdout<\/b> · ([^<]+)<\/span>/;
  const expectedVaultLine = vaults.length >= 10 && vaultWins > vaults.length / 2
    ? `Model closer in ${vaultWins}/${vaults.length} vs 0.25× TVL` : undefined;
  assert.equal(filteredCapture.innerHTML.match(vaultLine)?.[1], expectedVaultLine, 'Vault cap holdout matches the direct recount');
  assert.doesNotMatch(cover.innerHTML, vaultLine);
}
{
  const result = value.valueBacktest(radar.priced, 20);
  const line = /<small id=value-backtest [^>]+><b>Cap holdout<\/b> · ([^<]+)<\/small>/;
  const expected = result ? `Top 20 hits · ${result.modelHits} model vs ${result.tvlHits} TVL (n=${result.n})` : undefined;
  assert.equal(filteredCapture.innerHTML.match(line)?.[1], expected, 'Portfolio shows live top-20 holdout hits');
  assert.doesNotMatch(cover.innerHTML, line, 'The ranked board does not duplicate the portfolio line');
}
assert.doesNotMatch(filteredCapture.innerHTML, /<small id=radar-signals\b/, 'Snapshot radar line is scoped to the unfiltered ranked board');
{
  const panel = filteredCapture.innerHTML.match(/<section id=family-summary\b[^>]*>(.*?)<\/section>/s)?.[1];
  assert(panel?.includes(`${rows.length} rows use`), 'Family summary caption uses the full ranked population');
  const entries = [...panel.matchAll(/<tr><th scope=row>.*?<\/tr>/gs)];
  const groups = Map.groupBy(radar.rows, ({ v }) => v.family);
  assert.equal(entries.length, groups.size, 'The filtered board shows every ranked family in the summary');
  const families = radar.families.filter(([key]) => groups.has(key));
  for (const [i, [key]] of families.entries()) {
    const group = groups.get(key), top = group[0];
    const values = group.map(({ v }) => v.implied);
    const middle = (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
    const farm = group.filter(({ plan }) => plan.verdict === 'farm').length;
    assert(entries[i][0].includes(`<td>${group.length} / ${farm}</td><td>${model.usd(middle)}</td>`),
      'Rendered family counts and median for ' + key);
    const href = entries[i][0].match(/<a href="([^"]*)"/)?.[1].replaceAll('&amp;', '&');
    assert.equal(new URLSearchParams(href?.slice(1)).get('selected'), top.p.slug, 'Family leader links to its detail');
  }
}
assert(!filteredCapture.innerHTML.includes('held-out term checks'), 'Term audit stays off the filtered capture');
checkPageCoverage(filteredCapture.innerHTML, 'Filtered board capture');
const filteredModelCheck = renderedModelCheck(filteredCapture.innerHTML);
assert.equal(filteredModelCheck, expectedModelCheck, 'Filtered model check display');
assert.equal(shownWalk(filteredCapture.innerHTML), walkDisplay, 'Filtered walk-forward and baseline display');
const farmTotalLabel = `<strong>${farmCount} FARM</strong>`;
assert(filteredCapture.innerHTML.includes(farmTotalLabel), 'Filtered board-wide FARM total');
const captureFilters = new URLSearchParams(page.captures.filtered.slice(1));
for (const [key, val] of Object.entries(captureRadar)) assert.equal(captureFilters.get(key), String(val), `Capture radar ${key}`);
const filteredFamily = captureFilters.get('family'), filterVerdict = captureFilters.get('verdict');
const filteredRows = radar.rows.filter(row => row.p.tvl_usd < snapshot.floor_usd && row.v.family === filteredFamily && (filterVerdict === 'any' || row.plan.verdict === filterVerdict))
  .sort((left, right) => exact(right.plan.net) - exact(left.plan.net) || left.rank - right.rank);
verifyCSV(filteredCapture.innerHTML, filteredRows.map(({ p, plan }) => [p.slug, plan]), captureRadar);
{
  const parse = text => JSON.parse(runInContext(`JSON.stringify(parseRule(${JSON.stringify(text)}))`, filteredContext));
  for (const [text, field, op, value] of [
    ['odds<30', 'odds', '<', 30], ['7d<-10', '7d', '<', -10],
    ['value>50M', 'value', '>', 50e6], ['value<2.5K', 'value', '<', 2500],
    ['VALUE = .5b', 'value', '=', 5e8], ['value=1000', 'value', '=', 1000],
    ['verdict=FARM', 'verdict', '=', 'farm'], ['family=Yield', 'family', '=', 'yield'],
    ['family=Vaults & curators', 'family', '=', 'vaults & curators']
  ]) assert.deepEqual(parse(text), { field, op, value }, text);
  for (const text of [null, 123, '', 'stake>50', 'odds<=30', 'odds==30', 'odds<30K',
    'odds<NaN', '7d<1e2', 'value>1T', 'value>' + '9'.repeat(308) + 'B',
    'verdict>FARM', 'verdict=BUY', 'family>yield', 'family=<script>', 'odds<3\n0', 'odds<30,7d<-5']) {
    assert.equal(parse(text), null, String(text));
  }
  const familyNames = new Map(radar.families);
  filteredContext.ruleInputs = rows.map(({ slug, implied_value_usd, farm }) => ({
    slug, odds: farm.break_even_odds == null ? null : farm.break_even_odds * 100,
    '7d': protocols.get(slug).change_7d, value: implied_value_usd, verdict: farm.verdict,
    family: modelRows.get(slug).v.family, familyLabel: familyNames.get(modelRows.get(slug).v.family).toLowerCase()
  }));
  const matches = [
    ['odds<30', rows.filter(({ farm }) => farm.break_even_odds != null && farm.break_even_odds < .3)],
    ['7d<-10', rows.filter(({ slug }) => protocols.get(slug).change_7d < -10)],
    ['value>50M', rows.filter(row => row.implied_value_usd > 50e6)],
    ['verdict=FARM', rows.filter(row => row.farm.verdict === 'farm')],
    ['family=Vaults & curators', rows.filter(({ slug }) => modelRows.get(slug).v.family === 'vault')]
  ];
  filteredContext.ruleTexts = matches.map(([text]) => text);
  const actual = JSON.parse(runInContext(
    'JSON.stringify(evaluateRules(ruleInputs, ruleTexts.map(parseRule)).map(group => group.map(row => row.slug)))', filteredContext));
  assert.deepEqual(actual, matches.map(([, found]) => found.map(row => row.slug)), 'Rule matches against shipped rows');
  assert.equal(runInContext(`evaluateRules([{odds:null},{odds:30},{odds:31}], [parseRule('odds=30')])[0].length`, filteredContext), 1);
  const readView = () => JSON.parse(runInContext('JSON.stringify(hashToView(location.hash, viewDefaults))', filteredContext));
  const initial = readView();
  assert.deepEqual(initial.invalid, []);
  assert.equal(initial.state.rules, captureFilters.get('rules'));
  const roundTrip = runInContext('viewToHash(hashToView(location.hash, viewDefaults).state)', filteredContext);
  filteredContext.location.hash = roundTrip;
  assert.deepEqual(readView(), initial, 'Rule draft and syntax error round trip through the hash');
  assert.match(filteredCapture.innerHTML, /title="odds&lt;=30">Invalid rule · odds &lt;= 30/);
  assert.equal((filteredCapture.innerHTML.match(/<tr data-row data-rule-match>/g) || []).length,
    filteredRows.filter(row => row.plan.verdict === 'farm' || (row.plan.break_even_odds != null && row.plan.break_even_odds < .3)).length);
  const storage = new Map();
  filteredContext.localStorage = { getItem: key => storage.get(key), setItem: (key, draft) => storage.set(key, draft) };
  for (const [text, found] of [matches[3], matches[0]]) {
    const link = [...filteredCapture.innerHTML.matchAll(/<a href="([^"]+)" data-expression="([^"]+)" title="Filter board to these matches"><b>[^<]+<\/b>/g)]
      .find(([, , label]) => label === escapeHtml(text));
    assert(link, text + ': one-click match filter');
    filteredContext.location.hash = link[1].replaceAll('&amp;', '&');
    const active = readView();
    assert.equal(active.state.rule, text);
    assert.deepEqual(active.invalid, []);
    filteredContext.events.get('hashchange')();
    assert.equal(+readScopeMetrics(filteredCapture.innerHTML).matched, found.length);
    assert.deepEqual(new Set([...filteredCapture.innerHTML.matchAll(/data-pin="([^"]+)"/g)].map(match => match[1])),
      new Set(found.map(row => row.slug)), text + ': row filter parity');
    assert.match(filteredCapture.innerHTML, /aria-current=true><b>[^<]+<\/b> · [^<]+Clear filter/);
  }
  filteredContext.location.hash = '#' + new URLSearchParams({ tab: 'board' });
  filteredContext.events.get('hashchange')();
  assert.equal(runInContext('state.rules', filteredContext), initial.state.rules, 'Bare hash restores rules from storage');
  let prevented = false;
  filteredCapture.events.get('submit')({ preventDefault: () => { prevented = true; },
    target: { id: 'rule-form', elements: { rules: { value: '   ' } } } });
  assert(prevented);
  assert.equal(readView().state.rules, '', 'Clearing rules is explicit in the hash');
  filteredContext.events.get('hashchange')();
  assert.equal(storage.get('radar-alert-rules'), '');
  filteredContext.localStorage = { getItem() { throw Error(); }, setItem() { throw Error(); } };
  for (const [hash, rejected] of [
    ['#rules=%E0%A4', ['rules']], ['#rules=odds%3C30&rules=verdict%3DFARM', ['rules']],
    ['#rules=' + 'a'.repeat(241), ['rules']], ['#rules=odds%3C30&rule=odds%3C20', ['rule']],
    ['#rules=odds%3C%3D30&rule=odds%3C%3D30', ['rule']]
  ]) {
    filteredContext.location.hash = hash;
    assert.deepEqual(readView().invalid, rejected, hash);
  }
  assert.equal(runInContext(`viewToHash({rules: 1, rule: 'odds<30'})`, filteredContext), '#tab=board');
  filteredContext.location.hash = page.captures.filtered;
  filteredContext.events.get('hashchange')();
  console.log('User alert rules verified:', matches.map(([text, found]) => `${text} → ${found.length}`).join(', '),
    'with highlight, click filter, hash validation and storage.');
}
const featuredFarm = filteredRows.find(row => row.plan.verdict === 'farm');
if (featuredFarm) verifyFeatured(filteredCapture.innerHTML, featuredFarm);
const chain = (featuredFarm ?? filteredRows[0] ?? radar.rows[0]).p.chains[0], hours = 50, capital = 25000;
const editedSettings = new URLSearchParams({ chain, hour: hours, deposit: capital, sort: 'net', dir: 'desc' });
const [edited] = openPage(page, `#${editedSettings}`);
const editedPlans = radar.rows.filter(row => row.p.chains.includes(chain))
  .map(row => [row.p.slug, model.farmPlan(row.p, row.v, capital, hours, chain)])
  .sort(([first, a], [second, b]) => exact(b.net) - exact(a.net) || modelRows.get(first).rank - modelRows.get(second).rank);
verifyCSV(edited.innerHTML, editedPlans, defaultRadar, capital);
console.log(`Checked ${valueCoveragePercent}% value-range language in views, tooltips, exported farm steps and documentation.`);
function readScopeMetrics(html) {
  const container = /<div class="[^"]*\bscope-summary\b[^"]*"[^>]*>(.*?)<\/div>/s.exec(html);
  assert(container, 'Scope summary is present for filtered results');
  const fields = container[1].matchAll(/<span><b>([^<]+)<\/b> ([^<]+)<\/span>/g);
  return Object.fromEntries(Array.from(fields, ([, value, label]) => [label, value]));
} // Keep all extracted summary values in their displayed units.
const expected = runInContext(`rows.filter(row => row.below && row.v.family === state.family && (state.verdict === 'any' || planFor(row).verdict === state.verdict))
  .reduce((sum, row) => sum + planFor(row).net, 0)`, filteredContext);
const filteredCost = filteredRows.reduce((sum, row) => sum + row.plan.all_in, 0);
const shown = (filteredCapture.innerHTML.match(/<tr data-row\b/g) || []).length;
assert.equal(shown, filteredRows.length, 'One visible table row per filtered result');
{
  const familyLabel = new Map(radar.families).get(filteredFamily);
  const cohort = [...bandResults].filter(([slug]) =>
    (familyByCategory.get(protocols.get(slug).category) || 'infra') === filteredFamily);
  const familyHits = cohort.filter(([, hit]) => hit).length;
  const bandSummary = cohort.length
    ? `${familyHits}/${cohort.length} observed caps inside the ${valueCoveragePercent}% value band`
    : 'No scored caps';
  const audit = auditItems(filteredCapture.innerHTML, 'filter-audit');
  assert.deepEqual(audit, ['Filter audit', `${filteredRows.length}/${rows.length} ranked shown`,
    `${escapeHtml(familyLabel)} holdout · ${bandSummary}`], 'Filter audit matches table selection and independent family holdout');
  assert.doesNotMatch(cover.innerHTML, /<div id=filter-audit\b/);
  const [alternate] = openPage(page, '#scope=watch&q=absent-from-snapshot');
  assert.deepEqual(auditItems(alternate.innerHTML, 'filter-audit'), ['Filter audit', `0/${rows.length} ranked shown`,
    `All families holdout · ${hits}/${n} observed caps inside the ${valueCoveragePercent}% value band`],
    'Filter audit follows search and uses all priced records without a family filter');
  console.log('Filter audit verified:', audit.join(' · '));
}
const expectedSummary = {
  matched: String(shown),
  FARM: String(filteredRows.filter(({ plan }) => plan.verdict === 'farm').length),
  'all-in cost': model.dollars(filteredCost),
  'expected net': model.dollars(expected),
  'median rank value': shown ? model.usd(model.median(filteredRows.map(row => row.v.implied))) : '—'
};
assert.deepEqual(readScopeMetrics(filteredCapture.innerHTML), expectedSummary, 'Filtered metrics match the visible rows');
const checklistPattern = /<section class=checklist>(.*?)<\/section>/s;
const checklist = checklistPattern.exec(filteredCapture.innerHTML)?.[1];
assert(checklist?.includes(`${watch}/${watch} on board`), 'Watchlist heading shows full coverage');
const entries = [...checklist.matchAll(/<li data-watch="([^"]+)" title="([^"]+)"><b class=gain><span>✓<\/span>#(\d+)<\/b> ([^<]+)<\/li>/g)];
const ranks = new Map(rows.map(row => [row.slug, row.rank]));
const tvlOf = slug => protocols.get(slug).tvl_usd;
const expectedWatchlist = Array.from(snapshot.watchlist).sort((a, b) => tvlOf(b) - tvlOf(a) || (a < b ? -1 : 1));
assert.equal(checklist.match(/<li\b/g)?.length ?? 0, watch, 'One checklist cell per required protocol');
assert.deepEqual(entries.map(([, slug, verdict, rank, name]) => [slug, verdict, +rank, name]),
  expectedWatchlist.map(slug => {
    const { plan, p } = modelRows.get(slug);
    return [escapeHtml(slug), plan.verdict.toUpperCase(), ranks.get(slug), escapeHtml(p.name)];
  }), 'Checklist slugs, current verdicts, board ranks and names in descending TVL order');
assert.equal(checklistPattern.test(cover.innerHTML), false, 'The unfiltered board omits the checklist section');
console.log(`Verified watchlist checklist ranks and TVL order for ${entries.length}/${watch} entries.`);

function detailLinkSlug(fragment, inputs) {
  const route = new URLSearchParams(fragment.substring(1).split('&amp;').join('&'));
  const get = key => route.has(key) ? route.get(key) : page.defaults[key];
  assert.equal(get('tab'), 'board', 'Alert selects the detail tab');
  for (const [name, value] of inputs) {
    assert.equal(get(name), value, `Detail link preserves ${name}`);
  }
  return route.get('selected');
} // Use the same route defaults for links with omitted parameters.
function farmCutoff({ drop, all_in: cost }, caution) {
  const qualifies = odds => exact(exact(odds * drop) - cost) >= (config.target_cover - 1) * cost;
  if (caution || !qualifies(1)) return null;
  if (qualifies(0)) return 0;
  let low = 0, high = 1;
  for (let i = 0; i < 64; i++) {
    const mid = (low + high) / 2;
    if (qualifies(mid)) high = mid;
    else low = mid;
  }
  return high;
}

const money = new Intl.NumberFormat('en-US', { currency: 'USD', style: 'currency' });
const amount = n => '$' + (n >= 1000 && n % 250 === 0 ? n / 1000 + 'K' : n.toLocaleString('en-US'));
function expectedAlertAction(rule, plan, { implied, caution }, growth) {
  const { capital, drop, all_in: cost, launch_odds: odds } = plan;
  if (rule === 'age') return ['re-check', `Re-check · verify eligibility for ${money.format(capital)} capital plan`];
  if (rule === 'tvl') {
    const move = (growth > 0 ? '+' : '−') + Math.abs(growth).toFixed(1);
    return ['re-check', `Re-check · TVL ${move}% in 7 days · ${amount(implied)} implied value`];
  }
  const net = exact(exact(odds * drop) - cost);
  const basis = rule === 'watch' ? 'watch odds' : 'launch odds';
  const shownOdds = (100 * odds).toFixed(2);
  const percent = rule === 'watch' ? Number(shownOdds) : shownOdds;
  const expectedNet = `${net > 0 ? '+' : ''}${money.format(net)} expected net at ${percent}% ${basis}`;
  if (!caution && net >= (config.target_cover - 1) * cost) {
    return ['farm', `Farm · ${money.format(capital)} capital · ${expectedNet}`, capital];
  }
  if (caution) return ['watch', `Watch · caution blocks FARM · ${expectedNet}`];
  const threshold = net < 0 ? cost / drop : farmCutoff(plan, caution);
  if (threshold != null && threshold <= 1) {
    const gap = (Math.ceil((threshold - odds) * 10_000) / 100).toFixed(2);
    return ['watch', `Watch · needs ${gap} pp more ${basis} for ${net < 0 ? 'break-even' : 'FARM'} at this capital`];
  }
  assert(exact(drop - cost) < (config.target_cover - 1) * cost, 'Maximum-odds net misses FARM coverage');
  return ['watch', `Watch · ${expectedNet} · reward <${config.target_cover}× cost at 100% odds`];
}

function checkRadarAlerts(html, plans, watchSlugs, expectedInputs, parameters = defaultRadar, watchPlans = new Map(plans)) {
  const { farmWindow, tvlMove, watchOdds, watchShare } = parameters;
  const candidates = { farm: [], watch: [], tvl: [], age: [] };
  const point = n => (100 * n).toFixed(2);
  for (const [slug, plan] of plans) {
    const { name, change_7d: growth, listed_at } = protocols.get(slug);
    const { launch_odds: odds } = plan, { v } = modelRows.get(slug);
    const add = (rule, rank, text, basis = plan) => {
      const [kind, action, capital = 0] = expectedAlertAction(rule, basis, v, growth);
      candidates[rule].push({ rule, rank, text, slug, name, kind, action: escapeHtml(action), capital });
    };
    if (watchSlugs.has(slug)) {
      const { drop: reward, all_in: cost, launch_odds: chance } = watchPlans.get(slug);
      const breakEven = cost / reward;
      if (reward > 0 && breakEven < chance) {
        add('watch', breakEven - chance, `${point(breakEven)}% watchlist break-even · below launch odds`, watchPlans.get(slug));
      }
    }
    const cutoff = farmCutoff(plan, v.caution);
    if (cutoff != null) {
      const distance = Math.abs(odds - cutoff);
      if (distance <= farmWindow / 100 + Number.EPSILON) add('farm', distance, distance === 0 ? '0.00 pp from FARM threshold' :
        `${point(distance)} pp ${odds > cutoff ? 'above' : 'below'} FARM threshold`);
    }
    if (Number.isFinite(growth) && growth !== 0 && Math.abs(growth) >= tvlMove) {
      const percent = (growth > 0 ? '+' : '−') + Math.abs(growth).toFixed(1);
      add('tvl', -Math.abs(growth), `${percent}% 7d TVL · largest absolute move`);
    }
    const age = Math.max(0, Math.floor((Date.parse(snapshot.as_of) - Date.parse(listed_at)) / 86_400_000));
    if (Number.isFinite(age)) add('age', age, `${age} day${age === 1 ? '' : 's'} · newest tracked`);
  }
  const expected = Object.values(candidates).flatMap(group => group.sort((a, b) =>
    a.rank - b.rank || (a.slug < b.slug ? -1 : Number(a.slug > b.slug))).slice(0, 2));
  const panel = html.match(/<aside class="panel alerts"[^>]*>(.*?)<\/aside>/s)?.[1] ?? '';
  assert(panel, 'Radar controls stay available on the filtered board');
  const fields = [...panel.matchAll(/<input data-field=(\w+) type=number[^>]*value="([^"]*)"/g)]
    .map(([, key, val]) => [key, val]);
  assert.deepEqual(fields, Object.entries(parameters).map(([key, val]) => [key, String(val ?? '')]), 'Radar control values');
  const note = `FARM ≤${farmWindow} pp · |7d TVL| ≥${tvlMove}% · Watch ${watchOdds == null ? 'plan odds' : watchOdds + '% launch odds'} / ${watchShare}% depositor share`;
  const parameterLine = panel.replace(/<span id=vault-cap [^>]+>[^]*?<\/span>/, '');
  assert(parameterLine.includes(`<small id=radar-parameters>${note}</small>`), 'Active radar parameters beside the alerts');
  const alertRows = /<li data-rule=(\w+)><a href="(#[^"]+)">([^<]+)<\/a><small class=alert-trigger><b>([^<]+)<\/b> <span>([^<]+)<\/span><\/small><small class=next-action>([^<]+)<\/small><\/li>/g;
  const matches = Array.from(panel.matchAll(alertRows));
  const alerts = matches.map(([, rule, url, name, metric, reason, action]) => {
    const text = metric + (rule === 'age' ? ' · ' : ' ') + reason;
    return { slug: detailLinkSlug(url, expectedInputs), name, rule, text, action };
  });
  assert.equal((panel.match(/<li\b/g) || []).length, alerts.length, 'All alerts have detail links, triggers and actions');
  assert.deepEqual(alerts, expected.map(({ rule, slug, name, text, action }) => ({ rule, slug, name: escapeHtml(name), text, action })),
    'Alert rules, order, links and actions agree with independent snapshot and plan calculations');
  const counts = ['farm', 'watch', 're-check'].map(kind => `${expected.filter(a => a.kind === kind).length} ${kind}`);
  const farmCents = expected.reduce((sum, a) => sum + Math.round(a.capital * 100), 0);
  const summary = `${counts.join(' / ')} alerts · ${money.format(farmCents / 100)} total farm capital`;
  const actNow = /<small id=act-now>(.*?)<\/small>/s.exec(panel);
  assert(actNow, 'Alerts show a funding summary');
  assert.equal(plain(actNow[1]), `Act now · ${summary}`, 'Alert counts and funding match the independent plans');
  const farmRows = alerts.filter(({ action }) => action.startsWith('Farm · '));
  assert.equal(farmRows.length, expected.filter(a => a.kind === 'farm').length, 'Act now farm count matches rendered rows');
  assert.equal(farmRows.reduce((sum, { action }) => {
    const usd = action.match(/^Farm · \$([\d,]+\.\d{2}) capital · /)?.[1];
    assert(usd, 'Farm action shows its capital in USD');
    return sum + Number(usd.replace(/[,.]/g, ''));
  }, 0), farmCents, 'Act now funding sums the rendered USD capital amounts');
  return { alerts, summary, link: matches[0]?.[2]?.replaceAll('&amp;', '&') };
}
function verifyStrip(html, expected, inputs = []) {
  const aside = /<aside id=alert-strip[^>]*>(.*?)<\/aside>/s.exec(html);
  assert.equal(aside !== null, expected.length !== 0, 'Alert strip is present when there are alerts');
  const content = aside ? aside[1] : '';
  const heading = new Map([['farm', 'FARM threshold'], ['watch', 'Watchlist odds'],
    ['tvl', '7d TVL move'], ['age', 'Newest tracked']]);
  const groups = /<span data-rule=(\w+)><b>([^<]+)<\/b>(.*?)(?=<span data-rule|$)/g;
  const links = /<span title="([^"]+)"><a href="(#[^"]+)">([^<]+)<\/a><\/span>/g;
  const alerts = Array.from(content.matchAll(groups)).flatMap(([, rule, label, group]) => {
    assert.equal(label, heading.get(rule), 'Strip names the rule');
    return Array.from(group.matchAll(links), ([, text, href, name]) =>
      ({ slug: detailLinkSlug(href, inputs), name, rule, text }));
  });
  assert.equal(Array.from(content.matchAll(/<a\b/g)).length, alerts.length, 'Strip links each have a rule and tooltip');
  const expectedTooltips = expected.map(({ action, ...alert }) => ({ ...alert, text: `${alert.text} · ${action}` }));
  assert.deepEqual(alerts, expectedTooltips, 'Strip links and tooltips agree with independent triggers and actions');
} // The expected tooltips come from the independent alert calculation.
function verifyProtocolAlerts(view, browser, alerts, inputs) {
  view.querySelector = mountScenarioForm;
  const groups = new Map();
  for (const alert of alerts) {
    if (!groups.has(alert.slug)) groups.set(alert.slug, []);
    groups.get(alert.slug).push({ rule: alert.rule, text: alert.text });
  }
  const noAlerts = rows.find(entry => !groups.has(entry.slug));
  groups.set(noAlerts.slug, []);
  for (const [id, expected] of groups) {
    selectProtocol(browser, id, inputs);
    refresh(browser);
    const match = /<small id=detail-alerts>(.*?)<\/small>/s.exec(view.innerHTML);
    assert(match, `${id}: detail has a radar summary`);
    const content = match[1];
    const parsed = Array.from(content.matchAll(/<span data-rule=(\w+)>([^<]+)<\/span>/g),
      ([, rule, text]) => ({ rule, text }));
    assert.deepEqual(parsed, expected, `${id}: detail shows each alert rule and trigger`);
    if (expected.length === 0) assert.match(content, /None for this protocol/, `${id}: no-alert message`);
  } // Check one unalerted protocol as well as each alerted row.
} // Leave the mocked page on the last detail for parity with the prior fixture.
function checkDecisionAlerts(context, plans, watchPlans = new Map(plans)) {
  const basePlans = new Map(plans);
  const actual = JSON.parse(runInContext(`JSON.stringify(alerts.map(({ row, rule, plan, action }) => ({
    slug: row.p.slug, rule, kind: action.kind,
    alertDecision: RadarFarm.rowDecision(row, plan),
    boardDecision: RadarFarm.rowDecision(row, planFor(row))
  })))`, context));
  for (const { slug, rule, kind, alertDecision, boardDecision } of actual) {
    const base = basePlans.get(slug), { v } = modelRows.get(slug);
    const scenario = rule === 'watch' ? watchPlans.get(slug) : base;
    assert.equal(boardDecision, expectedDecision(base, v), slug + ': board decision uses active plan assumptions');
    assert.equal(alertDecision, expectedDecision(scenario, v), slug + ': decision under alert assumptions');
    if (scenario === base) assert.equal(alertDecision, boardDecision, slug + ': same-plan decisions agree');
    if (rule === 'tvl' || rule === 'age') {
      assert.equal(kind, 'recheck', slug + ': snapshot-change alert is a recheck');
    } else {
      assert(alertDecision.startsWith(kind === 'farm' ? 'Farm · ' : 'Watch · '), slug + ': decision agrees with alert action');
    }
  }
}

const defaultPlans = radar.rows.map(({ p, plan }) => [p.slug, plan]);
const watchSlugs = new Set(snapshot.watchlist);
const defaultFilters = new URLSearchParams(captureFilters);
for (const key of Object.keys(captureRadar)) defaultFilters.delete(key);
const [defaultView] = openPage(page, '#' + defaultFilters);
const defaultAlerts = checkRadarAlerts(defaultView.innerHTML, defaultPlans, watchSlugs, defaultFilters);
verifyStrip(cover.innerHTML, defaultAlerts.alerts);
checkDecisionAlerts(coverContext, defaultPlans);
verifyProtocolAlerts(pageView, context, defaultAlerts.alerts, defaultFilters);
if (defaultAlerts.link) {
  context.location.hash = defaultAlerts.link;
  refresh(context);
  assert(pageView.innerHTML.includes(`<h1>${defaultAlerts.alerts[0].name}</h1>`) && pageView.innerHTML.includes('id=steps'),
    'An alert link opens its protocol and farm steps');
}
const capturePlans = new Map(radar.rows.filter(row => row.watch).map(({ p, v }) => [p.slug,
  model.farmPlan(p, { ...v, launch_odds: .7 }, 0, config.hour_usd, undefined, .2)]));
const shownAlerts = checkRadarAlerts(filteredCapture.innerHTML, defaultPlans, watchSlugs, captureFilters, captureRadar, capturePlans);
const portfolioCases = [
  { settings: { hour: config.hour_usd, scenarioPercent: captureRadar.watchOdds }, view: filteredCapture },
  { settings: { hour: config.hour_usd, scenarioPercent: 75 }, view: openPage(page, '#scope=watch')[0] },
  { settings: { hour: 0, deposit: 100_000, chain, odds: radar.launch.fitted ? undefined : .75, scenarioPercent: 0 },
    view: openPage(page, '#' + new URLSearchParams({ chain, hour: 0, deposit: 100_000, watchOdds: 0,
      ...(!radar.launch.fitted && { odds: 75 }) }))[0] }
];
const portfolioRows = structuredClone(radar.rows);
{
  const { fundedWork } = farmModel;
  const first = Object.freeze({ minutes: 20, cost: .1 });
  const second = Object.freeze({ minutes: 100, cost: .2 });
  const plans = new Map([['first', first], ['second', second]]);
  assert.deepEqual(fundedWork(new Map(), 0), { minutes: 0, fees: 0, netPerHour: null });
  assert.deepEqual(fundedWork(new Map([['fee', { minutes: 0, cost: .01 }]]), 1),
    { minutes: 0, fees: .01, netPerHour: null }, 'Zero hours has no rate');
  assert.deepEqual(fundedWork(new Map([['first', first]]), 0), { minutes: 20, fees: .1, netPerHour: 0 });
  const expected = { minutes: 120, fees: .3, netPerHour: 21.36 };
  assert.deepEqual(fundedWork(plans, 42.72), expected, 'Portfolio rate uses total time and net');
  assert.deepEqual(fundedWork(plans, 42.72), expected, 'Repeated calls and frozen plans');
  assert.deepEqual(fundedWork(new Map([...plans].reverse()), 42.72), expected, 'Order independence');
  assert.deepEqual(fundedWork(plans, -42.72), { ...expected, netPerHour: -21.36 }, 'A projected loss gives a negative rate');
  assert.deepEqual([...plans], [['first', first], ['second', second]], 'Inputs stay intact');
}
for (const [i, { settings, view }] of portfolioCases.entries()) {
  const expected = recomputePortfolio(settings);
  const actualSettings = { ...settings, scenarioOdds: settings.scenarioPercent / 100 };
  assert.deepEqual(farmModel.portfolioPlan(portfolioRows, actualSettings), expected, 'Independent portfolio totals and membership');
  const allocation = recomputeBudget(100_000, settings, expected);
  const actual = farmModel.allocateBudget(portfolioRows, 100_000, actualSettings);
  assert.deepEqual(actual, allocation, 'Independent $100,000 capital budget');
  const schedule = recomputeSchedule(allocation.funded, settings);
  assert.deepEqual(farmModel.budgetSchedule(actual.funded, actualSettings), schedule, 'Independent funded schedule');
  const scheduleHtml = view.innerHTML.split('<section id=schedule-result')[1];
  verifyScheduleBlock(scheduleHtml, schedule);
  const workload = verifyFundedWork(scheduleHtml, allocation, settings, schedule);
  const stress = recomputeStress(allocation.funded, settings);
  checkBudgetStress(actual.funded, actualSettings, stress, allocation.expectedNet);
  const rendered = checkPortfolio(view.innerHTML, settings, expected, allocation, stress);
  if (i === 0) {
    if (actual.funded.length && actual.funded.every(({ row }) => row.v.launch_odds === .5)) {
      const base75 = stress.netAt(0, .75), highModel = stress.netAt(50, null);
      assert(Math.abs(base75 - highModel) < 1e-8, 'Equal odds × price factors give equal unrounded net');
      const { grid } = farmModel.budgetStress(actual.funded, actualSettings);
      assert.equal(grid[2][1], grid[1][2], 'Equal unrounded nets display the same dollars and cents');
      console.log('Equivalent stress cells:', base75, highModel, 'unrounded USD;', grid[2][1], 'displayed USD');
    }
    console.log('Portfolio capture:', JSON.stringify(rendered));
    console.log('Portfolio members:', JSON.stringify({ farm: expected.farm.slugs, watch: expected.watch.slugs }));
    console.log('Capital budget capture ($100,000):', JSON.stringify({ ...allocation, funded: allocation.funded.map(({ row, ...position }) => position) }));
    console.log('Schedule capture:', JSON.stringify({ actions: schedule.actions.length, weeks: schedule.weeks }));
    console.log('Funded workload sums, boundaries, determinism and direct recount:', JSON.stringify(workload));
    console.log('Budget stress capture:', JSON.stringify(stress));
    const result = {}, editedStress = {}, editedSchedule = {}, exitWatch = {}, nextWeeks = {}, exposure = {}, farmPill = {}, watchPill = {};
    const csv = { dataset: { base: view.innerHTML.match(/data-base="([^"]+)"/)[1] } };
    view.querySelector = selector => ({
      '#budget-result': result, '#stress-result': editedStress, '#schedule-result': editedSchedule, '.portfolio-export': csv,
      '#portfolio-exit-watch': exitWatch, '#portfolio-schedule': nextWeeks, '#portfolio-exposure': exposure,
      '[data-exit-group="0"]': farmPill, '[data-exit-group="1"]': watchPill
    })[selector];
    for (const budget of [0, .01, 50_000, 1_000_000, 100_000]) {
      const edited = recomputeBudget(budget, settings, expected);
      const stress = recomputeStress(edited.funded, settings);
      view.events.get('input')({ target: { id: 'capital-budget', value: String(budget), validity: { valid: true } } });
      assert.equal(new URLSearchParams(filteredContext.location.hash.slice(1)).get('capitalBudget') ?? page.defaults.capitalBudget,
        String(budget), 'Live portfolio budget updates the shareable hash');
      verifyBudgetBlock(result.innerHTML, budget, edited);
      verifyPortfolioExitSummary(exitWatch.innerHTML, edited.funded, settings);
      verifyPortfolioScheduleLine(nextWeeks.innerHTML, edited.funded, settings);
      verifyPortfolioExposureLine(exposure.innerHTML, edited.funded, settings);
      verifyPortfolioExitPills(`<span data-exit-group=0>${farmPill.innerHTML}</span><span data-exit-group=1>${watchPill.innerHTML}</span>`,
        edited.funded, settings, [expected.farm, expected.watch]);
      verifyStressBlock(editedStress.innerHTML, stress);
      assert.deepEqual(decodeURIComponent(csv.href.split(',')[1]).trimEnd().split('\r\n').slice(3), [
        ...budgetCSV(budget, edited), ...stressCSV(stress)
      ]);
      const schedule = recomputeSchedule(edited.funded, settings);
      verifyScheduleBlock(editedSchedule.innerHTML, schedule);
      verifyFundedWork(editedSchedule.innerHTML, edited, settings, schedule);
    }
  }
}
assert.deepEqual(portfolioRows, radar.rows, 'Portfolio leaves inputs intact');
assert(!cover.innerHTML.includes('id=portfolio'), 'Portfolio leaves the unfiltered cover intact');
const mixedOdds = radar.rows.slice(0, 2).map((row, i) => ({
  capital: 100, row: { ...row, v: { ...row.v, apr: 100, launch_odds: (i + 1) / 4 } }
}));
const frozenOdds = structuredClone(mixedOdds);
const fixtureStress = recomputeStress(mixedOdds, { hour: 20 });
const fixtureNet = exact(mixedOdds.reduce((sum, { row: { p, v }, capital }) => {
  const plan = model.farmPlan(p, v, capital, 20);
  return sum + unroundedReward(p, v, plan) * v.launch_odds - plan.all_in;
}, 0));
checkBudgetStress(mixedOdds, { hour: 20, odds: .9 }, fixtureStress, fixtureNet);
assert.deepEqual(mixedOdds, frozenOdds, 'Stress analysis leaves the funded positions intact');
console.log('Portfolio, capital budget, stress and funded schedule independently verified for capture, default and capped manual assumptions, including live input and CSV.');
verifyProtocolAlerts(filteredCapture, filteredContext, shownAlerts.alerts, captureFilters);
const captureSettings = new URLSearchParams([...captureFilters].filter(([key]) => Object.hasOwn(captureRadar, key)));
filteredContext.location.hash = '#' + captureSettings;
runInContext('render()', filteredContext);
verifyStrip(filteredCapture.innerHTML, shownAlerts.alerts, captureSettings);
verifyCSV(filteredCapture.innerHTML, defaultPlans, captureRadar);
checkDecisionAlerts(filteredContext, defaultPlans, capturePlans);

const strictRadar = { farmWindow: 1, tvlMove: 5000, watchOdds: 0, watchShare: 20 };
const strictFilters = new URLSearchParams({ ...Object.fromEntries(defaultFilters), ...strictRadar });
const strictPlans = new Map(radar.rows.filter(row => row.watch).map(({ p, v }) => [p.slug,
  model.farmPlan(p, { ...v, launch_odds: 0 }, 0, config.hour_usd, undefined, .2)]));
filteredContext.location.hash = '#' + strictFilters;
runInContext('render()', filteredContext);
const strictAlerts = checkRadarAlerts(filteredCapture.innerHTML, defaultPlans, watchSlugs, strictFilters, strictRadar, strictPlans);
verifyCSV(filteredCapture.innerHTML, filteredRows.map(({ p, plan }) => [p.slug, plan]), strictRadar);
verifyProtocolAlerts(filteredCapture, filteredContext, strictAlerts.alerts, strictFilters);
const strictSettings = new URLSearchParams(strictRadar);
filteredContext.location.hash = '#' + strictSettings;
runInContext('render()', filteredContext);
verifyStrip(filteredCapture.innerHTML, strictAlerts.alerts, strictSettings);

const alertInputs = new URLSearchParams({ chain, hour: 0, deposit: capital, ...(!radar.launch.fitted && { odds: 75 }) });
filteredContext.location.hash = '#' + alertInputs;
runInContext('render()', filteredContext);
const livePlans = radar.rows.map(({ p, v }) => [p.slug,
  model.farmPlan(p, { ...v, launch_odds: radar.launch.fitted ? v.launch_odds : .75 }, capital, 0, chain)]);
const liveAlerts = checkRadarAlerts(filteredCapture.innerHTML, livePlans, watchSlugs, alertInputs);
checkDecisionAlerts(filteredContext, livePlans);
verifyProtocolAlerts(filteredCapture, filteredContext, liveAlerts.alerts, alertInputs);
filteredContext.location.hash = '#' + defaultFilters;
runInContext('for (const row of rows) row.watch = true; render();', filteredContext);
const watchFixture = checkRadarAlerts(filteredCapture.innerHTML, defaultPlans, new Set(rows.map(row => row.slug)), defaultFilters);
filteredContext.location.hash = '#' + new URLSearchParams({ tab: 'board' });
refresh(filteredContext);
verifyStrip(filteredCapture.innerHTML, watchFixture.alerts);
verifyProtocolAlerts(filteredCapture, filteredContext, watchFixture.alerts, defaultFilters);

// Exercise action branches that may be absent from a snapshot's top two alerts.
const actionCases = [
  { rule: 'farm', drop: 100, cost: 50, odds: .25, verdict: 'skip' },
  { rule: 'watch', drop: 100, cost: 30, odds: .8, verdict: 'marginal', caution: 'Check token status' },
  { rule: 'watch', drop: 100, cost: 30, odds: .8, verdict: 'farm' },
  { rule: 'watch', drop: 100, cost: 65, odds: .8, verdict: 'marginal' }
].map(({ rule, drop, cost, odds, verdict, caution }) => {
  const v = { caution }, basis = { capital: 1200, drop, all_in: cost, launch_odds: odds };
  const breakEven = cost / drop, cutoff = farmCutoff(basis, caution);
  return {
    expected: escapeHtml(expectedAlertAction(rule, basis, v)[1]),
    alert: { row: { v }, rule, value: rule === 'watch' ? breakEven : odds - cutoff,
      plan: { ...basis, verdict, net: exact(exact(odds * drop) - cost),
        break_even_odds: breakEven, farm_odds: cutoff } }
  };
});
filteredContext.actionCases = actionCases.map(({ alert }) => alert);
const actionPanel = runInContext('page.alertPanel(actionCases.map(a => ({ ...a, action: RadarFarm.alertAction(a) })), () => "Fixture", radarSettings, dollars)', filteredContext);
assert.deepEqual([...actionPanel.matchAll(/<small class=next-action>([^<]+)<\/small>/g)].map(([, action]) => action),
  actionCases.map(({ expected }) => expected), 'Fixtures render the break-even gap, caution, watch-scenario FARM and unreachable coverage actions');
if (snapshot.as_of === '2026-11-14' && rows.length === 235 && !radar.launch.n) {
  assert.equal(defaultAlerts.alerts.length, 6);
  assert.deepEqual([...new Set(shownAlerts.alerts.map(({ rule }) => rule))], ['farm', 'watch', 'tvl', 'age'],
    'The sealed snapshot capture demonstrates all four rules');
  assert.deepEqual(strictAlerts.alerts.map(({ rule }) => rule), ['age', 'age'], 'Strict settings leave only tracking-age alerts');
  assert.notDeepEqual(liveAlerts.alerts, defaultAlerts.alerts, 'Changing plan assumptions recomputes radar alerts');
  assert.equal(watchFixture.alerts.length, 8, 'Watchlist fixture exercises the eight-alert cap');
  assert.equal(watchFixture.alerts.filter(({ rule }) => rule === 'watch').length, 2);
}
console.log(`Radar alerts and actions independently verified: ${defaultAlerts.alerts.length} default, ${shownAlerts.alerts.length} capture, ${strictAlerts.alerts.length} strict. Board strip, filtered panel, protocol detail and CSV agree.`);
console.log(`Also verified ${liveAlerts.alerts.length} under edited plan assumptions and ${watchFixture.alerts.length} in the watchlist fixture.`);
console.log('Board decisions agree with FARM and watch alerts under matching plan assumptions and with the independent calculation under watch overrides.');
console.log('Action fixtures verified break-even gap, caution gate, watch-scenario FARM and unreachable coverage.');
console.log(`Act now · ${shownAlerts.summary}`);
for (const { name, text, action } of shownAlerts.alerts) console.log(`${name} · ${text} · ${action}`);
console.log('Default board alert titles:');
for (const { name, text, action } of defaultAlerts.alerts) console.log(`${name} · ${text} · ${action}`);
const [empty] = openPage(page, '#q=___no_matching_protocol___');
const emptySummary = { matched: '0', FARM: '0', 'median rank value': '—' };
for (const key of ['all-in cost', 'expected net']) emptySummary[key] = '$0.00';
assert.deepEqual(readScopeMetrics(empty.innerHTML), emptySummary, 'An empty result has zero commitments and no median');
console.log('Snapshot detail peers, token-record score, filtered CSV and expected net verified.');

const assets = [];
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    assert(PLAIN_NAME.test(entry.name), 'Invalid dashboard path: ' + entry.name);
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else {
      assert(entry.isFile(), 'Nonregular dashboard file: ' + path);
      assets.push(path);
    }
  }
}
walk(dashboard);
assert(assets.includes(join(dashboard, 'index.html')), 'Missing dashboard index');
for (const ext of ['.css', '.js']) assert(assets.some(path => path.endsWith(ext)), 'Missing ' + ext);
assert(assets.length <= 400, 'Dashboard file count');
const url = /https?:\/\//i;
const specifier = /\b(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'`]https?:\/\//i;
let sourceBytes = 0;
let dashboardBytes = 0;
for (const path of assets) {
  const bytes = lstatSync(path).size;
  dashboardBytes += bytes;
  if (!TEXT_FILE.test(path)) continue;
  sourceBytes += bytes;
  const text = readFileSync(path, 'utf8');
  if (path.endsWith('.css')) assert(!url.test(text), 'External CSS URL: ' + path);
  if (/\.(?:m?js|html)$/i.test(path)) assert(!specifier.test(text), 'External import: ' + path);
  if (/\.(html|svg)$/i.test(path)) {
    for (const tag of text.matchAll(/<[A-Za-z][\w:-]*(?:\s+(?:"[^"]*"|'[^']*'|[^<>"'])*)?\s*\/?>/g)) {
      assert(!url.test(tag[0]), 'External HTML attribute: ' + path);
    }
    for (const style of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
      assert(!url.test(style[1]), 'External inline CSS: ' + path);
    }
  }
}
assert(dashboardBytes <= 4 * 1024 * 1024, 'Dashboard byte cap');

function dimensions(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', 'PNG header');
    assert(bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex')), 'PNG end');
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  assert(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9, 'JPEG framing');
  for (let offset = 2; offset + 8 < bytes.length;) {
    assert.equal(bytes[offset++], 0xff, 'JPEG marker');
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    const length = bytes.readUInt16BE(offset);
    assert(length >= 2 && offset + length < bytes.length, 'JPEG segment');
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
    offset += length;
  }
  throw new Error('Missing JPEG frame');
}

const screenshots = join(output, 'screenshots');
const pictures = readdirSync(screenshots).filter(name => !name.startsWith('.')).sort();
assert.deepEqual(pictures, ['1-board.jpg', '2-detail.jpg', '3-filtered.jpg'], 'Screenshot names and count');
for (const picture of pictures) {
  const path = join(screenshots, picture);
  assert(lstatSync(path).isFile() && PLAIN_NAME.test(picture) && /\.(jpe?g|png)$/i.test(picture), 'Screenshot file');
  const bytes = readFileSync(path);
  const [width, height] = dimensions(bytes);
  assert.equal(width, picture === '1-board.jpg' ? 1440 : 1152, 'Capture width');
  assert.equal(height, 1440, 'Capture height');
  assert.ok(bytes.byteLength <= 524_288, `${picture} exceeds the 512 KiB capture limit`);
  console.log(picture, width + '×' + height, bytes.length, 'B');
}

const dossier = readFileSync(join(output, 'dossier.json'));
assert(dossier.equals(Buffer.from(buildDossier(output, { text_max_bytes: 65536 }))), 'Canonical dossier mismatch');
assert(dossier.length <= 1.5 * 1024 * 1024, 'Dossier byte cap');
const text = JSON.parse(dossier).text;
// Kit starter/vendor/makefun-board.ts:308–326 fits sections before removing one final LF.
assert.ok(Buffer.byteLength(text) < 65_520, 'Complete dossier text fits the 65,519-byte budget');
assert.equal(/^\[Cut at \d+ bytes:/m.test(text), false, 'Dossier includes every source section');
console.log('Verified byte-identical builds,', rows.length, 'model rows,', snapshot.watchlist.length + '/' + snapshot.watchlist.length,
  'watchlist coverage,', sourceBytes, 'source bytes,', Buffer.byteLength(text), 'dossier text bytes and', dossier.length, 'dossier bytes.');
JS
bash tools/verify.sh --layout-only "$scratch/first"
node tools/shoot.mjs "$scratch/first" --check-capture
