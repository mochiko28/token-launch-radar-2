const assert = require('node:assert/strict');
const { existsSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { createContext, runInContext } = require('node:vm');
const radarModel = require('../dashboard/model.js');
const calibrate = require('../dashboard/calibrate.js');
const tables = require('../lib/tables.json');

const kitSnapshot = join(__dirname, '../../kit/input/snapshot.json');
const snapshotPath = process.env.SNAPSHOT || (existsSync(kitSnapshot) ? kitSnapshot : '/work/kit/input/snapshot.json');
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
radarModel.use(tables);
const fit = calibrate(snapshot);
const radar = radarModel.build(snapshot, fit);
const board = radarModel.boardRows(radar);

const out = mkdtempSync(join(tmpdir(), 'launch-radar-test-'));
test.after(() => rmSync(out, { recursive: true, force: true }));
let exported, scripts, page;
test.before(async () => {
  const argv = process.argv;
  process.argv = [...argv.slice(0, 2), '--input', snapshotPath, '--output', out];
  try {
    await import('../main.ts');
  } finally {
    process.argv = argv;
  }
  exported = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8')).rows;
  const pageDir = join(out, 'dashboard');
  const index = readFileSync(join(pageDir, 'index.html'), 'utf8');
  scripts = Array.from(index.matchAll(/<script src="([^"]+)">/g), ([, name]) =>
    readFileSync(join(pageDir, name), 'utf8'));
  page = openPage();
});

function openPage(changeData) {
  const elements = {}, events = {};
  const document = {
    getElementById(id) { return elements[id] ??= {}; },
    addEventListener() {},
  };
  const app = document.getElementById('app');
  app.addEventListener = (type, handler) => { events[type] = handler; };
  const picked = { name: 'peer-case', value: '1' };
  app.querySelector = () => picked;
  let render, rebuilt;
  const context = createContext({
    document, location: { hash: '' }, URLSearchParams, scrollTo() {},
    addEventListener(name, callback) { if (name === 'hashchange') render = callback; },
  });
  context.window = context;
  scripts.slice(0, -1).forEach(script => runInContext(script, context));
  changeData?.(context);
  const build = context.RadarModel.build;
  context.RadarModel.build = (...args) => (rebuilt = build(...args));
  runInContext(scripts.at(-1), context);
  return {
    board: JSON.parse(JSON.stringify(context.RadarModel.boardRows(rebuilt))),
    show(hash) { context.location.hash = hash; render(); return elements.app.innerHTML; },
    stress(index, float) {
      picked.value = String(index);
      const slider = document.getElementById('peer-float');
      events.input({ target: picked });
      const initial = slider.value / 100;
      slider.id = 'peer-float';
      slider.value = float * 100;
      events.input({ target: slider });
      return { initial, html: elements['peer-readout'].innerHTML };
    },
  };
}

test('the browser fits the snapshot and reproduces every field of board.json', () => {
  assert.deepEqual(page.board, exported);
  assert.deepEqual(board, exported);
  assert.match(page.show(''), /10\/10 self-checks/);
  assert.ok(page.show('').includes(`Fit check · fitted in this page · ${board.length}/${board.length} rows match board.json`));
  const changed = openPage(context => { context.SNAPSHOT.protocols.find(p => p.mcap_usd > 0 && !radarModel.productOf(p)).mcap_usd *= 1.5; });
  assert.notDeepEqual(changed.board, exported);
  assert.doesNotMatch(changed.show(''), new RegExp(`fitted in this page · ${board.length}/${board.length}`));
});

test('peer cohorts exclude self and nontraders, and prefer family then nearest log TVL', () => {
  for (const { p, cohort } of radar.rows) {
    const distance = q => Math.abs(Math.log(q.tvl_usd / p.tvl_usd));
    const same = q => radarModel.family(q) === radarModel.family(p);
    const expected = snapshot.protocols.filter(q => q.slug !== p.slug && q.mcap_usd > 0)
      .sort((a, b) => same(b) - same(a) || distance(a) - distance(b) || radarModel.bySlug(a, b)).slice(0, 5);
    assert.deepEqual(cohort.peers.map(x => x.p), expected, p.slug);
  }
  const target = { slug: 'a', category: 'Lending', tvl_usd: 100, mcap_usd: 50, float_pct: 100 };
  const reported = { ...target, slug: 'b', tvl_usd: 250, tge_tvl_usd: 101, float_pct: 30, fdv_usd: 202 };
  const fallback = { ...target, slug: 'c', tvl_usd: 102, float_pct: null };
  const unpriced = { ...target, slug: 'd', mcap_usd: 0, symbol: 'D' };
  const { peers } = radarModel.peerCohort([target, reported, fallback, unpriced], target);
  assert.deepEqual(peers.map(x => x.p.slug), ['b', 'c']);
  assert.equal(peers[0].tvl, 101);
  assert.equal(peers[0].ratio, 2);
  assert.equal(peers[1].float, 0.3);
  assert.equal(peers[1].observed, null);
});

