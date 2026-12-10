const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const RadarModel = require('../dashboard/model.js');
const RadarAllocator = require('../dashboard/allocator.js');
const tables = require('../lib/tables.json');

test('spotlight and Best farms now share the highest credible net at plan capital', () => {
 RadarModel.use(tables);
 const fixtures = [
  ['value-leader', 'Solana', 0.6, 0.9],
  ['farm-leader', 'Ethereum', 0.5, 0.9],
  ['optimism', 'Optimism', 0.6, 0.9],
  ['arbitrum', 'Arbitrum', 0.6, 0.9],
  ['base', 'Base', 0.6, 0.9],
  ['other-solana', 'Solana', 0.6, 0.9],
  ['oversized-drop', 'Ethereum', 20, 0.9],
  ['weak-score', 'Ethereum', 1, 0.01]
 ];
 const rows = fixtures.map(([slug, chain, apr, time_factor], i) => ({
  rank: i + 1,
  p: { slug, name: slug, category: 'Lending', chains: [chain], tvl_usd: 1e7, change_7d: 5 },
  v: { implied: 1e7 / (i + 1), family: 'lend', age_used: 300, time_factor, apr }
 }));
 for (const row of rows) row.plan = RadarModel.farmPlan(row.p, row.v);
 assert.ok(rows[6].plan.net > rows[1].plan.net);
 const elements = Object.fromEntries(['app', 'tabs', 'meta', 'foot', 'featured', 'allocation-result'].map(id => [id, {}]));
 const handlers = {};
 elements.app.addEventListener = (event, handler) => { handlers[event] = handler; };
 const snapshot = { as_of: '2026-11-14', source: 'Fixture', protocols: rows, watchlist: [], floor_usd: 1e7 };
 const board = { rows: rows.map(r => ({ rank: r.rank, slug: r.p.slug, name: r.p.name })) };
 const quoted = new Set();
 const model = {
  ...RadarModel,
  build: () => ({ rows, products: [], trading_count: 0, listed_only: 0, fit: { slope: -0.5, families: { lend: { label: 'Lending' } } },
   model: { ref_tvl: 1e8, target_cover: 2, hour_usd: 25 } }),
  farmQuote: (p, _v, budget) => {
   quoted.add(p.slug);
   return { stake: budget - 1, cost: 1, minutes: 60,
    drop: p.slug === 'value-leader' ? budget / 5 : budget >= 1000 ? budget / 10 : 0 };
  }
 };
 runInNewContext(readFileSync(require.resolve('../dashboard/ui.js'), 'utf8'), {
  window: { RadarModel: model, RadarAllocator, SNAPSHOT: snapshot, TABLES: tables, BOARD: board, addEventListener() {} },
  location: { hash: '' }, document: { getElementById: id => elements[id], addEventListener() {} }
 });

 const firstLink = html => html.match(/href="(#[^"]+)"/)?.[1];
 const initial = elements.app.innerHTML;
 const spotlight = initial.match(/<section class="spotlight".*?<\/section>/s)[0];
 const best = initial.match(/<section class="best-farms".*?<\/section>/s)[0];
 const leaders = [...best.matchAll(/href="#p=([^"]+)"/g)].map(match => match[1]);
 assert.deepEqual(leaders, ['farm-leader', 'value-leader', 'other-solana', 'base', 'optimism']);
 assert.equal(firstLink(spotlight), firstLink(best));
 assert.match(best, /\+\$166\.39[\s\S]*\$3,000 capital · 2\.50 h · pays ×2\.28 of costs/);
 assert.match(initial, /id="capital"[^>]+value="9000"/);
 assert.match(initial, /id="rate"[^>]+value="25"/);
 assert.deepEqual(quoted, new Set(leaders));

 handlers.input({ target: { id: 'capital', value: '500' } });
 assert.match(firstLink(elements['allocation-result'].innerHTML), /p=value-leader&/);
 handlers.input({ target: { id: 'rate', value: '100' } });
 assert.match(elements['allocation-result'].innerHTML, /No positive net EV/);
 assert.equal(elements.featured.innerHTML, undefined);
 assert.equal(elements.app.innerHTML, initial);
});

test('auto sizing finds the first paying lot beyond the allocator ticket limit', () => {
 RadarModel.use(tables);
 const protocol = { category: 'Lending', chains: ['Ethereum'], tvl_usd: 1e7 };
 const value = { apr: 0.02, family: 'lend', time_factor: 0.75 };
 const plan = RadarModel.farmPlan(protocol, value);
 const prior = RadarModel.farmPlan(protocol, value, plan.stake - 500);
 assert.ok(plan.stake > 25000);
 assert.equal(plan.stake, plan.pay_cap);
 assert.equal(plan.verdict, 'farm');
 assert.ok(prior.drop < 2 * prior.all_in);
 assert.equal(plan.net, plan.drop - plan.all_in);
 assert.equal(plan.stress_usd, plan.stake / 1.25 * 0.0125);
});
