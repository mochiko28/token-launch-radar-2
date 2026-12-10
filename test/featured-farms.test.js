const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const RadarModel = require('../dashboard/model.js');
const RadarAllocator = require('../dashboard/allocator.js');
const tables = require('../lib/tables.json');

test('spotlight and Best farms now lead with the allocator’s first pick', () => {
 RadarModel.use(tables);
 const rows = ['value-leader', 'farm-leader'].map((slug, i) => ({
  rank: i + 1,
  p: { slug, name: slug, category: 'Lending', chains: ['Ethereum'], tvl_usd: 1e7, change_7d: 5 },
  v: { implied: 1e7 / (i + 1), family: 'lend', age_used: 300, time_factor: 0.5, apr: 1 }
 }));
 for (const row of rows) row.plan = RadarModel.farmPlan(row.p, row.v);
 const elements = Object.fromEntries(['app', 'tabs', 'meta', 'foot', 'featured', 'allocation-result'].map(id => [id, {}]));
 const handlers = {};
 elements.app.addEventListener = (event, handler) => { handlers[event] = handler; };
 const snapshot = { as_of: '2026-11-14', source: 'Fixture', protocols: rows, watchlist: [], floor_usd: 1e7 };
 const board = { rows: rows.map(r => ({ rank: r.rank, slug: r.p.slug, name: r.p.name })) };
 const model = {
  ...RadarModel,
  build: () => ({ rows, products: [], trading_count: 0, listed_only: 0, fit: { slope: -0.5, families: { lend: { label: 'Lending' } } },
   model: { ref_tvl: 1e8, target_cover: 2 } }),
  farmQuote: (p, _v, budget) => ({ stake: budget - 1, cost: 1, minutes: 60,
   drop: p.slug === 'value-leader' ? budget / 20 : budget >= 1000 ? budget / 10 : 0 })
 };
 runInNewContext(readFileSync(require.resolve('../dashboard/ui.js'), 'utf8'), {
  window: { RadarModel: model, RadarAllocator, SNAPSHOT: snapshot, TABLES: tables, BOARD: board, addEventListener() {} },
  location: { hash: '' }, document: { getElementById: id => elements[id], addEventListener() {} }
 });

 const firstLink = html => html.match(/href="(#[^"]+)"/)?.[1];
 function assertLeaders(featured, allocation, slug) {
  const spotlight = firstLink(featured.match(/<section class="spotlight".*?<\/section>/s)[0]);
  const best = firstLink(featured.match(/<section class="best-farms".*?<\/section>/s)[0]);
  assert.match(spotlight, new RegExp(`p=${slug}&`));
  assert.equal(spotlight, best);
  assert.equal(best, firstLink(allocation));
 }
 const initial = elements.app.innerHTML;
 assertLeaders(initial, initial.match(/<table class="allocation-table".*?<\/table>/s)[0], 'farm-leader');

 handlers.input({ target: { id: 'capital', value: '500' } });
 assertLeaders(elements.featured.innerHTML, elements['allocation-result'].innerHTML, 'value-leader');
 handlers.input({ target: { id: 'rate', value: '100' } });
 assert.doesNotMatch(elements.featured.innerHTML, /class="spotlight"/);
 assert.match(elements.featured.innerHTML, /No positive net EV/);
});