test('bear, base and bull match the ordered peer quartiles on every board row', () => {
  for (const [i, { p, cohort }] of radar.rows.entries()) {
    const ratios = cohort.peers.map(x => x.ratio).sort((a, b) => a - b);
    const dollars = cohort.scenarios.map(s => s.fdv);
    assert.deepEqual(dollars, ratios.slice(1, 4).map(x => Math.round(x * p.tvl_usd)));
    assert.ok(dollars[0] <= dollars[1] && dollars[1] <= dollars[2]);
    assert.deepEqual(exported[i].peer_fdv_usd, dollars);
  }
  const counts = html => [...html.matchAll(/<t[dh](?:\s|>)/g)].length;
  const html = page.show('');
  const columns = counts(html.match(/<thead>(.*?)<\/thead>/s)[1]);
  assert.equal(columns, 11);
  for (const [, row] of html.matchAll(/<tr data-slug[^>]*>(.*?)<\/tr>/gs)) assert.equal(counts(row), columns);
  assert.ok(page.show('#q=zzzzz').includes('colspan="11"'));
});

test('scenario and float input recompute FDV, airdrop, farm net and verdict from the plan', () => {
  const r = radar.rows[0], { p, v } = r, deposit = 10000, hour = 10;
  const money = n => '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  page.show('#p=' + p.slug + '&dep=' + deposit + '&hr=' + hour);
  const basePlan = radarModel.farmPlan(p, v, deposit, hour);
  for (const [index, float] of [[0, 0], [1, 0.35], [2, 1]]) {
    const scenario = r.cohort.scenarios[index];
    const { initial, html } = page.stress(index, float);
    assert.equal(initial, scenario.float);
    const { fdv, plan } = radarModel.peerStress({ ...r, plan: basePlan }, scenario, float);
    const { drop_share, season_days, farm_days } = radarModel.MODEL;
    const apr = fdv * float * drop_share / (v.tvl_next * (Math.min(v.age_used, season_days) + farm_days)) * 365;
    assert.deepEqual(plan, radarModel.farmPlan(p, { ...v, apr }, deposit, hour));
    assert.ok(html.includes('<small>Implied FDV</small><b>' + radarModel.usd(fdv)));
    assert.ok(html.includes('<small>Airdrop</small><b>' + money(plan.drop)));
    assert.ok(html.includes('<small>Farm net</small><b>' + (plan.net < 0 ? '−' : '+') + money(plan.net)));
    assert.ok(html.includes('v-' + plan.verdict + '">' + plan.verdict));
  }
});

test('cover verdict counts match the rendered rows at the selected rate and deposit', () => {
  const models = new Map(radar.rows.map(r => [r.p.slug, r]));
  const scenarios = [
    ['', 0, 25], ['#hr=0', 0, 0], ['#hr=50&scope=watch', 0, 50],
    ['#dep=10000&verdict=farm&sort=plan&dir=desc', 10000, 25], ['#q=no-such-protocol', 0, 25],
  ];
  for (const [hash, dep, hr] of scenarios) {
    const html = page.show(hash), counts = { farm: 0, marginal: 0, skip: 0 };
    const parsed = [...html.matchAll(/<tr data-slug="([^"]+)"[^>]*>.*?<span class="verdict v-(farm|marginal|skip)">/gs)];
    if (hash === '') assert.equal(parsed.length, board.length);
    let stress = 0;
    for (const [, slug, verdict] of parsed) {
      counts[verdict]++;
      const { p, v } = models.get(slug);
      const plan = radarModel.farmPlan(p, v, dep, hr);
      assert.equal(verdict, plan.verdict, slug);
      if (verdict === 'farm' && plan.fees[1][3] === 'farm') stress++;
    }
    const header = html.match(/<div class="count">(.*?)<\/div>/s)[1];
    assert.ok(header.startsWith(`$${hr}/h ·`), hash);
    for (const [verdict, n] of Object.entries(counts)) assert.ok(header.includes(`<b>${n}</b> ${verdict}`), hash);
    assert.ok(html.includes(`<div><b>${counts.farm}</b><span>shown pay ×2 at $${hr}/h</span>`), hash);
    assert.ok(header.includes(`<b>${stress}/${counts.farm}</b> farm hold at 3× gas`), hash);
    assert.ok(header.includes(`<b>${parsed.length}</b>/${board.length} rows`), hash);
    for (const h of [0, 25].filter(h => h !== hr)) {
      const n = parsed.filter(([, slug]) => {
        const { p, v } = models.get(slug);
        return radarModel.farmPlan(p, v, dep, h).verdict === 'farm';
      }).length;
      assert.ok(header.includes(`${n} farm at $${h}/h`), hash);
    }
  }
});

