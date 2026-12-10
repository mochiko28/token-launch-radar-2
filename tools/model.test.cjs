const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const radarModel = require('../dashboard/model.js');
const calibrate = require('../lib/calibrate.js');
const tables = require('../lib/tables.json');

const snapshotPath = process.env.SNAPSHOT || join(__dirname, '../../kit/input/snapshot.json');
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
radarModel.use(tables);
const fit = calibrate(snapshot);
const radar = radarModel.build(snapshot, fit);
const board = radarModel.boardRows(radar);

test('the value trace reconciles to the displayed and exported value for every row', () => {
  const elements = {};
  const document = {
    getElementById(id) { return elements[id] ??= { addEventListener() {} }; },
    addEventListener() {},
  };
  let render;
  const location = { hash: '' };
  const window = {
    RadarModel: radarModel, SNAPSHOT: snapshot, FIT: JSON.parse(JSON.stringify(fit)), TABLES: tables,
    BOARD: { rows: board.length, digest: radarModel.digest(board) },
    scrollTo() {},
    addEventListener(name, callback) { if (name === 'hashchange') render = callback; },
  };
  runInNewContext(readFileSync(join(__dirname, '../dashboard/app.js'), 'utf8'), { document, window, location });
  assert.match(elements.app.innerHTML, /10\/10 self-checks/);
  for (const [index, { p, v }] of radar.rows.entries()) {
    const { base, momentum, ageFactor, haircut } = v.trace;
    const dollar = Math.max(1, Math.round(base * momentum * ageFactor * haircut));
    assert.equal(dollar, v.implied, p.slug);
    assert.equal(dollar, board[index].implied_value_usd, p.slug);
    location.hash = '#p=' + encodeURIComponent(p.slug);
    render();
    const receipt = elements.app.innerHTML.match(/<table class="receipt">(.*?)<\/table>/s)?.[1];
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
