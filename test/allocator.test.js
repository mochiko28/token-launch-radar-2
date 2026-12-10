const test = require('node:test');
const assert = require('node:assert/strict');
const { allocate, netEV } = require('../dashboard/allocator.js');

const farm = (name, rank, probability = 1) => ({ name, slug: name, rank, probability });
const quote = (payouts, cost = 0, minutes = 0) => (farm, budget) => ({
 stake: budget - cost, cost, minutes, drop: payouts[farm.slug][budget / 250 - 1]
});

test('EV weights the conditional payout and charges all fees and labor', () => {
 assert.equal(netEV(0.4, 100, 6, 1.5, 12), 16);
});

test('finds the best combination even when the best single ticket would use all capital', () => {
 const farms = [farm('large', 1), farm('primary', 2), farm('secondary', 3)];
 const picks = allocate(farms, 500, 0, quote({ large: [7, 11], primary: [9, 10], secondary: [8, 10] }, 1, 30));
 assert.deepEqual(picks.map(({ name, ev, capital, cost, hours }) => [name, ev, capital, cost, hours]), [
  ['primary', 8, 249, 1, 0.5],
  ['secondary', 7, 249, 1, 0.5]
 ]);
 assert.equal(picks.reduce((sum, r) => sum + r.capital + r.cost, 0), 500);
});

test('takes at most one ticket in a farm', () => {
 const picks = allocate([farm('only', 1)], 500, 0, quote({ only: [20, 30] }));
 assert.deepEqual(picks.map(r => [r.lots, r.ev]), [[2, 30]]);
});

test('keeps idle capital when rates make the available tickets unprofitable', () => {
 const farms = [farm('cheap', 1, 0.5), farm('slow', 2, 0.25)];
 const getQuote = quote({ cheap: [10], slow: [18] }, 1, 60);
 assert.deepEqual(allocate(farms, 499, 3.75, getQuote).map(r => r.name), ['cheap']);
 assert.deepEqual(allocate(farms, 499, 4, getQuote), []);
 assert.deepEqual(allocate(farms, 249, 0, getQuote), []);
 assert.deepEqual(allocate(farms, Infinity, 0, getQuote), []);
 assert.deepEqual(allocate(farms, 500, -1, getQuote), []);
});

test('ranks selected farms by contribution and breaks equal EV ties by board rank', () => {
 const farms = [farm('second', 2), farm('first', 1), farm('third', 3)];
 const picks = allocate(farms, 750, 0, quote({ first: [5, 6, 7], second: [5, 6, 7], third: [4, 5, 6] }));
 assert.deepEqual(picks.map(r => r.slug), ['first', 'second', 'third']);
});