test('the value trace reconciles to the displayed and exported value for every row', () => {
  const model = page.show('#view=model');
  assert.ok(model.includes('Seven-day growth') && model.includes('Fitted · ' + fit.elasticity.toFixed(4)));
  for (const [index, { p, v }] of radar.rows.entries()) {
    const { base, momentum, ageFactor, haircut } = v.trace;
    const dollar = Math.max(1, Math.round(base * momentum * ageFactor * haircut));
    assert.equal(dollar, v.implied, p.slug);
    assert.equal(dollar, board[index].implied_value_usd, p.slug);
    const expectedGrowth = (1 + radarModel.growthRate(p)) ** fit.elasticity;
    assert.equal(momentum, expectedGrowth, p.slug);
    const receipt = page.show('#p=' + encodeURIComponent(p.slug)).match(/<table class="receipt">(.*?)<\/table>/s)?.[1];
    assert.ok(receipt, p.slug);
    for (const factor of [momentum, ageFactor, haircut]) assert.ok(receipt.includes('×' + factor.toFixed(4)), p.slug);
    assert.ok(receipt.includes(`<td class="num">$${dollar.toLocaleString('en-US')}</td>`), p.slug);
  }
});

test('all watchlist rows rank and every trading sibling stays off the board', () => {
  const root = value => value.toLowerCase().match(/^[^\s.-]{3,}/)?.[0];
  const tradingRoots = new Set(snapshot.protocols.filter(p => p.mcap_usd > 0)
    .flatMap(p => [root(p.name), root(p.slug)]).filter(Boolean));
  const ranked = new Set(board.map(row => row.slug));
  assert.equal(snapshot.watchlist.length, 40);
  assert.ok(snapshot.watchlist.every(slug => ranked.has(slug)));
  assert.ok(radar.rows.every(({ p }) => !tradingRoots.has(root(p.name)) && !tradingRoots.has(root(p.slug))));
  const siblings = snapshot.protocols.filter(p => p.gecko_id == null && p.symbol == null && p.mcap_usd == null &&
    (tradingRoots.has(root(p.name)) || tradingRoots.has(root(p.slug))));
  assert.ok(siblings.length > 0);
  const excluded = new Map(radar.products.map(({ p, kind }) => [p.slug, kind]));
  for (const { slug } of siblings) assert.match(excluded.get(slug) || '', /^Trading sibling of /, slug);
  assert.equal(siblings.length, radar.account.siblings);
});

test('six accounting buckets cover the sealed 758 records exactly once', () => {
  const { watch, outside, siblings, products, trading, recorded } = radar.account;
  assert.equal(Object.values(radar.account).reduce((sum, n) => sum + n, 0), 758);
  assert.equal(watch, radar.rows.filter(row => row.watch).length);
  assert.equal(watch + outside, radar.rows.length);
  assert.equal(siblings + products, radar.products.length);
  const tokenRows = snapshot.protocols.filter(p => p.mcap_usd != null || p.gecko_id != null || p.symbol != null);
  assert.equal(trading, tokenRows.filter(p => p.mcap_usd > 0).length);
  assert.equal(trading + recorded, tokenRows.length);
  const allSlugs = [...radar.rows, ...radar.products].map(({ p }) => p.slug).concat(tokenRows.map(p => p.slug));
  assert.equal(allSlugs.length, 758);
  assert.deepEqual(new Set(allSlugs), new Set(snapshot.protocols.map(p => p.slug)));
});

test('farm step budgets and the break-even capital reconcile', () => {
  for (const { p, v, plan } of radar.rows) {
    if (plan.verdict !== 'skip') {
      assert.ok(Math.abs(plan.steps.reduce((sum, step) => sum + step.usd, 0) - plan.cost) < 1e-8, p.slug);
      assert.equal(plan.steps.reduce((sum, step) => sum + step.min, 0), plan.minutes, p.slug);
    }
    if (plan.break_even) {
      assert.ok(radarModel.farmPlan(p, v, plan.break_even).net >= 0, p.slug);
      if (plan.break_even > 500) assert.ok(radarModel.farmPlan(p, v, plan.break_even - 500).net < 0, p.slug);
    }
    assert.ok(plan.suggested <= 25000, p.slug);
  }
});
